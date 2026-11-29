import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLAIM_MS,
  PREFIX,
  claimCommand,
  foldedSections,
  sharedStorage,
  toggleFold,
} from "../mods/herdr-tmux/shared.js";

// Herdr's shared state, and one copy's localStorage.
function store(entries = {}) {
  const map = new Map(Object.entries(entries));
  return { map, get: (k) => map.get(k), set: (k, v) => map.set(k, v) };
}
function local(entries = {}) {
  const map = new Map(Object.entries(entries));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
}

test("a value already shared is read from there, whatever the copy's own storage holds", () => {
  const shared = store({ [PREFIX + "host"]: "space-2" });
  assert.equal(sharedStorage(shared, local({ host: "space-1" })).getItem("host"), "space-2");
});

test("a value only in the old localStorage is read once and copied to shared state", () => {
  const shared = store();
  const old = local({ host: "space-1" });
  assert.equal(sharedStorage(shared, old).getItem("host"), "space-1");
  assert.equal(shared.map.get(PREFIX + "host"), "space-1");
  old.map.set("host", "space-9");
  assert.equal(sharedStorage(shared, old).getItem("host"), "space-1");
});

test("a value missing everywhere is null, and nothing is written", () => {
  const shared = store();
  assert.equal(sharedStorage(shared, local()).getItem("host"), null);
  assert.equal(shared.map.size, 0);
});

test("a write goes to shared state, so the block and the popup see the same value", () => {
  const shared = store();
  const block = sharedStorage(shared, local());
  const popup = sharedStorage(shared, local());
  block.setItem("host", "space-3");
  assert.equal(popup.getItem("host"), "space-3");
});

test("a write of the same value sets nothing, so mods aren't redrawn for nothing", () => {
  const shared = store({ [PREFIX + "host"]: "space-3" });
  let sets = 0;
  const counting = { get: shared.get, set: (k, v) => (sets++, shared.set(k, v)) };
  sharedStorage(counting, local()).setItem("host", "space-3");
  assert.equal(sets, 0);
});

test("folding toggles a section, and a folded list that can't be read is none", () => {
  const storage = sharedStorage(store(), local({ folded: '["agents"]' }));
  assert.deepEqual([...foldedSections(storage)], ["agents"]);
  toggleFold(storage, "sessions");
  toggleFold(storage, "agents");
  assert.deepEqual([...foldedSections(storage)], ["sessions"]);
  assert.deepEqual([...foldedSections(sharedStorage(store(), local({ folded: "{oops" })))], []);
  assert.deepEqual([...foldedSections(sharedStorage(store(), local({ folded: '[1, "x"]' })))], ["x"]);
});

test("of two copies given the same command, only the first acts", () => {
  const shared = store();
  assert.equal(claimCommand(shared, "block", 5000), true);
  assert.equal(claimCommand(shared, "popup", 5000), false);
});

test("a copy acts on its own commands one after another", () => {
  const shared = store();
  assert.equal(claimCommand(shared, "block", 5000), true);
  assert.equal(claimCommand(shared, "block", 5100), true);
  assert.equal(claimCommand(shared, "popup", 5100), false);
});

test("once a claim is old, another copy acts", () => {
  const shared = store();
  claimCommand(shared, "block", 5000);
  assert.equal(claimCommand(shared, "popup", 5000 + CLAIM_MS), true);
});

test("a claim from the future, or one that isn't a claim, doesn't stop anyone", () => {
  assert.equal(claimCommand(store({ [PREFIX + "claim"]: { copy: "block", at: 9000 } }), "popup", 5000), true);
  assert.equal(claimCommand(store({ [PREFIX + "claim"]: "junk" }), "popup", 5000), true);
});
