// What each detected agent's row says, and which row shows as selected. Knows nothing about
// Herdr, so node can test it.

/**
 * How Herdr's program table draws an agent (`knownAgents()`).
 * @typedef {{ key: string, name: string, icon: string | null, tint: boolean }} Program
 * @typedef {import("./discovery.js").Detected} Detected
 * One detected agent's row: `key` names it in the view; `kind` says what a click does
 * ("tmux": open its pane, "pane": focus its Herdr pane, "external": show its details).
 * @typedef {{ key: string, pid: number, kind: "tmux" | "pane" | "external", program: Program,
 *   title: string, detail: string | null, group: string, groupName: string, focused: boolean,
 *   agent: Detected }} Row
 */

/** The icon Herdr ships for an agent it has no picture of. */
export const AGENT_ICON = "icons/agent.svg";

/**
 * Drops what an agent puts before its title: a status glyph or spinner and the separator after
 * it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " mark. Stops at an opening
 * bracket or quote and at an emoji, so "[web] login" and "🔴 login" keep theirs. (The same rule
 * as Herdr's own agents list.)
 * @param {string | null | undefined} s
 */
export const clean = (s) =>
  (s ?? "")
    .replace(
      /^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u,
      "",
    )
    .trim();

/**
 * A pane title worth showing: not a path, an address, or the agent's own name.
 * @param {string} title
 * @param {Program} program
 * @returns {string | null}
 */
export function liveTitle(title, program) {
  const live = clean(title);
  const path = /^[~/]|^[A-Za-z]:\\/.test(title.replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== program.name && !path && !live.includes("@") && live.toLowerCase() !== program.key;
  return telling ? live : null;
}

/**
 * The view's key for an agent's row.
 * @param {number} pid
 */
export const agentKey = (pid) => `detected-agent-${pid}`;

/**
 * The program table's entry for an agent, or a plain one with Herdr's agent icon.
 * @param {Map<string, Program>} catalog
 * @param {string} key
 * @returns {Program}
 */
export function programFor(catalog, key) {
  return catalog.get(key) ?? { key, name: key, icon: AGENT_ICON, tint: true };
}

/**
 * The rows for the detected agents, grouped as they come: by tmux session, by the Herdr space
 * whose pane runs them, or "This computer" for other terminal apps.
 * @param {Detected[]} found
 * @param {(key: string) => Program} program
 * @param {Map<string, { name: string, space: string }>} contexts each Herdr pane's space
 * @param {number | undefined} selected the selected agent's pid
 * @returns {Row[]}
 */
export function detectedRows(found, program, contexts, selected) {
  return found.map((agent) => {
    const { tmux } = agent;
    const p = program(agent.name);
    const context = agent.pane ? contexts.get(agent.pane) : undefined;
    const title = tmux?.titles.map((t) => liveTitle(t, p)).find(Boolean) ?? null;
    /** @type {Row["kind"]} */
    const kind = tmux ? "tmux" : agent.pane ? "pane" : "external";
    return {
      key: agentKey(agent.pid),
      pid: agent.pid,
      kind,
      program: p,
      title: title || p.name,
      // tmux: its window and pane ("1.0"); another terminal app: its terminal device.
      detail: tmux ? tmux.position : context ? null : agent.tty,
      group: tmux ? `tmux-${tmux.server}-${tmux.session}` : (context?.space ?? "this-computer"),
      groupName: tmux?.label ?? context?.name ?? "This computer",
      focused: agent.pid === selected,
      agent,
    };
  });
}

/**
 * Rows in groups, in the order the groups first appear.
 * @param {Row[]} rows
 * @returns {{ id: string, name: string, rows: Row[] }[]}
 */
export function groups(rows) {
  /** @type {Map<string, { id: string, name: string, rows: Row[] }>} */
  const byId = new Map();
  for (const row of rows) {
    const group = byId.get(row.group) ?? { id: row.group, name: row.groupName, rows: [] };
    group.rows.push(row);
    byId.set(row.group, group);
  }
  return [...byId.values()];
}

/**
 * The note under the Sessions heading, or null when there are sessions to list. Before tmux's
 * first answer the list is still loading, and a server that fails to answer is not the same as
 * one with no sessions.
 * @param {{ failing: boolean, lastOutput: string | null, sessions: unknown[] }} tmux the Poller
 * @returns {string | null}
 */
export function sessionsNote({ failing, lastOutput, sessions }) {
  if (failing) return "tmux isn't answering. Trying again…";
  if (lastOutput === null) return "Looking for tmux…";
  return sessions.length ? null : "No tmux sessions. The terminal button above starts one.";
}

/** How long a clicked row stays selected while Herdr and tmux catch up. */
export const HOLD_MS = 3000;

/**
 * Focus reaches the list late after a click (tmux switches a moment later): the clicked row
 * shows as selected at once and stays so until focus confirms it or the hold runs out.
 * @param {{ key: string, until: number } | null} pending
 * @param {string | undefined} actual the row focus says is selected
 * @param {number} now
 * @returns {{ pending: { key: string, until: number } | null, selected: string | undefined }}
 */
export function followFocus(pending, actual, now) {
  const kept = pending && actual !== pending.key && now < pending.until ? pending : null;
  return { pending: kept, selected: kept?.key ?? actual };
}
