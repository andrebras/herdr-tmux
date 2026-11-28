// Key names in tmux's spelling (`C-Space`, `M-Left`, `%`) and in Herdr's (`ctrl-space`,
// `alt-left`), and the tmux key a key press in Herdr stands for. Knows nothing about Herdr's
// API, so node can test it.
//
// A canonical tmux key is the modifiers in the order C-, M-, S-, then the key's name as tmux
// prints it in `list-keys`: `C-b`, `M-Up`, `S-Right`, `BTab`, `%`. A shifted letter is its
// capital (`A`, not `S-a`), and Ctrl with a letter ignores case (`C-A` is `C-a`), as in tmux.

/** tmux's names for keys that aren't one character, in the spelling `list-keys` prints. */
/** @type {Record<string, string>} */
const NAMES = {
  space: "Space",
  enter: "Enter",
  escape: "Escape",
  tab: "Tab",
  btab: "BTab",
  bspace: "BSpace",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  home: "Home",
  end: "End",
  ppage: "PPage",
  pageup: "PPage",
  pgup: "PPage",
  npage: "NPage",
  pagedown: "NPage",
  pgdn: "NPage",
  ic: "IC",
  insert: "IC",
  dc: "DC",
  delete: "DC",
};

/** The same keys in Herdr's (GPUI's) spelling, by canonical tmux name. */
/** @type {Record<string, string>} */
const HERDR = {
  Space: "space",
  Enter: "enter",
  Escape: "escape",
  Tab: "tab",
  BTab: "shift-tab",
  BSpace: "backspace",
  Up: "up",
  Down: "down",
  Left: "left",
  Right: "right",
  Home: "home",
  End: "end",
  PPage: "pageup",
  NPage: "pagedown",
  IC: "insert",
  DC: "delete",
};

/** tmux's canonical name for a GPUI key name, the reverse of HERDR. */
const FROM_HERDR = Object.fromEntries(Object.entries(HERDR).map(([tmux, herdr]) => [herdr, tmux]));
FROM_HERDR.return = "Enter";

/**
 * A tmux key in its canonical spelling, or null when it isn't one tmux would accept.
 * `^a` is read as `C-a`, as tmux does.
 * @param {string} key
 * @returns {string | null}
 */
export function canonicalKey(key) {
  let rest = key;
  let ctrl = false;
  let meta = false;
  let shift = false;
  if (rest.length === 2 && rest[0] === "^") {
    ctrl = true;
    rest = rest[1];
  }
  for (;;) {
    const m = /^([CMS])-(.+)$/i.exec(rest);
    if (!m) break;
    const mod = m[1].toUpperCase();
    if (mod === "C") ctrl = true;
    else if (mod === "M") meta = true;
    else shift = true;
    rest = m[2];
  }
  let name;
  if (rest.length === 1) name = rest;
  else if (NAMES[rest.toLowerCase()]) name = NAMES[rest.toLowerCase()];
  else if (/^f([1-9]|1[0-2])$/i.test(rest)) name = rest.toUpperCase();
  else return null;
  if (name.length === 1 && /[a-z]/i.test(name)) {
    if (ctrl) name = name.toLowerCase();
    else if (shift) {
      name = name.toUpperCase();
      shift = false;
    }
  }
  if (name === "Tab" && shift) {
    name = "BTab";
    shift = false;
  }
  return `${ctrl ? "C-" : ""}${meta ? "M-" : ""}${shift ? "S-" : ""}${name}`;
}

/**
 * A canonical tmux key in keys.json's spelling, for binding the prefix: `C-Space` is
 * `ctrl-space`, `M-a` is `alt-a`, `A` is `shift-a`.
 * @param {string} key a canonical tmux key
 * @returns {string}
 */
export function herdrKeys(key) {
  const mods = [];
  let rest = key;
  for (;;) {
    const m = /^([CMS])-(.+)$/.exec(rest);
    if (!m) break;
    mods.push({ C: "ctrl", M: "alt", S: "shift" }[/** @type {"C" | "M" | "S"} */ (m[1])]);
    rest = m[2];
  }
  let name = HERDR[rest] ?? rest;
  if (name === "shift-tab") {
    mods.push("shift");
    name = "tab";
  } else if (/^F\d+$/.test(name)) name = name.toLowerCase();
  else if (/^[A-Z]$/.test(name)) {
    mods.push("shift");
    name = name.toLowerCase();
  }
  return [...new Set(mods), name].join("-");
}

/**
 * The canonical tmux key a key press stands for, or null for a press tmux has no name for
 * (Cmd, or the Function key alone). Uses the typed character for punctuation, so `%`, `"`
 * and `{` match whatever the keyboard layout needs to type them.
 * @param {{ key: string, key_char?: string, modifiers: { shift: boolean, control: boolean, alt: boolean, platform: boolean } }} event
 * @returns {string | null}
 */
export function eventKey(event) {
  const { key, key_char: typed, modifiers: m } = event;
  if (m.platform) return null;
  const named = FROM_HERDR[key] ?? (/^f([1-9]|1[0-2])$/.test(key) ? key.toUpperCase() : null);
  if (named) {
    const shift = m.shift && named !== "Tab";
    const name = named === "Tab" && m.shift ? "BTab" : named;
    return `${m.control ? "C-" : ""}${m.alt ? "M-" : ""}${shift ? "S-" : ""}${name}`;
  }
  if (m.control || m.alt) {
    if (key.length !== 1) return null;
    // Ctrl and Alt chords keep the key's own name, since Alt can type another character on a
    // Mac; but Shift with a symbol key is the symbol it types (`M-%`, not `M-S-5`).
    const symbol = m.shift && !/[a-z]/i.test(key) && typed?.length === 1 ? typed : null;
    const shift = m.shift && !symbol ? "S-" : "";
    return canonicalKey(`${m.control ? "C-" : ""}${m.alt ? "M-" : ""}${shift}${symbol ?? key}`);
  }
  const char = typed && typed.length === 1 ? typed : key.length === 1 ? (m.shift ? key.toUpperCase() : key) : null;
  return char === " " ? "Space" : char;
}
