// Opening a tmux session, or a pane inside one, from the list; or starting a new session.
// Herdr's functions come in as `io`, so node can test the whole decision.
//
// A click reuses a tmux client already running in a Herdr pane: Herdr focuses that pane at
// once, then tmux switches the client to the session (and window and pane). With no client,
// a new tab in the host space attaches to the session, or a new space when there is no host.
// Nothing here closes or kills a session, a client or a process.

import {
  attachArgv,
  currentPathArgs,
  findClients,
  newSessionArgs,
  openArgs,
  parseSnapshot,
  pickClient,
  resolveHost,
  selectPaneArgs,
} from "./tmux.js";

/**
 * @typedef {import("./tmux.js").Session} Session
 * @typedef {import("./tmux.js").Target} Target
 * @typedef {import("./tmux.js").Terminal} Terminal
 * @typedef {import("./tmux.js").Pane} Pane
 * @typedef {import("./tmux.js").Space & { folder?: string }} Space
 * @typedef {{ space?: string | null, terminal?: string | null, shown?: string | null, cwd?: string | null } | null} Focus
 * What to open: a session (by server and id) and maybe a pane in it, or, with no session, a
 * new one in the current folder.
 * @typedef {{ session?: { id: string, server: string, socket?: string } | null, target?: Target | null }} Request
 * @typedef {{
 *   poller: import("./poll.js").Poller,
 *   run: (name: string, args?: Record<string, unknown>) => unknown,
 *   terminals: () => Terminal[], panes: () => Pane[], focused: () => Focus, spaces: () => Space[],
 *   home: () => string, lastAddress: string | null, host: string | null,
 * }} Io
 */

/** How long a tab that attaches to tmux has to show up as a client in Herdr. */
export const ATTACH_WAIT_MS = 5000;

/**
 * Whether the next open waits: a tab started attaching less than ATTACH_WAIT_MS ago and no
 * tmux client is in a Herdr pane yet. Going ahead would open a second tab, since there is no
 * client to reuse.
 * @param {number} attachingUntil
 * @param {number} clientsInHerdr
 * @param {number} now
 */
export function waitForAttach(attachingUntil, clientsInHerdr, now) {
  return now < attachingUntil && clientsInHerdr === 0;
}

/**
 * Opens the request. Resolves with the client it used (or null when a new one attaches) and
 * the host space; rejects with a message for the person.
 * @param {Request} request
 * @param {Io} io
 * @returns {Promise<{ client: string | null, host: string | null }>}
 */
export async function openSession(request, io) {
  const { poller } = io;
  const wanted = request.session ?? null;
  const target = request.target ?? null;
  const known = () =>
    wanted &&
    poller.sessions.find(
      (s) => s.id === wanted.id && s.server === wanted.server && (!wanted.socket || s.socket === wanted.socket),
    );
  // The last poll (at most a moment old) can open a known session; anything else looks again.
  if (!wanted || !known()) await poller.refreshTmux({ strict: true });
  const clients = findClients(poller.clients, io.terminals(), io.panes());
  const at = io.focused();
  const spaces = io.spaces();
  const client = pickClient(clients, at, spaces, io.lastAddress);
  const host = resolveHost(spaces, client, io.host);

  /** @type {Session | undefined} */
  let session;
  if (wanted) {
    session = known() || undefined;
    if (!session) throw new Error("That tmux session has ended.");
  } else {
    session = await create(io, at, spaces, client);
  }

  if (client) {
    // Focus first, so the pane shows at once; tmux catches up a moment later.
    io.run("pane.focus", { pane: client.pane });
    const args = openArgs(session, target, client);
    if (args) {
      const opened = await poller.tmux(args);
      if (opened.code !== 0) throw new Error(opened.stderr.trim() || "That tmux pane is no longer available.");
    }
  } else {
    if (target) {
      const picked = await poller.tmux(selectPaneArgs(session, target));
      if (picked.code !== 0) throw new Error(picked.stderr.trim() || "That tmux pane is no longer available.");
    }
    const start = { name: "tmux", folder: io.home(), argv: attachArgv(poller.binary ?? "tmux", session) };
    if (host) io.run("tab.new", { ...start, space: host.id, focus: true });
    else io.run("space.new", { ...start, tab: "tmux", machine: "" });
  }
  await poller.refreshTmux({ strict: true });
  return { client: client?.address ?? null, host: host?.id ?? io.host };
}

/**
 * Starts a session in the current folder: the focused tmux pane's folder when tmux is in
 * focus, else the focused terminal's, else the space's; the home folder for a space on
 * another machine, since tmux runs here.
 * @param {Io} io
 * @param {Focus} at
 * @param {Space[]} spaces
 * @param {import("./tmux.js").HerdrClient | undefined} client
 * @returns {Promise<Session>}
 */
async function create(io, at, spaces, client) {
  const { poller } = io;
  const current = spaces.find((s) => s.active);
  let folder = current?.machine ? io.home() : at?.cwd || current?.folder || io.home();
  const inFocus = client && client.address === (at?.shown ?? at?.terminal);
  const activeSession = inFocus ? poller.sessions.find((s) => s.id === client.session) : undefined;
  if (activeSession) {
    const path = await poller.tmux(currentPathArgs(activeSession));
    if (path.code === 0 && path.stdout.startsWith("/")) folder = path.stdout.replace(/\n$/, "");
  }
  const created = await poller.tmux(newSessionArgs(folder, poller.sessions), 4000);
  if (created.code !== 0) throw new Error(created.stderr.trim() || "Could not start a tmux session.");
  const [session] = parseSnapshot(created.stdout).sessions;
  if (!session) throw new Error("tmux did not return the new session.");
  return session;
}
