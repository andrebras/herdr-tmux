import { test } from "node:test";
import assert from "node:assert/strict";
import { Controller, POLL_MS, SOON_MS } from "../mods/herdr-tmux/controller.js";
import { ATTACH_WAIT_MS } from "../mods/herdr-tmux/open.js";
import { HOLD_MS } from "../mods/herdr-tmux/rows.js";

const SOCKET = "/tmp/tmux-1000/default";
const acme = { id: "$1", server: "900", socket: SOCKET, name: "acme-web" };
const billing = { id: "$2", server: "900", socket: SOCKET, name: "billing-api" };

// A promise the test settles by hand.
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Lets every settled promise run its next step.
const settle = () => new Promise((resolve) => setImmediate(resolve));

// A made-up Herdr, tmux and view. Each poll and each open waits until the test lets it go
// (`polls`, `opens`); `opened` records the requests that ran, `notes` the error notices and
// `draws` the redraws.
function world({
  sessions = [acme, billing],
  processes = new Map(),
  focus = null,
  terminals = [],
  panes = [],
  spaces = [],
} = {}) {
  let clock = 1000;
  const polls = [];
  const opens = [];
  const opened = [];
  const notes = [];
  const stored = new Map();
  let draws = 0;
  const poller = {
    binary: "/usr/bin/tmux",
    missing: false,
    failing: false,
    sessions,
    clients: [],
    panes: new Map(),
    tmuxClients: new Map(),
    processes,
    poll: () => {
      const d = deferred();
      polls.push(d);
      return d.promise;
    },
  };
  const env = {
    poller,
    terminals: () => terminals,
    panes: () => panes,
    focused: () => focus,
    spaces: () => spaces,
    agents: () => [],
    home: () => "/home/ada",
    run: () => {},
    notify: (message) => notes.push(message),
    storage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) },
    now: () => clock,
    open: (request) => {
      opened.push(request);
      const d = deferred();
      opens.push(d);
      return d.promise;
    },
  };
  const ui = {
    spawn: (task) => {
      task(ui);
    },
    notify: () => {
      draws += 1;
    },
  };
  const controller = new Controller(env);
  return {
    controller,
    poller,
    ui,
    polls,
    opens,
    opened,
    notes,
    stored,
    draws: () => draws,
    advance: (ms) => {
      clock += ms;
    },
    now: () => clock,
  };
}

test("a click during a poll waits for the poll, then opens", async () => {
  const w = world();
  w.controller.poll(w.ui);
  w.controller.open(w.ui, { session: acme });
  assert.equal(w.opened.length, 0);
  w.polls[0].resolve();
  await settle();
  assert.deepEqual(w.opened, [{ session: acme }]);
  assert.equal(w.controller.busy, true);
});

test("no poll starts while an open runs, and the next one comes soon after it", async () => {
  const w = world();
  w.controller.open(w.ui, { session: acme });
  w.controller.tick(w.ui, true);
  assert.equal(w.polls.length, 0);
  w.opens[0].resolve({ client: "t1", host: null });
  await settle();
  assert.equal(w.controller.nextPoll, w.now() + SOON_MS);
  w.advance(SOON_MS);
  w.controller.tick(w.ui, true);
  assert.equal(w.polls.length, 1);
});

test("of two clicks while an open runs, only the last one runs after it", async () => {
  const w = world();
  w.controller.open(w.ui, { session: acme });
  w.controller.open(w.ui, { session: billing });
  w.controller.open(w.ui, { session: acme, target: { window: "@1", pane: "%2" } });
  assert.equal(w.opened.length, 1);
  w.opens[0].resolve({ client: "t1", host: null });
  await settle();
  assert.deepEqual(w.opened.slice(1), [{ session: acme, target: { window: "@1", pane: "%2" } }]);
});

test("a new session while an open runs or waits is ignored", async () => {
  const w = world();
  w.controller.open(w.ui, { session: acme });
  w.controller.open(w.ui, {});
  assert.equal(w.controller.request, null);
  w.controller.poll(w.ui);
  assert.equal(w.polls.length, 0);
  w.opens[0].resolve({ client: "t1", host: null });
  await settle();
  w.controller.poll(w.ui);
  w.controller.open(w.ui, { session: billing });
  w.controller.open(w.ui, {});
  w.polls[0].resolve();
  await settle();
  assert.deepEqual(w.opened, [{ session: acme }, { session: billing }]);
});

test("an open that fails lets the next one run and tells the person why", async () => {
  const w = world();
  w.controller.open(w.ui, { session: acme });
  w.opens[0].reject(new Error("That tmux session has ended."));
  await settle();
  assert.deepEqual(w.notes, ["That tmux session has ended."]);
  assert.equal(w.controller.busy, false);
  assert.ok(w.draws() > 0);
  w.controller.open(w.ui, { session: billing });
  assert.equal(w.opened.length, 2);
});

test("an open's follow-up runs once it has finished, and only for the last waiting click", async () => {
  const w = world();
  const done = [];
  w.controller.open(w.ui, { session: acme }, () => done.push("acme"));
  w.controller.open(w.ui, { session: billing }, () => done.push("billing"));
  w.opens[0].resolve({ client: "t1", host: null });
  await settle();
  assert.deepEqual(done, []);
  w.opens[1].resolve({ client: "t1", host: null });
  await settle();
  assert.deepEqual(done, ["billing"]);
});

test("an open's follow-up runs after a failed open too, and never for an ignored new session", async () => {
  const w = world();
  const done = [];
  w.controller.open(w.ui, { session: acme }, () => done.push("acme"));
  w.controller.open(w.ui, {}, () => done.push("new"));
  w.opens[0].reject(new Error("That tmux session has ended."));
  await settle();
  assert.deepEqual(done, ["acme"]);
  assert.equal(w.opened.length, 1);
});

test("an open that started a tab waits for its client before the next click opens another", async () => {
  const w = world();
  w.controller.open(w.ui, { session: acme });
  w.opens[0].resolve({ client: null, host: "space-1" });
  await settle();
  assert.equal(w.stored.get("host"), "space-1");
  w.controller.open(w.ui, { session: billing });
  assert.equal(w.opened.length, 1);
  w.advance(ATTACH_WAIT_MS);
  w.controller.poll(w.ui);
  w.polls[0].resolve();
  await settle();
  assert.deepEqual(w.opened.at(-1), { session: billing });
});

test("the host is read from storage each time, so a change by another copy shows", async () => {
  const w = world();
  assert.equal(w.controller.host, null);
  w.stored.set("host", "space-7");
  assert.equal(w.controller.host, "space-7");
});

test("a poll redraws only when what the list shows changed", async () => {
  const w = world();
  const poll = async () => {
    w.controller.poll(w.ui);
    w.polls.at(-1).resolve();
    await settle();
    return w.draws();
  };
  assert.equal(await poll(), 1);
  assert.equal(w.controller.nextPoll, w.now() + POLL_MS);
  assert.equal(await poll(), 1);
  w.poller.failing = true;
  assert.equal(await poll(), 2);
});

test("a clicked row stays selected until focus agrees or its hold runs out", async () => {
  const processes = new Map([[10, { parent: 1, name: "claude", tty: "ttys001" }]]);
  const w = world({ processes, focus: { space: "s1", tab: "t1", pane: "p1", terminal: "a1", shown: null } });
  w.controller.poll(w.ui);
  w.polls[0].resolve();
  await settle();
  const catalog = new Map();
  w.controller.hold("detected-agent-10");
  assert.equal(w.controller.show(catalog).rows[0].focused, true);
  w.advance(HOLD_MS);
  w.controller.tick(w.ui, false);
  assert.equal(w.controller.pending, null);
  assert.equal(w.controller.show(catalog).rows[0].focused, false);
  assert.equal(w.controller.pending, null);
});

test("a clicked row is let go once focus confirms it", async () => {
  const processes = new Map([[10, { parent: 1, name: "claude", tty: "ttys001" }]]);
  const terminals = [{ address: "a1", pid: 10 }];
  const panes = [{ pane: "p1", terminal: "a1", tab: "t1" }];
  const w = world({ processes, terminals, panes, focus: { space: "s1", tab: "t1", pane: "p1", terminal: "a1" } });
  w.controller.poll(w.ui);
  w.polls[0].resolve();
  await settle();
  w.controller.hold("detected-agent-10");
  w.controller.tick(w.ui, false);
  assert.equal(w.controller.pending, null);
  assert.equal(w.controller.show(new Map()).rows[0].focused, true);
});

test("the host is shown with its space's name while there are sessions", () => {
  const work = { id: "space-1", name: "Work", machine: null, active: true, tabs: [{ id: "tab-1" }] };
  const w = world({ spaces: [work] });
  w.controller.remember("space-1");
  assert.equal(w.controller.show(new Map()).host?.name, "Work");
  w.poller.sessions = [];
  assert.equal(w.controller.show(new Map()).host, undefined);
});
