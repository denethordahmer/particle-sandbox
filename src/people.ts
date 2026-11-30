/** Little people who walk the world, step over small obstacles and die in hazards. */

import { idOf, type World } from "./sim";
import { MATERIAL_NAMES, MATERIALS } from "./materials";

export interface Person {
  /** Position in cells, fractional so the walk is smooth rather than 4 px hops. */
  x: number;
  y: number;
  /** Facing: -1 left, 1 right. */
  dir: 1 | -1;
  /** Ticks spent walking, for the two-frame step animation. */
  walk: number;
  /** True while standing on something solid. */
  grounded: boolean;
  /** True while treading water or oil. */
  swim: boolean;
  /** Cells of fall left over after the last drop, used to kill a long fall. */
  fallFrom: number;
  /** 0..1, fades out over the death animation. */
  dead: number;
  /** What killed them, for the little puff colour. */
  cause: "lava" | "fire" | "acid" | "plasma" | "fall" | null;
  /**
   * Index into TUNICS. Each person keeps one for life so a crowd reads as
   * individuals. Roles will reuse this field: a miner's tunic is the miner
   * colour, so nothing has to change when jobs arrive.
   */
  tunic: number;
}

/**
 * Tunic colours, warm and earthy so they sit against stone and soil. Kept
 * small on purpose: eight is enough to tell people apart at 12 x 24 px.
 */
export const TUNICS: readonly string[] = [
  "#b8623c", // rust
  "#4f7a8c", // slate blue
  "#7d8f4a", // moss
  "#a8894a", // ochre
  "#8c5a7a", // plum
  "#5a6b8c", // indigo
  "#9a4f4a", // brick
  "#4f8c72", // teal
];

export interface People {
  readonly list: Person[];
}

const SPEED = 0.9;            // cells per tick
const FALL_STEP = 0.55;       // cells per tick while dropping
const STEP_UP = 1;            // a person climbs obstacles this many cells high
const STEP_DOWN = 2;          // and walks down this many without falling
const LETHAL_FALL = 9;        // cells dropped in one go that will kill
const MAX_PEOPLE = 12;
const DEATH_FADE = 26;        // ticks of the death puff

const HAZARDS: Readonly<Record<string, Person["cause"]>> = {
  Lava: "lava",
  Fire: "fire",
  Acid: "acid",
  Plasma: "plasma",
  "Molten Metal": "lava",
};

/** Material id for each hazard, built once from the roster. */
const HAZARD_CAUSE: ReadonlyMap<number, Person["cause"]> = new Map(
  Object.entries(HAZARDS).map(([n, c]) => [idOf(n as Parameters<typeof idOf>[0]), c]),
);

/** Liquids a person can swim in, which stop a fall and slow the walk. */
const SWIM_IDS: ReadonlySet<number> = new Set(
  ["Water", "Oil", "Tar"].map((n) => idOf(n as Parameters<typeof idOf>[0])),
);

export function createPeople(): People {
  return { list: [] };
}

/** Pick a tunic colour that is not already in use, falling back to cycling. */
function nextTunic(p: People): number {
  const used = new Set(p.list.map((q) => q.tunic));
  for (let i = 0; i < TUNICS.length; i++) if (!used.has(i)) return i;
  return p.list.length % TUNICS.length;
}

export function addPerson(p: People, x: number, y: number): boolean {
  if (p.list.length >= MAX_PEOPLE) return false;
  p.list.push({
    x: x + 0.5,
    y,
    dir: 1,
    walk: 0,
    grounded: false,
    swim: false,
    fallFrom: y,
    dead: 0,
    cause: null,
    tunic: nextTunic(p),
  });
  return true;
}

/** Restore a person at a remembered spot, keeping their facing. */
export function restorePerson(
  p: People, x: number, y: number, dir: 1 | -1, tunic: number,
): boolean {
  if (p.list.length >= MAX_PEOPLE) return false;
  p.list.push({
    x, y, dir, walk: 0, grounded: false, swim: false, fallFrom: y, dead: 0, cause: null,
    tunic: Number.isFinite(tunic) ? Math.abs(Math.trunc(tunic)) % TUNICS.length : nextTunic(p),
  });
  return true;
}

/** Remove the most recently placed person, for an undo on a mis-tap. */
export function removeLastPerson(p: People): boolean {
  return p.list.pop() !== undefined;
}

export function clearPeople(p: People): void {
  p.list.length = 0;
}

export function countPeople(p: People): number {
  return p.list.length;
}

/** Materials a person can stand on. Liquids and gases are not ground. */
const GROUND_IDS: ReadonlySet<number> = new Set(
  MATERIAL_NAMES.filter((n) => {
    const s = MATERIALS[n].state;
    return s === "solid" || s === "powder";
  }).map((n) => idOf(n)),
);

function solidAt(w: World, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= w.width || y >= w.height) return false;
  return GROUND_IDS.has(w.cells[y * w.width + x]!);
}

/** Any cell at all, used to decide whether a ledge can be climbed. */
function filledAt(w: World, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= w.width || y >= w.height) return false;
  return w.cells[y * w.width + x] !== 0;
}

function materialAt(w: World, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= w.width || y >= w.height) return 0;
  return w.cells[y * w.width + x]!;
}

/** The floor they can stand on: solid at the foot cell, open at head height. */
function standing(w: World, x: number, y: number): boolean {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  return solidAt(w, cx, cy + 1) && !solidAt(w, cx, cy);
}

/** Walk one step, climbing a low ledge, stepping down, or turning at a wall. */
function walkStep(w: World, person: Person): void {
  const nextX = person.x + SPEED * person.dir;
  const cx = Math.floor(nextX);
  const cy = Math.floor(person.y);

  // The world edge is a wall, so nobody strolls off into nothing.
  if (cx < 0 || cx >= w.width) {
    person.dir = person.dir === 1 ? -1 : 1;
    return;
  }

  // A wall at body height stops them, unless it is only one cell tall, which
  // they step over.
  if (filledAt(w, cx, cy)) {
    if (!filledAt(w, cx, cy - 1) && STEP_UP > 0) {
      person.y -= 1;
      person.x = nextX;
      person.walk += 1;
      return;
    }
    person.dir = person.dir === 1 ? -1 : 1;
    return;
  }

  // A drop of a cell or two is a step down, not a fall. Anything deeper is
  // left to the fall handling in stepPeople.
  for (let stepDown = 0; stepDown <= STEP_DOWN; stepDown++) {
    if (solidAt(w, cx, cy + 1 + stepDown)) {
      person.y = cy + stepDown;
      person.x = nextX;
      person.walk += 1;
      return;
    }
  }

  // Nothing under the next cell: walk off the edge and let gravity take over.
  person.x = nextX;
  person.walk += 1;
}

/** True when the person's lower body is inside a liquid they can swim in. */
function inSwimLiquid(w: World, cx: number, cy: number): boolean {
  // The sprite is taller than one cell, so check the few cells it covers
  // above the feet. A person standing in a pool is in water even though the
  // cell at their feet is the empty space they stand in.
  for (let dy = 1; dy <= 3; dy++) {
    if (SWIM_IDS.has(materialAt(w, cx, cy - dy))) return true;
  }
  return false;
}

/** The y of the first ground cell below (x, y), or null if there is none. */
function floorBelow(w: World, x: number, y: number): number | null {
  for (let yy = y + 1; yy < w.height; yy++) {
    if (solidAt(w, x, yy)) return yy;
  }
  return null;
}

/**
 * A person's head and body occupy several cells above their feet. Standing in
 * a gap is normal; having the cells at head height filled means they are
 * inside a wall, and they need to climb out rather than sink through it.
 */
function isBuried(w: World, x: number, y: number): boolean {
  let filled = 0;
  for (let dy = 1; dy <= 3; dy++) if (filledAt(w, x, y - dy)) filled++;
  return filled >= 2;
}

/** Advance every person by one tick. */
export function stepPeople(w: World, people: People): void {
  for (const person of people.list) {
    if (person.dead > 0) {
      person.dead -= 1;
      continue;
    }
    if (person.cause !== null) {
      person.dead = DEATH_FADE;
      continue;
    }

    const cx = Math.floor(person.x);
    let cy = Math.floor(person.y);

    // Climb out if the body is inside solid ground. This happens when a person
    // is placed on a slope, or the player pours material on top of them.
    for (let lift = 0; lift < 12 && isBuried(w, cx, cy); lift++) {
      person.y -= 1;
      cy = Math.floor(person.y);
    }

    // Hazards kill on contact. The body is several cells tall, so check the
    // cells it occupies: feet, waist and chest.
    let hazard: Person["cause"] | undefined;
    for (let dy = 0; dy <= 2 && !hazard; dy++) {
      hazard = HAZARD_CAUSE.get(materialAt(w, cx, cy - dy));
    }
    if (hazard) {
      person.cause = hazard;
      person.dead = DEATH_FADE;
      continue;
    }

    // Swim first: a liquid body holds a person up, so it is never a fall.
    if (inSwimLiquid(w, cx, cy)) {
      person.swim = true;
      person.grounded = false;
      person.fallFrom = person.y;
      if (SWIM_IDS.has(materialAt(w, cx, cy))) {
        // Rise until the feet reach the surface.
        person.y -= 0.35;
      } else {
        person.x += SPEED * 0.45 * person.dir;
        const nx = Math.floor(person.x);
        if (filledAt(w, nx, cy)) person.dir = person.dir === 1 ? -1 : 1;
        person.walk += 1;
      }
      continue;
    }
    person.swim = false;

    // On the ground: walk. In the air: drop until the ground arrives.
    if (standing(w, person.x, person.y)) {
      person.grounded = true;
      person.fallFrom = person.y;
      walkStep(w, person);
      person.walk %= 16;
      continue;
    }

    person.grounded = false;
    // A plunge is only fatal if there is a long way to go. Look under the
    // feet for the first ground; if the drop is deeper than LETHAL_FALL, die.
    const floor = floorBelow(w, cx, cy);
    if (floor !== null && floor - cy > LETHAL_FALL) {
      person.cause = "fall";
      person.dead = DEATH_FADE;
      continue;
    }

    // Fall, stopping on the first ground cell. Without this the person would
    // sink through the floor a fraction of a cell at a time.
    if (floor === null) {
      person.y += FALL_STEP;
      continue;
    }
    const landed = floor - 1;
    person.y = Math.min(landed, person.y + FALL_STEP);
    if (person.y >= landed) {
      person.y = landed;
      person.grounded = true;
      person.fallFrom = person.y;
    }
  }

  // Drop the dead once their puff has faded.
  for (let i = people.list.length - 1; i >= 0; i--) {
    if (people.list[i]!.dead <= 0 && people.list[i]!.cause !== null) people.list.splice(i, 1);
  }
}

// A tiny name lookup so hazards can be keyed by material name without importing
// the whole roster into the hot loop.
