import { test } from "node:test";
import assert from "node:assert/strict";
import { ATTACH_WAIT_MS, openSession, waitForAttach } from "../mods/herdr-tmux/open.js";
import { Poller } from "../mods/herdr-tmux/poll.js";
import { attachArgv, openArgs } from "../mods/herdr-tmux/tmux.js";

const SOCKET = "/tmp/tmux-1000/default";
const BINARY = "/usr/bin/tmux";
const acme = { id: "$1", server: "900", socket: SOCKET, name: "acme-web" };
const billing = { id: "$2", server: "900", socket: SOCKET, name: "billing-api" };
const sessionLine = (s) => `session\t${s.id}\t${s.server}\t${s.socket}\t${s.name}`;

// A Herdr and a tmux made up for one test. `order` records Herdr commands and tmux calls in
// the order they happen; `reply` answers tmux calls other than the poll.
function world({
  sessions = [acme, billing],
  clients = [],
  terminals = [],
  panes = [],
  spaces = [],
  focus = null,
  host = null,
  reply,
} = {}) {
  const order = [];
  const runs = [];
  const tmuxCalls = [];
  const exec = async (command, args) => {
    if (command === "/bin/sh") return { code: 0, stdout: BINARY, stderr: "" };
    if (args.includes("list-sessions")) {
      order.push("poll");
      return { code: 0, stdout: sessions.map(sessionLine).join("\n"), stderr: "" };
    }
    order.push("tmux");
    tmuxCalls.push(args);
    return reply ? reply(args) : { code: 0, stdout: "", stderr: "" };
  };
  const poller = new Poller(exec);
  poller.binary = BINARY;
  poller.sessions = sessions;
  poller.clients = clients;
  const io = {
    poller,
    run: (name, args) => {
      order.push(name);
      runs.push([name, args]);
    },
    terminals: () => terminals,
    panes: () => panes,
    focused: () => focus,
    spaces: () => spaces,
    home: () => "/home/someone",
    lastAddress: null,
    host,
  };
  return { io, order, runs, tmuxCalls };
}

test("a known session opens in the client already in a Herdr pane, focusing the pane before tmux answers", async () => {
  const w = world({
    clients: [{ pid: 10, session: "$1", name: "/dev/ttys004" }],
    terminals: [{ address: "t1", pid: 10 }],
    panes: [{ pane: "p1", terminal: "t1", tab: "mux" }],
    spaces: [{ id: "work", name: "Work", active: true, tabs: [{ id: "mux" }] }],
    focus: { space: "work", terminal: "t1" },
  });
  const target = { window: "@3", pane: "%7" };
  const done = await openSession({ session: { id: "$2", server: "900" }, target }, w.io);
  assert.deepEqual(w.order, ["pane.focus", "tmux", "poll"]);
  assert.deepEqual(w.tmuxCalls, [openArgs(billing, target, { pid: 10, name: "/dev/ttys004", session: "$1" })]);
  assert.deepEqual(done, { client: "t1", host: "work" });
});

test("with no client left, a session opens in a new tab of the space that hosted tmux", async () => {
  const w = world({ spaces: [{ id: "work", name: "Work", active: true, tabs: [{ id: "shell" }] }], host: "work" });
  await openSession({ session: acme }, w.io);
  assert.deepEqual(w.runs, [
    ["tab.new", { name: "tmux", folder: "/home/someone", argv: attachArgv(BINARY, acme), space: "work", focus: true }],
  ]);
});

test("with no host space, a session opens in a new space, and a pane is picked before attaching", async () => {
  const w = world({ spaces: [{ id: "other", name: "Other", active: true, tabs: [] }] });
  await openSession({ session: billing, target: { window: "@3", pane: "%7" } }, w.io);
  assert.deepEqual(w.order, ["tmux", "space.new", "poll"]);
  assert.deepEqual(w.tmuxCalls[0].slice(2, 5), ["select-window", "-t", "$2:@3"]);
  assert.deepEqual(w.runs, [
    [
      "space.new",
      { name: "tmux", folder: "/home/someone", argv: attachArgv(BINARY, billing), tab: "tmux", machine: "" },
    ],
  ]);
});

test("a session that ended since the last poll is looked for again, then reported", async () => {
  const w = world({ sessions: [acme] });
  await assert.rejects(openSession({ session: { id: "$9", server: "900" } }, w.io), /has ended/);
  assert.deepEqual(w.order, ["poll"]);
});

test("a new session starts in the focused terminal's folder, then attaches", async () => {
  const created = { id: "$3", server: "900", socket: SOCKET, name: "acme-web-2" };
  const w = world({
    spaces: [{ id: "work", name: "Work", active: true, folder: "/home/someone", tabs: [] }],
    focus: { space: "work", terminal: "t1", cwd: "/home/someone/code/acme-web" },
    reply: (args) => ({ code: 0, stdout: args.includes("new-session") ? sessionLine(created) : "", stderr: "" }),
  });
  await openSession({}, w.io);
  const args = w.tmuxCalls[0];
  assert.equal(args[args.indexOf("-c") + 1], "/home/someone/code/acme-web");
  assert.equal(args[args.indexOf("-s") + 1], "acme-web-2");
  assert.deepEqual(w.runs[0][1].argv, attachArgv(BINARY, created));
});

test("a new session from a space on another machine starts in this computer's home folder", async () => {
  const created = { id: "$3", server: "900", socket: SOCKET, name: "someone" };
  const w = world({
    spaces: [{ id: "vps/s", name: "Far", machine: "vps", active: true, folder: "/srv/app", tabs: [] }],
    focus: { space: "vps/s", terminal: "vps/t1", cwd: "/srv/app" },
    reply: () => ({ code: 0, stdout: sessionLine(created), stderr: "" }),
  });
  await openSession({}, w.io);
  const args = w.tmuxCalls[0];
  assert.equal(args[args.indexOf("-c") + 1], "/home/someone");
});

test("tmux refusing to switch is reported, not swallowed", async () => {
  const w = world({
    clients: [{ pid: 10, session: "$1", name: "/dev/ttys004" }],
    terminals: [{ address: "t1", pid: 10 }],
    panes: [{ pane: "p1", terminal: "t1", tab: "mux" }],
    spaces: [{ id: "work", name: "Work", active: true, tabs: [{ id: "mux" }] }],
    reply: () => ({ code: 1, stdout: "", stderr: "can't find pane: %7" }),
  });
  await assert.rejects(
    openSession({ session: billing, target: { window: "@3", pane: "%7" } }, w.io),
    /can't find pane/,
  );
});

test("after a tab starts attaching, the next open waits for its client, so it never opens a second tab", async () => {
  const w = world({ spaces: [{ id: "other", name: "Other", active: true, tabs: [] }] });
  const done = await openSession({ session: acme }, w.io);
  assert.equal(done.client, null);
  const until = 1000 + ATTACH_WAIT_MS;
  assert.equal(waitForAttach(until, 0, 1000), true);
  assert.equal(waitForAttach(until, 1, 1000), false);
  assert.equal(waitForAttach(until, 0, until), false);
});
