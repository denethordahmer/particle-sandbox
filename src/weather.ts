// Weather: an optional, slow-moving layer on top of the sandbox.
//
// The point is scenery with a gentle hand: rain arrives under a drifting cloud
// deck, drops fall from the deck, and everything fades out on its own. Weather
// never runs inside stepWorld, so a world with weather off is bit for bit the
// world the rest of the sim and its tests assume. The caller ticks it once per
// simulation step.
//
// The deck is DRAWN, not built from grid cells. Cloud is a gas in the material
// roster, so a cloud made of cells climbs to row 0 within a few ticks and the
// whole band collapses into a one-cell line along the top edge. Puffs here are
// scenery: the renderer paints them, and only rain and snow are real cells.
//
// A cell budget keeps it from washing out a scene: once enough rain and snow
// are on the ground, no more is placed until some of it settles. Everything is
// driven by the world's own random function, so a seed plus a start time
// replays the same weather.
import { getCell, idOf, setWeatherDrop, type World } from "./sim";

export type WeatherKind = "rain" | "snow";

/** One drawn cloud puff, in world cells. The renderer paints these. */
export interface CloudPuff {
  x: number;
  y: number;
  /** Radius in cells. */
  r: number;
  /** 0..1 weight; the deck's own strength scales it again. */
  alpha: number;
  /** Drift multiplier, so puffs do not move as one rigid block. */
  speed: number;
}

export interface Weather {
  /** 0 = clear. Off means no cells are ever placed. */
  kind: WeatherKind;
  /** Ticks left in the current spell. */
  left: number;
  /** Ticks until the next spell starts. */
  wait: number;
  /** Column of the drifting deck, and how far it moves each tick. */
  cloudX: number;
  cloudDir: number;
  /** 0..1 how solid the deck is: ramps up on a spell, fades after it. */
  deck: number;
  /** The drawn puffs. Empty when the sky is clear. */
  puffs: CloudPuff[];
  /** Ticks since the last drop was placed. */
  cloudTimer: number;
  /** Rain and snow cells in the world, refreshed periodically, used as a budget. */
  cells: number;
  /** Ticks until that count is measured again. */
  countdown: number;
}

export const CLEAR: Weather = {
  kind: "rain",
  left: 0,
  wait: 600,
  cloudX: 0,
  cloudDir: 1,
  deck: 0,
  puffs: [],
  cloudTimer: 0,
  cells: 0,
  countdown: 0,
};

/** A spell lasts roughly 10-30 seconds at 60 ticks a second. */
const SPELL_MIN = 600;
const SPELL_MAX = 1800;
/** Clear skies last roughly 20-60 seconds, so weather feels occasional. */
const WAIT_MIN = 1200;
const WAIT_MAX = 3600;
/** Ticks for the deck to thicken at the start of a spell, and to fade after. */
const DECK_RAMP = 120;
const DECK_FADE = 240;
/** Puffs in one deck, and how many cells the deck spans. */
const PUFF_COUNT = 12;
const DECK_WIDTH = 48;
/** Centre row of the deck and its vertical spread, in cells. The deck sits
 *  clear of row 0 so a cloud's bright top is never cut off by the screen edge. */
const DECK_Y = 12;
const DECK_SPREAD = 2;
/** Deck drift, in cells per tick, before each puff's own multiplier. */
const DRIFT = 0.075;
/** One drop per this many ticks, so the screen does not fill. */
const DROP_EVERY = 6;
/** Drops appear at this row, below the deck. */
const DROP_ROW = 17;
/** Ceiling on rain + snow cells in the world at once. */
const CELL_BUDGET = 170;
/** How often the live count is refreshed. */
const COUNT_EVERY = 30;

function pick(w: World, lo: number, hi: number): number {
  return lo + Math.floor(w.random() * (hi - lo + 1));
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapX(x: number, width: number): number {
  return ((x % width) + width) % width;
}

/** Count rain and snow in one pass. Cheap enough to run twice a second. */
function countWeatherCells(w: World): number {
  const rain = idOf("Rain");
  const snow = idOf("Snow");
  let n = 0;
  for (const c of w.cells) if (c === rain || c === snow) n++;
  return n;
}

/** True when nothing solid is above the column, so a drop has a clear fall. */
function skyIsClear(w: World, x: number, y: number): boolean {
  for (let yy = 0; yy < y; yy++) {
    const c = getCell(w, x, yy);
    if (c !== null && c !== "Rain" && c !== "Snow" && c !== "Steam") return false;
  }
  return true;
}

/** Build one deck of puffs spread across the band, at the spell's start. */
function makeDeck(w: World, x0: number): CloudPuff[] {
  const puffs: CloudPuff[] = [];
  for (let i = 0; i < PUFF_COUNT; i++) {
    const t = (i + 0.5) / PUFF_COUNT;
    puffs.push({
      x: wrapX(x0 + (t - 0.5) * DECK_WIDTH + (w.random() - 0.5) * 3, w.width),
      y: DECK_Y + (w.random() - 0.5) * 2 * DECK_SPREAD,
      r: 3.2 + w.random() * 2,
      alpha: 0.55 + w.random() * 0.45,
      speed: 0.7 + w.random() * 0.7,
    });
  }
  return puffs;
}

/**
 * Advance weather one simulation tick. Returns the (possibly new) state.
 * Call it only when the player has weather switched on.
 */
export function stepWeather(w: World, weather: Weather): Weather {
  // Puffs are mutable scenery, so each tick works on its own copies.
  const next: Weather = { ...weather, puffs: weather.puffs.map((p) => ({ ...p })) };

  if (next.countdown > 0) {
    next.countdown--;
  } else {
    next.cells = countWeatherCells(w);
    next.countdown = COUNT_EVERY;
  }

  if (next.left > 0) {
    next.left--;
    // The band's centre drifts across the top and wraps around.
    next.cloudX += next.cloudDir;
    if (next.cloudX < 0) {
      next.cloudX = w.width - 1;
      next.cloudDir = 1;
    } else if (next.cloudX >= w.width) {
      next.cloudX = 0;
      next.cloudDir = -1;
    }
    // A spell that just ended starts the clear-sky countdown.
    if (next.left === 0) next.wait = pick(w, WAIT_MIN, WAIT_MAX);
  } else {
    next.wait--;
  }

  // The deck thickens as a spell arrives and thins out after it ends, so the
  // sky never snaps from empty to full.
  const target = next.left > 0 ? 1 : 0;
  next.deck = clamp(
    next.deck + (target > next.deck ? 1 / DECK_RAMP : -1 / DECK_FADE),
    0,
    1,
  );
  if (next.deck <= 0) {
    next.deck = 0;
    next.puffs = [];
  }

  // Slow drift, with a gentle bob so the deck does not read as a sliding bar.
  for (const p of next.puffs) {
    p.x = wrapX(p.x + next.cloudDir * DRIFT * p.speed, w.width);
    p.y = clamp(
      p.y + Math.sin((w.tick + p.x * 3) * 0.02) * 0.012,
      DECK_Y - DECK_SPREAD,
      DECK_Y + DECK_SPREAD + 1,
    );
  }

  if (next.left === 0 && next.wait <= 0) {
    next.left = pick(w, SPELL_MIN, SPELL_MAX);
    next.kind = w.random() < 0.65 ? "rain" : "snow";
    next.cloudX = Math.floor(w.random() * w.width);
    next.cloudDir = w.random() < 0.5 ? 1 : -1;
    next.cloudTimer = 0;
    next.puffs = makeDeck(w, next.cloudX);
  }

  if (next.left > 0 && next.deck > 0.55 && next.cells < CELL_BUDGET && next.puffs.length > 0) {
    next.cloudTimer++;
    if (next.cloudTimer >= DROP_EVERY) {
      next.cloudTimer = 0;
      // A drop or two at a time, each from a random spot under a puff. A
      // column with something solid above it, or a full spawn cell, is
      // skipped, so a deck over a roof passes by instead of raining inside.
      const tries = next.kind === "rain" && w.random() < 0.35 ? 2 : 1;
      const y = Math.min(DROP_ROW, w.height - 2);
      for (let i = 0; i < tries && y > 0; i++) {
        const puff = next.puffs[Math.floor(w.random() * next.puffs.length)]!;
        const x = wrapX(Math.round(puff.x + (w.random() - 0.5) * puff.r * 2.2), w.width);
        if (getCell(w, x, y) !== null || !skyIsClear(w, x, y)) continue;
        setWeatherDrop(w, x, y, next.kind === "rain" ? "Rain" : "Snow");
        next.cells++;
      }
    }
  }

  if (next.left === 0 && next.wait <= 0) next.wait = pick(w, WAIT_MIN, WAIT_MAX);
  return next;
}
export function clearWeather(w: World, weather: Weather): Weather {
  return { ...weather, left: 0, deck: 0, puffs: [], wait: pick(w, WAIT_MIN, WAIT_MAX) };
}
