/**
 * Paths.
 *
 * A settlement reads as a place when the houses are joined up. A path is a
 * paved surface: the top cell of the ground is replaced with Cut Stone, so a
 * person walks at exactly the same height as before and nothing is added at
 * foot level to trip over.
 *
 * A path follows the ground, so it climbs and falls with the land. Where the
 * land breaks by more than a step, the path stops: that gap is a bridge's
 * job, not a road's.
 */

import { MATERIAL_NAMES, MATERIALS, type MaterialName } from "./materials";
import type { Stamp, StampCell } from "./stamps";
import type { World } from "./sim";

/** How far apart two things may be and still be worth a path between them. */
const MIN_GAP = 6;
const MAX_GAP = 26;
/** A path stops where the ground jumps more than this between columns. */
const MAX_STEP = 2;
/** Paving never goes on these. */
const UNPAVABLE: ReadonlySet<MaterialName> = new Set<MaterialName>([
  "Bedrock", "Obsidian", "Plank", "Timber", "Brick", "Cut Stone", "Metal", "Gold",
]);

/** Row of the first non-air cell in a column, or -1. */
function surfaceOf(w: World, x: number): number {
  for (let y = 0; y < w.height; y++) {
    if ((w.cells[y * w.width + x] ?? 0) !== 0) return y;
  }
  return -1;
}

function nameAt(w: World, x: number, y: number): MaterialName | null {
  if (x < 0 || y < 0 || x >= w.width || y >= w.height) return null;
  return MATERIAL_NAMES[(w.cells[y * w.width + x] ?? 0) - 1] ?? null;
}

/** True when a surface cell can be paved. */
function pavable(w: World, x: number, y: number): boolean {
  const name = nameAt(w, x, y);
  if (!name) return false;
  if (UNPAVABLE.has(name)) return false;
  const state = MATERIALS[name].state;
  // Only ground: not liquid, not gas, not fire.
  return state === "solid" || state === "powder";
}

export interface PathPlan {
  /** Anchor cell, top-left of the path stamp. */
  readonly x: number;
  readonly y: number;
  /** Surface cells to pave, in world coordinates. */
  readonly cells: readonly { x: number; y: number }[];
}

/**
 * Plan a path along the ground between two columns. Returns null when the
 * ground is broken by a cliff, a drop, or a pool along the way.
 */
export function planPath(w: World, fromX: number, toX: number): PathPlan | null {
  const a = Math.round(fromX);
  const b = Math.round(toX);
  if (Math.abs(b - a) < MIN_GAP || Math.abs(b - a) > MAX_GAP) return null;
  const step = a < b ? 1 : -1;
  const cells: { x: number; y: number }[] = [];
  let prevY = surfaceOf(w, a);
  if (prevY < 1) return null;

  for (let x = a; x !== b + step; x += step) {
    const y = surfaceOf(w, x);
    if (y < 1) return null;
    if (Math.abs(y - prevY) > MAX_STEP) return null; // a cliff or a chasm
    if (!pavable(w, x, y)) return null;              // water, a wall, a house
    cells.push({ x, y });
    prevY = y;
  }
  // Nothing to do if the whole stretch is already paved.
  if (cells.every((c) => nameAt(w, c.x, c.y) === "Cut Stone")) return null;

  let minY = Infinity;
  for (const c of cells) minY = Math.min(minY, c.y);
  return { x: Math.min(a, b), y: minY, cells };
}

/**
 * A path is a build order like any other: one cell per column, laid on the
 * surface. Its cells overwrite the ground rather than sitting on top of it,
 * which the builder handles by the stamp id.
 */
export function pathStamp(plan: PathPlan): Stamp {
  const cells: StampCell[] = plan.cells.map((c) => ({
    dx: c.x - plan.x,
    dy: c.y - plan.y,
    mat: "Cut Stone" as MaterialName,
  }));
  // Sorted by column. Building the cells out of order paved the far end of a
  // path over the near end's unpaved ground, which cut the road into pieces
  // standing a cell above the land.
  cells.sort((a, b) => a.dx - b.dx);
  return {
    id: "path",
    name: "Path",
    w: Math.max(...cells.map((c) => c.dx)) + 1,
    h: Math.max(...cells.map((c) => c.dy)) + 1,
    cells,
  };
}

/** A path costs one stone per paving cell and nothing else. */
export function pathCost(plan: PathPlan): number {
  return plan.cells.length;
}
