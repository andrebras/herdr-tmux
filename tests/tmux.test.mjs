import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INSPECT_ARGS,
  attachArgv,
  findClients,
  newSessionArgs,
  openArgs,
  parseSnapshot,
  pickClient,
  resolveHost,
  selectPaneArgs,
  selectedSession,
} from "../mods/herdr-tmux/tmux.js";

const SOCKET = "/tmp/tmux-1000/default";

test("reads sessions and clients from tmux's answer and skips other lines", () => {
  const out = [
    `session\t$1\t900\t${SOCKET}\tacme-web`,
    `session\t$2\t900\t${SOCKET}\tname\twith a tab`,
    "session\tbad\t900\t/s\tx",
    "client\t55\t$1\t/dev/ttys004",
    "client\t56\t900\t$1\t%4\t@3",
    "900\t$1\t@3\t%4\t61\t0\tbuild-box.example\tbuild-box\tacme-web",
  ].join("\n");
  assert.deepEqual(parseSnapshot(out), {
    sessions: [
      { id: "$1", server: "900", socket: SOCKET, name: "acme-web" },
      { id: "$2", server: "900", socket: SOCKET, name: "namewith a tab" },
    ],
    clients: [{ pid: 55, session: "$1", name: "/dev/ttys004" }],
  });
  assert.deepEqual(INSPECT_ARGS.slice(0, 4), ["-u", "-L", "default", "list-sessions"]);
});

test("control characters in session names are dropped", () => {
  const { sessions } = parseSnapshot(`session\t$3\t900\t${SOCKET}\tacme\x1b[2J\x07-web\x7f`);
  assert.equal(sessions[0]?.name, "acme[2J-web");
});

test("finds tmux clients in Herdr panes on this computer only", () => {
  const clients = [
    { pid: 10, session: "$1", name: "/dev/ttys001" },
    { pid: 20, session: "$2", name: "/dev/ttys002" },
  ];
  const terminals = [
    { address: "t1", pid: 9, foreground: { pid: 10 } },
    {
      address: "t2",
      pid: 20,
      argv: attachArgv("/usr/bin/tmux", { id: "$2", server: "900", socket: SOCKET, name: "x" }),
    },
    { address: "vps/t3", pid: 10 },
  ];
  const panes = [
    { pane: "p1", terminal: "t1", tab: "a" },
    { pane: "p2", terminal: "t2", tab: "b" },
    { pane: "p3", terminal: "vps/t3", tab: "c" },
    { pane: "p4", terminal: null, tab: "d" },
  ];
  assert.deepEqual(findClients(clients, terminals, panes), [
    { ...clients[0], pane: "p1", address: "t1", tab: "a", dedicated: false },
    { ...clients[1], pane: "p2", address: "t2", tab: "b", dedicated: true },
  ]);
});

test("picks the client in focus, then one in the shown space, the last one used, or this mod's", () => {
  const c = (address, tab, dedicated = false) => ({
    pid: 1,
    session: "$1",
    name: "x",
    pane: "p",
    address,
    tab,
    dedicated,
  });
  const clients = [c("t1", "other"), c("t2", "mine"), c("t3", "mine"), c("t4", "far", true)];
  const spaces = [
    { id: "s1", active: true, tabs: [{ id: "mine" }] },
    { id: "s2", tabs: [{ id: "other" }] },
  ];
  assert.equal(pickClient(clients, { space: "s1", terminal: "t1" }, spaces, null)?.address, "t1");
  assert.equal(pickClient(clients, { space: "s1", terminal: "x" }, spaces, "t3")?.address, "t3");
  assert.equal(pickClient(clients, { space: "s1", terminal: "x" }, spaces, null)?.address, "t2");
  assert.equal(pickClient(clients, { space: "s9" }, spaces, "t1")?.address, "t1");
  assert.equal(pickClient(clients, { space: "s9" }, spaces, null)?.address, "t4");
  assert.equal(pickClient([], null, spaces, null), undefined);
});

test("the space holding the client hosts tmux, and stays the host after its tmux tab closes", () => {
  const work = { id: "work", name: "Work", tabs: [{ id: "mux" }, { id: "shell" }] };
  const other = { id: "other", name: "Other", tabs: [] };
  const remote = { id: "vps/x", machine: "vps", tabs: [{ id: "far" }] };
  const client = { pid: 1, session: "$1", name: "x", pane: "p", address: "t1", tab: "mux", dedicated: false };
  assert.equal(resolveHost([work, other], client, "other")?.id, "work");
  assert.equal(resolveHost([work, other], undefined, "work")?.id, "work");
  assert.equal(resolveHost([other], undefined, "work"), undefined);
  assert.equal(resolveHost([remote], { ...client, tab: "far" }, null), undefined);
});

test("a space someone named tmux does not become the host", () => {
  assert.equal(resolveHost([{ id: "s1", name: "tmux", tabs: [{ id: "shell" }] }], undefined, null), undefined);
});

test("the selected session is the one the client in focus shows", () => {
  const clients = [{ pid: 1, session: "$2", name: "x", pane: "p", address: "t1", tab: "a", dedicated: false }];
  assert.equal(selectedSession(clients, { terminal: "t1" }), "$2");
  assert.equal(selectedSession(clients, { terminal: "t9", shown: "t1" }), "$2");
  assert.equal(selectedSession(clients, { terminal: "t9" }), undefined);
  assert.equal(selectedSession(clients, null), undefined);
});

test("opening a pane is one tmux call that selects the pane and switches the client", () => {
  const session = { id: "$2", server: "900", socket: SOCKET, name: "billing-api" };
  const client = { pid: 1, name: "/dev/ttys004", session: "$1" };
  assert.deepEqual(openArgs(session, { window: "@3", pane: "%7" }, client), [
    "-S",
    SOCKET,
    "select-window",
    "-t",
    "$2:@3",
    ";",
    "select-pane",
    "-t",
    "$2:@3.%7",
    ";",
    "switch-client",
    "-E",
    "-c",
    "/dev/ttys004",
    "-t",
    "$2",
  ]);
  assert.equal(openArgs(session, null, { ...client, session: "$2" }), null);
  assert.deepEqual(selectPaneArgs(session, { window: "@3", pane: "%7" }), [
    "-S",
    SOCKET,
    "select-window",
    "-t",
    "$2:@3",
    ";",
    "select-pane",
    "-t",
    "$2:@3.%7",
  ]);
});

test("the attaching tab unsets TMUX and attaches by socket and session id", () => {
  const argv = attachArgv("/usr/bin/tmux", { id: "$4", server: "900", socket: SOCKET, name: "notes" });
  assert.deepEqual(argv, [
    "/bin/sh",
    "-c",
    'unset TMUX; exec "$@"',
    "herdr-tmux-client",
    "/usr/bin/tmux",
    "-S",
    SOCKET,
    "attach-session",
    "-E",
    "-t",
    "$4",
  ]);
});

test("a new session's folder is passed to tmux literally, never as a format", () => {
  const args = newSessionArgs("/work/#(touch pwned)/#Sprint", []);
  assert.equal(args[args.indexOf("-c") + 1], "/work/##(touch pwned)/##Sprint");
});

test("a new session is named after its folder, with a number when the name is taken", () => {
  const name = (folder, taken = []) => {
    const args = newSessionArgs(
      folder,
      taken.map((n) => ({ name: n })),
    );
    return args[args.indexOf("-s") + 1];
  };
  assert.equal(name("/home/me/code/acme-web"), "acme-web");
  assert.equal(name("/home/me/code/acme-web", ["acme-web", "acme-web-2"]), "acme-web-3");
  assert.equal(name("/home/me/my app.v2"), "my-app-v2");
  assert.equal(name("/"), "shell");
});
