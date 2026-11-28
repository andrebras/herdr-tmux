import { test } from "node:test";
import assert from "node:assert/strict";
import { macTerminalDevice, revealTerminalArgs } from "../mods/herdr-tmux/external.js";

test("bringing a Mac terminal tab forward takes only a checked terminal device", () => {
  assert.equal(macTerminalDevice("s003"), "/dev/ttys003");
  assert.equal(macTerminalDevice("/dev/ttys003"), "/dev/ttys003");
  assert.equal(macTerminalDevice("pts/0"), null);
  assert.equal(revealTerminalArgs("terminal", "??"), null);
  assert.equal(revealTerminalArgs("terminal", "s003; whoami"), null);
  assert.equal(revealTerminalArgs("toString", "s003"), null);
  const args = revealTerminalArgs("iterm", "s003");
  assert.equal(args?.at(-1), "/dev/ttys003");
  assert.ok(!args?.[1].includes("ttys003"));
});
