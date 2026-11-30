/**
 * What a person does with their day.
 *
 * The loop is deliberately simple: pick a job, walk to it, do one unit of work,
 * repeat. No planning, no pathfinding beyond walking toward the target and
 * turning at a wall. A person reads as purposeful because their actions are
 * visible, not because they are clever.
 */

import { idOf, setBack, setCell, type World } from "./sim";
import { placeItem } from "./items";
import type { MaterialName } from "./materials";
import type { Person } from "./people";
import { GATHERABLE, STAMP_BY_ID, stampCost, type Stamp } from "./stamps";

export type Job =
  | { kind: "wander" }
  | { kind: "mine"; x: number; y: number; mat: MaterialName }
  | { kind: "build"; stampId: string; x: number; y: number };

export interface Worker {
  job: Job;
  /** Ticks spent on the current job, so a person never gets stuck forever. */
  patience: number;
  /** What they are carrying, by material. */
  carry: Map<MaterialName, number>;
  /** The build order this person is filling, if any. */
  order: BuildOrder | null;
  /** Ticks to wait before asking the colony for work again. */
  thinkIn?: number;
}

export interface BuildOrder {
  stamp: Stamp;
  /** Anchor cell, top-left of the stamp. */
  x: number;
  y: number;
  /** Remaining cells to place, index into `sequence`. */
  next: number;
  done: boolean;
  /**
   * Ground level the plot was levelled to. A builder clears every cell above
   * it and fills every cell below it across the footprint before raising a
   * single wall, the way a real plot is cut and filled flat first.
   */
  level?: number;
  /** Levelling work left: cells to cut, then cells to fill. */
  levelCut?: readonly { x: number; y: number }[];
  levelFill?: readonly { x: number; y: number }[];
  levelDone?: boolean;
  /** Cells sorted bottom-up, built on first use. */
  sequence?: readonly { dx: number; dy: number; mat: MaterialName; back?: boolean }[];
  /** True while the builder is off the ground working at height. */
  climbing?: boolean;
  /** Which side of the cell the builder hangs on while working at height. */
  climbSide?: 1 | -1;
}

export function createWorker(): Worker {
  return { job: { kind: "wander" }, patience: 0, carry: new Map(), order: null };
}

const MINE_REACH = 2.2;   // cells: close enough to take a block
const BUILD_REACH = 2.2;
const GATHER_RADIUS = 14; // how far a person looks for something to mine
const PATIENCE = 2400;    // ticks without progress before a build is abandoned

/**
 * Rule 7: never reach into something lethal to take it. Lava melts metal and
 * burns a person; acid eats through skin. What the settlement wants is never
 * worth a body.
 */
const DANGEROUS: ReadonlySet<string> = new Set(["Lava", "Fire", "Acid", "Plasma", "Toxic Gas"]);

/** True when a cell or the one a person would stand on is lethal. */
function unsafeToTake(w: World, x: number, y: number): boolean {
  const here = nameOfId(w.cells[y * w.width + x] ?? 0);
  if (here && DANGEROUS.has(here)) return true;
  // The cell below is the floor a person would stand on to swing.
  const below = y + 1 < w.height ? nameOfId(w.cells[(y + 1) * w.width + x] ?? 0) : null;
  if (below && DANGEROUS.has(below)) return true;
  return false;
}

/** Nearest cell of a gatherable material within reach, skipping bedrock. */
function findGatherable(
  w: World,
  px: number,
  py: number,
  want?: MaterialName,
  radius = GATHER_RADIUS,
): { x: number; y: number; mat: MaterialName } | null {
  let best: { x: number; y: number; mat: MaterialName } | null = null;
  let bestD = Infinity;
  const x0 = Math.max(1, Math.floor(px - radius));
  const x1 = Math.min(w.width - 2, Math.floor(px + radius));
  const y0 = Math.max(1, Math.floor(py - radius));
  const y1 = Math.min(w.height - 2, Math.floor(py + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const id = w.cells[y * w.width + x]!;
      if (id === 0) continue;
      const name = nameOfId(id);
      if (!name || !GATHERABLE.has(name)) continue;
      if (want && name !== want) continue;
      if (unsafeToTake(w, x, y)) continue;
      // Reachable: beside the body at the height a person can swing, or
      // directly underfoot. This lets someone chop a tree trunk rather than
      // needing a cell with air on every side.
      const bodyTop = Math.floor(py) - 4;
      const bodyBottom = Math.floor(py) + 1;
      const reachable = (y >= bodyTop && y <= bodyBottom)
        || w.cells[(y - 1) * w.width + x] === 0
        || w.cells[(y + 1) * w.width + x] === 0;
      if (!reachable) continue;
      const d = (x - px) * (x - px) + (y - py) * (y - py);
      if (d < bestD) { bestD = d; best = { x, y, mat: name }; }
    }
  }
  return best;
}

/**
 * A cell the person can dig out of the ground underfoot. Mining a block from
 * the floor is how a settlement gets stone when every loose piece is used.
 * Bedrock is never dug, and the person keeps a floor to stand on.
 */
function findDiggable(
  w: World,
  px: number,
  py: number,
  want?: MaterialName,
): { x: number; y: number; mat: MaterialName } | null {
  const x = Math.floor(px);
  const y = Math.floor(py);
  // Beside the feet, or two cells down at arm's length. Never the cell
  // directly underfoot: that is the floor holding them up.
  for (let dy = 0; dy <= 2; dy++) {
    for (const dx of [-1, 1, -2, 2]) {
      if (dy === 0 && Math.abs(dx) < 2) continue;
      const cx = x + dx;
      const cy = y + dy;
      if (cx < 1 || cy < 1 || cx >= w.width - 1 || cy >= w.height - 1) continue;
      const id = w.cells[cy * w.width + cx]!;
      if (id === 0) continue;
      const name = nameOfId(id);
      if (!name || !GATHERABLE.has(name)) continue;
      if (want && name !== want) continue;
      if (name === "Bedrock") continue;
      if (unsafeToTake(w, cx, cy)) continue;
      // Do not take a block whose removal would drop the person.
      if (dy <= 1 && (w.cells[(cy + 1) * w.width + cx] ?? 0) === 0) continue;
      return { x: cx, y: cy, mat: name };
    }
  }
  return null;
}

let NAME_TABLE: readonly (string | undefined)[] | null = null;
function nameOfId(id: number): MaterialName | null {
  if (NAME_TABLE === null) {
    const t: (string | undefined)[] = [];
    // idOf is the inverse of this table; build it once from the roster.
    for (const n of GATHERABLE) t[idOf(n)] = n;
    NAME_TABLE = t;
  }
  return (NAME_TABLE[id] as MaterialName | undefined) ?? null;
}

/** Count what a person is carrying in total. */
export function carried(worker: Worker): number {
  let n = 0;
  for (const v of worker.carry.values()) n += v;
  return n;
}

/** The y of the first solid cell below (x, from y), or -1. */
function groundAt(w: World, x: number, y: number): number {
  for (let yy = y; yy < w.height; yy++) {
    if (w.cells[yy * w.width + x] !== 0) return yy;
  }
  return -1;
}

/**
 * The ground level a plot should be levelled to: the median surface height
 * across the footprint. Median rather than mean so one tree or one hole does
 * not drag the whole plot up or down.
 */
export function plotLevel(w: World, stamp: Stamp, x: number, y: number): number {
  const heights: number[] = [];
  for (let dx = 0; dx < stamp.w; dx++) {
    const g = groundAt(w, x + dx, Math.max(0, y));
    if (g >= 0) heights.push(g);
  }
  if (heights.length === 0) return y + stamp.h;
  heights.sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)]!;
}

/** Plan the cut and fill for a plot, once. */
function planLevel(w: World, order: BuildOrder): void {
  // The level line is the ground under the style's own anchor row, so a
  // caller that has already put the anchor on the ground line is not
  // overruled by a median taken across a taller hillside.
  const anchorGround = groundAt(w, order.x + (order.stamp.w >> 1), Math.max(0, order.y));
  const level = anchorGround >= 0 ? anchorGround : plotLevel(w, order.stamp, order.x, order.y);
  order.level = level;
  const cut: { x: number; y: number }[] = [];
  const fill: { x: number; y: number }[] = [];
  for (let dx = 0; dx < order.stamp.w; dx++) {
    const x = order.x + dx;
    const g = groundAt(w, x, Math.max(0, order.y));
    if (g < 0) {
      // Nothing under this column at all: fill down a few cells.
      for (let y = level - 1; y < level + 2; y++) fill.push({ x, y });
      continue;
    }
    // y grows downward, so a column whose ground is above the level line
    // (g < level) is a hump: cut everything from the level line up to it.
    // A column whose ground is below the line (g > level) is a dip: fill
    // everything from the level line down to its ground.
    if (g < level) {
      for (let y = Math.max(0, g); y < level; y++) {
        if (w.cells[y * w.width + x] !== 0) cut.push({ x, y });
      }
    } else if (g > level) {
      for (let y = level; y < g; y++) {
        if (w.cells[y * w.width + x] === 0) fill.push({ x, y });
      }
    }
  }
  // Cut from the top down, so the person never stands under overhang.
  cut.sort((a, b) => a.y - b.y);
  // Fill from the bottom up.
  fill.sort((a, b) => b.y - a.y);
  order.levelCut = cut;
  order.levelFill = fill;
}

/**
 * Do one tick of levelling. Cut cells go into the person's carry so the spoil
 * is not lost; fill cells are laid with whatever they are carrying.
 */
function levelPlot(w: World, person: Person, worker: Worker, order: BuildOrder): void {
  if (order.levelCut === undefined || order.levelFill === undefined) planLevel(w, order);

  const cut = order.levelCut!;
  const fill = order.levelFill!;

  if (cut.length > 0) {
    const cell = cut[0]!;
    const dx = cell.x + 0.5 - person.x;
    if (Math.abs(dx) > MINE_REACH) {
      person.dir = dx > 0 ? 1 : -1;
      person.target = cell.x + 0.5;
      return;
    }
    person.target = null;
    const name = (w.cells[cell.y * w.width + cell.x] ?? 0) !== 0
      ? nameOfCell(w, cell.x, cell.y) : null;
    // Bedrock cannot be cut; skip it rather than stalling for ever.
    if (name && name !== "Bedrock") {
      worker.carry.set(name, (worker.carry.get(name) ?? 0) + 1);
      setCell(w, cell.x, cell.y, null);
    }
    order.levelCut = cut.slice(1);
    worker.patience = 0;
    return;
  }

  if (fill.length > 0) {
    const cell = fill[0]!;
    const dx = cell.x + 0.5 - person.x;
    if (Math.abs(dx) > BUILD_REACH) {
      person.dir = dx > 0 ? 1 : -1;
      person.target = cell.x + 0.5;
      return;
    }
    person.target = null;
    // Fill with the most plentiful thing carried; spoil is good enough.
    let bestMat: MaterialName | null = null;
    let bestN = 0;
    for (const [m, n] of worker.carry) if (n > bestN) { bestN = n; bestMat = m; }
    if (bestMat && w.cells[cell.y * w.width + cell.x] === 0) {
      setCell(w, cell.x, cell.y, bestMat);
      worker.carry.set(bestMat, bestN - 1);
    }
    order.levelFill = fill.slice(1);
    worker.patience = 0;
    return;
  }

  order.levelDone = true;
  worker.patience = 0;
  // The house now stands on the level line rather than the old slope, so the
  // anchor moves down to keep its floor on the levelled ground.
  order.y = order.level! - order.stamp.h + 1;
}

function nameOfCell(w: World, x: number, y: number): MaterialName | null {
  const id = w.cells[y * w.width + x]!;
  if (id === 0) return null;
  return nameOfId(id);
}

/**
 * Advance one person's work. Movement is handled by stepPeople; this decides
 * what they are walking toward and does the work when they arrive.
 */
export function stepWorker(w: World, person: Person, worker: Worker): void {
  worker.patience++;

  // An active build order takes priority: gather what the stamp still needs,
  // then place it.
  if (worker.order && !worker.order.done) {
    const order = worker.order;
    // A build that cannot progress is abandoned, and the site freed so
    // somebody else can try. Without this a single unreachable cell stalls
    // the whole settlement.
    if (worker.patience > PATIENCE) {
      worker.order = null;
      worker.job = { kind: "wander" };
      worker.patience = 0;
      person.target = null;
      return;
    }
    // Step one of every building job: level the plot. A house raised on a
    // slope has its floor half buried and half in the air, so the builder
    // cuts the high side down and fills the low side before laying a wall.
    if (!order.levelDone) {
      levelPlot(w, person, worker, order);
      return;
    }

    // A finished piece is set down in one go: walk beside it, carry the
    // stock, set it down. There is no sequence of cells to raise.
    if (order.stamp.item) {
      const item = order.stamp.item;
      const tx = order.x + order.stamp.w / 2;
      const ty = order.y + order.stamp.h;
      if ((worker.carry.get(item.costMat) ?? 0) <= 0) {
        const target = findGatherable(w, person.x, person.y, item.costMat, GATHER_RADIUS)
          ?? findDiggable(w, person.x, person.y, item.costMat);
        if (!target) {
          if (worker.patience > PATIENCE) { worker.order = null; worker.job = { kind: "wander" }; }
          return;
        }
        const dx = target.x + 0.5 - person.x;
        if (Math.abs(dx) > MINE_REACH) {
          person.dir = dx > 0 ? 1 : -1;
          person.target = target.x + 0.5;
          return;
        }
        person.target = null;
        setCell(w, target.x, target.y, null);
        worker.carry.set(target.mat, (worker.carry.get(target.mat) ?? 0) + 1);
        worker.patience = 0;
        return;
      }
      const dx = tx - person.x;
      if (Math.abs(dx) > BUILD_REACH || Math.abs(ty - person.y) > 4) {
        person.dir = dx > 0 ? 1 : -1;
        person.target = dx > 0 ? tx - 1.2 : tx + 1.2;
        return;
      }
      person.target = null;
      placeItem(w, item.itemId, order.x, order.y);
      worker.carry.set(item.costMat, (worker.carry.get(item.costMat) ?? 0) - 1);
      order.done = true;
      worker.patience = 0;
      return;
    }

    // Sorted bottom-up once, so the first cell placed is always the lowest.
    if (!order.sequence) {
      // Bottom row first, then the row above, and within a row the cells
      // nearest the person's side. Building from the near edge inward means
      // they never have to walk through a wall they just raised.
      order.sequence = [...order.stamp.cells].sort((a, b) => b.dy - a.dy || a.dx - b.dx);
    }
    const remaining = order.sequence.slice(order.next);
    if (remaining.length === 0) { order.done = true; return; }

    const cell = remaining[0]!;
    // Build with whatever is carried. A hut of mixed stone and wood is a hut;
    // a builder who refuses because the plan said clay is a builder who never
    // finishes anything.
    let mat: MaterialName = cell.mat;
    let have = worker.carry.get(cell.mat) ?? 0;
    if (have <= 0) {
      let bestMat: MaterialName | null = null;
      let bestN = 0;
      for (const [m, n] of worker.carry) if (n > bestN) { bestN = n; bestMat = m; }
      if (bestMat) { mat = bestMat; have = bestN; }
    }
    if (have <= 0) {
      // Find something to mine that the stamp needs.
      const cost = stampCost(order.stamp);
      let wanted: MaterialName | undefined;
      for (const [mat, n] of cost) {
        if ((worker.carry.get(mat) ?? 0) < n) { wanted = mat; break; }
      }
      const target = findGatherable(w, person.x, person.y, wanted, 3)
        ?? findGatherable(w, person.x, person.y, wanted, GATHER_RADIUS)
        ?? findGatherable(w, person.x, person.y, undefined, GATHER_RADIUS)
        ?? findDiggable(w, person.x, person.y, wanted);
      if (!target) {
        // Nothing to mine nearby: give up on this order rather than stand still.
        if (worker.patience > PATIENCE) { worker.order = null; worker.job = { kind: "wander" }; }
        return;
      }
      // Walk to it, then mine.
      const dx = target.x + 0.5 - person.x;
      if (Math.abs(dx) > MINE_REACH) {
        person.dir = dx > 0 ? 1 : -1;
        person.target = target.x + 0.5;
        return;
      }
      person.target = null;
      setCell(w, target.x, target.y, null);
      worker.carry.set(target.mat, (worker.carry.get(target.mat) ?? 0) + 1);
      worker.patience = 0;
      return;
    }

    // Have the material: walk to the cell being placed. A person reaches
    // about two cells sideways and one up, so they stand on the ground beside
    // the wall they are raising.
    const tx = order.x + cell.dx + 0.5;
    const ty = order.y + cell.dy;
    const dx = tx - person.x;
    // Work at height. A shell is taller than a person's reach from the
    // ground, and a builder with nothing to stand on could never raise the
    // eaves. They climb up through the open room (the climb pose), place the
    // high cells, and climb back down rather than stepping off and falling.
    const tooHigh = order.climbing === true || ty < person.y - 3;
    if (tooHigh) {
      order.climbing = true;
      person.target = null;
      person.climbing = true;
      person.grounded = false;
      // Hang on the column beside the cell, level with it. The hang column
      // is fixed off the cell itself, so the spot never moves.
      const side: 1 | -1 = order.climbSide ?? (person.x < order.x + order.stamp.w / 2 ? -1 : 1);
      order.climbSide = side;
      const hangX = tx + side * 0.9;
      const hangY = ty;
      const near = Math.abs(hangX - person.x) <= 0.02 && Math.abs(hangY - person.y) <= 0.02;
      if (!near) {
        // Step toward the spot without ever overshooting it.
        const sx = hangX - person.x;
        const sy = hangY - person.y;
        if (Math.abs(sx) > 0.02) {
          person.dir = sx > 0 ? 1 : -1;
          person.x += Math.sign(sx) * Math.min(0.3, Math.abs(sx));
        } else if (Math.abs(sy) > 0.02) {
          person.y += Math.sign(sy) * Math.min(0.5, Math.abs(sy));
        }
        person.walk += 1;
        person.action = "climb";
        return;
      }
      // In place: place the cell on the next tick, then let the reach test
      // pass so the normal placement code lays it.
      person.action = "build";
      person.actionTimer = 12;
    } else {
      order.climbing = false;
      person.climbing = false;
    }
    if (Math.abs(tx - person.x) > BUILD_REACH + 0.4 || Math.abs(ty - person.y) > 1) {
      person.dir = dx > 0 ? 1 : -1;
      // Stop a little short so they stand beside the wall, not in it. When
      // the cell is high up or overhead that short stop never satisfies the
      // reach test, so they walked nowhere and stood there for ever.
      const want = dx > 0 ? tx - 1.2 : tx + 1.2;
      if (Math.abs(want - person.x) < 0.9) {
        // Already beside it: the cell is simply out of reach. Skip it so the
        // build carries on with the next one instead of stalling.
        order.next++;
        worker.patience = 0;
        person.target = null;
        return;
      }
      person.target = want;
      return;
    }
    person.target = null;
    // Place it, if the cell is free. A background panel goes in front of
    // nothing, so it is the back layer that must be free, not the cell.
    // A path paves the surface it follows: it replaces the top cell of the
    // ground rather than stacking on it, so the road is flush with the land.
    if (order.stamp.id === "path") {
      setCell(w, order.x + cell.dx, ty, mat);
      worker.carry.set(mat, have - 1);
      order.next++;
      worker.patience = 0;
      if (order.next >= (order.sequence?.length ?? order.stamp.cells.length)) order.done = true;
      return;
    }
    const free = cell.back
      ? w.back[ty * w.width + order.x + cell.dx] === 0
      : w.cells[ty * w.width + order.x + cell.dx] === 0;
    if (free) {
      // Background walls go in the back layer, so the room stays visible.
      if (cell.back) setBack(w, order.x + cell.dx, ty, mat);
      else setCell(w, order.x + cell.dx, ty, mat);
      worker.carry.set(mat, have - 1);
      order.next++;
      worker.patience = 0;
      if (order.next >= (order.sequence?.length ?? order.stamp.cells.length)) order.done = true;
    } else {
      // Something is already there: skip this cell.
      order.next++;
      worker.patience = 0;
    }
    return;
  }

  // No order: mine something if there is anything worth taking, otherwise walk.
  if (worker.job.kind === "wander") {
    const target = findGatherable(w, person.x, person.y);
    if (target && worker.patience > 30) {
      worker.job = { kind: "mine", ...target };
      worker.patience = 0;
    }
    return;
  }

  if (worker.job.kind === "mine") {
    const j = worker.job;
    const dx = j.x + 0.5 - person.x;
    if (Math.abs(dx) > MINE_REACH) {
      person.dir = dx > 0 ? 1 : -1;
      person.target = j.x + 0.5;
      if (worker.patience > PATIENCE) { worker.job = { kind: "wander" }; worker.patience = 0; }
      return;
    }
    person.target = null;
    setCell(w, j.x, j.y, null);
    worker.carry.set(j.mat, (worker.carry.get(j.mat) ?? 0) + 1);
    worker.job = { kind: "wander" };
    worker.patience = 0;
  }
}

/** Give a person a build order at a spot. */
export function assignBuild(worker: Worker, stampId: string, x: number, y: number): boolean {
  const stamp = STAMP_BY_ID.get(stampId);
  if (!stamp) return false;
  worker.order = { stamp, x, y, next: 0, done: false };
  worker.job = { kind: "build", stampId, x, y };
  worker.patience = 0;
  return true;
}
