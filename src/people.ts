/** Little people who walk the world, step over small obstacles and die in hazards. */

import { idOf, type World } from "./sim";
import { MATERIAL_NAMES, MATERIALS } from "./materials";
import type { Worker } from "./work";
import { HAIRS, HAIR_STYLES, SKINS } from "./personart";

export type PersonAction = "idle" | "walk" | "fall" | "climb" | "mine" | "build" | "swim";

export interface Person {
  /** Position in cells, fractional so the walk is smooth rather than 4 px hops. */
  x: number;
  y: number;
  /** Facing: -1 left, 1 right. */
  dir: 1 | -1;
  /** Ticks spent walking, for the four-frame step animation. */
  walk: number;
  /** True while standing on something solid. */
  grounded: boolean;
  /** True while treading water or oil. */
  swim: boolean;
  /**
   * True while a builder is off the ground working at height. The body hangs
   * against a surface instead of falling, so a house taller than a person's
   * reach can still be finished.
   */
  climbing: boolean;
  /** Cells of fall left over after the last drop, used to kill a long fall. */
  fallFrom: number;
  /** 0..1, fades out over the death animation. */
  dead: number;
  /** What killed them, for the little puff colour. */
  cause: "lava" | "fire" | "acid" | "plasma" | "fall" | null;
  /**
   * Index into the legacy TUNICS list. Outfits now follow the job and the
   * colours come from skin and hair; this is kept only so a save written
   * before the outfit change still loads.
   */
  tunic: number;
  /** Index into personart.SKINS, fixed for life. */
  skin: number;
  /** Hairstyle index, fixed for life. */
  hairStyle: number;
  /** Hair colour index, fixed for life. */
  hairColour: number;
  /** What this person is doing and carrying. */
  work: Worker | null;
  /** Where they are trying to walk to, in cells, or null to just wander. */
  target: number | null;
  /** Ticks spent pushing against an obstacle, used for the detour. */
  blocked: number;
  /** Position a few ticks ago, for stuck detection. */
  lastX: number;
  stuckFor: number;
  /** Closest the person has got to their target; reset when it is cleared. */
  bestGap?: number;
  /** Current visual action for sprite selection. */
  action: PersonAction;
  /** Ticks left on a mining/building swing, so the arm animation plays out. */
  actionTimer: number;
}

/**
 * Legacy tunic colours, kept only so an older save can be loaded: the index
 * is stored per person. New people take their colours from their skin and
 * hair (src/personart.ts), which is what the renderer draws with now.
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
  /** Random source for rolled appearance; seeded so worlds are repeatable. */
  readonly random: () => number;
}

/** A small deterministic generator, so a world's people look the same twice. */
function makeRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPEED = 0.35;           // cells per tick, a stroll not a sprint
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

export function createPeople(seed = 1): People {
  return { list: [], random: makeRandom(seed) };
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
    climbing: false,
    fallFrom: y,
    dead: 0,
    cause: null,
    tunic: nextTunic(p),
    skin: Math.floor(p.random() * SKINS.length),
    hairStyle: Math.floor(p.random() * HAIR_STYLES.length),
    hairColour: Math.floor(p.random() * HAIRS.length),
    work: null,
    target: null,
    blocked: 0,
    lastX: x + 0.5,
    stuckFor: 0,
    action: "idle",
    actionTimer: 0,
  });
  return true;
}

/** Restore a person at a remembered spot, keeping their facing. */
export function restorePerson(
  p: People, x: number, y: number, dir: 1 | -1, tunic: number,
  look?: { skin?: number; hairStyle?: number; hairColour?: number },
): boolean {
  if (p.list.length >= MAX_PEOPLE) return false;
  p.list.push({
    x, y, dir, walk: 0, grounded: false, swim: false, climbing: false, fallFrom: y, dead: 0, cause: null,
    tunic: Number.isFinite(tunic) ? Math.abs(Math.trunc(tunic)) % TUNICS.length : nextTunic(p),
    // An older save has no appearance, so one is rolled now and kept. A newer
    // save brings the person back looking exactly as they did.
    skin: look?.skin ?? Math.floor(p.random() * SKINS.length),
    hairStyle: look?.hairStyle ?? Math.floor(p.random() * HAIR_STYLES.length),
    hairColour: look?.hairColour ?? Math.floor(p.random() * HAIRS.length),
    work: null,
    target: null,
    blocked: 0,
    lastX: x + 0.5,
    stuckFor: 0,
    action: "idle",
    actionTimer: 0,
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

  // Aim at the target if there is one, so a worker heads for their job
  // instead of strolling.
  if (person.target !== null) {
    const d = person.target - person.x;
    if (Math.abs(d) < 0.6) { person.target = null; return; }
    person.dir = d > 0 ? 1 : -1;
  }

  // A liquid they can swim in is an invitation, not a wall: walk in and let
  // the swim handling take over. Snow and other loose powder is walkable.
  if (SWIM_IDS.has(materialAt(w, cx, cy))) {
    person.x = nextX;
    person.walk += 1;
    return;
  }

  // A step up: if the cell ahead at foot height is filled but the cell above
  // it is clear, and there is ground to stand on at the top, climb it. This
  // covers a one-cell ledge as well as a low wall the person can hop onto.
  // Hazards are never stepped over: a person who reaches lava, fire or acid
  // must touch it, not hop onto it.
  // Hazard cells are walked into, not over: they are not ground and they do
  // not block, so the contact check can kill the person on arrival.
  const ahead = materialAt(w, cx, cy);
  if (HAZARD_CAUSE.has(ahead)) {
    person.x = nextX;
    person.walk += 1;
    return;
  }
  if (filledAt(w, cx, cy) && !filledAt(w, cx, cy - 1) && STEP_UP > 0) {
    const top = cy - 1;
    // Ground must exist at the top of the step, or they would climb into air.
    if (solidAt(w, cx, top + 1)) {
      person.y = top;
      person.x = nextX;
      person.walk += 1;
      return;
    }
  }

  // A taller wall stops a wanderer, who turns back. A person with a target
  // tries to go around: they keep walking into the obstruction for a while,
  // and if that fails they pick a side and go round it.
  if (filledAt(w, cx, cy) || filledAt(w, cx, cy - 1)) {
    if (person.target === null) {
      person.dir = person.dir === 1 ? -1 : 1;
      // Freed: the person is not pushing against anything any more, so the
      // detour counter must not carry over and fire later at random.
      person.blocked = 0;
      return;
    }
    person.blocked = (person.blocked ?? 0) + 1;
    if (person.blocked > 30) {
      // Detour: try the side with more open space, and drop the target once
      // we have moved clear so the caller re-plans.
      const leftClear = !filledAt(w, cx - 1, cy) && !filledAt(w, cx - 1, cy - 1);
      const rightClear = !filledAt(w, cx + 1, cy) && !filledAt(w, cx + 1, cy - 1);
      if (!leftClear && !rightClear) {
        // Shut in: walls both sides. Step up out of the slot if the head is
        // clear. Without this a person in a one-cell trench walked between
        // the two walls for ever.
        if (!filledAt(w, cx, cy - 1)) person.y = cy - 1;
        person.blocked = 0;
        return;
      }
      person.dir = leftClear ? -1 : 1;
      person.x = nextX;
      person.blocked = 0;
      return;
    }
    return;
  }
  person.blocked = 0;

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
  // A person standing beside a one-cell slot must not walk straight back down
  // it: the slot is a hole at foot height with walls on both sides of it.
  const slotAhead = filledAt(w, cx, cy) && filledAt(w, cx + person.dir, cy)
    && filledAt(w, cx - person.dir, cy);
  if (slotAhead && !solidAt(w, cx, cy + 1)) {
    person.dir = person.dir === 1 ? -1 : 1;
    return;
  }
  // Stepping out of a one-cell slot: the cell ahead is clear but the one above
  // it is wall. Climb onto the rim instead of dropping back to the bottom.
  if (!filledAt(w, cx, cy) && filledAt(w, cx, cy - 1) && solidAt(w, cx, cy + 1)) {
    person.y = cy - 1;
    person.x = nextX;
    person.walk += 1;
    return;
  }
  person.x = nextX;
  person.walk += 1;
}
/** True when the person's lower body is inside a liquid they can swim in. */
function inSwimLiquid(w: World, cx: number, cy: number): boolean {
  // Check the cell at the feet and the few above it. A person who has climbed
  // onto the surface sits with their feet in the top cell of the pool, so the
  // feet cell must count; a person standing beside a pool has dry feet and
  // must not.
  for (let dy = 0; dy <= 2; dy++) {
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
 * The nearest column whose body height is clear, searching outward from x.
 * Used to rescue a person who is inside a tree or a wall.
 */
function nearestOpenColumn(w: World, x: number, y: number): number | null {
  for (let d = 1; d <= 14; d++) {
    for (const sx of [x - d, x + d]) {
      if (sx < 1 || sx >= w.width - 1) continue;
      let buried = 0;
      for (let dy = 1; dy <= 3; dy++) if (filledAt(w, sx, y - dy)) buried++;
      if (buried < 2) return sx;
    }
  }
  return null;
}

/**
 * A person's head and body occupy several cells above their feet. Standing in
 * a gap is normal; having the cells at head height filled means they are
 * inside a wall, and they need to climb out rather than sink through it.
 */
function isBuried(w: World, x: number, y: number): boolean {
  // Buried means the body cells are filled, not the cell at the feet: the
  // feet cell is the space a person stands in, and standing on the floor is
  // normal. A person inside a wall has their waist and head in solid.
  let filled = 0;
  for (let dy = 1; dy <= 3; dy++) if (solidAt(w, x, y - dy)) filled++;
  return filled >= 2;
}

/**
 * The job this person is dressed for. Outfits follow the work: building,
 * mining, farming or hunting each have their own kit. Standing or walking
 * with nothing to do wears the default.
 */
export function jobOf(person: Person): string {
  const job = person.work?.job;
  if (!job) return "";
  switch (job.kind) {
    case "mine": return "mine";
    case "build": return "build";
    default: return "";
  }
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
    // is placed on a slope, or the player pours material on top of them. If a
    // few cells up is still solid they are inside a tree or a wall, so they
    // step sideways instead of climbing for ever.
    if (isBuried(w, cx, cy)) {
      const open = nearestOpenColumn(w, cx, cy);
      if (open !== null) {
        person.x = open + 0.5;
        // Put their feet on the ground of that column.
        const floor = floorBelow(w, open, cy - 1);
        person.y = floor === null ? cy : floor - 1;
        person.grounded = true;
        person.fallFrom = person.y;
        // Stepping out of the hill leaves any climb behind. Holding on kept
        // the climber branch below from ever walking again, so a builder
        // stuck inside the slope stood there for the rest of the session.
        person.climbing = false;
        if (person.work?.order) person.work.order.climbing = false;
        continue;
      }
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
    // They float at the surface of their own column and paddle across, so a
    // pool is crossed rather than stood beside.
    if (inSwimLiquid(w, cx, cy)) {
      person.swim = true;
      person.grounded = false;
      person.action = "swim";
      person.actionTimer = 0;
      // Find the waterline in this column and float just under it.
      let surface = cy;
      while (surface - 1 >= 0 && SWIM_IDS.has(materialAt(w, cx, surface - 1))) surface--;
      const floatY = surface + 0.6;
      if (person.y > floatY + 0.2) person.y -= 0.4;
      else if (person.y < floatY - 0.2) person.y += 0.3;
      else person.y = floatY;
      person.fallFrom = person.y;

      // Paddle sideways, turning at a wall or the world edge.
      const nextX = person.x + SPEED * 0.6 * person.dir;
      const nx = Math.floor(nextX);
      const blocked = nx < 1 || nx >= w.width - 1 || filledAt(w, nx, Math.floor(person.y) - 1);
      if (blocked) {
        person.dir = person.dir === 1 ? -1 : 1;
      } else {
        person.x = nextX;
        person.walk += 1;
      }
      continue;
    }
    person.swim = false;

    // In a one-cell slot: walls at foot height on both sides and no target
    // reached. Step up onto the rim rather than pacing the bottom. This is
    // the common case of falling into a trench one cell wide, or of a builder
    // boxed in by its own walls.
    if (filledAt(w, cx - 1, cy) && filledAt(w, cx + 1, cy) && !filledAt(w, cx, cy - 1)
      && (person.target === null || Math.abs(person.target - person.x) > 0.6)) {
      person.y = cy - 1;
      person.grounded = true;
      person.fallFrom = person.y;
      continue;
    }

    // Stuck detection: a person with somewhere to be who is not getting any
    // closer steps sideways to get free. Progress, not movement, is the test:
    // a person shut in a pit walks into one wall, turns, walks into the other,
    // and never stands still, so a "did they move" check saw them as fine and
    // left them there for the rest of the session.
    if (person.target !== null) {
      const gap = Math.abs(person.target - person.x);
      if (person.bestGap === undefined || gap < person.bestGap - 0.02) {
        person.bestGap = gap;
        person.stuckFor = 0;
        person.lastX = person.x;
      } else {
        person.stuckFor++;
        if (person.stuckFor > 45) {
          const open = nearestOpenColumn(w, cx, cy);
          const inSlot = filledAt(w, cx - 1, cy) && filledAt(w, cx + 1, cy);
          if (open !== null && open !== cx && !inSlot) {
            person.x = open + 0.5;
            const floor = floorBelow(w, open, cy - 1);
            person.y = floor === null ? cy : floor - 1;
          } else {
            // Shut in: a wall on both sides and no open column anywhere. Lift
            // the person to the top of the wall beside them, where there is
            // floor to stand on. Stepping up one cell simply dropped them back
            // down the slot, so they climbed and fell for ever.
            let out = false;
            for (let yy = cy - 1; yy >= cy - 6 && !out; yy--) {
              for (const sx of [cx - 1, cx + 1]) {
                if (!solidAt(w, sx, yy + 1)) continue;
                if (filledAt(w, sx, yy) || filledAt(w, sx, yy - 1)) continue;
                person.x = sx + 0.5;
                person.y = yy;
                out = true;
                break;
              }
            }
            if (!out && !filledAt(w, cx, cy - 1)) person.y = cy - 1;
          }
          person.stuckFor = 0;
          person.lastX = person.x;
          // Keep the same best gap: if the rescue did not help, the next 45
          // ticks try again rather than declaring the person free.
          person.bestGap = gap;
        }
      }
    } else {
      person.bestGap = undefined;
      person.stuckFor = 0;
      person.lastX = person.x;
    }

    // A climber owns their own body: the work code moves them along a wall.
    // Running the walk or fall code on the same tick drags them back to the
    // floor every frame, so the climb never gets anywhere.
    if (person.climbing) {
      person.grounded = false;
      person.fallFrom = person.y;
      person.action = "climb";
      person.actionTimer = 0;
      continue;
    }

    // On the ground: walk or work. In the air: drop until the ground arrives.
    if (standing(w, person.x, person.y)) {
      person.grounded = true;
      person.fallFrom = person.y;
      const startX = person.x;
      const startY = person.y;
      const startTarget = person.target;
      walkStep(w, person);
      const moved = Math.abs(person.x - startX) > 0.02 || Math.abs(person.y - startY) > 0.02;
      person.walk %= 16;

      // If we just arrived at our destination (target cleared) and have work, swing!
      const arrived = startTarget !== null && person.target === null;
      const hasWork = person.work !== null;
      const wantsJob = person.work?.job.kind === "mine" || person.work?.job.kind === "build";

      if (arrived && hasWork && wantsJob) {
        person.actionTimer = 12;
        person.action = person.work!.job.kind === "mine" ? "mine" : "build";
      } else if (person.actionTimer > 0) {
        person.actionTimer--;
        // Keep mining/building pose while the swing plays out
        if (person.work?.job.kind === "mine") person.action = "mine";
        else if (person.work?.job.kind === "build") person.action = "build";
        else person.action = "idle";
      } else if (moved) {
        person.action = Math.abs(person.y - startY) > 0.5 ? "climb" : "walk";
      } else {
        person.action = "idle";
      }
      continue;
    }

    // A climber holds on rather than dropping.
    if (person.climbing) {
      person.grounded = false;
      person.action = "climb";
      person.actionTimer = 0;
      person.fallFrom = person.y;
      continue;
    }

    person.grounded = false;
    person.action = "fall";
    person.actionTimer = 0;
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
