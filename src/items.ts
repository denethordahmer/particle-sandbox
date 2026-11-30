/**
 * Placed scenery items.
 *
 * A house is a stamp: cells a person raises one by one. A chair is not. It is
 * a finished sprite placed in one go, drawn at four pixels per cell so it
 * matches the density of the people, and saved with the world. Items are
 * scenery: they never simulate, they do not collide, and a person walks
 * straight through one.
 */

import { ITEM_BY_ID, variantsOf, type ItemDef } from "./art";
import type { World } from "./sim";

/** Sprite pixels per world cell, shared with the person sprite. */
export const PX_PER_CELL = 4;

/** One placed item, anchored by its top-left corner in world cells. */
export interface PlacedItem {
  /** The catalogue piece, e.g. "flowers". */
  readonly id: string;
  /** The colourway actually drawn, e.g. "flowers_3". */
  readonly variant?: string;
  readonly x: number;
  readonly y: number;
}

/** Size of an item's footprint in whole cells. */
export function itemSize(def: ItemDef): { w: number; h: number } {
  return {
    w: Math.max(1, Math.ceil(def.pw / PX_PER_CELL)),
    h: Math.max(1, Math.ceil(def.ph / PX_PER_CELL)),
  };
}

/**
 * Place an item with its top-left at (x, y). Returns false if it is unknown.
 *
 * A piece with colourways (flowers at present) is placed as one of them at
 * random, so a run of them is mixed rather than a repeated stamp. The choice
 * is stored on the placed item, so it looks the same after a reload.
 */
export function placeItem(
  w: World,
  id: string,
  x: number,
  y: number,
  random: () => number = Math.random,
): boolean {
  if (!ITEM_BY_ID.has(id)) return false;
  if (x < 0 || y < 0) return false;
  const variants = variantsOf(id);
  const chosen = variants.length > 1
    ? variants[Math.min(variants.length - 1, Math.floor(random() * variants.length))]!
    : ITEM_BY_ID.get(id)!;
  w.items.push({ id: id, variant: chosen.id, x, y });
  return true;
}

/** The item whose footprint covers a cell, or null. Topmost wins. */
export function itemAt(w: World, x: number, y: number): PlacedItem | null {
  for (let i = w.items.length - 1; i >= 0; i--) {
    const it = w.items[i]!;
    const def = ITEM_BY_ID.get(it.variant ?? it.id);
    if (!def) continue;
    const { w: iw, h: ih } = itemSize(def);
    if (x >= it.x && x < it.x + iw && y >= it.y && y < it.y + ih) return it;
  }
  return null;
}

/** Remove every item touching a cell. Used when the player clears or digs. */
export function removeItemsAt(w: World, x: number, y: number): number {
  let removed = 0;
  for (let i = w.items.length - 1; i >= 0; i--) {
    const it = w.items[i]!;
    const def = ITEM_BY_ID.get(it.variant ?? it.id);
    if (!def) { w.items.splice(i, 1); removed++; continue; }
    const { w: iw, h: ih } = itemSize(def);
    if (x >= it.x && x < it.x + iw && y >= it.y && y < it.y + ih) {
      w.items.splice(i, 1);
      removed++;
    }
  }
  return removed;
}
