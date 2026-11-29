// What the copies of this mod share through Herdr's shared state (`shared`/`setShared`, which
// every copy reads and writes at once): the remembered host space, the folded sections, and who
// acts on a palette command. Knows nothing about Herdr: its two functions come in as `Shared`.
//
// Each copy (the docked block, the palette's popup) has its own `localStorage` in Herdr, since
// Herdr keeps one per set of props. Shared state keeps the block and the popup in step.

/**
 * @typedef {{ get: (key: string) => unknown, set: (key: string, value: unknown) => void }} Shared
 * @typedef {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }} Storage
 */

/** Every shared key starts with this mod's name, since all mods share one store. */
export const PREFIX = "herdr-tmux.";

/** How long a copy's claim on a palette command keeps the others from acting on it. */
export const CLAIM_MS = 1000;

/**
 * A `Storage` kept in shared state. A key missing there is read once from `local` (the
 * `localStorage` that held it before), and copied over, so nobody loses what they had.
 * @param {Shared} shared
 * @param {Storage} local
 * @returns {Storage}
 */
export function sharedStorage(shared, local) {
  return {
    getItem(key) {
      const value = shared.get(PREFIX + key);
      if (typeof value === "string") return value;
      const old = local.getItem(key);
      if (old !== null) shared.set(PREFIX + key, old);
      return old;
    },
    setItem(key, value) {
      if (shared.get(PREFIX + key) !== value) shared.set(PREFIX + key, value);
    },
  };
}

/**
 * The folded sections; none when missing or unreadable.
 * @param {Storage} storage
 * @returns {Set<string>}
 */
export function foldedSections(storage) {
  try {
    const value = JSON.parse(storage.getItem("folded") ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

/**
 * Folds a section, or unfolds it.
 * @param {Storage} storage
 * @param {string} id
 */
export function toggleFold(storage, id) {
  const folded = foldedSections(storage);
  if (folded.has(id)) folded.delete(id);
  else folded.add(id);
  storage.setItem("folded", JSON.stringify([...folded]));
}

/**
 * Whether this copy acts on a palette command. Herdr sends a mod's command to every shown copy
 * at once, so the first copy to see it claims it, and the others leave it while that claim is
 * fresh. A copy's own claim never stops it, so it can take commands one after another.
 * @param {Shared} shared
 * @param {string} copy this copy's id
 * @param {number} now
 */
export function claimCommand(shared, copy, now) {
  const claim = /** @type {{ copy?: unknown, at?: unknown } | null | undefined} */ (shared.get(PREFIX + "claim"));
  if (claim && claim.copy !== copy && typeof claim.at === "number" && now - claim.at < CLAIM_MS && now >= claim.at)
    return false;
  shared.set(PREFIX + "claim", { copy, at: now });
  return true;
}
