import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_ICON,
  clean,
  detectedRows,
  followFocus,
  groups,
  liveTitle,
  programFor,
  sessionsNote,
} from "../mods/herdr-tmux/rows.js";

const claude = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false };
const catalog = new Map([["claude", claude]]);
const program = (key) => programFor(catalog, key);
const pane = (over = {}) => ({
  server: "900",
  session: "$1",
  window: "@2",
  pane: "%4",
  label: "acme-web",
  titles: [],
  position: "1.0",
  ...over,
});

test("names and icons come from Herdr's program table, else a plain agent", () => {
  assert.equal(program("claude"), claude);
  assert.deepEqual(program("aider"), { key: "aider", name: "aider", icon: AGENT_ICON, tint: true });
});

test("a pane title shows when it says something, with the agent's status glyph gone", () => {
  assert.equal(liveTitle("✻ Fix checkout totals", claude), "Fix checkout totals");
  assert.equal(liveTitle("Claude Code", claude), null);
  assert.equal(liveTitle("~/code/acme-web", claude), null);
  assert.equal(liveTitle("someone@host", claude), null);
  assert.equal(clean("[web] login"), "[web] login");
  assert.equal(clean("⠋ - Thinking"), "Thinking");
});

test("rows say where each agent is, grouped by session, Herdr space or this computer", () => {
  const found = [
    {
      pid: 1,
      name: "claude",
      tmux: pane({ titles: ["✻ Fix checkout totals"] }),
      pane: undefined,
      terminal: undefined,
      tty: "s001",
    },
    {
      pid: 2,
      name: "codex",
      tmux: pane({ session: "$2", label: "billing-api", position: "0.1" }),
      pane: undefined,
      terminal: undefined,
      tty: "s002",
    },
    { pid: 3, name: "claude", tmux: undefined, pane: "p7", terminal: "t7", tty: "s003" },
    { pid: 4, name: "claude", tmux: undefined, pane: undefined, terminal: undefined, tty: "s004" },
  ];
  const contexts = new Map([["p7", { space: "s1", name: "Work" }]]);
  const rows = detectedRows(found, program, contexts, 2);
  assert.deepEqual(
    rows.map((r) => [r.key, r.kind, r.title, r.detail, r.groupName, r.focused]),
    [
      ["detected-agent-1", "tmux", "Fix checkout totals", "1.0", "acme-web", false],
      ["detected-agent-2", "tmux", "codex", "0.1", "billing-api", true],
      ["detected-agent-3", "pane", "Claude Code", null, "Work", false],
      ["detected-agent-4", "external", "Claude Code", "s004", "This computer", false],
    ],
  );
  assert.deepEqual(
    groups(rows).map((g) => [g.name, g.rows.length]),
    [
      ["acme-web", 1],
      ["billing-api", 1],
      ["Work", 1],
      ["This computer", 1],
    ],
  );
});

test("a clicked row is selected at once and stays so until focus follows or the hold runs out", () => {
  const pending = { key: "detected-agent-20", until: 3000 };
  assert.deepEqual(followFocus(pending, "detected-agent-9", 1000), { pending, selected: "detected-agent-20" });
  assert.deepEqual(followFocus(pending, "detected-agent-20", 1000), { pending: null, selected: "detected-agent-20" });
  assert.deepEqual(followFocus(pending, undefined, 3000), { pending: null, selected: undefined });
  assert.deepEqual(followFocus(null, "detected-agent-9", 0), { pending: null, selected: "detected-agent-9" });
});

test("the sessions note says tmux is loading, not answering, or has no sessions", () => {
  const acme = { id: "$1", server: "900", socket: "/tmp/tmux-1000/default", name: "acme-web" };
  assert.equal(sessionsNote({ failing: false, lastOutput: null, sessions: [] }), "Looking for tmux…");
  assert.equal(sessionsNote({ failing: true, lastOutput: null, sessions: [] }), "tmux isn't answering. Trying again…");
  assert.equal(
    sessionsNote({ failing: false, lastOutput: "", sessions: [] }),
    "No tmux sessions. The terminal button above starts one.",
  );
  assert.equal(sessionsNote({ failing: false, lastOutput: "session", sessions: [acme] }), null);
});
