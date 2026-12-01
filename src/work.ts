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
import { MATERIALS, MATERIAL_NAMES, type MaterialName } from "./materials";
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
  /**
   * Ticks spent on the cell at `next`. A cell that can never be reached is
   * skipped once this runs out, so one bad cell cannot freeze a house.
   */
  cellTicks?: number;
  /** The cell index `cellTicks` was last counted for. */
  cellTicksTicked?: number;
}

export function createWorker(): Worker {
  return { job: { kind: "wander" }, patience: 0, carry: new Map(), order: null };
}

const MINE_REACH = 2.2;   // cells: close enough to take a block
const BUILD_REACH = 2.2;
const BODY_REACH = 3;     // cells above the feet a person can place while standing
const GATHER_RADIUS = 14; // how far a person looks for something to mine
const PATIENCE = 2400;    // ticks without progress before a build is abandoned
const LEVEL_PATIENCE = 240; // ticks walking to one levelling cell before it is dropped
const CELL_PATIENCE = 150;  // ticks spent on one wall cell before it is skipped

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
  wide = true,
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
  // Nothing at arm's length. The rest of the search below is a wide scan and
  // is slow, so it runs once every few ticks rather than on every one.
  if (!wide) return null;
  for (let yy = Math.max(1, y - 6); yy <= Math.min(w.height - 3, y + 6); yy++) {
    for (let xx = Math.max(1, x - 6); xx <= Math.min(w.width - 2, x + 6); xx++) {
      const id = w.cells[yy * w.width + xx]!;
      if (id === 0) continue;
      const name = nameOfId(id);
      if (!name || !GATHERABLE.has(name) || name === "Bedrock") continue;
      if (want && name !== want) continue;
      if (unsafeToTake(w, xx, yy)) continue;
      return { x: xx, y: yy, mat: name };
    }
  }
  return null;
}

let NAME_TABLE: readonly (string | undefined)[] | null = null;
function nameOfId(id: number): MaterialName | null {
  if (NAME_TABLE === null) {
    const t: (string | undefined)[] = [];
    // The inverse of idOf across the whole roster, not just the gatherables:
    // a leveller handles cut spoil and fill of any material.
    for (const n of MATERIAL_NAMES) t[idOf(n)] = n;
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
  // The level line is the median ground across the whole footprint, not the
  // ground under one column. A single column on a slope sits at the top or
  // the bottom of the hill, and levelling to it buried half the house or
  // raised the rest on a tall block of fill, which is the "floating platform"
  // the owner kept seeing.
  const level = plotLevel(w, order.stamp, order.x, order.y);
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
  // Fill from the bottom up, and never before the hump beside it is cut:
  // a cell the builder has not dug yet stands at the level line at best, so
  // its column is the crossing. Filling one first closes the plot behind the
  // builder, who is then left outside a half-dug site. This is what left the
  // settlement standing on a flat platform with nothing further happening.
  const standingAtLevel = (c: { x: number; y: number }): boolean =>
    !cut.some((o) => o.x === c.x && o.y < c.y);
  fill.sort((a, b) => {
    const ka = standingAtLevel(a) ? 1 : 0;
    const kb = standingAtLevel(b) ? 1 : 0;
    return ka - kb || b.y - a.y;
  });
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

  const hasHole = (list: readonly { x: number; y: number }[]): boolean =>
    list.some((c) => w.cells[c.y * w.width + c.x] === 0);

  // Filling needs stock. An empty-handed builder walks off to dig some rather
  // than standing over the hole: the cut on a gentle slope is small, and a
  // plot that waits for it never becomes a house.
  if (cut.length === 0 && fill.length > 0 && mostPlentifulSolid(worker) === null && hasHole(fill)) {
    const target = findGatherable(w, person.x, person.y, undefined, GATHER_RADIUS)
      ?? findDiggable(w, person.x, person.y);
    if (target) {
      const dx = target.x + 0.5 - person.x;
      if (Math.abs(dx) > MINE_REACH) {
        person.dir = dx > 0 ? 1 : -1;
        person.target = target.x + 0.5;
        return;
      }
      person.target = null;
      const name = nameOfCell(w, target.x, target.y);
      setCell(w, target.x, target.y, null);
      if (name) worker.carry.set(name, (worker.carry.get(name) ?? 0) + 1);
      worker.patience = 0;
      return;
    }
    // Nothing in reach to dig: the plot is accepted as it stands rather than
    // sending the person round in a circle for the rest of the session.
    if (worker.patience > LEVEL_PATIENCE) {
      order.levelFill = [];
      finishLevelling(order);
      return;
    }
    return;
  }

  // A levelling builder who cannot reach a cell walks toward it for ever.
  // Walking a few ticks to it is normal; never arriving is not. Drop the
  // cell rather than stall the whole settlement on it.
  if (worker.patience > LEVEL_PATIENCE) {
    if (cut.length > 0) order.levelCut = cut.slice(1);
    else if (fill.length > 0) order.levelFill = fill.slice(1);
    worker.patience = 0;
    return;
  }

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
    const empty = w.cells[cell.y * w.width + cell.x] === 0;
    const fillMat = empty ? mostPlentifulSolid(worker) : null;
    if (fillMat) {
      setCell(w, cell.x, cell.y, fillMat);
      worker.carry.set(fillMat, (worker.carry.get(fillMat) ?? 0) - 1);
      order.levelFill = fill.slice(1);
      worker.patience = 0;
      return;
    }
    if (empty) {
      // Nothing to fill with. Leave the cell as a debt and carry on with the
      // rest; dropping it here left a hole under the house and a builder
      // standing over it for ever, which read as a frozen settlement.
      if (fill.some((c) => w.cells[c.y * w.width + c.x] === 0)) {
        order.levelFill = [...fill.slice(1), cell];
        worker.patience = 0;
        return;
      }
    }
    // Something already fills it: nothing to do.
    order.levelFill = fill.slice(1);
    worker.patience = 0;
    return;
  }

  order.levelDone = true;
  worker.patience = 0;
  finishLevelling(order);
}

/**
 * Hand the plot back for building: the anchor moves to the level line, and
 * the place list is thrown away so it is rebuilt bottom-up from the new
 * anchor. Keeping the old list raised walls in mid-air over the levelled
 * ground, which is the platform the owner kept seeing.
 */
function finishLevelling(order: BuildOrder): void {
  if (order.level === undefined) return;
  order.levelDone = true;
  order.y = order.level - order.stamp.h + 1;
  order.sequence = undefined;
  order.next = 0;
}

/**
 * The most plentiful solid a person carries, or null. Fill must be solid:
 * a powder drops out of the platform and a liquid runs off, and either
 * leaves a house standing on a slab of air.
 */
function mostPlentifulSolid(worker: Worker): MaterialName | null {
  let best: MaterialName | null = null;
  let bestN = 0;
  for (const [m, n] of worker.carry) {
    if (n <= bestN) continue;
    const state = MATERIALS[m]?.state;
    if (state !== "solid" && state !== "powder") continue;
    best = m;
    bestN = n;
  }
  return best;
}

/** True when a cell has solid ground within `drop` cells below it. */
function hasFloorWithin(w: World, x: number, y: number, drop: number): boolean {
  for (let k = 1; k <= drop; k++) if (solidAt(w, x, y + k)) return true;
  return false;
}

/**
 * Take a full load of a material from what is within reach. The block the
 * builder walked to goes first; then any other loose cells of the same
 * material near their feet, so one trip carries several blocks and a house
 * goes up in a fraction of the trips. Cells inside a plot being built are
 * never taken: that is the house itself, and digging it mutilated the order.
 */
function takeLoad(
  w: World,
  person: Person,
  worker: Worker,
  mat: MaterialName,
  target?: { x: number; y: number },
  plot?: { x: number; y: number; w: number; h: number } | null,
): void {
  const LOAD = 4;
  const px = Math.floor(person.x);
  const py = Math.floor(person.y);
  const haveOf = (): number => worker.carry.get(mat) ?? 0;
  const inPlot = (x: number, y: number): boolean =>
    plot !== null && plot !== undefined
    && x >= plot.x && x < plot.x + plot.w && y >= plot.y && y < plot.y + plot.h;
  const take = (x: number, y: number): boolean => {
    const name = nameOfCell(w, x, y);
    if (name !== mat) return false;
    if (unsafeToTake(w, x, y)) return false;
    if (haveOf() >= LOAD) return false;
    if (inPlot(x, y)) return false;
    setCell(w, x, y, null);
    worker.carry.set(mat, haveOf() + 1);
    return true;
  };
  if (target && !inPlot(target.x, target.y)) take(target.x, target.y);
  // Nearest first: the shoulder, then the body, then down one step.
  for (let dy = 0; dy <= 2; dy++) {
    for (const dx of [-1, 1, -2, 2]) {
      if (haveOf() >= LOAD) return;
      const x = px + dx;
      const y = py + dy;
      if (x < 1 || y < 1 || x >= w.width - 1 || y >= w.height - 1) continue;
      // Never dig the floor out from under the builder.
      if (dy <= 1 && !w.cells[(y + 1) * w.width + x]) continue;
      take(x, y);
    }
  }
}

/** True when a cell holds a solid or a powder: something a body cannot pass. */
function solidAt(w: World, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= w.width || y >= w.height) return false;
  const id = w.cells[y * w.width + x]!;
  if (id === 0) return false;
  const state = MATERIALS[nameOfId(id) ?? "Stone"]?.state;
  return state === "solid" || state === "powder";
}

/** True when a person is standing inside the plot a house is being raised on. */
function insideFootprint(order: BuildOrder, person: Person): boolean {
  const x = Math.floor(person.x);
  const y = Math.floor(person.y);
  // Above the floor row only: standing at the plot's top edge on the hill
  // itself used to count as inside, so the builder never climbed and could
  // not reach the first floor cell two cells below.
  return x >= order.x && x < order.x + order.stamp.w
    && y > order.y && y < order.y + order.stamp.h;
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
    // A builder who is out of the plot after the room is closed cannot get
    // back to the cells still missing, so they climb first and keep climbing
    // until the order is finished. Without this the last roof cells were
    // unreachable and the house stalled half-built.
    if (order.levelDone && !order.stamp.item && !insideFootprint(order, person)) {
      order.climbing = true;
    }
    // A build that cannot progress is abandoned, and the site freed so
    // somebody else can try. Without this a single unreachable cell stalls
    // the whole settlement. The climb is dropped with it: a person left in
    // the climb pose never walks again, so the abandoned order froze the
    // builder for the rest of the session.
    if (worker.patience > PATIENCE) {
      worker.order = null;
      worker.job = { kind: "wander" };
      worker.patience = 0;
      person.target = null;
      person.climbing = false;
      return;
    }
    // Step one of every building job: level the plot. A house raised on a
    // slope has its floor half buried and half in the air, so the builder
    // cuts the high side down and fills the low side before laying a wall.
    if (!order.levelDone) {
      levelPlot(w, person, worker, order);
      return;
    }

    // One wall cell that cannot be reached must not spend the whole order's
    // patience. Count how long the same cell has been at the front of the
    // list and skip it once that runs out; a missing cell is a gap, a frozen
    // builder is a settlement that has stopped.
    if (order.cellTicksTicked !== order.next) {
      order.cellTicks = 0;
      order.cellTicksTicked = order.next;
    }
    order.cellTicks = (order.cellTicks ?? 0) + 1;
    if (order.cellTicks > CELL_PATIENCE) {
      order.next++;
      order.cellTicks = 0;
      order.cellTicksTicked = undefined;
      order.climbing = false;
      person.climbing = false;
      worker.patience = 0;
      person.target = null;
      if (order.next >= (order.sequence?.length ?? order.stamp.cells.length)) order.done = true;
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
      // nearest the person's side. Solid cells come before background
      // panelling in each row: the panelling is what closes the room, and a
      // builder who walls themselves out cannot raise the rest.
      // Bottom row first, nearest side within a row, and solid cells before
      // the panelling beside them. Going a whole shell-layer at a time put the
      // roof on over the builder's head and shut them out, which stalled the
      // house; going row by row keeps a way in at every level.
      order.sequence = [...order.stamp.cells].sort((a, b) =>
        b.dy - a.dy
        || Number(a.back ?? false) - Number(b.back ?? false)
        || a.dx - b.dx);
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
      // Fetch a whole load, not one block. Walking back for a single block
      // made a house take thousands of ticks; a builder with a pile beside
      // them lays four cells before they have to fetch again.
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
      // Walk to it, then mine. Walking means not climbing: a person left in
      // the climb pose never walks, so the stale flag has to go with the
      // order to fetch more stock. A person in mid-air (climbing the outside
      // of a wall) has no ground to walk on: they drop the climb and fall
      // back to the floor, then gather from there.
      const dx = target.x + 0.5 - person.x;
      const airborne = person.climbing && !solidAt(w, Math.floor(person.x), Math.floor(person.y) + 1);
      if (Math.abs(dx) > MINE_REACH || airborne) {
        order.climbing = false;
        person.climbing = false;
        person.dir = dx > 0 ? 1 : -1;
        person.target = target.x + 0.5;
        return;
      }
      person.target = null;
      // Take what is at hand up to a full load. Only the one block at the
      // person's feet is guaranteed reachable, so this takes the block they
      // walked to and then any loose cells of the same material within reach.
      takeLoad(w, person, worker, target.mat, target, {
        x: order.x, y: order.y, w: order.stamp.w, h: order.stamp.h,
      });
      worker.patience = 0;
      return;
    }

    // Have the material: walk to the cell being placed. A person reaches
    // about two cells sideways. Vertically they reach the ground underfoot up
    // to the top of their body, so a wall one cell above the floor is placed
    // from standing rather than from the climb pose.
    const tx = order.x + cell.dx + 0.5;
    const ty = order.y + cell.dy;
    const dx = tx - person.x;
    // Work at height. A builder standing on the ground reaches up to the top
    // of their body, so anything above that is placed from the climb pose:
    // hang beside the cell, level with it, then let the reach test lay it.
    // A builder already climbing keeps climbing for the next cell, which is
    // how a wall goes up from the inside.
    // Panelling is fitted from inside the room, not raised like a wall. A
    // builder shut out of a closed shell can still fit the last interior
    // panels, and without this the top row of panelling was unreachable and
    // the house stalled a few cells short. This runs before the climb test:
    // a panel seven rows up is not a wall to be hung beside.
    if (cell.back && order.levelDone && w.back[ty * w.width + order.x + cell.dx] === 0) {
      const bx = Math.floor(person.x);
      const by = Math.floor(person.y);
      const inside = bx >= order.x && bx < order.x + order.stamp.w
        && by > order.y - 2 && by <= order.y + order.stamp.h;
      if (inside) {
        setBack(w, order.x + cell.dx, ty, mat);
        worker.carry.set(mat, have - 1);
        order.next++;
        worker.patience = 0;
        if (order.next >= (order.sequence?.length ?? order.stamp.cells.length)) order.done = true;
        return;
      }
    }
    const tooHigh = order.climbing === true || ty < person.y - BODY_REACH;
    // A climb is for a cell beside the builder. Far from it there is nothing
    // to hold on to, and a person left hanging in mid-air can neither walk
    // nor fall: they stood there for the rest of the session. Walk there on
    // the ground first, then climb. Both distances must be far, or a builder
    // below the cell never walks out of the pit they are standing in.
    if (tooHigh && Math.abs(tx - person.x) > 6 && Math.abs(ty - person.y) > 3) {
      // Walking there, but not for ever. On a finished roof the way across is
      // a wall, so the builder shuffled back and forth far below the cell for
      // the rest of the session. After a spell of walking that gets nowhere,
      // climb instead: the climb only needs open air beside the cell.
      if ((order.cellTicks ?? 0) > 90) {
        order.climbSide = undefined;
      } else {
        order.climbing = false;
        person.climbing = false;
        person.dir = dx > 0 ? 1 : -1;
        person.target = dx > 0 ? tx - 1.2 : tx + 1.2;
        return;
      }
    }
    if (tooHigh) {
      const side: 1 | -1 = order.climbSide ?? (person.x < order.x + order.stamp.w / 2 ? -1 : 1);
      // Find an open spot at the cell's own row to hang on. A fixed side is
      // tried first so the builder does not jitter, then the other side, then
      // outward: an inside row often has the wall directly beside it and air
      // one column further out, which is where a body fits.
      const fits = (hx: number, hy: number): boolean =>
        !solidAt(w, Math.floor(hx), Math.floor(hy))
        && !solidAt(w, Math.floor(hx), Math.floor(hy) - 1)
        // A hang spot with nothing but air under it for a lethal drop is not
        // a place to work: the builder would let go at the end and die. A
        // house on a hill used to strand its builder this way. A roofer above
        // the ridge is the exception: they are over the plot itself, which is
        // floor enough to break the fall.
        && (hasFloorWithin(w, Math.floor(hx), Math.floor(hy), 8)
          || (hx >= order.x && hx < order.x + order.stamp.w));
      let hangX = tx + side * 0.9;
      let found = fits(hangX, ty);
      if (!found) {
        hangX = tx - side * 0.9;
        found = fits(hangX, ty);
      }
      for (let k = 2; !found && k <= 4; k++) {
        for (const s of [side, -side]) {
          const hx = tx + s * (k - 0.1);
          if (!fits(hx, ty)) continue;
          hangX = hx;
          found = true;
          break;
        }
      }
      if (found) order.climbSide = hangX > tx ? 1 : -1;
      if (!found) {
        // Nothing to hang on anywhere near the row: walk to it and reach
        // from standing. The floor row next to the builder is like this, and
        // so is a cell against a hillside.
        order.climbing = false;
        person.climbing = false;
        if (Math.abs(tx - person.x) > BUILD_REACH + 0.4 || ty > person.y + 1) {
          person.dir = dx > 0 ? 1 : -1;
          person.target = dx > 0 ? tx - 1.2 : tx + 1.2;
          return;
        }
      } else {
        order.climbing = true;
        person.target = null;
        person.climbing = true;
        person.grounded = false;
        // Hang on the column beside the cell, level with it. The hang column
        // is fixed off the cell itself, so the spot never moves.
        const hangY = ty;
        // "Arrived" needs a tolerance wider than the step size leaves behind.
        // At 0.02 the builder sat a hundredth of a cell off the hang point
        // for ever: the position never matched, so no cell was ever placed.
        const near = Math.abs(hangX - person.x) <= 0.08 && Math.abs(hangY - person.y) <= 0.08;
        if (!near) {
          // A climber only occupies open air. Sliding down into the hillside
          // buried the builder under the floor, where nothing could reach.
          const stepY = Math.sign(hangY - person.y) * Math.min(0.5, Math.abs(hangY - person.y));
          const blockedDown = hangY > person.y && solidAt(w, Math.floor(person.x), Math.floor(person.y + stepY) + 1);
          if (blockedDown) {
            order.climbing = false;
            person.climbing = false;
            worker.patience = 0;
            person.target = null;
            return;
          }
          // Climb straight to the cell's row first, keeping the same column.
          // Moving sideways before getting the height right left the builder
          // shuttling between two columns a cell below the work, for ever.
          const sy = hangY - person.y;
          if (Math.abs(sy) > 0.02) {
            person.y += Math.sign(sy) * Math.min(0.5, Math.abs(sy));
          } else {
            const sx = hangX - person.x;
            person.x += Math.sign(sx) * Math.min(0.3, Math.abs(sx));
          }
          person.walk += 1;
          person.action = "climb";
          return;
        }
        // Snap onto the spot so the reach test measures from where they hang.
        person.x = hangX;
        person.y = hangY;
        // In place: place the cell on the next tick, then let the reach test
        // pass so the normal placement code lays it.
        person.action = "build";
        person.actionTimer = 12;
      }
    } else {
      order.climbing = false;
      person.climbing = false;
      // A builder who is still inside the hill has to get out before the
      // walk code will move them. Look for open air and step into it once.
      const bx = Math.floor(person.x), by = Math.floor(person.y);
      const buried = solidAt(w, bx, by - 1) && solidAt(w, bx, by - 2);
      if (buried) {
        for (let d = 1; d <= 4; d++) {
          for (const sx of [-d, d]) {
            if (solidAt(w, bx + sx, by) || solidAt(w, bx + sx, by - 1)) continue;
            person.x = bx + sx + 0.5;
            person.target = null;
            return;
          }
        }
      }
    }
    if (Math.abs(tx - person.x) > BUILD_REACH + 0.4 || Math.abs(ty - person.y) > BODY_REACH) {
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
    // A builder hanging in the air is standing on nothing, so any solid in
    // their own body column is something they are inside, not a wall in the
    // way. Clearing it stops a roof cell colliding with their own head and
    // being skipped as "already there".
    if (order.climbing) {
      const bx = Math.floor(person.x), by = Math.floor(person.y);
      for (let dy = 0; dy <= 3; dy++) {
        if (solidAt(w, bx, by - dy)) setCell(w, bx, by - dy, null);
      }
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
