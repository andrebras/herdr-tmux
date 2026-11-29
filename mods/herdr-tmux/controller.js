// The block's state between polls and clicks, and what it shows. Knows nothing about Herdr:
// Herdr's functions come in as `env`, and the view's tasks and redraws as `ui`, so node can
// test the whole queue.
//
// One thing at a time: a poll and an open never overlap. A click while a poll runs waits for
// it; a click while an open runs waits for that, and only the last waiting click runs. A new
// session while one is opening is ignored. What a poll found is kept, so drawing the block
// only reads it and changes nothing.

import { findClients, pickClient, resolveHost, selectedSession } from "./tmux.js";
import { detectedAgents, focusedTmux, selectedDetectedAgent } from "./discovery.js";
import { ATTACH_WAIT_MS, openSession, waitForAttach } from "./open.js";
import { agentKey, detectedRows, followFocus, programFor, HOLD_MS } from "./rows.js";

/**
 * @typedef {import("./open.js").Request} Request
 * @typedef {import("./rows.js").Program} Program
 * @typedef {import("./rows.js").Row} Row
 * @typedef {import("./discovery.js").Detected} Detected
 * @typedef {import("./tmux.js").Terminal & import("./discovery.js").Terminal} Terminal
 * @typedef {import("./tmux.js").Pane} Pane
 * @typedef {import("./open.js").Space & { name: string, tabs: { id: string }[] }} Space
 * @typedef {(NonNullable<import("./open.js").Focus> & { pane?: string | null }) | null} Focus
 * What the controller needs from the view: run a task (with its own `ui` once it resumes),
 * and redraw the block.
 * @typedef {{ spawn: (task: (ui: Ui) => Promise<void>) => void, notify: () => void }} Ui
 * Herdr's functions, and where to keep the host across restarts (`localStorage` in Herdr).
 * @typedef {{
 *   poller: import("./poll.js").Poller,
 *   terminals: () => Terminal[], panes: () => Pane[], focused: () => Focus, spaces: () => Space[],
 *   agents: () => { address: string }[], home: () => string,
 *   run: (name: string, args?: Record<string, unknown>) => unknown,
 *   notify: (message: string) => void,
 *   storage: { getItem: (key: string) => string | null, setItem: (key: string, value: string) => void },
 *   now?: () => number, open?: typeof openSession,
 * }} Env
 */

/** How often it looks, and how soon after a click. */
export const POLL_MS = 1500;
export const SOON_MS = 300;

export class Controller {
  /** @param {Env} env */
  constructor(env) {
    this.env = env;
    this.poller = env.poller;
    this.now = env.now ?? Date.now;
    /** The Herdr terminal of the tmux client used last. @type {string | null} */
    this.lastClient = null;
    /** A clicked row, selected until focus follows. @type {{ key: string, until: number } | null} */
    this.pending = null;
    /** The open waiting for its turn. @type {{ request: Request, then?: () => void } | null} */
    this.request = null;
    /** The agents the last poll found outside Herdr's list. @type {Detected[]} */
    this.found = [];
    this.busy = false;
    this.polling = false;
    this.nextPoll = 0;
    this.attachingUntil = 0;
    this.drawn = "";
  }

  /**
   * The view's timer: lets go of a clicked row once focus agrees or its hold runs out, and
   * polls when one is due.
   * @param {Ui} ui
   * @param {boolean} visible whether to poll at all (the window is on screen)
   */
  tick(ui, visible) {
    if (this.pending) {
      const kept = followFocus(this.pending, this.focusedKey(), this.now()).pending;
      if (kept !== this.pending) {
        this.pending = kept;
        ui.notify();
      }
    }
    if (visible && this.now() >= this.nextPoll) this.poll(ui);
  }

  /** @param {Ui} ui */
  poll(ui) {
    if (this.polling || this.busy) return;
    this.polling = true;
    this.nextPoll = this.now() + POLL_MS;
    ui.spawn(async (ui) => {
      try {
        await this.poller.poll(this.env.terminals().map((t) => t.foreground?.pid ?? t.pid));
      } finally {
        this.polling = false;
        this.landed(ui);
        this.drain(ui);
      }
    });
  }

  /**
   * After a poll: finds the agents outside Herdr's list (once per poll), keeps the host, and
   * redraws only when what the list shows changed. The clients and the focused tmux pane move
   * the selection when tmux switches.
   * @param {Ui} ui
   */
  landed(ui) {
    const { env, poller } = this;
    const terminals = env.terminals();
    const active = this.active(terminals);
    this.found = detectedAgents(poller.processes, poller.panes, terminals, env.panes(), env.agents(), active);
    const spaces = env.spaces();
    this.remember(this.hostSpace(findClients(poller.clients, terminals, env.panes()), env.focused(), spaces)?.id);
    const drawn = JSON.stringify([
      poller.binary,
      poller.missing,
      poller.failing,
      poller.sessions,
      poller.clients,
      active,
      this.found,
    ]);
    if (drawn !== this.drawn) {
      this.drawn = drawn;
      ui.notify();
    }
  }

  /**
   * Opens a session (or a pane in it), or starts one when `request.session` is missing.
   * `then` runs once this open has finished, worked or failed, when no other click waits: the
   * popup closes itself there, not at the click, so closing doesn't stop the open half-way.
   * @param {Ui} ui
   * @param {Request} request
   * @param {() => void} [then]
   */
  open(ui, request, then) {
    if (!request.session && (this.busy || this.request)) return;
    this.request = { request, then };
    this.drain(ui);
  }

  /** @param {Ui} ui */
  drain(ui) {
    if (!this.request || this.polling || this.busy) return;
    const { env, poller } = this;
    // A tab started to attach a moment ago and its client isn't in Herdr yet: wait, or a second
    // click would open a second tab. The next poll tries again.
    const inHerdr = findClients(poller.clients, env.terminals(), env.panes()).length;
    if (waitForAttach(this.attachingUntil, inHerdr, this.now())) return;
    const { request, then } = this.request;
    this.request = null;
    this.busy = true;
    ui.spawn(async (ui) => {
      try {
        const done = await (env.open ?? openSession)(request, {
          poller,
          run: env.run,
          terminals: env.terminals,
          panes: env.panes,
          focused: env.focused,
          spaces: env.spaces,
          home: env.home,
          lastAddress: this.lastClient,
          host: this.host,
        });
        if (done.client) this.lastClient = done.client;
        else this.attachingUntil = this.now() + ATTACH_WAIT_MS;
        this.remember(done.host);
      } catch (e) {
        env.notify(String(/** @type {Error} */ (e)?.message ?? e));
      } finally {
        this.busy = false;
        this.nextPoll = this.now() + SOON_MS;
        ui.notify();
        if (!this.request) then?.();
        this.drain(ui);
      }
    });
  }

  /**
   * A click on an agent in tmux or a Herdr pane: its row shows as selected at once, and the
   * next poll comes soon.
   * @param {string} key
   */
  hold(key) {
    this.pending = { key, until: this.now() + HOLD_MS };
    this.nextPoll = Math.min(this.nextPoll, this.now() + SOON_MS);
  }

  /**
   * What the block shows now: the host space, the session a focused client shows, and the
   * agent rows with the selected one marked. Reads Herdr's live focus and the last poll, and
   * changes nothing, so the view can call it while drawing.
   * @param {Map<string, Program>} catalog Herdr's program table
   */
  show(catalog) {
    const { env, poller } = this;
    const spaces = env.spaces();
    const current = env.focused();
    const terminals = env.terminals();
    const panes = env.panes();
    const clients = findClients(poller.clients, terminals, panes);
    /** @type {Map<string, { space: string, name: string }>} */
    const contexts = new Map();
    for (const space of spaces) {
      for (const tab of space.tabs) contexts.set(tab.id, { space: space.id, name: space.name });
    }
    const paneContexts = new Map();
    for (const p of panes) {
      const context = contexts.get(p.tab);
      if (context) paneContexts.set(p.pane, context);
    }
    const selectedPid = selectedDetectedAgent(this.found, this.active(terminals), current?.pane);
    const rows = detectedRows(this.found, (key) => programFor(catalog, key), paneContexts, selectedPid);
    const { selected } = followFocus(this.pending, rows.find((r) => r.focused)?.key, this.now());
    for (const row of rows) row.focused = row.key === selected;
    // Looked up again so the host keeps Herdr's own type, with its name.
    const hostId = this.hostSpace(clients, current, spaces)?.id;
    return {
      spaces,
      host: spaces.find((s) => s.id === hostId),
      session: selectedSession(clients, current),
      rows,
    };
  }

  /**
   * The tmux client in the focused Herdr terminal, if any.
   * @param {Terminal[]} terminals
   */
  active(terminals) {
    const current = this.env.focused();
    return focusedTmux(this.poller.tmuxClients, terminals, current?.shown ?? current?.terminal, this.poller.processes);
  }

  /** The row focus says is selected, without the click hold. */
  focusedKey() {
    const pid = selectedDetectedAgent(this.found, this.active(this.env.terminals()), this.env.focused()?.pane);
    return pid === undefined ? undefined : agentKey(pid);
  }

  /**
   * The space tmux opens in: the one holding the client a click would use, else the remembered
   * one while it exists. None while there are no sessions.
   * @param {import("./tmux.js").HerdrClient[]} clients
   * @param {Focus} current
   * @param {Space[]} spaces
   */
  hostSpace(clients, current, spaces) {
    if (!this.poller.sessions.length) return undefined;
    return resolveHost(spaces, pickClient(clients, current, spaces, this.lastClient), this.host);
  }

  /**
   * The space tmux opens in, kept across restarts. Read from storage each time, since another
   * copy of the mod (the block or the popup) may have changed it.
   * @returns {string | null}
   */
  get host() {
    return this.env.storage.getItem("host");
  }

  /** @param {string | null | undefined} host */
  remember(host) {
    if (!host || host === this.host) return;
    this.env.storage.setItem("host", host);
  }
}
