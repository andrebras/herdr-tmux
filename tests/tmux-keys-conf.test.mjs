import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULTS, parseConf, splitFlags, tokenize } from "../mods/tmux-keys/conf.js";

const fixture = (name) => readFileSync(new URL(`fixtures/tmux-keys/${name}`, import.meta.url), "utf8");

test("an empty file gives tmux's defaults", () => {
  assert.deepEqual(parseConf(""), { ...DEFAULTS, changes: [], plugins: [], skipped: [] });
  assert.equal(DEFAULTS.prefix, "C-b");
  assert.equal(DEFAULTS.repeatTime, 500);
});

test("splits commands at ; and new lines, and keeps \\; as an argument", () => {
  const cmds = tokenize("set -g a 1; set -g b 2\nbind r source-file x \\; display 'ok' # note\n");
  assert.deepEqual(
    cmds.map((c) => [c.line, c.args]),
    [
      [1, ["set", "-g", "a", "1"]],
      [1, ["set", "-g", "b", "2"]],
      [2, ["bind", "r", "source-file", "x", ";", "display", "ok"]],
    ],
  );
});

test("reads quotes, escapes, continuation lines and formats", () => {
  const [cmd] = tokenize(`bind x \\\n  run "say \\"hi\\" #{pane_id}" 'a "b"' #{session_name} c\\ d`);
  assert.deepEqual(cmd.args, ["bind", "x", "run", 'say "hi" #{pane_id}', 'a "b"', "#{session_name}", "c d"]);
});

test("reads { … } blocks as commands, nested too", () => {
  const [cmd] = tokenize('bind , command-prompt -I "#W" { rename-window "%%" ; refresh-client }');
  assert.deepEqual(cmd.args.slice(0, 4), ["bind", ",", "command-prompt", "-I"]);
  assert.deepEqual(cmd.args[5], {
    block: [
      { line: 1, args: ["rename-window", "%%"] },
      { line: 1, args: ["refresh-client"] },
    ],
  });
});

test("splits grouped flags and flags with values", () => {
  assert.deepEqual(splitFlags(["-gq", "-t", "x", "prefix", "C-a"], "t"), {
    flags: { g: true, q: true, t: "x" },
    rest: ["prefix", "C-a"],
  });
  assert.deepEqual(splitFlags(["-Tcopy-mode", "-r", "--", "-x"], "T"), {
    flags: { T: "copy-mode", r: true },
    rest: ["-x"],
  });
});

test("reads a typical hand-written config", () => {
  const conf = parseConf(fixture("vim-style.tmux.conf"));
  assert.equal(conf.prefix, "C-Space");
  assert.equal(conf.prefix2, null);
  assert.equal(conf.baseIndex, 1);
  assert.equal(conf.repeatTime, 1000);
  assert.equal(conf.modeKeys, "vi");
  assert.deepEqual(conf.plugins, ["tmux-plugins/tpm", "tmux-plugins/tmux-pain-control"]);
  const keys = conf.changes.map((c) => `${c.op} ${c.table} ${c.key}`);
  assert.deepEqual(keys.slice(0, 5), [
    "unbind prefix C-b",
    "bind prefix C-Space",
    'unbind prefix "',
    "unbind prefix %",
    "bind prefix |",
  ]);
  assert.ok(keys.includes("bind root M-Left"));
  assert.ok(keys.includes("bind copy-mode-vi v"));
  const h = conf.changes.find((c) => c.key === "h");
  assert.deepEqual(h, {
    op: "bind",
    line: 22,
    table: "prefix",
    key: "h",
    repeat: true,
    commands: [["select-pane", "-L"]],
  });
  const r = conf.changes.find((c) => c.key === "r");
  assert.equal(r?.op, "bind");
  assert.deepEqual(r?.op === "bind" && r.commands, [
    ["source-file", "~/.tmux.conf"],
    ["display-message", "Reloaded"],
  ]);
  assert.deepEqual(
    conf.skipped.map((s) => [s.line, s.reason]),
    [[37, "runs a program, which this mod doesn't"]],
  );
});

test("follows tmux's syntax corners and lists what it skipped", () => {
  const conf = parseConf(fixture("tricky.tmux.conf"));
  assert.equal(conf.prefix, "C-b", "the prefix inside if-shell is not applied");
  assert.equal(conf.prefix2, "C-a");
  assert.equal(conf.repeatTime, 750);
  const bound = Object.fromEntries(conf.changes.filter((c) => c.op === "bind").map((c) => [c.key, c.commands]));
  assert.deepEqual(bound.x, [["confirm-before", "-p", "kill-pane #P? (y/n)", "kill-pane"]]);
  assert.deepEqual(bound["#"], [["list-buffers"]]);
  assert.deepEqual(bound[";"], [["last-pane"]]);
  assert.deepEqual(bound.s, [["choose-tree", "-Zs"]]);
  assert.deepEqual(bound.T, [
    ["split-window", "-h"],
    ["select-layout", "even-horizontal"],
  ]);
  assert.equal(bound.P, undefined, "a %if block is skipped, not guessed");
  assert.deepEqual(conf.changes.at(-1), { op: "unbind", line: 19, table: "copy-mode", key: null });
  assert.deepEqual(
    conf.skipped.map((s) => s.line),
    [13, 14, 15, 16, 17, 18],
  );
  assert.match(conf.skipped[4].reason, /reads another file/);
  assert.match(conf.skipped[5].text, /NotAKey/);
});

test("set -u and None put the prefixes back", () => {
  const conf = parseConf("set -g prefix C-a\nset -g prefix2 C-q\nset -gu prefix\nset -g prefix2 None");
  assert.equal(conf.prefix, "C-b");
  assert.equal(conf.prefix2, null);
});

test("ignores options that don't change keys, and nonsense values", () => {
  const conf = parseConf("set -g status off\nset -g repeat-time soon\nset -g base-index -1");
  assert.equal(conf.repeatTime, 500);
  assert.equal(conf.baseIndex, 0);
  assert.deepEqual(conf.skipped, []);
});
