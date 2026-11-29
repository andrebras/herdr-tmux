import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectedAgents,
  focusedTmux,
  paneCommands,
  parseProcesses,
  parseTmuxClients,
  parseTmuxPanes,
  selectedDetectedAgent,
} from "../mods/herdr-tmux/discovery.js";

test("links detected processes to the focused tmux session and finds the selected pane", () => {
  const processes = parseProcesses(
    [
      "10 1 pts/0 /bin/zsh",
      "20 10 pts/0 node /opt/bin/codex",
      "21 20 pts/0 /opt/bin/codex",
      "30 1 s003 claude --resume",
      "31 1 ?? claude",
      "32 1 ?? bash -c echo claude",
    ].join("\n"),
  );
  const output = [
    "900\t$0\t@3\t%4\t10\t0\tbuild-box.example\tbuild-box\tacme-web\t1\t0\tReview",
    "900\t$2\t@3\t%4\t10\t0\tbuild-box.example\tbuild-box\tlinked\t2\t1\tReview",
    "900\t$2\t@8\t%9\t30\t1\tbuild-box.example\tbuild-box\tdead\t3\t0\tDead",
    "client\t55\t900\t$2\t%4\t@3",
  ].join("\n");
  const terminals = [
    { address: "t1", pid: 54, foreground: { pid: 55 } },
    { address: "t2", pid: 31, status: "idle" },
  ];
  const selected = focusedTmux(parseTmuxClients(output), terminals, "t1");
  assert.deepEqual(selected, { server: "900", session: "$2", pane: "%4", window: "@3" });
  assert.equal(focusedTmux(parseTmuxClients(output), terminals, "remote/t1"), null);
  const found = detectedAgents(processes, parseTmuxPanes(output), terminals, [], [{ address: "t2" }], selected);
  assert.deepEqual(
    found.map((a) => [a.pid, a.name, a.tmux?.label, a.tmux?.titles, a.tmux?.position, a.tty]),
    [
      [20, "codex", "linked", ["Review"], "2.1", "pts/0"],
      [30, "claude", undefined, undefined, undefined, "s003"],
    ],
  );
});

test("a client started by a shell in the focused terminal counts only when it is the only one", () => {
  const processes = parseProcesses(
    ["54 1 s001 /bin/zsh", "55 54 s001 tmux attach", "56 54 s001 tmux attach"].join("\n"),
  );
  const terminals = [{ address: "t1", pid: 54 }];
  const one = parseTmuxClients("client\t55\t900\t$1\t%6\t@2");
  assert.deepEqual(focusedTmux(one, terminals, "t1", processes), {
    server: "900",
    session: "$1",
    pane: "%6",
    window: "@2",
  });
  const two = parseTmuxClients("client\t55\t900\t$1\t%6\t@2\nclient\t56\t900\t$0\t%4\t@1");
  assert.equal(focusedTmux(two, terminals, "t1", processes), null);
});

test("agent selection prefers the active pane, then an unambiguous window or session", () => {
  const agent = (pid, session, window, pane) => ({ pid, tmux: { server: "900", session, window, pane } });
  const found = [
    agent(1, "$0", "@2", "%1"),
    agent(2, "$0", "@2", "%2"),
    agent(3, "$0", "@3", "%3"),
    agent(4, "$1", "@4", "%4"),
  ];
  const active = (session, window, pane) => ({ server: "900", session, window, pane });
  assert.equal(selectedDetectedAgent(found, active("$0", "@2", "%1"), null), 1);
  assert.equal(selectedDetectedAgent(found, active("$0", "@2", "%9"), null), undefined);
  assert.equal(selectedDetectedAgent(found, active("$0", "@3", null), null), 3);
  assert.equal(selectedDetectedAgent(found, active("$1", "@9", "%9"), null), 4);
  assert.equal(selectedDetectedAgent(found, active("$9", "@9", "%9"), null), undefined);
  const outside = [{ pid: 7, pane: "p1" }];
  assert.equal(selectedDetectedAgent(outside, null, "p1"), 7);
  assert.equal(selectedDetectedAgent(outside, null, null), undefined);
});

test("process names come from the command line, so spaces inside it don't shift the columns", () => {
  const processes = parseProcesses(
    [
      "40 1 s001 claude --model  opus",
      "41 1 s002 node  /opt/lib/codex.js  --full-auto",
      "42 1 s003 /Applications/My Tools/claude helper",
      "43 1 s004 /home/someone/.local/bin/claude",
      "44 1 s005 python3 -m aider",
    ].join("\n"),
  );
  assert.deepEqual(
    [...processes].map(([pid, p]) => [pid, p.name]),
    [
      [40, "claude"],
      [41, "codex"],
      [42, null],
      [43, "claude"],
      [44, "aider"],
    ],
  );
});

test("only the agent name is kept of a command line, never its arguments", () => {
  const processes = parseProcesses("40 1 s001 claude --api-key sk-secret -p 'private prompt'");
  assert.deepEqual(processes.get(40), { parent: 1, name: "claude", tty: "s001" });
  assert.ok(!JSON.stringify([...processes]).includes("secret"));
});

test("agents without a terminal are left out, and ones Herdr already lists are not repeated", () => {
  const ps = parseProcesses(["10 1 s010 claude", "11 1 s011 claude", "12 1 ?? codex"].join("\n"));
  const snapshot = [
    "900\t$1\t@2\t%4\t10\t0\tbuild-box.example\tbuild-box\tProject\t1\t0\t2.1.311\tReview queue\tclaude",
    "900\t$1\t@2\t%5\t11\t0\tbuild-box.example\tbuild-box\tProject\t1\t1\t2.1.311\tClaude Code\tclaude",
  ].join("\n");
  const terminal = [{ address: "t1", foreground: { pid: 10 }, status: "idle" }];
  const found = detectedAgents(ps, parseTmuxPanes(snapshot), terminal, [], [{ address: "t1" }]);
  assert.deepEqual(
    found.map((a) => a.pid),
    [11],
  );
  assert.deepEqual(found[0].tmux?.titles, []);
  assert.equal(found[0].tmux?.position, "1.1");
  assert.deepEqual(parseTmuxPanes(snapshot).get(10)?.[0].titles, ["Review queue"]);
});

test("an agent's helper processes of the same program count once", () => {
  const ps = parseProcesses(["10 1 s010 claude", "11 10 s010 claude", "12 10 s010 codex"].join("\n"));
  assert.deepEqual(
    detectedAgents(ps, new Map(), [], [], []).map((a) => [a.pid, a.name]),
    [
      [10, "claude"],
      [12, "codex"],
    ],
  );
});

test("an agent in a Herdr pane that doesn't report its status is listed with that pane", () => {
  const ps = parseProcesses(["50 1 s020 /bin/zsh", "51 50 s020 codex"].join("\n"));
  const found = detectedAgents(ps, new Map(), [{ address: "t5", pid: 50 }], [{ pane: "p5", terminal: "t5" }], []);
  assert.deepEqual(
    found.map((a) => [a.pid, a.pane, a.terminal]),
    [[51, "p5", "t5"]],
  );
});

test("control characters in tmux names and titles are dropped", () => {
  const panes = parseTmuxPanes(
    "900\t$1\t@2\t%4\t10\t0\tbuild-box.example\tbuild-box\tacme\x1b[31m\t1\t0\twin\x07\tFix\x1b totals\tclaude",
  );
  const [pane] = panes.get(10) ?? [];
  assert.equal(pane.label, "acme[31m");
  assert.deepEqual(pane.titles, ["Fix totals", "win"]);
});

test("pane programs change the signature, and client lines don't", () => {
  const panes = "900\t$0\t@1\t%4\t61\t0\tbuild-box.example\tbuild-box\tProject\t1\t0\tReview\t\tzsh";
  assert.equal(paneCommands(panes), "61:zsh");
  assert.equal(paneCommands(panes + "\nclient\t55\t900\t$0\t%4\t@1\nsession\t$0\t900\t/s\tx"), "61:zsh");
  assert.notEqual(paneCommands(panes.replace(/zsh$/, "claude")), paneCommands(panes));
});

test("a pane titled with the computer's name keeps no title, and a real title still shows", () => {
  const panes = parseTmuxPanes(
    [
      "900\t$1\t@2\t%4\t10\t0\tbuild-box.example\tbuild-box\tacme-web\t1\t0\tzsh\tbuild-box.example\tzsh",
      "900\t$1\t@2\t%5\t11\t0\tbuild-box.example\tbuild-box\tacme-web\t1\t1\tzsh\tBUILD-BOX\tclaude",
      "900\t$1\t@2\t%6\t12\t0\tbuild-box.example\tbuild-box\tacme-web\t1\t2\tzsh\tFix checkout totals\tclaude",
      "900\t$1\t@2\t%7\t13\t0\t\t\tacme-web\t1\t3\tzsh\tFix checkout totals\tclaude",
    ].join("\n"),
  );
  assert.deepEqual(panes.get(10)?.[0].titles, []);
  assert.deepEqual(panes.get(11)?.[0].titles, []);
  assert.deepEqual(panes.get(12)?.[0].titles, ["Fix checkout totals"]);
  assert.deepEqual(panes.get(13)?.[0].titles, ["Fix checkout totals"]);
});
