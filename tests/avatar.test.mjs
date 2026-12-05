import { test } from "node:test";
import assert from "node:assert/strict";
import { MARK, PALETTE, avatarText, leadingEmoji, markColor, sessionColors } from "../mods/herdr-tmux/avatar.js";

function memory(values = {}) {
  const map = new Map(Object.entries(values));
  let writes = 0;
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      writes += 1;
      map.set(k, v);
    },
    map,
    writes: () => writes,
  };
}

test("an avatar is the first letter in upper case, or a whole leading emoji", () => {
  assert.equal(avatarText("acme-web"), "A");
  assert.equal(avatarText("élan"), "É");
  assert.equal(avatarText("🚀 launch"), "🚀");
  assert.equal(avatarText(""), "?");
});

test("every palette colour has a mark", () => {
  for (const c of PALETTE) assert.match(MARK[c], /^#[0-9a-f]{6}$/);
});

test("new sessions take the least used colours in order", () => {
  assert.deepEqual(sessionColors(memory(), ["acme-web", "billing-api", "notes"]), {
    "acme-web": "ansi6",
    "billing-api": "ansi3",
    notes: "ansi4",
  });
});

test("a session keeps its colour when others come and go", () => {
  const storage = memory();
  sessionColors(storage, ["acme-web", "billing-api", "notes"]);
  const colors = sessionColors(storage, ["notes", "docs"]);
  assert.equal(colors.notes, "ansi4");
  assert.equal(colors.docs, "ansi6");
  assert.deepEqual(JSON.parse(storage.map.get("colors")), colors);
});

test("writes only when something changed, and survives junk", () => {
  const storage = memory();
  sessionColors(storage, ["acme-web"]);
  sessionColors(storage, ["acme-web"]);
  assert.equal(storage.writes(), 1);
  for (const junk of ["{", "[1]", "null", '{"acme-web":"pink"}']) {
    assert.deepEqual(sessionColors(memory({ colors: junk }), ["acme-web"]), { "acme-web": "ansi6" });
  }
});

test("a leading emoji is found whole, and a name without one has none", () => {
  assert.equal(leadingEmoji("🚀 launch"), "🚀");
  assert.equal(leadingEmoji("acme-web"), null);
});

test("a mark takes the strong colour with letters, and the theme's colour with dots", () => {
  const theme = { ansi3: "#aabbcc" };
  assert.equal(markColor("ansi3", true, theme), MARK.ansi3);
  assert.equal(markColor("ansi3", false, theme), "#aabbcc");
  assert.equal(markColor("ansi4", false, theme), MARK.ansi4);
  assert.equal(markColor("plum", false, theme), MARK.ansi6);
});
