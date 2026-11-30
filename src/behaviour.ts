/**
 * HOW THE LITTLE PEOPLE ARE MEANT TO BEHAVE.
 *
 * This file is the instruction sheet, and the functions below are what the
 * settlement actually follows. If a rule here and the code disagree, the rule
 * is the intent and the code is the bug.
 *
 * 1. A HOUSE COMES FIRST. Shelter before comforts. Until one house stands,
 *    every person works on houses.
 *
 * 2. ONE BUILDER PER SITE. Two people raising the same wall get in each
 *    other's way and both waste trips. Different sites may be raised at the
 *    same time, so a crowd splits across the work instead of crowding one hut.
 *
 * 3. A HOUSE MUST STAND BEFORE IT IS FURNISHED. Furniture goes inside a
 *    finished house, in a room with a floor and a panelled wall behind it.
 *    A chair in a field is not furniture.
 *
 * 4. ORNAMENTS GO OUTSIDE, BY A HOUSE. Gate, bench, rail and firewood are
 *    placed near a standing house and spaced out, never in a random field.
 *
 * 5. MATERIALS ARE GATHERED, NOT INVENTED. A builder walks to what it needs,
 *    digs or chops it, carries it to the site, and only then places it. Spoil
 *    from levelling a plot is kept and used.
 *
 * 6. A PLOT IS LEVELLED FIRST. Cut the high side, fill the low side, then
 *    raise the walls. See work.ts.
 *
 * 7. NOBODY BUILDS OR DIGS INTO DANGER. Never take a job whose site sits in
 *    lava, fire, acid or plasma. Never mine the floor you are standing on.
 *
 * 8. PEOPLE STAY TOGETHER. A settlement is a place, not a scattering. A
 *    person with nothing to do stays within sight of the houses.
 *
 * 9. NOTHING HAPPENS THAT A PERSON CANNOT SURVIVE. If a job would need a
 *    person to stand in something lethal, the job is refused.
 *
 * 10. CROSS THE WATER. Once a house stands, a crossing over the nearest water
 *    or hazard is built before any comfort: a deck of planks at bank height.
 *
 * 11. JOIN THE HOUSES. Once two stand, a paved path is laid between them,
 *    following the ground. A gap along the way is a bridge's job.
 *
 * 12. PLANT THINGS. A settlement with trees, bushes and flowers in it reads
 *    as a home. Planting comes after the ornaments, outdoors, never indoors.
 */

import { HOUSE_IDS } from "./stamps";

/** Kinds of work a settlement offers, in priority order. */
export type WorkKind = "house" | "furniture" | "ornament" | "bridge" | "plant";

/** Where a piece belongs, which decides whether the colony may offer it. */
export interface CatalogueEntry {
  readonly id: string;
  readonly kind: WorkKind;
}

/**
 * The plan. Read it top to bottom: the settlement works down the list, but
 * the rules above can hold a later entry back (no furniture without a house).
 */
export const PLAN: readonly CatalogueEntry[] = [
  { id: "cabin", kind: "house" },
  { id: "cabin", kind: "house" },
  { id: "cottage", kind: "house" },
  { id: "workshop", kind: "house" },
  { id: "longhouse", kind: "house" },
  { id: "table", kind: "furniture" },
  { id: "bed", kind: "furniture" },
  { id: "chair", kind: "furniture" },
  { id: "hearth_brick", kind: "furniture" },
  { id: "chest", kind: "furniture" },
  { id: "shelf_wall", kind: "furniture" },
  { id: "barrel", kind: "furniture" },
  { id: "gate", kind: "ornament" },
  { id: "bench", kind: "ornament" },
  { id: "rail", kind: "ornament" },
  { id: "firewood", kind: "ornament" },
  { id: "tree_small", kind: "plant" },
  { id: "bush", kind: "plant" },
  { id: "flowers", kind: "plant" },
  { id: "grass", kind: "plant" },
  { id: "tree_big", kind: "plant" },
  { id: "tree_pine", kind: "plant" },
  { id: "crop", kind: "plant" },
  { id: "two_storey", kind: "house" },
  { id: "tower", kind: "house" },
  { id: "hall", kind: "house" },
];

/** How many houses must stand before the settlement furnishes them. */
export const HOUSE_FIRST = 1;

/**
 * Rule 10: a settlement that cannot cross the river cannot grow. A bridge is
 * offered as soon as one house stands, before the furniture, because it is
 * what lets people reach the far side to gather.
 */
export const BRIDGE_AFTER_HOUSES = 1;

/**
 * What a settlement is allowed to want next, given what it has.
 *
 * Work proceeds one kind at a time, in the plan's order: every house the plan
 * still wants is offered, so several people raise different houses side by
 * side; only when no house is left does furniture open up, and only when the
 * furniture is in does it turn to ornaments.
 *
 * `remaining` is how many of that piece the plan still wants, which is also
 * how many people may work on it at once (at different sites).
 */
export interface WorkOffer {
  readonly id: string;
  readonly kind: WorkKind;
  readonly remaining: number;
}

export function allowedWork(built: ReadonlyMap<string, number>): WorkOffer[] {
  const houses = [...built].reduce((n, [id, c]) => n + (HOUSE_IDS.has(id) ? c : 0), 0);

  // How many of each id the plan asks for, and the order first mentioned.
  const want = new Map<string, number>();
  const order: string[] = [];
  const kindOf = new Map<string, WorkKind>();
  for (const e of PLAN) {
    if (!want.has(e.id)) { order.push(e.id); kindOf.set(e.id, e.kind); }
    want.set(e.id, (want.get(e.id) ?? 0) + 1);
  }

  const missing = order
    .map((id) => ({ id, kind: kindOf.get(id)!, remaining: (want.get(id) ?? 0) - (built.get(id) ?? 0) }))
    .filter((e) => e.remaining > 0);

  // Rule 1: while no house stands, nobody furnishes or decorates.
  const allowed = houses < HOUSE_FIRST ? missing.filter((e) => e.kind === "house") : missing;
  // A finished plan keeps building houses: a settlement grows.
  if (allowed.length === 0) return [{ id: "cabin", kind: "house", remaining: 1 }];

  const kind = allowed[0]!.kind;
  return allowed.filter((e) => e.kind === kind);
}
