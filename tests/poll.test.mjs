import { test } from "node:test";
import assert from "node:assert/strict";
import { POLL_ARGS, PS_EVERY_MS, Poller, TMUX_RETRY_MS, polls, supported } from "../mods/herdr-tmux/poll.js";

const SOCKET = "/tmp/tmux-1000/default";
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const POLL_OUTPUT = [
  `session\t$0\t900\t${SOCKET}\tacme-web`,
  "client\t55\t$0\t/dev/ttys004",
  "900\t$0\t@1\t%4\t61\t0\tbuild-box.example\tbuild-box\tacme-web\t1\t0\tReview\t\tzsh",
  "client\t55\t900\t$0\t%4\t@1",
].join("\n");

// A fake exec: `reply(command, args)` answers each call, and every call is recorded.
function fake(reply) {
  const calls = [];
  const exec = async (command, args) => {
    calls.push(command === "/bin/sh" ? "probe" : command.endsWith("tmux") ? "tmux" : command);
    return reply(command, args);
  };
  return { poller: new Poller(exec), calls };
}

test("polls only on macOS and Linux, and only while the window is on screen", () => {
  assert.deepEqual(
    ["macos", "linux", "windows"].map((p) => supported(p)),
    [true, true, false],
  );
  assert.equal(polls({ platform: "macos", visible: true }), true);
  assert.equal(polls({ platform: "linux", visible: false }), false);
  assert.equal(polls({ platform: "windows", visible: true }), false);
  assert.equal(polls(null), false);
});

test("one tmux call answers sessions, clients and panes", async () => {
  assert.deepEqual(POLL_ARGS.slice(0, 4), ["-u", "-L", "default", "list-sessions"]);
  assert.equal(POLL_ARGS.filter((a) => a === "-L").length, 1);
  const { poller } = fake((command) => (command === "/bin/sh" ? ok("/usr/bin/tmux\n") : ok(POLL_OUTPUT)));
  await poller.poll([]);
  assert.equal(poller.binary, "/usr/bin/tmux");
  assert.deepEqual(
    poller.sessions.map((s) => s.name),
    ["acme-web"],
  );
  assert.deepEqual(poller.clients, [{ pid: 55, session: "$0", name: "/dev/ttys004" }]);
  assert.deepEqual([...poller.panes.keys()], [61]);
  assert.deepEqual([...poller.tmuxClients.keys()], [55]);
});

test("a missing tmux is looked for again only after a pause", async () => {
  let found = false;
  const { poller, calls } = fake((command) =>
    command === "/bin/sh" ? (found ? ok("/usr/bin/tmux") : { code: 1, stdout: "", stderr: "" }) : ok(),
  );
  await poller.refreshTmux({ now: 0 });
  assert.equal(poller.missing, true);
  await poller.refreshTmux({ now: 1000 });
  assert.deepEqual(calls, ["probe"]);
  found = true;
  await poller.refreshTmux({ now: TMUX_RETRY_MS });
  assert.deepEqual(calls, ["probe", "probe", "tmux"]);
  assert.equal(poller.missing, false);
});

test("a tmux that stops answering drops its sessions, keeps its last panes, and is asked again after a pause", async () => {
  let reply = () => ok(POLL_OUTPUT);
  const { poller, calls } = fake((command) => (command === "/bin/sh" ? ok("/usr/bin/tmux") : reply()));
  await poller.refreshTmux({ now: 0 });
  reply = () => ({ code: 1, stdout: "", stderr: "server not responding" });
  await poller.refreshTmux({ now: 1 });
  assert.deepEqual(poller.sessions, []);
  assert.deepEqual([...poller.panes.keys()], [61]);
  assert.equal(poller.tmuxClients.size, 1);
  calls.length = 0;
  await poller.refreshTmux({ now: 2 });
  assert.deepEqual(calls, []);
  reply = () => ({ code: 1, stdout: "", stderr: `no server running on ${SOCKET}` });
  await poller.refreshTmux({ now: 1 + TMUX_RETRY_MS });
  assert.equal(poller.panes.size, 0);
  assert.deepEqual(calls, ["tmux"]);
});

test("says when tmux fails to answer, and stops saying so once it answers again", async () => {
  let reply = () => ({ code: 1, stdout: "", stderr: "server not responding" });
  const { poller } = fake((command) => (command === "/bin/sh" ? ok("/usr/bin/tmux") : reply()));
  assert.equal(poller.failing, false);
  await poller.refreshTmux({ now: 0 });
  assert.equal(poller.failing, true);
  reply = () => ({ code: 1, stdout: "", stderr: `no server running on ${SOCKET}` });
  await poller.refreshTmux({ now: TMUX_RETRY_MS });
  assert.equal(poller.failing, false);
  reply = () => {
    throw new Error("timed out");
  };
  await poller.refreshTmux({ now: 2 * TMUX_RETRY_MS });
  assert.equal(poller.failing, true);
  reply = () => ok(POLL_OUTPUT);
  await poller.refreshTmux({ now: 3 * TMUX_RETRY_MS });
  assert.equal(poller.failing, false);
  reply = () => ({ code: 1, stdout: "", stderr: "lost server" });
  await assert.rejects(poller.refreshTmux({ strict: true }));
  assert.equal(poller.failing, true);
});

test("an action that needs a fresh answer gets the error", async () => {
  const { poller } = fake((command) =>
    command === "/bin/sh" ? ok("/usr/bin/tmux") : { code: 1, stdout: "", stderr: "lost server" },
  );
  await assert.rejects(poller.refreshTmux({ strict: true }), /lost server/);
  const none = fake(() => ({ code: 1, stdout: "", stderr: "" })).poller;
  await assert.rejects(none.refreshTmux({ strict: true }), /isn't installed/);
});

test("processes are read again only when a program changes, or after 30 seconds", async () => {
  let panes = "900\t$0\t@1\t%4\t61\t0\tbuild-box.example\tbuild-box\tProject\t1\t0\tReview\t\tzsh";
  const { poller, calls } = fake((command) =>
    command === "/bin/sh" ? ok("/usr/bin/tmux") : ok(command === "ps" ? "" : panes),
  );
  const poll = async (pids, now) => {
    calls.length = 0;
    await poller.poll(pids, now);
    return calls.filter((c) => c !== "probe");
  };
  assert.deepEqual(await poll([1], 0), ["tmux", "ps"]);
  assert.deepEqual(await poll([1], 1000), ["tmux"]);
  panes = panes.replace(/zsh$/, "claude");
  assert.deepEqual(await poll([1], 2000), ["tmux", "ps"]);
  assert.deepEqual(await poll([2], 3000), ["tmux", "ps"]);
  assert.deepEqual(await poll([2], 4000), ["tmux"]);
  assert.deepEqual(await poll([2], 3000 + PS_EVERY_MS), ["tmux", "ps"]);
});

test("a failed process read is tried again after a short pause, not 30 seconds", async () => {
  let code = 1;
  const { poller } = fake((command) =>
    command === "/bin/sh" ? ok("/usr/bin/tmux") : { code, stdout: "", stderr: "" },
  );
  await poller.refreshProcesses([], 0);
  assert.ok(poller.nextProcessScan < 10000);
  code = 0;
  await poller.refreshProcesses([], poller.nextProcessScan);
  assert.ok(poller.nextProcessScan >= PS_EVERY_MS);
});

test("ps that can't start leaves the last processes in place", async () => {
  let fail = false;
  const { poller } = fake((command) => {
    if (fail) throw new Error("spawn ps ENOENT");
    return command === "ps" ? ok("10 1 s001 claude") : ok("/usr/bin/tmux");
  });
  await poller.refreshProcesses([], 0);
  fail = true;
  await poller.refreshProcesses([], PS_EVERY_MS);
  assert.deepEqual([...poller.processes.keys()], [10]);
});
