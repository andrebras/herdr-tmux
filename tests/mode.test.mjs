import { test } from "node:test";
import assert from "node:assert/strict";
import { mode } from "../mods/herdr-tmux/mode.js";

test("a copy with no props, or a layout's props, is the block", () => {
  assert.equal(mode(null), "block");
  assert.equal(mode(undefined), "block");
  assert.equal(mode({}), "block");
  assert.equal(mode("acme-web"), "block");
});

test("a copy opened as an overlay is the popup", () => {
  assert.equal(mode({ overlay: "mod-herdr-tmux" }), "popup");
});

test("a copy with an agent's details is its dialog, overlay or not", () => {
  const agentDetails = { name: "Codex", location: "This computer", pid: 42, tty: "ttys004" };
  assert.equal(mode({ agentDetails, overlay: "o7" }), "details");
  assert.equal(mode({ agentDetails }), "details");
});
