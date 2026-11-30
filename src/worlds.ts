// Random world generator. Builds a complete, settled landscape that stays put
// when the simulation starts running.
//
// What keeps a generated world from collapsing:
//   - Terrain is stone under a thin powder crust, and the crust surface never
//     steps by more than one cell between neighbours, so no grain has an empty
//     diagonal to slide into. A column that would break this is left as bare
//     stone, which is solid and cannot move.
//   - Every liquid sits in a basin whose floor and walls are solid, with a rim
//     one cell above the waterline and a bare-stone margin so no powder ever
//     touches the liquid (soil would soak it, sand would drink it).
//   - Ore and gravel pockets sit fully enclosed in rock.
// Everything is driven by the seed, so a seed always gives the same world.
import type { MaterialName } from "./materials";
import { clearWorld, idOf, makeRandom, setCell, stepWorld, type World } from "./sim";

export type WorldTheme = "meadow" | "desert" | "tundra" | "canyon" | "volcanic" | "swamp" | "glacial";
export const THEMES: readonly WorldTheme[] = [
  "meadow", "desert", "tundra", "canyon", "volcanic", "swamp", "glacial",
];

type Rng = () => number;

interface LiquidKind {
  readonly fill: MaterialName;
  /** Basin lining; acid needs a wall it cannot etch. */
  readonly lining: MaterialName;
}

const WATER: LiquidKind = { fill: "Water", lining: "Stone" };

/**
 * Bare-stone columns either side of a basin's wall. Bigger lakes need a wider
 * margin so the crust never reaches the water, and the shelf also gives the
 * lake room to widen without breaking the step-of-one crust rule.
 */
const LAKE_SHELF = 4;

const THEME_LIQUIDS: Record<WorldTheme, readonly LiquidKind[]> = {
  meadow: [WATER, WATER, WATER],
  desert: [WATER, { fill: "Oil", lining: "Stone" }, { fill: "Tar", lining: "Stone" }],
  tundra: [WATER, { fill: "Mercury", lining: "Stone" }],
  canyon: [WATER, { fill: "Acid", lining: "Obsidian" }, { fill: "Oil", lining: "Stone" }],
  // Lava melts Stone, Glass, Clay, Obsidian and Metal, so its basins are cut
  // into bedrock: the only solid nothing in the board reacts with. Measured: a
  // bedrock-lined lava pool keeps its exact level and cell count indefinitely.
  volcanic: [{ fill: "Lava", lining: "Bedrock" }, { fill: "Lava", lining: "Bedrock" }, { fill: "Oil", lining: "Stone" }],
  swamp: [{ fill: "Tar", lining: "Stone" }, { fill: "Water", lining: "Stone" }, { fill: "Acid", lining: "Obsidian" }],
  glacial: [{ fill: "Water", lining: "Stone" }, { fill: "Mercury", lining: "Stone" }],
};

function between(rng: Rng, lo: number, hi: number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Surface height per column, smooth enough that powder rests on it. */
function buildHeights(w: World, rng: Rng, theme: WorldTheme): number[] {
  const H = w.height;
  const W = w.width;
  const canyon = theme === "canyon";
  const volcanic = theme === "volcanic";
  const base = H * (canyon ? 0.58 : volcanic ? 0.6 : theme === "glacial" ? 0.62 : 0.66);
  const amp =
    H * (theme === "desert" ? 0.07 : canyon ? 0.12 : volcanic ? 0.13 : theme === "glacial" ? 0.11 : 0.09);
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;
  const f1 = (Math.PI * 2 * between(rng, 1, 2)) / W;
  const f2 = (Math.PI * 2 * between(rng, 3, 5)) / W;
  const f3 = (Math.PI * 2 * between(rng, 7, 11)) / W;
  const top: number[] = [];
  for (let x = 0; x < W; x++) {
    const v = Math.sin(x * f1 + p1) * 0.6 + Math.sin(x * f2 + p2) * 0.3 + Math.sin(x * f3 + p3) * 0.1;
    top.push(Math.round(base + v * amp));
  }
  const lo = Math.round(H * 0.3);
  const hi = H - 10;
  for (let x = 0; x < W; x++) top[x] = clamp(top[x]!, lo, hi);
  return top;
}

/** Limit the step between neighbours to one cell, both ways. */
function smooth(top: number[]): void {
  for (let pass = 0; pass < 2; pass++) {
    for (let x = 1; x < top.length; x++) top[x] = clamp(top[x]!, top[x - 1]! - 1, top[x - 1]! + 1);
    for (let x = top.length - 2; x >= 0; x--) top[x] = clamp(top[x]!, top[x + 1]! - 1, top[x + 1]! + 1);
  }
}

// Rock palettes per theme. The underground is the biggest area on screen, so
// it carries most of a theme's colour. Every material here is a solid, so the
// strata stay put and nothing falls into a cavern.
interface Palette {
  /** The bulk rock. */
  readonly main: MaterialName;
  /** Bands and lenses inside the main rock. */
  readonly band: readonly MaterialName[];
  /** The layer just under the powder crust. */
  readonly sub: MaterialName;
}

const PALETTES: Record<WorldTheme, Palette> = {
  meadow: { main: "Stone", band: ["Clay", "Limestone"], sub: "Soil" },
  desert: { main: "Limestone", band: ["Sand", "Stone"], sub: "Sand" },
  tundra: { main: "Stone", band: ["Ice", "Limestone"], sub: "Gravel" },
  canyon: { main: "Stone", band: ["Clay", "Limestone", "Gravel"], sub: "Sand" },
  volcanic: { main: "Obsidian", band: ["Bedrock", "Obsidian", "Bedrock"], sub: "Obsidian" },
  swamp: { main: "Clay", band: ["Stone", "Soil"], sub: "Soil" },
  glacial: { main: "Stone", band: ["Ice", "Glass", "Ice"], sub: "Snow" },
};

/** Which liquids pool underground, and how likely a cavern is to hold one. */
const UNDERGROUND_POOL: Record<WorldTheme, { kind: LiquidKind; chance: number }> = {
  meadow: { kind: WATER, chance: 0.45 },
  desert: { kind: { fill: "Oil", lining: "Stone" }, chance: 0.5 },
  tundra: { kind: WATER, chance: 0.4 },
  canyon: { kind: WATER, chance: 0.5 },
  volcanic: { kind: { fill: "Lava", lining: "Bedrock" }, chance: 0.8 },
  swamp: { kind: { fill: "Tar", lining: "Stone" }, chance: 0.7 },
  glacial: { kind: WATER, chance: 0.6 },
};

/**
 * Build the rock column under one theme: a sub-layer under the crust, then
 * wavy strata, then a deep floor band. Strata follow a slow sine so they are
 * never the same straight lines twice, and each theme uses different rock.
 */
function buildStrata(
  w: World,
  rng: Rng,
  theme: WorldTheme,
  top: readonly number[],
  bare: readonly boolean[],
  crustDepth: number,
): void {
  const W = w.width;
  const H = w.height;
  const floor = H - 1;
  const pal = PALETTES[theme];

  // Strata wobble: two long waves with a per-column offset.
  const amp = between(rng, 3, 7);
  const phase = rng() * Math.PI * 2;
  const freq = (Math.PI * 2 * between(rng, 1, 3)) / Math.max(20, W);
  // Bands of one or two cells, with a run of plain rock between each band.
  // Thick bands made the underground read as a layer cake.
  const bandW = between(rng, 1, 2);
  const gap = between(rng, 4, 9);
  const subDepth = between(rng, 2, 3);
  const period = pal.band.length * (bandW + gap);
  const seedPhase = rng() * 1000;

  // The deep band near the floor, which reads as the bedrock layer.
  const deepStart = floor - between(rng, 5, 9);

  for (let x = 0; x < W; x++) {
    const t = top[x]!;
    const wobble = Math.round(Math.sin(x * freq + phase) * amp);
    for (let y = t; y < floor; y++) {
      const depth = y - t;
      let mat: MaterialName;
      if (depth < crustDepth) {
        mat = bare[x] ? pal.main : crustMatFor(theme);
      } else if (depth < crustDepth + subDepth) {
        mat = pal.sub;
      } else if (y >= deepStart) {
        // A darker, denser floor band; volcanic worlds get bedrock.
        mat = theme === "volcanic" ? "Bedrock" : pal.main;
      } else {
        // One band per cycle, not one per material: each cycle picks a band
        // material by position so the rock has occasional lenses, not stripes.
        const s = (y + wobble + W) % period;
        if (s < bandW) {
          const which = Math.floor((y + wobble + W) / period) % pal.band.length;
          mat = pal.band[which]!;
        } else {
          // Sparse texture in the bulk rock, so a large area is not one flat
          // colour. Deterministic from the seed, so a seed still repeats.
          const n = Math.sin(x * 12.9898 + y * 78.233 + seedPhase) * 43758.5453;
          mat = n - Math.floor(n) < 0.022 ? pal.band[0]! : pal.main;
        }
      }
      setCell(w, x, y, mat);
    }
    setCell(w, x, floor, "Bedrock");
  }
}

function crustMatFor(theme: WorldTheme): MaterialName {
  switch (theme) {
    case "meadow":
    case "swamp":
      return "Soil";
    case "desert":
      return "Sand";
    case "glacial":
      return "Snow";
    default:
      return "Gravel";
  }
}

/**
 * Carve caverns into the rock. Each is an ellipse with a jagged edge, kept
 * clear of the surface, the lakes and the world edges. A cavern deep enough
 * may hold an underground pool, which is lined so it cannot drain.
 */
function carveCaverns(
  w: World,
  rng: Rng,
  theme: WorldTheme,
  top: readonly number[],
  lakes: readonly Lake[],
): void {
  const W = w.width;
  const H = w.height;
  const floor = H - 1;
  const count = Math.max(3, Math.floor(W / 16));
  const pool = UNDERGROUND_POOL[theme];
  const lavaId = idOf("Lava");
  let made = 0;

  for (let attempt = 0; attempt < count * 8 && made < count; attempt++) {
    // Size classes: mostly small and medium pockets, the odd big chamber.
    const roll = rng();
    let rx: number;
    let ry: number;
    if (roll < 0.4) {
      rx = between(rng, 3, 6);
      ry = between(rng, 2, 4);
    } else if (roll < 0.78) {
      rx = between(rng, 7, 11);
      ry = between(rng, 4, 6);
    } else {
      rx = between(rng, 13, 20);
      ry = between(rng, 7, 11);
    }
    const x = between(rng, rx + 3, W - rx - 4);
    if (x <= rx + 3 || x >= W - rx - 4) continue;

    // Deep enough to stay under the crust, shallow enough to keep a floor.
    let lowestTop = 0;
    for (let xx = x - rx; xx <= x + rx; xx++) lowestTop = Math.max(lowestTop, top[xx]!);
    const yMin = lowestTop + 10 + ry;
    const yMax = floor - ry - 4;
    if (yMax <= yMin) continue;
    const y = between(rng, yMin, yMax);

    // Never cut into a lake's shelf or wall.
    if (lakes.some((l) => Math.abs(x - l.x0) < l.hw + rx + 12)) continue;

    const jag = between(rng, 0, 3);
    const holdPool = rng() < pool.chance;
    const poolDepth = holdPool ? Math.max(2, Math.round(ry * 0.8)) : 0;

    for (let dy = -ry; dy <= ry; dy++) {
      for (let dx = -rx; dx <= rx; dx++) {
        const px = x + dx;
        const py = y + dy;
        if (px < 1 || px >= W - 1 || py < 1 || py >= floor - 1) continue;
        // Ellipse with a wobbly radius so the cave is not a clean oval.
        const wob = 1 + (Math.sin(dx * 1.7 + dy * 2.3) * jag) / 12;
        const d = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
        if (d > wob) continue;
        // Keep a roof of rock above the cave.
        if (py - top[px]! < 8) continue;
        // The cave floor keeps a scatter of rubble, which reads as a cavern
        // rather than a hole cut in the picture.
        const onFloor = dy >= ry - 1;
        const rubble = theme === "desert" ? "Sand" : theme === "volcanic" ? "Obsidian" : "Gravel";
        setCell(w, px, py, onFloor && rng() < 0.5 ? rubble : null);
      }
    }

    // A pool in the floor of the cave. Built as a walled box: hollow the
    // bowl, line its floor, sides and both rim columns with the lining
    // material, then fill. Lava leaks through any gap, including diagonals,
    // so the lining is placed before the liquid and covers the rim too.
    if (holdPool && poolDepth > 0) {
      const surface = y + ry - poolDepth;
      const bowl: [number, number][] = [];
      for (let dy = -ry; dy <= ry; dy++) {
        for (let dx = -rx; dx <= rx; dx++) {
          const px = x + dx;
          const py = y + dy;
          if (px < 3 || px >= W - 3 || py < 3 || py >= floor - 3) continue;
          if (py < surface) continue;
          const d = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
          if (d > 0.85) continue;
          bowl.push([px, py]);
        }
      }
      if (bowl.length > 8) {
        // Hollow the bowl, and hollow one cell wider on every side so there is
        // room to build a wall rather than pouring against bare cave rock.
        const hollow = new Set<number>();
        for (const [px, py] of bowl) {
          for (const [ax, ay] of [[0, 0], [-1, 0], [1, 0], [0, 1]] as const) {
            const hx = px + ax;
            const hy = py + ay;
            if (hx < 2 || hx >= W - 2 || hy < 2 || hy >= floor - 2) continue;
            hollow.add(hy * W + hx);
            setCell(w, hx, hy, null);
          }
        }
        // Line every hollow cell that touches the bowl: floor, walls and rim.
        for (const i of hollow) {
          const hx = i % W;
          const hy = Math.floor(i / W);
          const inBowl = bowl.some(([bx, by]) => bx === hx && by === hy);
          if (inBowl) continue;
          setCell(w, hx, hy, pool.kind.lining);
        }
        // Fill the bowl itself.
        for (const [px, py] of bowl) setCell(w, px, py, pool.kind.fill);
      }
      if (pool.kind.fill === "Lava" && lavaId !== 0) {
        for (let dy = -ry - 3; dy <= ry + 3; dy++) {
          for (let dx = -rx - 3; dx <= rx + 3; dx++) {
            const px = x + dx;
            const py = y + dy;
            if (px < 0 || px >= W || py < 0 || py >= H) continue;
            const i = py * W + px;
            if (w.cells[i] === lavaId) w.origin[i] = lavaId;
          }
        }
      }
    }

    made++;
  }
}

interface Lake {
  readonly x0: number;
  readonly hw: number;
  readonly level: number;
  readonly depth: number;
  readonly kind: LiquidKind;
}

export function generateWorld(w: World, seed: number, theme?: WorldTheme): WorldTheme {
  const rng = makeRandom(seed ^ 0x9e3779b9);
  const chosen: WorldTheme = theme ?? THEMES[Math.floor(rng() * THEMES.length)]!;
  clearWorld(w);
  const W = w.width;
  const H = w.height;
  const floor = H - 1;

  const top = buildHeights(w, rng, chosen);
  smooth(top);

  // Lakes: flatten a shelf, then carve a basin into it.
  const lakes: Lake[] = [];
  const wantLakes = W > 150 ? between(rng, 2, 3) : between(rng, 1, 2);
  for (let attempt = 0; attempt < 16 && lakes.length < wantLakes; attempt++) {
    // Half-width: a lake now spans up to roughly half the screen. The cap
    // leaves room for the wall, the shelf and a second lake on a wide world.
    const hwCap = Math.max(11, Math.min(26, Math.floor(W / 3.6)));
    const hw = between(rng, 10, hwCap);
    const margin = hw + 8;
    if (W < margin * 2 + 2) continue;
    const x0 = between(rng, margin, W - 1 - margin);
    if (lakes.some((l) => Math.abs(l.x0 - x0) < l.hw + hw + 18)) continue;
    let level = 0;
    for (let x = x0 - hw - 4; x <= x0 + hw + 4; x++) level += top[x]!;
    level = Math.round(level / (hw * 2 + 9));
    const depth = clamp(between(rng, 6, 15), 6, Math.max(6, floor - level - 7));
    const pool = THEME_LIQUIDS[chosen];
    lakes.push({ x0, hw, level, depth, kind: pool[Math.floor(rng() * pool.length)]! });
    for (let x = x0 - hw - LAKE_SHELF; x <= x0 + hw + LAKE_SHELF; x++) top[x] = level;
  }
  smooth(top);
  for (const l of lakes) {
    for (let x = l.x0 - l.hw - LAKE_SHELF; x <= l.x0 + l.hw + LAKE_SHELF; x++) top[x] = l.level;
  }

  // Columns that must stay bare stone: lake shelves, plus any column whose
  // powder would have an empty diagonal beside it.
  const bare = new Array<boolean>(W).fill(false);
  for (const l of lakes) {
    for (let x = l.x0 - l.hw - LAKE_SHELF; x <= l.x0 + l.hw + LAKE_SHELF; x++) bare[x] = true;
  }
  if (chosen === "canyon") {
    for (let x = 0; x < W; x++) if (rng() < 0.0 || top[x]! < H * 0.5) bare[x] = true;
  }
  for (let x = 0; x < W; x++) {
    if (bare[x]) continue;
    for (const nx of [x - 1, x + 1]) {
      if (nx >= 0 && nx < W && top[nx]! - top[x]! >= 2) bare[x] = true;
    }
  }

  const crustDepth = chosen === "desert" ? 5 : chosen === "glacial" ? 4 : 3;

  // Rock: a themed palette, wavy strata, and a sub-layer under the crust.
  buildStrata(w, rng, chosen, top, bare, crustDepth);

  // Basins.
  for (const l of lakes) {    const wallL = l.x0 - l.hw;
    const wallR = l.x0 + l.hw;
    for (let x = wallL + 1; x <= wallR - 1; x++) {
      // Wide, flat-bottomed bowl: steep at the rim, almost level in the middle,
      // so a bigger lake reads as a lake rather than a deep narrow pit.
      const u = (x - l.x0) / l.hw;
      const bowl = 1 - Math.pow(Math.abs(u), 1.6);
      const bottom = l.level + 2 + Math.round(l.depth * bowl);
      for (let y = l.level; y < bottom; y++) setCell(w, x, y, y === l.level ? null : l.kind.fill);
      // Floor and its second row use the lining so acid has nothing to eat,
      // and the second row matters: lava slides sideways along a one-cell
      // floor and escapes under the shelf.
      setCell(w, x, bottom, l.kind.lining);
      setCell(w, x, bottom + 1, l.kind.lining);
    }
    // The wall reaches the deepest point of the bowl plus a margin, not the
    // world floor: a full-height column of one material reads as a drawn line
    // through the rock rather than a basin wall. It also stops one cell below
    // the waterline, so its top does not show as a notch in the shelf.
    for (const wx of [wallL, wallR]) {
      const deepest = l.level + 2 + l.depth + 3;
      for (let y = l.level + 1; y < Math.min(floor, deepest); y++) setCell(w, wx, y, l.kind.lining);
    }
    // Line the whole underside of the shelf either side of the wall, so no
    // liquid can slide out under the crust at the lake's edge.
    for (const dir of [-1, 1] as const) {
      const edge = dir < 0 ? wallL : wallR;
      for (let k = 1; k <= LAKE_SHELF; k++) {
        const x = edge + dir * k;
        if (x < 1 || x >= W - 1) continue;
        for (let y = l.level; y <= l.level + 3; y++) {
          if (y < 1 || y >= floor) continue;
          if (w.cells[y * W + x] === 0) setCell(w, x, y, l.kind.lining);
        }
      }
    }
  }

  // Caverns, some holding an underground pool. Carved before the lava is
  // marked, so a cavern pool's lava is marked too.
  carveCaverns(w, rng, chosen, top, lakes);

  // Ore and gravel pockets, fully inside rock.
  const ores: readonly MaterialName[] =
    chosen === "desert"
      ? ["Salt", "Iron Ore", "Gold", "Sulphur"]
      : chosen === "volcanic"
        ? ["Iron Ore", "Sulphur", "Coal", "Obsidian", "Gold"]
        : chosen === "swamp"
          ? ["Clay", "Coal", "Sulphur", "Iron Ore", "Gravel"]
          : ["Coal", "Iron Ore", "Gold", "Sulphur", "Gravel", "Salt"];
  const pockets = Math.max(3, Math.floor(W / 14));
  for (let k = 0; k < pockets; k++) {
    const x = between(rng, 4, W - 5);
    const r = between(rng, 1, 3);
    const y = between(rng, top[x]! + crustDepth + 5, floor - 4);
    if (y + r >= floor - 1) continue;
    if (lakes.some((l) => Math.abs(x - l.x0) <= l.hw + LAKE_SHELF + 6)) continue;
    // Do not seed ore into an open cavern.
    if (w.cells[y * W + x] === 0) continue;
    const ore = ores[Math.floor(rng() * ores.length)]!;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r + 1) continue;
        const px = x + dx;
        const py = y + dy;
        if (px < 1 || px >= W - 1 || py <= top[px]! + crustDepth + 2 || py >= floor - 1) continue;
        setCell(w, px, py, ore);
      }
    }
  }

  // Surface dressing on crust columns.
  let lastTree = -99;
  for (let x = 3; x < W - 3; x++) {
    if (bare[x]) continue;
    if (chosen === "meadow" && x - lastTree >= 7 && rng() < 0.14) {
      const h = between(rng, 4, 7);
      for (let i = 1; i <= h; i++) setCell(w, x, top[x]! - i, "Wood");
      const bx = rng() < 0.5 ? -1 : 1;
      setCell(w, x + bx, top[x]! - h, "Wood");
      setCell(w, x - bx, top[x]! - h + 1, "Wood");
      lastTree = x;
    }
    if (chosen === "desert" && rng() < 0.05) {
      for (let dx = 0; dx < 5 && x + dx < W - 1; dx++) {
        if (bare[x + dx]) break;
        for (let i = 0; i < 2; i++) setCell(w, x + dx, top[x + dx]! + i, "Salt");
      }
    }
    if (chosen === "tundra" && rng() < 0.03) {
      for (let i = 1; i <= 2; i++) setCell(w, x, top[x]! - i, "Ice");
    }
    // Volcanic: sulphur vents on the crust and the odd obsidian shard.
    if (chosen === "volcanic") {
      if (rng() < 0.06) {
        setCell(w, x, top[x]! - 1, "Sulphur");
        if (rng() < 0.4) setCell(w, x, top[x]! - 2, "Sulphur");
      }
      if (rng() < 0.03) setCell(w, x, top[x]! - 1, "Obsidian");
    }
    // Swamp: dead wood stumps, and the odd toxic pocket venting from the crust.
    if (chosen === "swamp") {
      if (x - lastTree >= 9 && rng() < 0.1) {
        const h = between(rng, 2, 4);
        for (let i = 1; i <= h; i++) setCell(w, x, top[x]! - i, "Wood");
        lastTree = x;
      }
      if (rng() < 0.05) setCell(w, x, top[x]! - 1, "Toxic Gas");
    }
    // Glacial: snow banks and the occasional ice spike.
    if (chosen === "glacial") {
      if (rng() < 0.07) {
        for (let i = 1; i <= between(rng, 1, 3); i++) setCell(w, x, top[x]! - i, "Snow");
      }
      if (rng() < 0.03) {
        const h = between(rng, 2, 4);
        for (let i = 1; i <= h; i++) setCell(w, x, top[x]! - i, "Ice");
      }
    }
  }
  // Any lava in a generated world is scenery, so mark it as world lava: the
  // sim keeps those cells hot instead of letting the pool crust over into
  // stone. Poured lava is unmarked and still cools, which is what the melting
  // rules assume. This runs last, after every feature and every surface prop,
  // because a later setCell would replace a lava cell and leave a cold one.
  const lavaId = idOf("Lava");
  if (lavaId !== 0) {
    for (let i = 0; i < w.cells.length; i++) {
      if (w.cells[i] === lavaId) w.origin[i] = lavaId;
    }
  }

  // Let loose grains find their resting places before the player sees it,
  // so the world is already still when it appears. The lava marking must come
  // first: during these ticks a world-lava cell with heat still present sets
  // into stone, so marking afterwards would leave cold pools behind.
  for (let t = 0; t < 300; t++) stepWorld(w);
  // Reactions during the settle can turn rock into new lava (Lava + Stone
  // melts, and a molten-metal splash can turn Limestone into lava). Those new
  // cells carry no marker, so a second pass marks them: otherwise they cool
  // into stone within seconds and the lake visibly shrinks.
  if (lavaId !== 0) {
    for (let i = 0; i < w.cells.length; i++) {
      if (w.cells[i] === lavaId) w.origin[i] = lavaId;
    }
  }
  w.tick = 0;
  return chosen;
}
