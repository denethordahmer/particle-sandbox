/**
 * Bridges.
 *
 * A settlement that cannot cross the river cannot grow. A bridge is a plank
 * deck laid across a gap at bank height, so a person walks over water, oil,
 * acid or lava without touching it.
 *
 * Bridges are found, not stamped: the span varies with the ground, so the
 * builder plans the deck from the shape of the gap. The deck is ordinary
 * Plank cells, which means it behaves like any other solid: people stand on
 * it, and pouring lava on it burns it.
 */

import { idOf, type World } from "./sim";
import { MATERIAL_NAMES, MATERIALS, type MaterialName } from "./materials";
import type { Stamp, StampCell } from "./stamps";

/** Liquids a bridge may cross. A hazard counts; water counts; air does not. */
const CROSSABLE: ReadonlySet<MaterialName> = new Set<MaterialName>([
  "Water", "Oil", "Lava", "Acid", "Tar", "Mercury", "Alkali",
]);

/** A gap deeper than this is a chasm rather than a puddle. */
const MIN_SPAN = 3;
/** A bridge longer than this needs engineering nobody has invented yet. */
const MAX_SPAN = 14;

/** The row of the first solid cell in a column, or -1. */
function surfaceOf(w: World, x: number): number {
  for (let y = 0; y < w.height; y++) {
    const id = w.cells[y * w.width + x]!;
    if (id !== 0) {
      const name = MATERIAL_NAMES[id - 1];
      if (name && MATERIALS[name].state !== "liquid" && MATERIALS[name].state !== "gas") return y;
      if (name && MATERIALS[name].state === "liquid") return y;
    }
  }
  return -1;
}

/** True when a cell is solid ground (not liquid, gas or air). */
function solidAt(w: World, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= w.width || y >= w.height) return false;
  const name = MATERIAL_NAMES[(w.cells[y * w.width + x] ?? 0) - 1];
  if (!name) return false;
  const state = MATERIALS[name].state;
  return state === "solid" || state === "powder";
}

/** True when a column of the span holds something a bridge should cross. */
function holdsLiquid(w: World, x: number, from: number): boolean {
  for (let y = from; y < Math.min(w.height, from + 30); y++) {
    const name = MATERIAL_NAMES[(w.cells[y * w.width + x] ?? 0) - 1];
    if (name && CROSSABLE.has(name)) return true;
    if (name && MATERIALS[name].state === "solid") return false;
  }
  return false;
}

export interface BridgePlan {
  /** Left bank column, the anchor of the deck. */
  readonly x: number;
  /** Row of the bank top; the deck is laid at this row. */
  readonly y: number;
  /** Number of columns the deck covers, bank to bank. */
  readonly span: number;
  /** Deck cells, in world coordinates. */
  readonly cells: readonly { x: number; y: number }[];
}

/**
 * Find a crossing near a point to bridge. Returns null when there is nothing
 * to cross.
 */
export function findBridge(
  w: World,
  nearX: number,
  radius = 40,
  taken: readonly { x: number; y: number }[] = [],
): BridgePlan | null {
  let best: BridgePlan | null = null;
  let bestD = Infinity;
  const x0 = Math.max(2, Math.floor(nearX - radius));
  const x1 = Math.min(w.width - 3, Math.floor(nearX + radius));

  for (let x = x0; x <= x1; x++) {
    const bankY = surfaceOf(w, x);
    if (bankY < 1) continue;
    if (!solidAt(w, x, bankY)) continue;
    // Walk the gap. A column counts as part of it while the bank row is open
    // and the column holds something worth crossing.
    let end = x + 1;
    let liquid = false;
    while (end < w.width - 1 && end - x <= MAX_SPAN) {
      if (solidAt(w, end, bankY) || solidAt(w, end, bankY - 1)) break;
      if (holdsLiquid(w, end, bankY)) liquid = true;
      end++;
    }
    const span = end - x;
    if (span < MIN_SPAN || span > MAX_SPAN) continue;
    if (!liquid) continue;
    // The far bank must be solid at the deck row, within one cell of the
    // near bank, or a person steps off the end into a hole.
    const farY = surfaceOf(w, end);
    if (farY < 0 || Math.abs(farY - bankY) > 1) continue;

    // Do not build the same bridge twice, and do not build on a deck already
    // there.
    let already = true;
    for (let cx = x; cx < end; cx++) if (!solidAt(w, cx, bankY)) { already = false; break; }
    if (already) continue;
    if (taken.some((t) => Math.abs(t.x - x) < span + 4 && Math.abs(t.y - bankY) < 6)) continue;

    const d = Math.abs(x - nearX);
    if (d < bestD) {
      bestD = d;
      const cells: { x: number; y: number }[] = [];
      for (let cx = x; cx < end; cx++) cells.push({ x: cx, y: bankY });
      best = { x, y: bankY, span, cells };
    }
  }
  return best;
}

/**
 * Turn a planned bridge into a build order the ordinary builder can follow.
 * Anchored at the left bank, one row of deck cells, no levelling: carving a
 * plot flat would cut the very banks the deck rests on.
 */
export function bridgeStamp(plan: BridgePlan): Stamp {
  const cells: StampCell[] = plan.cells.map((c) => ({
    dx: c.x - plan.x,
    dy: 0,
    mat: "Plank" as MaterialName,
  }));
  return {
    id: "bridge",
    name: "Bridge",
    w: plan.span,
    h: 1,
    cells,
  };
}

/** Cost of a bridge in planks: one per deck cell, plus a post at each end. */
export function bridgeCost(plan: BridgePlan): number {
  return plan.span + 2;
}

/** The id used for the deck material, for tests. */
export const BRIDGE_MAT_ID = idOf("Plank");
