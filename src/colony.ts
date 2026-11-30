/**
 * The colony's brain.
 *
 * Nobody is told what to do. Each person looks at what the settlement already
 * has, decides what it needs next, finds a spot for it, and gathers the
 * materials themselves. This is the difference between a toy with people in it
 * and a place that grows.
 *
 * The rules people follow live in behaviour.ts, written out as instructions.
 * This file is only the machinery that applies them: what may be started now,
 * who claims which site, and how a finished build joins the settlement.
 * Claims are released when a build finishes or the person gives up.
 */

import { getCell, type World } from "./sim";
import type { Person } from "./people";
import { HOUSE_IDS, STAMP_BY_ID, type Stamp } from "./stamps";
import { allowedWork, BRIDGE_AFTER_HOUSES } from "./behaviour";
import { findBridge, bridgeStamp } from "./bridges";
import { planPath, pathStamp } from "./paths";
import { findSite } from "./placement";
import { createWorker, type BuildOrder } from "./work";

/** How far a person looks for a good site. */
const SITE_RADIUS = 30;

interface Claim {
  readonly stampId: string;
  readonly x: number;
  readonly y: number;
}

export interface Colony {
  /** Builds that are underway or finished, so the plan can advance. */
  readonly built: Map<string, number>;
  /** Sites claimed by a person, so two people do not pick the same spot. */
  claims: Claim[];
  /** Bridges standing, counted apart from houses. */
  bridges: number;
  /** Paths laid between houses. */
  paths: number;
  /** Where finished houses actually stand, so paths have a real destination. */
  houses: { x: number; y: number }[];
}

export function createColony(): Colony {
  return { built: new Map(), claims: [], bridges: 0, paths: 0, houses: [] };
}

/** Houses already standing, used by the placement rules. */
export function housesOf(colony: Colony): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const [id, n] of colony.built) {
    if (HOUSE_IDS.has(id)) {
      // The exact positions are not tracked per house; the centre of the
      // colony is enough for the "near a house" rule.
      for (let k = 0; k < n; k++) out.push({ x: 0, y: 0 });
    }
  }
  return out;
}

/**
 * Give one person something to do, if there is anything worth doing.
 * Returns true when a new job was assigned.
 */
export function think(
  w: World,
  person: Person,
  colony: Colony,
): boolean {
  if (person.work?.order && !person.work.order.done) return false; // already busy
  if (person.work?.order?.done) {
    // A finished build joins the settlement. A bridge is counted on its own
    // tally, so it never reads as a house, but it still frees the site claim.
    const id = person.work.order.stamp.id;
    if (id === "bridge") colony.bridges += 1;
    else if (id === "path") colony.paths += 1;
    else {
      colony.built.set(id, (colony.built.get(id) ?? 0) + 1);
      if (HOUSE_IDS.has(id)) {
        colony.houses.push({ x: person.work.order.x, y: person.work.order.y });
      }
    }
    colony.claims = colony.claims.filter((c) => c !== claimOf(person.work!.order!));
    person.work.order = null;
  }

  // Rules 2 and 3: ask the instruction sheet what may be started now.
  const offered = allowedWork(colony.built);

  // Rule 2: one builder per site. A crowd spreads over the pieces the plan
  // still wants, and when every wanted piece is claimed a person joins the
  // least crowded one. Each candidate is tried until one has a usable site,
  // so a person is never idle just because the first piece suits no ground.
  const busyOf = (id: string): number => colony.claims.filter((c) => c.stampId === id).length;
  const ranked = [...offered].sort((a, b) => {
    const aFree = busyOf(a.id) < a.remaining ? 0 : 1;
    const bFree = busyOf(b.id) < b.remaining ? 0 : 1;
    return aFree - bFree || busyOf(a.id) - busyOf(b.id);
  });
  const taken = colony.claims.map((c) => ({ x: c.x, y: c.y, r: STAMP_BY_ID.get(c.stampId)?.w ?? 4 }));

  // Rule 10: a crossing comes before comforts. One bridge at a time, and
  // only when there is water or hazard within reach to cross.
  const houses = [...colony.built].reduce((n, [id, c]) => n + (HOUSE_IDS.has(id) ? c : 0), 0);
  if (houses >= BRIDGE_AFTER_HOUSES && colony.bridges < 1
    && !colony.claims.some((c) => c.stampId === "bridge")) {
    const plan = findBridge(w, person.x, SITE_RADIUS, taken);
    if (plan) {
      const stamp = bridgeStamp(plan);
      if (!person.work) person.work = createWorker();
      person.work.order = { stamp, x: plan.x, y: plan.y, next: 0, done: false, levelDone: true };
      person.work.job = { kind: "build", stampId: "bridge", x: plan.x, y: plan.y };
      person.work.patience = 0;
      colony.claims.push({ stampId: "bridge", x: plan.x, y: plan.y });
      return true;
    }
  }

  // Rule 11: join the houses up. Once two stand, a path is laid between them
  // before any further comfort. One path at a time, and it must have solid
  // ground the whole way (a gap is a bridge's job).
  if (colony.built.size > 0 && !colony.claims.some((c) => c.stampId === "path")) {
    const anchors = colony.houses;
    for (let i = 0; i < anchors.length; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        const plan = planPath(w, anchors[i]!.x, anchors[j]!.x);
        if (!plan) continue;
        const stamp = pathStamp(plan);
        if (!person.work) person.work = createWorker();
        person.work.order = { stamp, x: plan.x, y: plan.y, next: 0, done: false, levelDone: true };
        person.work.job = { kind: "build", stampId: "path", x: plan.x, y: plan.y };
        person.work.patience = 0;
        colony.claims.push({ stampId: "path", x: plan.x, y: plan.y });
        return true;
      }
    }
  }

  let wanted: Stamp | null = null;
  let site: { x: number; y: number } | null = null;
  for (const entry of ranked) {
    const stamp = STAMP_BY_ID.get(entry.id);
    if (!stamp) continue;
    const found = findSite(w, stamp, person.x, person.y, houseAnchors(colony), taken, SITE_RADIUS);
    // Rule 7: never take a site beside something lethal.
    if (!found || siteIsHazardous(w, stamp, found.x, found.y)) continue;
    wanted = stamp;
    site = { x: found.x, y: found.y };
    break;
  }
  if (!wanted || !site) return false;

  if (!person.work) person.work = createWorker();
  person.work.order = {
    stamp: wanted,
    x: site.x,
    y: site.y,
    next: 0,
    done: false,
  };
  person.work.job = { kind: "build", stampId: wanted.id, x: site.x, y: site.y };
  person.work.patience = 0;
  colony.claims.push({ stampId: wanted.id, x: site.x, y: site.y });
  return true;
}

/**
 * Rule 7: a site is refused when anything lethal sits inside its footprint or
 * in the row a person would stand on. People can build next to lava, never in
 * it.
 */
const HAZARDS = new Set(["Lava", "Fire", "Acid", "Plasma", "Toxic Gas"]);

function siteIsHazardous(w: World, stamp: Stamp, x: number, y: number): boolean {
  for (let dy = -1; dy < stamp.h; dy++) {
    for (let dx = 0; dx < stamp.w; dx++) {
      const name = getCell(w, x + dx, y + dy);
      if (name && HAZARDS.has(name)) return true;
    }
  }
  return false;
}

function claimOf(order: BuildOrder): Claim {
  return { stampId: order.stamp.id, x: order.x, y: order.y };
}

/**
 * Positions of the buildings already standing, for the placement rules. The
 * colony records how many of each are built rather than where; for "near a
 * house" purposes the nearest claim or the person themselves is close enough.
 */
function houseAnchors(colony: Colony): { x: number; y: number }[] {
  return colony.claims.map((c) => ({ x: c.x, y: c.y }));
}

/** Release claims held by people who died. */
export function pruneClaims(colony: Colony, people: readonly Person[]): void {
  const live = new Set<string>();
  for (const p of people) {
    if (p.work?.order && !p.work.order.done) {
      const c = claimOf(p.work.order);
      live.add(`${c.stampId}:${c.x}:${c.y}`);
    }
  }
  colony.claims = colony.claims.filter((c) => live.has(`${c.stampId}:${c.x}:${c.y}`));
}
