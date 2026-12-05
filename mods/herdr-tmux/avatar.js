// A session's avatar on the strip: a coloured tile with its first letter, drawn and coloured as
// Herdr's `spaces` mod draws a space's avatar. Knows nothing about Herdr.

/** @typedef {import("./shared.js").Storage} Storage */

/** The colours an avatar takes, in the order a new one picks them (Herdr's spaces). */
export const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

// What a colour name looks like under a letter mark: one strong colour per hue, light and dark
// alike (the same values as Herdr's sidebar since 0.1.19).
export const MARK = /** @type {Record<string, string>} */ ({
  ansi6: "#1b8a7e",
  ansi3: "#c8653a",
  ansi4: "#3f74d9",
  ansi5: "#7461e0",
  ansi2: "#2f8f55",
  ansi1: "#c24f84",
});

// Keeps a whole leading emoji (Herdr's spaces' rule).
const EMOJI =
  /^(?:[#*0-9]️?⃣|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=️)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))️?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:‍\p{Extended_Pictographic}️?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}‍])/u;

/**
 * The avatar's text: a leading emoji whole, else the first letter in upper case.
 * @param {string} name
 */
export function avatarText(name) {
  return leadingEmoji(name) ?? [...name][0]?.toUpperCase() ?? "?";
}

/**
 * The name's leading emoji, whole, or null. Herdr's sidebar shows it in place of a colour dot.
 * @param {string} name
 */
export function leadingEmoji(name) {
  return EMOJI.exec(name)?.[0] ?? null;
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
 * The colour a session's mark is drawn in, as Herdr's sidebar colours a space's: with letter
 * marks the strong colour of its hue, so white letters read on it; with colour dots the theme's
 * own colour.
 * @param {string} color a palette colour name
 * @param {boolean} letters whether the layout shows letter marks
 * @param {Record<string, string>} theme the theme's colours by name
 */
export function markColor(color, letters, theme) {
  return (letters ? MARK[color] : theme[color]) ?? MARK[color] ?? MARK[PALETTE[0]];
}
