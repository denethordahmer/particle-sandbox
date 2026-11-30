// Weather: an optional, slow-moving layer on top of the sandbox.
//
// The point is scenery with a gentle hand: rain arrives in bands, clouds drift
// across first, snow settles on high ground, and everything fades out on its
// own. Weather never runs inside stepWorld, so a world with weather off is bit
// for bit the world the rest of the sim and its tests assume. The caller ticks
// it once per simulation step.
//
// A cell budget keeps it from washing out a scene: once enough rain, snow and
// cloud are already in the sky, no more is placed until some of it settles.
// Everything is driven by the world's own random function, so a seed plus a
// start time replays the same weather.
import { getCell, idOf, setCell, type World } from "./sim";

export type WeatherKind = "rain" | "snow";

export interface Weather {
  /** 0 = clear. Off means no cells are ever placed. */
  kind: WeatherKind;
  /** Ticks left in the current spell. */
  left: number;
  /** Ticks until the next spell starts. */
  wait: number;
  /** Column of the drifting cloud band, and how far it moves each tick. */
  cloudX: number;
  cloudDir: number;
  /** Ticks since the last cloud puff was placed. */
  cloudTimer: number;
  /** Weather cells in the world, refreshed periodically, used as a budget. */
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
/** How many cells wide the cloud band is. */
const CLOUD_WIDTH = 12;
/** One drop per this many ticks, so the screen does not fill. */
const DROP_EVERY = 10;
/** Puffs are sparse: clouds rise to the top, so a dense band becomes a bar. */
const CLOUD_EVERY = 22;
const CLOUD_CHANCE = 0.3;
/** Ceiling on rain + snow + cloud cells in the world at once. */
const CELL_BUDGET = 170;
/** How often the live count is refreshed. */
const COUNT_EVERY = 30;

function pick(w: World, lo: number, hi: number): number {
  return lo + Math.floor(w.random() * (hi - lo + 1));
}

/** Count weather cells in one pass. Cheap enough to run twice a second. */
function countWeatherCells(w: World): number {
  const rain = idOf("Rain");
  const snow = idOf("Snow");
  const cloud = idOf("Cloud");
  let n = 0;
  for (const c of w.cells) if (c === rain || c === snow || c === cloud) n++;
  return n;
}

/** True when nothing solid is above the column, so a drop has a clear fall. */
function skyIsClear(w: World, x: number, y: number): boolean {
  for (let yy = 0; yy < y; yy++) {
    const c = getCell(w, x, yy);
    if (c !== null && c !== "Cloud" && c !== "Rain" && c !== "Snow" && c !== "Steam") return false;
  }
  return true;
}

/**
 * Advance weather one simulation tick. Returns the (possibly new) state.
 * Call it only when the player has weather switched on.
 */
export function stepWeather(w: World, weather: Weather): Weather {
  const next: Weather = { ...weather };

  if (next.countdown > 0) {
    next.countdown--;
  } else {
    next.cells = countWeatherCells(w);
    next.countdown = COUNT_EVERY;
  }

  if (next.left > 0) {
    next.left--;
    // Cloud band drifts across the top and wraps around.
    next.cloudX += next.cloudDir;
    if (next.cloudX < 0) {
      next.cloudX = w.width - 1;
      next.cloudDir = 1;
    } else if (next.cloudX >= w.width) {
      next.cloudX = 0;
      next.cloudDir = -1;
    }

    if (next.cells < CELL_BUDGET) {
      next.cloudTimer++;
      if (next.cloudTimer >= CLOUD_EVERY) {
        next.cloudTimer = 0;
        for (let i = 0; i < CLOUD_WIDTH; i++) {
          const x = (next.cloudX + i) % w.width;
          if (w.random() < CLOUD_CHANCE) setCell(w, x, 1 + Math.floor(w.random() * 3), "Cloud");
        }
        next.cells += 2;
      }

      if (w.tick % DROP_EVERY === 0) {
        // One drop per band, from a random column inside it. A column with
        // something solid above it is skipped, so drops never appear inside
        // rock, and a band over a roof simply passes by.
        const x = (next.cloudX + Math.floor(w.random() * CLOUD_WIDTH)) % w.width;
        if (skyIsClear(w, x, 4)) {
          setCell(w, x, 4, next.kind === "rain" ? "Rain" : "Snow");
          next.cells++;
        }
      }
    }

    if (next.left === 0) next.wait = pick(w, WAIT_MIN, WAIT_MAX);
    return next;
  }

  next.wait--;
  if (next.wait <= 0) {
    next.left = pick(w, SPELL_MIN, SPELL_MAX);
    next.kind = w.random() < 0.65 ? "rain" : "snow";
    next.cloudX = Math.floor(w.random() * w.width);
    next.cloudDir = w.random() < 0.5 ? 1 : -1;
    next.cloudTimer = 0;
  }
  return next;
}

/** Stop any spell in progress and start the clear-sky countdown again. */
export function clearWeather(w: World, weather: Weather): Weather {
  return { ...weather, left: 0, wait: pick(w, WAIT_MIN, WAIT_MAX) };
}
