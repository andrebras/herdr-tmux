import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NARROW_PX,
  STRIP_PX,
  WIDE_PX,
  isStrip,
  keptWidth,
  ownBlock,
  panelBlock,
  toggleStrip,
} from "../mods/herdr-tmux/strip.js";

const MOD = "herdr-tmux";
const block = (id, px, content = { mod: MOD }) => ({ id, type: "block", size: px ? { px } : undefined, content });
const row = (...children) => ({ id: "root", type: "row", children });
const column = (id, ...children) => ({ id, type: "column", children });
const terminals = { id: "main", type: "block", content: { tab: "active" } };

/** A storage like the shared one, in memory. */
function memory(values = {}) {
  const map = new Map(Object.entries(values));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), map };
}

test("finds the mod's block in a row, under any id", () => {
  assert.deepEqual(ownBlock(row(terminals, block("tmux", 280)), MOD), { id: "tmux", width: 280 });
  assert.deepEqual(ownBlock(row(column("work", terminals), block("b3", 320)), MOD), { id: "b3", width: 320 });
});

test("a block sized by weight has no width", () => {
  const weighted = { ...block("tmux"), size: { weight: 1 } };
  assert.deepEqual(ownBlock(row(terminals, weighted), MOD), { id: "tmux", width: undefined });
});

test("no block when the mod isn't docked, is docked twice, or sits in a column", () => {
  assert.equal(ownBlock(row(terminals), MOD), null);
  assert.equal(ownBlock(row(block("a", 280), block("b", 280)), MOD), null);
  assert.equal(ownBlock(row(column("sidebar-lists", block("tmux", 200))), MOD), null);
});

test("blocks of other mods, or of this mod with props, are not this copy's", () => {
  assert.equal(ownBlock(row(block("spaces", 268, { mod: "spaces" })), MOD), null);
  assert.equal(ownBlock(row(block("tmux", 280, { mod: MOD, props: { pinned: true } })), MOD), null);
});

test("no layout, or a broken one, finds nothing", () => {
  for (const layout of [null, undefined, "main", 7, {}, { type: "row", children: [null, "x"] }]) {
    assert.equal(ownBlock(layout, MOD), null);
  }
});

test("the strip shows below the narrow bound only", () => {
  assert.equal(isStrip(null), false);
  assert.equal(isStrip({ id: "tmux", width: undefined }), false);
  assert.equal(isStrip({ id: "tmux", width: STRIP_PX }), true);
  assert.equal(isStrip({ id: "tmux", width: NARROW_PX - 1 }), true);
  assert.equal(isStrip({ id: "tmux", width: NARROW_PX }), false);
});

test("collapsing keeps the width and resizes to the strip", () => {
  const storage = memory();
  const calls = [];
  toggleStrip({ id: "tmux", width: 340 }, storage, (...c) => calls.push(c));
  assert.deepEqual(calls, [["layout.resize", { id: "tmux", px: STRIP_PX }]]);
  assert.equal(storage.map.get("width"), "340");
});

test("expanding goes back to the kept width, else the default", () => {
  const calls = [];
  const run = (...c) => calls.push(c);
  toggleStrip({ id: "tmux", width: STRIP_PX }, memory({ width: "340" }), run);
  toggleStrip({ id: "b3", width: 60 }, memory(), run);
  assert.deepEqual(calls, [
    ["layout.resize", { id: "tmux", px: 340 }],
    ["layout.resize", { id: "b3", px: WIDE_PX }],
  ]);
});

test("a kept width that is missing, junk or itself narrow gives the default", () => {
  for (const width of [null, "", "wide", "-5", "100"]) {
    assert.equal(keptWidth(memory(width === null ? {} : { width })), WIDE_PX);
  }
  assert.equal(keptWidth(memory({ width: "420" })), 420);
});

test("collapsing a block with no px width keeps nothing", () => {
  const storage = memory({ width: "300" });
  toggleStrip({ id: "tmux", width: undefined }, storage, () => {});
  assert.equal(storage.map.get("width"), "300");
});

test("only the docked block folds: the popup and a details dialog never do", () => {
  const layout = row(terminals, block("tmux", 280));
  assert.deepEqual(panelBlock("block", layout, MOD), { id: "tmux", width: 280 });
  assert.equal(panelBlock("popup", layout, MOD), null);
  assert.equal(panelBlock("details", layout, MOD), null);
});
