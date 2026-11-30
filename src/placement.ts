/**
 * Where things belong.
 *
 * A person should not drop a chair in the middle of a field or a hall on a
 * cliff. Each stamp carries a placement rule: the kind of ground it wants, how
 * much flat space, and what it likes to be near. A build site is scored, and
 * the best site within reach wins. This is what makes a settlement look like
 * someone thought about it rather than scattered the catalogue.
 */

import { idOf, type World } from "./sim";
import { MATERIALS, MATERIAL_NAMES } from "./materials";
import { HOUSE_IDS, type Stamp } from "./stamps";

export type Site = "indoor" | "outdoor" | "near-house" | "underground";

export interface Rule {
  /** Where this belongs. */
  readonly site: Site;
  /** Minimum clear columns at the anchor. */
  readonly minFlat: number;
  /** How far above the ground the anchor should sit (roofs sit on walls). */
  readonly lift: number;
}

const RULES: Readonly<Record<string, Rule>> = {
  // Houses want flat ground and open sky.
  cabin: { site: "outdoor", minFlat: 8, lift: 0 },
  cottage: { site: "outdoor", minFlat: 9, lift: 0 },
  longhouse: { site: "outdoor", minFlat: 12, lift: 0 },
  two_storey: { site: "outdoor", minFlat: 9, lift: 0 },
  tower: { site: "outdoor", minFlat: 8, lift: 0 },
  barn: { site: "outdoor", minFlat: 10, lift: 0 },
  hall: { site: "outdoor", minFlat: 13, lift: 0 },
  workshop: { site: "outdoor", minFlat: 12, lift: 0 },

  // Parts go on or beside a building.
  door_wood: { site: "near-house", minFlat: 2, lift: 0 },
  door_iron: { site: "near-house", minFlat: 2, lift: 0 },
  door_double: { site: "near-house", minFlat: 3, lift: 0 },
  window: { site: "near-house", minFlat: 2, lift: 0 },
  window_tall: { site: "near-house", minFlat: 2, lift: 0 },
  window_round: { site: "near-house", minFlat: 3, lift: 0 },
  window_shutter: { site: "near-house", minFlat: 4, lift: 0 },
  stairs: { site: "near-house", minFlat: 5, lift: 0 },
  ladder: { site: "near-house", minFlat: 2, lift: 0 },
  chimney: { site: "near-house", minFlat: 3, lift: 0 },

  // Ornaments want to be by a house, and evenly spaced.
  rail: { site: "near-house", minFlat: 6, lift: 0 },
  gate: { site: "near-house", minFlat: 5, lift: 0 },
  bench: { site: "near-house", minFlat: 4, lift: 0 },
  firewood: { site: "near-house", minFlat: 3, lift: 0 },

  // Furniture belongs in a room, on the floor.
  table: { site: "indoor", minFlat: 4, lift: 0 },
  table_candle: { site: "indoor", minFlat: 4, lift: 0 },
  table_dining: { site: "indoor", minFlat: 7, lift: 0 },
  chair: { site: "indoor", minFlat: 2, lift: 0 },
  armchair: { site: "indoor", minFlat: 3, lift: 0 },
  bed: { site: "indoor", minFlat: 5, lift: 0 },
  bed_canopy: { site: "indoor", minFlat: 6, lift: 0 },
  hearth_brick: { site: "indoor", minFlat: 5, lift: 0 },
  hearth_stone: { site: "indoor", minFlat: 5, lift: 0 },
  workbench: { site: "indoor", minFlat: 5, lift: 0 },
  anvil: { site: "indoor", minFlat: 3, lift: 0 },
  chest: { site: "indoor", minFlat: 3, lift: 0 },
  chest_gold: { site: "indoor", minFlat: 3, lift: 0 },
  barrel: { site: "indoor", minFlat: 2, lift: 0 },
  crate: { site: "indoor", minFlat: 3, lift: 0 },
  plant: { site: "indoor", minFlat: 2, lift: 0 },
  candle_stand: { site: "indoor", minFlat: 2, lift: 0 },
  lamp_floor: { site: "indoor", minFlat: 2, lift: 0 },
  rug: { site: "indoor", minFlat: 5, lift: 0 },
  bookshelf: { site: "indoor", minFlat: 4, lift: 0 },
  clock: { site: "indoor", minFlat: 3, lift: 0 },
  bucket: { site: "indoor", minFlat: 2, lift: 0 },

  // Plants grow outdoors, with room overhead and their feet on soil.
  tree_small: { site: "outdoor", minFlat: 3, lift: 0 },
  tree_pine: { site: "outdoor", minFlat: 3, lift: 0 },
  tree_big: { site: "outdoor", minFlat: 4, lift: 0 },
  bush: { site: "outdoor", minFlat: 2, lift: 0 },
  flowers: { site: "outdoor", minFlat: 3, lift: 0 },
  grass: { site: "outdoor", minFlat: 2, lift: 0 },
  reeds: { site: "outdoor", minFlat: 2, lift: 0 },
  mushroom: { site: "outdoor", minFlat: 2, lift: 0 },
  crop: { site: "outdoor", minFlat: 3, lift: 0 },

  // Wall pieces hang at head height; they need a wall beside the spot.
  shelf_wall: { site: "indoor", minFlat: 4, lift: 0 },
  torch: { site: "indoor", minFlat: 2, lift: 0 },
  painting: { site: "indoor", minFlat: 4, lift: 0 },
};

/** Anything not listed is a plain outdoor piece. */
export function ruleFor(stamp: Stamp): Rule {
  return RULES[stamp.id] ?? { site: "outdoor", minFlat: 3, lift: 0 };
}

const GROUND_IDS: ReadonlySet<number> = new Set(
  MATERIAL_NAMES.filter((n) => {
    const s = MATERIALS[n].state;
    return s === "solid" || s === "powder";
  }).map((n) => idOf(n)),
);

/** True when the column has ground with open air above it. */
function columnIsFlat(w: World, x: number): number | null {
  if (x < 1 || x >= w.width - 1) return null;
  for (let y = 2; y < w.height - 1; y++) {
    if (!GROUND_IDS.has(w.cells[y * w.width + x]!)) continue;
    // Ground found: check the four cells above are open, so a house is not
    // built into a hillside.
    for (let k = 1; k <= 4; k++) {
      const above = w.cells[(y - k) * w.width + x]!;
      if (above !== 0) return null;
    }
    return y;
  }
  return null;
}

/** True when a cell is enclosed by rock on both sides and above. */
function columnIsUnderground(w: World, x: number): number | null {
  if (x < 1 || x >= w.width - 1) return null;
  let firstAir = -1;
  for (let y = 1; y < w.height - 1; y++) {
    const filled = GROUND_IDS.has(w.cells[y * w.width + x]!);
    if (!filled && firstAir < 0) firstAir = y;
    if (filled && firstAir > 0) {
      // A gap with rock above and below: a cave floor.
      return y;
    }
  }
  return null;
}

export interface Candidate {
  readonly x: number;
  readonly y: number;
  readonly score: number;
}

/**
 * Score a spot for a stamp. Higher is better. The score rewards flat ground,
 * being near a house for ornaments, and being away from the player's newest
 * pour; it punishes steep ground and crowding.
 */
export function scoreSite(
  w: World,
  stamp: Stamp,
  x: number,
  y: number,
  houses: readonly { x: number; y: number }[],
  taken: readonly { x: number; y: number; r: number }[],
): number {
  const rule = ruleFor(stamp);
  let score = 0;

  // Flat ground under the whole footprint.
  let flat = 0;
  let lowest = -1;
  let highest = 0;
  for (let dx = 0; dx < stamp.w; dx++) {
    const g = rule.site === "underground" ? columnIsUnderground(w, x + dx) : columnIsFlat(w, x + dx);
    if (g === null) return -1;
    if (lowest < 0) lowest = g;
    lowest = Math.max(lowest, g);
    highest = Math.max(highest, g);
    flat++;
  }
  if (flat < rule.minFlat) return -1;
  // A house plot is levelled by the builder, so a moderate slope is a job
  // rather than a refusal. A slope of one still scores best.
  const slope = highest - lowest;
  const isHouse = HOUSE_IDS.has(stamp.id);
  const maxSlope = isHouse ? 6 : 1;
  if (slope > maxSlope) return -1;
  score += 20 - slope * 3;

  // Must sit on the ground line, not float. A levelled house plot may start
  // a few cells above the deepest column, since the builder cuts down to it.
  const anchorTolerance = isHouse ? maxSlope : 1;
  if (Math.abs(y + stamp.h - 1 - lowest) > anchorTolerance) return -1;

  // Near a house is good for ornaments, bad for other houses.
  let nearest = Infinity;
  for (const h of houses) nearest = Math.min(nearest, Math.abs(h.x - x));
  if (rule.site === "near-house") {
    if (nearest === Infinity) return -1; // nowhere to belong yet
    if (nearest > 14) return -1;
    score += 30 - nearest; // the closer the better, within reason
    if (nearest < 3) score -= 25; // do not crowd the wall
  } else if (HOUSE_IDS.has(stamp.id)) {
    if (nearest < 8) return -1; // leave room between houses
    score += Math.min(nearest, 20) * 0.5;
  }

  // Do not overlap something already placed or planned.
  for (const t of taken) {
    if (Math.abs(t.x - x) < Math.max(t.r, stamp.w / 2) && Math.abs(t.y - y) < 8) return -1;
  }

  return score;
}

/**
 * The best spot for a stamp within a window, or null. This is how a person
 * chooses where to build: not "anywhere", but the best place they can see.
 */
export function findSite(
  w: World,
  stamp: Stamp,
  nearX: number,
  nearY: number,
  houses: readonly { x: number; y: number }[],
  taken: readonly { x: number; y: number; r: number }[],
  radius = 26,
): Candidate | null {
  let best: Candidate | null = null;
  const x0 = Math.max(2, Math.floor(nearX - radius));
  const x1 = Math.min(w.width - stamp.w - 2, Math.floor(nearX + radius));
  const y0 = Math.max(4, Math.floor(nearY - 30));
  const y1 = Math.min(w.height - stamp.h - 2, Math.floor(nearY + 30));
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      const s = scoreSite(w, stamp, x, y, houses, taken);
      if (s < 0) continue;
      if (!best || s > best.score) best = { x, y, score: s };
    }
  }
  return best;
}
