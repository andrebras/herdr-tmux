// Which of its three forms a copy of this mod is, read from the props Herdr gave it: the block
// docked in a layout, the popup the palette opens (`mod.open`, which gives it `overlay`), or an
// agent's details dialog (`agentDetails`, which also has `overlay`).

/** @typedef {"block" | "popup" | "details"} Mode */

/**
 * @param {unknown} props this copy's `props()`; a block may have none
 * @returns {Mode}
 */
export function mode(props) {
  if (!props || typeof props !== "object") return "block";
  const p = /** @type {Record<string, unknown>} */ (props);
  if (p.agentDetails) return "details";
  return p.overlay ? "popup" : "block";
}
