/**
 * Placed scenery items.
 *
 * A house is a stamp: cells a person raises one by one. A chair is not. It is
 * a finished sprite placed in one go, drawn at four pixels per cell so it
 * matches the density of the people, and saved with the world. Items are
 * scenery: they never simulate, they do not collide, and a person walks
 * straight through one.
 */

import { ITEM_BY_ID, type ItemDef } from "./art";
import type { World } from "./sim";

/** Sprite pixels per world cell, shared with the person sprite. */
export const PX_PER_CELL = 4;

/** One placed item, anchored by its top-left corner in world cells. */
export interface PlacedItem {
  readonly id: string;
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

/** Place an item with its top-left at (x, y). Returns false if it is unknown. */
export function placeItem(w: World, id: string, x: number, y: number): boolean {
  if (!ITEM_BY_ID.has(id)) return false;
  if (x < 0 || y < 0) return false;
  w.items.push({ id, x, y });
  return true;
}

/** The item whose footprint covers a cell, or null. Topmost wins. */
export function itemAt(w: World, x: number, y: number): PlacedItem | null {
  for (let i = w.items.length - 1; i >= 0; i--) {
    const it = w.items[i]!;
    const def = ITEM_BY_ID.get(it.id);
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
    const def = ITEM_BY_ID.get(it.id);
    if (!def) { w.items.splice(i, 1); removed++; continue; }
    const { w: iw, h: ih } = itemSize(def);
    if (x >= it.x && x < it.x + iw && y >= it.y && y < it.y + ih) {
      w.items.splice(i, 1);
      removed++;
    }
  }
  return removed;
}
