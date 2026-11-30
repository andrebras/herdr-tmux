// A session's avatar on the strip: a coloured tile with its first letter, drawn and coloured as
// Herdr's `spaces` mod draws a space's avatar. Knows nothing about Herdr.

/** @typedef {import("./shared.js").Storage} Storage */

/** The colours an avatar takes, in the order a new one picks them (Herdr's spaces). */
export const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

// What a colour name looks like on an avatar: one strong colour per hue, light and dark alike
// (the same values as Herdr's spaces).
export const MARK = /** @type {Record<string, string>} */ ({
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a",
});

// Keeps a whole leading emoji (Herdr's spaces' rule).
const EMOJI =
  /^(?:[#*0-9]️?⃣|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=️)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))️?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:‍\p{Extended_Pictographic}️?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}‍])/u;

/**
 * The avatar's text: a leading emoji whole, else the first letter in upper case.
 * @param {string} name
 */
export function avatarText(name) {
  return EMOJI.exec(name)?.[0] ?? [...name][0]?.toUpperCase() ?? "?";
}

/**
 * Each session's colour, kept in `storage` under "colors" by session name so it stays put: a
 * new session takes the least used one, as a new space does in Herdr. Sessions that are gone
 * lose theirs. Writes only when something changed.
 * @param {Storage} storage
 * @param {string[]} names the listed sessions' names, in order
 * @returns {Record<string, string>}
 */
export function sessionColors(storage, names) {
  /** @type {Record<string, unknown>} */
  let stored = {};
  try {
    const value = JSON.parse(storage.getItem("colors") ?? "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) stored = value;
  } catch {
    // Starts over.
  }
  /** @type {Record<string, string>} */
  const kept = {};
  for (const name of names) {
    const color = stored[name];
    if (typeof color === "string" && PALETTE.includes(color)) kept[name] = color;
  }
  for (const name of names) {
    if (kept[name]) continue;
    const uses = (/** @type {string} */ c) => Object.values(kept).filter((v) => v === c).length;
    kept[name] = PALETTE.reduce((best, c) => (uses(c) < uses(best) ? c : best));
  }
  const text = JSON.stringify(kept);
  if (text !== JSON.stringify(stored)) storage.setItem("colors", text);
  return kept;
}

/**
 * The light circle behind a detected agent's icon on the strip, as the rail of this Herdr
 * build's `agents` mod tints it: its group's avatar colour at a third opacity (`55`). An agent
 * in tmux takes its session's colour; one in a Herdr pane its space's (Herdr's shared
 * `space.colors`); one in another terminal app has none (null).
 * @param {{ kind: string, group: string, groupName: string }} row
 * @param {Record<string, string>} sessions each listed session's colour, by name
 * @param {unknown} spaces Herdr's `space.colors`: a colour name or `#rrggbb` by space id
 * @returns {string | null}
 */
export function agentTint(row, sessions, spaces) {
  const colors = spaces && typeof spaces === "object" ? /** @type {Record<string, unknown>} */ (spaces) : {};
  const color = row.kind === "tmux" ? sessions[row.groupName] : row.kind === "pane" ? colors[row.group] : undefined;
  if (typeof color !== "string") return null;
  const hex = MARK[color] ?? color;
  return /^#[0-9a-f]{6}$/i.test(hex) ? `${hex}55` : null;
}
