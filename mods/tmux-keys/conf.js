// Reads a `.tmux.conf`: the prefix, the options that change how keys behave, and every
// bind-key and unbind-key, in order. Knows nothing about Herdr, so node can test it.
//
// It follows tmux's own config syntax: `#` comments, a backslash at the end of a line to
// continue it, single quotes (literal), double quotes (with backslash escapes), `{ … }`
// blocks of commands, and `;` between commands (`\;` is a plain ";" argument, which is how
// bind-key takes several commands). It never runs anything: lines it can't follow without
// running tmux or a shell (`if-shell`, `run-shell`, `source-file`, `%if`) are listed in
// `skipped` with the reason, so the help can show them.

import { canonicalKey } from "./keys.js";

/**
 * One argument: a word, or a `{ … }` block holding commands.
 * @typedef {string | { block: Command[] }} Arg
 * A command and its arguments, with the line it starts on.
 * @typedef {{ line: number, args: Arg[] }} Command
 * A change to a key table, in the order the file makes it. `commands` is what the key runs.
 * @typedef {{ op: "bind", line: number, table: string, key: string, repeat: boolean, commands: Arg[][] }
 *   | { op: "unbind", line: number, table: string, key: string | null }} KeyChange
 * @typedef {{ line: number, text: string, reason: string }} Skipped
 * @typedef {{
 *   prefix: string, prefix2: string | null, repeatTime: number, baseIndex: number,
 *   modeKeys: "emacs" | "vi", changes: KeyChange[], plugins: string[], skipped: Skipped[]
 * }} Conf
 */

/** tmux's own values when the file doesn't set them. */
export const DEFAULTS = Object.freeze({
  prefix: "C-b",
  prefix2: null,
  repeatTime: 500,
  baseIndex: 0,
  modeKeys: /** @type {"emacs" | "vi"} */ ("emacs"),
});

/**
 * The file's commands, split as tmux splits them.
 * @param {string} text
 * @returns {Command[]}
 */
export function tokenize(text) {
  /** @type {{ commands: Command[], args: Arg[], line: number }[]} */
  const stack = [];
  /** @type {Command[]} */
  let commands = [];
  /** @type {Arg[]} */
  let args = [];
  let start = 1;
  let line = 1;
  /** @type {string | null} */
  let word = null;
  let literal = false; // the word was quoted or escaped, so ";", "{" and "}" are plain text

  const endWord = () => {
    if (word === null) return;
    if (!literal && word === ";") endCommand();
    else args.push(word);
    word = null;
    literal = false;
  };
  const endCommand = () => {
    if (args.length) commands.push({ line: start, args });
    args = [];
    start = line;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && text[i + 1] === "\n") {
      i++;
      line++;
    } else if (c === "\n") {
      endWord();
      line++;
      endCommand();
    } else if (c === " " || c === "\t" || c === "\r") {
      endWord();
    } else if (c === "#" && word === null && text[i + 1] !== "{") {
      // A comment; `#{…}` at the start of a word is a tmux format instead.
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (c === "\\") {
      word = (word ?? "") + (text[++i] ?? "");
      literal = true;
    } else if (c === "'" || c === '"') {
      word ??= "";
      literal = true;
      for (i++; i < text.length && text[i] !== c; i++) {
        if (text[i] === "\n") line++;
        if (c === '"' && text[i] === "\\" && i + 1 < text.length) i++;
        word += text[i];
      }
    } else if (c === ";" && word !== null && !literal) {
      endWord();
      endCommand();
    } else if (c === "{" && word === null) {
      stack.push({ commands, args, line: start });
      commands = [];
      args = [];
      start = line;
    } else if (c === "}" && word === null && stack.length) {
      endCommand();
      const inner = commands;
      const outer = /** @type {{ commands: Command[], args: Arg[], line: number }} */ (stack.pop());
      ({ commands, args } = outer);
      start = outer.line;
      args.push({ block: inner });
    } else {
      word = (word ?? "") + c;
    }
  }
  endWord();
  while (stack.length) {
    endCommand();
    const inner = commands;
    const outer = /** @type {{ commands: Command[], args: Arg[], line: number }} */ (stack.pop());
    ({ commands, args } = outer);
    args.push({ block: inner });
  }
  endCommand();
  return commands;
}

/**
 * Splits a command's leading flags from its other arguments. `withValue` names the flags that
 * take one (`-T prefix`). Flags may be grouped (`-gq`); `--` ends them.
 * @param {Arg[]} args the arguments after the command's name
 * @param {string} withValue
 * @returns {{ flags: Record<string, string | true>, rest: Arg[] }}
 */
export function splitFlags(args, withValue) {
  /** @type {Record<string, string | true>} */
  const flags = {};
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (typeof a !== "string" || !a.startsWith("-") || a === "-") break;
    if (a === "--") {
      i++;
      break;
    }
    for (let j = 1; j < a.length; j++) {
      const f = a[j];
      if (withValue.includes(f)) {
        const value = a.slice(j + 1) || args[++i];
        flags[f] = typeof value === "string" ? value : "";
        break;
      }
      flags[f] = true;
    }
  }
  return { flags, rest: args.slice(i) };
}

/**
 * What a bound key runs: a `{ … }` block's commands, or the arguments split at each `;`.
 * @param {Arg[]} rest
 * @returns {Arg[][]}
 */
function boundCommands(rest) {
  const only = rest[0];
  if (rest.length === 1 && typeof only === "object") return only.block.map((c) => c.args);
  /** @type {Arg[][]} */
  const out = [[]];
  for (const a of rest) {
    if (a === ";") out.push([]);
    else out[out.length - 1].push(a);
  }
  return out.filter((c) => c.length);
}

/** @param {Arg[]} args */
function show(args) {
  return args.map((a) => (typeof a === "string" ? a : "{ … }")).join(" ");
}

const SET = new Set(["set", "set-option", "setw", "set-window-option"]);
const BIND = new Set(["bind", "bind-key"]);
const UNBIND = new Set(["unbind", "unbind-key"]);
/** @type {Record<string, string>} */
const SKIP = {
  "if-shell": "runs a shell test, which this mod doesn't",
  if: "runs a shell test, which this mod doesn't",
  "run-shell": "runs a program, which this mod doesn't",
  run: "runs a program, which this mod doesn't",
  "source-file": "reads another file, which this mod doesn't",
  source: "reads another file, which this mod doesn't",
};

/**
 * Reads a `.tmux.conf`. An empty text gives tmux's defaults.
 * @param {string} text
 * @returns {Conf}
 */
export function parseConf(text) {
  /** @type {Conf} */
  const conf = { ...DEFAULTS, changes: [], plugins: [], skipped: [] };
  let depth = 0; // inside %if … %endif, which needs tmux to evaluate
  for (const { line, args } of tokenize(text)) {
    const [name, ...rest] = args;
    if (typeof name !== "string") continue;
    if (name === "%if") depth++;
    if (depth) {
      conf.skipped.push({ line, text: show(args), reason: "%if needs tmux to decide, which this mod doesn't" });
      if (name === "%endif") depth--;
      continue;
    }
    if (SET.has(name)) setOption(conf, line, rest);
    else if (BIND.has(name)) bind(conf, line, args, rest);
    else if (UNBIND.has(name)) unbind(conf, line, args, rest);
    else if (name in SKIP) conf.skipped.push({ line, text: show(args), reason: SKIP[name] });
  }
  return conf;
}

/** @param {Conf} conf @param {number} line @param {Arg[]} rest */
function setOption(conf, line, rest) {
  const { flags, rest: words } = splitFlags(rest, "t");
  const [option, value] = words;
  if (typeof option !== "string") return;
  const unset = flags.u === true;
  const text = typeof value === "string" ? value : "";
  if (option === "@plugin") {
    if (text && !unset) conf.plugins.push(text);
  } else if (option === "prefix" || option === "prefix2") {
    const key = unset ? (option === "prefix" ? DEFAULTS.prefix : null) : text === "None" ? null : canonicalKey(text);
    if (key === null && !unset && text !== "None") {
      conf.skipped.push({ line, text: `set ${option} ${text}`, reason: "isn't a key tmux knows" });
    } else if (option === "prefix") conf.prefix = key ?? DEFAULTS.prefix;
    else conf.prefix2 = key;
  } else if (option === "repeat-time" || option === "base-index") {
    const n = unset ? null : Number(text);
    const field = option === "repeat-time" ? "repeatTime" : "baseIndex";
    if (n === null) conf[field] = DEFAULTS[field];
    else if (Number.isInteger(n) && n >= 0) conf[field] = n;
  } else if (option === "mode-keys") {
    conf.modeKeys = !unset && text === "vi" ? "vi" : "emacs";
  }
}

/** @param {Conf} conf @param {number} line @param {Arg[]} args @param {Arg[]} rest */
function bind(conf, line, args, rest) {
  const { flags, rest: words } = splitFlags(rest, "TN");
  const [rawKey, ...command] = words;
  const key = typeof rawKey === "string" ? canonicalKey(rawKey) : null;
  if (key === null) {
    conf.skipped.push({ line, text: show(args), reason: "isn't a key tmux knows" });
    return;
  }
  const table = flags.n === true ? "root" : typeof flags.T === "string" ? flags.T : "prefix";
  conf.changes.push({ op: "bind", line, table, key, repeat: flags.r === true, commands: boundCommands(command) });
}

/** @param {Conf} conf @param {number} line @param {Arg[]} args @param {Arg[]} rest */
function unbind(conf, line, args, rest) {
  const { flags, rest: words } = splitFlags(rest, "T");
  const table = flags.n === true ? "root" : typeof flags.T === "string" ? flags.T : "prefix";
  if (flags.a === true) {
    conf.changes.push({ op: "unbind", line, table, key: null });
    return;
  }
  const key = typeof words[0] === "string" ? canonicalKey(words[0]) : null;
  if (key === null) conf.skipped.push({ line, text: show(args), reason: "isn't a key tmux knows" });
  else conf.changes.push({ op: "unbind", line, table, key });
}
