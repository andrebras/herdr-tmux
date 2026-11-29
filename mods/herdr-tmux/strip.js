// The docked panel's narrow strip of icons, as Herdr's own sidebar does it: the strip goes by
// the panel's width, not a flag, so dragging its edge narrow shows the strip too. The collapse
// button resizes the panel's layout node to the strip's width with `layout.resize`, and back to
// the width it had. Herdr keeps a node's size across restarts; the width to go back to is kept
// in shared state. Knows nothing about Herdr: the layout, the storage and `run` come in.

/**
 * @typedef {import("./shared.js").Storage} Storage
 * The panel's block in the shown layout: its id, and its width when it has one in px.
 * @typedef {{ id: string, width: number | undefined }} Block
 */

/** Narrower than this, the panel draws the strip (Herdr's sidebar uses the same bound). */
export const NARROW_PX = 160;
/** The strip's width: Herdr's folded sidebar's, where no window buttons need room. */
export const STRIP_PX = 44;
/** The width to go back to when none was kept: mod.json's `size`. */
export const WIDE_PX = 280;

/**
 * This mod's block in the layout (`layout()`): the one block showing the mod with no props,
 * placed in a row, so its size is a width. Null when there is none, when there are several
 * (which one is this copy can't be told), or when it sits in a column (its size is a height).
 * @param {unknown} layout
 * @param {string} mod the mod's folder name
 * @returns {Block | null}
 */
export function ownBlock(layout, mod) {
  /** @type {{ node: Record<string, unknown>, parent: Record<string, unknown> | null }[]} */
  const found = [];
  /**
   * @param {unknown} node
   * @param {Record<string, unknown> | null} parent
   */
  const walk = (node, parent) => {
    if (!node || typeof node !== "object") return;
    const n = /** @type {Record<string, unknown>} */ (node);
    const content = /** @type {Record<string, unknown> | undefined} */ (n.content);
    if (n.type === "block" && content && content.mod === mod && (content.props === undefined || content.props === null))
      found.push({ node: n, parent });
    if (Array.isArray(n.children)) for (const child of n.children) walk(child, n);
  };
  walk(layout, null);
  if (found.length !== 1) return null;
  const { node, parent } = found[0];
  if (typeof node.id !== "string" || !node.id || parent?.type !== "row") return null;
  const size = /** @type {Record<string, unknown> | undefined} */ (node.size);
  const px = size?.px;
  return { id: node.id, width: typeof px === "number" && px > 0 ? px : undefined };
}

/**
 * The block's node for a copy of this mod: only the docked block folds, never the popup or a
 * details dialog, which have no node of their own.
 * @param {import("./mode.js").Mode} mode
 * @param {unknown} layout
 * @param {string} mod
 */
export function panelBlock(mode, layout, mod) {
  return mode === "block" ? ownBlock(layout, mod) : null;
}

/**
 * Whether the panel draws the strip: it is narrower than `NARROW_PX`.
 * @param {Block | null} block
 */
export function isStrip(block) {
  return block?.width !== undefined && block.width < NARROW_PX;
}

/**
 * The width to go back to: the one kept when the panel last collapsed, else `WIDE_PX`.
 * @param {Storage} storage
 */
export function keptWidth(storage) {
  const width = Number(storage.getItem("width"));
  return Number.isFinite(width) && width >= NARROW_PX ? width : WIDE_PX;
}

/**
 * Collapses the panel to the strip, keeping its width, or expands it back to that width.
 * @param {Block} block
 * @param {Storage} storage
 * @param {(name: string, args: Record<string, unknown>) => unknown} run Herdr's `run`
 */
export function toggleStrip(block, storage, run) {
  if (isStrip(block)) {
    run("layout.resize", { id: block.id, px: keptWidth(storage) });
    return;
  }
  if (block.width !== undefined) storage.setItem("width", String(block.width));
  run("layout.resize", { id: block.id, px: STRIP_PX });
}
