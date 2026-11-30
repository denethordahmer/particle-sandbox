/**
 * The world survives leaving and coming back, until the player asks for a new
 * one from Options. A small localStorage record holds the grid, the people and
 * the weather setting.
 *
 * The grid is run-length encoded: a settled world is mostly long runs of one
 * material, so a 100 x 166 world compresses to a few kilobytes. That matters
 * because localStorage caps out around 5 MB.
 */

import type { World } from "./sim";
import { createWorld } from "./sim";
import { MATERIAL_NAMES } from "./materials";

const KEY = "particle-sandbox/world/v1";

interface SavedPerson {
  x: number;
  y: number;
  dir: 1 | -1;
  /** Legacy tunic index, still read so old saves load. */
  tunic?: number;
  skin?: number;
  hairStyle?: number;
  hairColour?: number;
}

/** A placed scenery item: an id from the art catalogue and a cell anchor. */
interface SavedItem {
  id: string;
  /** The colourway drawn, if the piece has several. */
  variant?: string;
  x: number;
  y: number;
}

export interface SavedWorld {
  version: 1;
  width: number;
  height: number;
  /** Run-length encoded cell ids: [count, id, count, id, ...]. */
  runs: number[];
  people: SavedPerson[];
  /** Background wall cells, run-length encoded with the same scheme. */
  back?: number[];
  /** Furniture and ornaments, placed whole. */
  items?: SavedItem[];
  weather: boolean;
  savedAt: number;
}

export interface LoadResult {
  world: World;
  people: SavedPerson[];
  weather: boolean;
}

/** Turn a grid into [count, id, ...] runs. */
function encode(cells: Uint8Array): number[] {
  const runs: number[] = [];
  if (cells.length === 0) return runs;
  let id = cells[0]!;
  let count = 1;
  for (let i = 1; i < cells.length; i++) {
    const next = cells[i]!;
    if (next === id && count < 65535) {
      count++;
    } else {
      runs.push(count, id);
      id = next;
      count = 1;
    }
  }
  runs.push(count, id);
  return runs;
}

function decode(runs: readonly number[], into: Uint8Array): void {
  let at = 0;
  for (let i = 0; i + 1 < runs.length; i += 2) {
    const count = runs[i]!;
    const id = runs[i + 1]!;
    for (let k = 0; k < count && at < into.length; k++) into[at++] = id;
  }
}

export function saveWorld(
  world: World,
  people: readonly {
    x: number; y: number; dir: 1 | -1;
    tunic: number; skin: number; hairStyle: number; hairColour: number;
  }[],
  weatherOn: boolean,
): boolean {
  try {
    const record: SavedWorld = {
      version: 1,
      width: world.width,
      height: world.height,
      runs: encode(world.cells),
      back: encode(world.back),
      items: world.items.map((it) => ({ id: it.id, variant: it.variant, x: it.x, y: it.y })),
      people: people.map((p) => ({
        x: +p.x.toFixed(2), y: +p.y.toFixed(2), dir: p.dir, tunic: p.tunic,
        skin: p.skin, hairStyle: p.hairStyle, hairColour: p.hairColour,
      })),
      weather: weatherOn,
      savedAt: Date.now(),
    };
    localStorage.setItem(KEY, JSON.stringify(record));
    return true;
  } catch {
    // A full or blocked storage must never break the game.
    return false;
  }
}

export function loadWorld(): LoadResult | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const record = JSON.parse(raw) as SavedWorld;
    if (record.version !== 1) return null;
    if (!Number.isFinite(record.width) || !Number.isFinite(record.height)) return null;
    if (record.width < 1 || record.height < 1) return null;
    if (record.width * record.height > 400_000) return null;
    if (!Array.isArray(record.runs) || !Array.isArray(record.people)) return null;

    // The roster can change between builds, so a cell id from an older save
    // may no longer exist. Clamp anything out of range to empty.
    const maxId = MATERIAL_NAMES.length;
    const runs: number[] = [];
    for (let i = 0; i + 1 < record.runs.length; i += 2) {
      const id = record.runs[i + 1]!;
      runs.push(record.runs[i]!, id >= 0 && id <= maxId ? id : 0);
    }

    const world = createWorld(record.width, record.height, 1);
    decode(runs, world.cells);
    // Older saves have no back layer or items; both are optional.
    if (Array.isArray(record.back)) {
      const backRuns: number[] = [];
      for (let i = 0; i + 1 < record.back.length; i += 2) {
        const id = record.back[i + 1]!;
        backRuns.push(record.back[i]!, id >= 0 && id <= maxId ? id : 0);
      }
      decode(backRuns, world.back);
    }
    if (Array.isArray(record.items)) {
      for (const it of record.items) {
        if (!it || typeof it.id !== "string") continue;
        if (!Number.isFinite(it.x) || !Number.isFinite(it.y)) continue;
        world.items.push({
          id: it.id,
          variant: typeof it.variant === "string" ? it.variant : undefined,
          x: Math.trunc(it.x),
          y: Math.trunc(it.y),
        });
      }
    }
    return { world, people: record.people, weather: record.weather === true };
  } catch {
    return null;
  }
}

export function hasSavedWorld(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function forgetWorld(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to do: a blocked storage simply means nothing was saved.
  }
}
