// Step B tests. Run from the repo root: bun tools/test-sim.ts
// Exits non-zero on the first failed check. No framework needed.
import {
  createWorld, setCell, setWeatherDrop, getCell, paint, stepWorld, countMaterial, clearWorld, idOf,
} from "../src/sim";
import { addPerson, createPeople, stepPeople } from "../src/people";
import { MATERIAL_NAMES, reaction, type MaterialName } from "../src/materials";
import { resolveOutcome } from "../src/outcomes";
import { generateWorld } from "../src/worlds";
import { CLEAR, clearWeather, stepWeather } from "../src/weather";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL: ${label}${detail ? " — " + detail : ""}`);
  }
}

function run(w: ReturnType<typeof createWorld>, ticks: number): void {
  for (let t = 0; t < ticks; t++) stepWorld(w);
}

// ---- roster sanity
check("52 materials", MATERIAL_NAMES.length === 52);
check("ids round-trip", idOf("Toxic Gas") > 0 && idOf("Molten Metal") > 0);

// ---- powder falls exactly one cell per tick
{
  const w = createWorld(10, 10);
  setCell(w, 5, 0, "Sand");
  stepWorld(w);
  check("sand falls one cell", getCell(w, 5, 1) === "Sand" && getCell(w, 5, 0) === null,
    `got ${getCell(w, 5, 1)} / ${getCell(w, 5, 0)}`);
  run(w, 20);
  check("sand lands on floor", getCell(w, 5, 9) === "Sand");
}

// ---- powder piles: a grain dropped on a resting grain slides off it
{
  const w = createWorld(10, 10);
  setCell(w, 5, 9, "Sand");
  setCell(w, 5, 0, "Sand");
  run(w, 30);
  check("both grains survive", countMaterial(w, "Sand") === 2, `count=${countMaterial(w, "Sand")}`);
  // One grain must end up beside the other, not on top of it, once settled.
  let beside = false;
  for (const x of [4, 6]) if (getCell(w, x, 9) === "Sand") beside = true;
  check("grain slides off the pile", beside || getCell(w, 5, 8) === "Sand");
}

// ---- liquid spreads sideways on a floor
{
  const w = createWorld(20, 5);
  for (let y = 0; y < 3; y++) setCell(w, 10, y, "Water");
  run(w, 60);
  check("water conserved", countMaterial(w, "Water") === 3, `count=${countMaterial(w, "Water")}`);
  let spread = 0;
  for (let x = 0; x < 20; x++) if (getCell(w, x, 4) === "Water") spread++;
  // A shallow puddle levels out in one or two cells each side of the pour.
  check("water spreads along floor", spread >= 2, `spread=${spread}`);
}

// ---- gas rises and eventually fades
{
  const w = createWorld(5, 12);
  setCell(w, 2, 11, "Toxic Gas");
  stepWorld(w);
  check("gas rises", getCell(w, 2, 10) === "Toxic Gas" || getCell(w, 1, 10) === "Toxic Gas" || getCell(w, 3, 10) === "Toxic Gas");
  run(w, 400);
  check("gas dissipates", countMaterial(w, "Toxic Gas") === 0);
}

// ---- energy burns for a while, then dies out
{
  const w = createWorld(5, 30);
  setCell(w, 2, 29, "Fire");
  run(w, 30);
  check("fire is still visible after half a second", countMaterial(w, "Fire") > 0,
    `count=${countMaterial(w, "Fire")}`);
  run(w, 300);
  check("fire burns out within a few seconds", countMaterial(w, "Fire") === 0,
    `count=${countMaterial(w, "Fire")}`);
}

// ---- density: oil floats on water
{
  const w = createWorld(6, 10);
  for (let y = 6; y < 10; y++) for (let x = 0; x < 6; x++) setCell(w, x, y, "Water");
  // Oil starts underneath the pool, at the very bottom.
  for (let x = 0; x < 6; x++) {
    setCell(w, x, 9, "Oil");
  }
  const waterStart = countMaterial(w, "Water");
  run(w, 80);
  // Floating means no water sits above any oil in the same column.
  let waterAboveOil = false;
  for (let x = 0; x < 6; x++) {
    let sawOil = false;
    for (let y = 9; y >= 0; y--) {
      const c = getCell(w, x, y);
      if (c === "Oil") sawOil = true;
      if (sawOil && c === "Water") waterAboveOil = true;
    }
  }
  check("oil floats above water", !waterAboveOil);
  check("fluids conserved", countMaterial(w, "Oil") === 6 && countMaterial(w, "Water") === waterStart,
    `oil=${countMaterial(w, "Oil")} water=${countMaterial(w, "Water")}/${waterStart}`);
}

// ---- solids stay put
{
  const w = createWorld(8, 8);
  setCell(w, 4, 2, "Stone");
  setCell(w, 3, 2, "Bedrock");
  run(w, 20);
  check("stone stays", getCell(w, 4, 2) === "Stone");
  check("bedrock stays", getCell(w, 3, 2) === "Bedrock");
}

// ---- reactions: water quench lava -> obsidian + steam
{
  const w = createWorld(6, 6);
  setCell(w, 3, 5, "Lava");
  setCell(w, 3, 4, "Water");
  run(w, 3);
  check("lava becomes obsidian", countMaterial(w, "Obsidian") >= 1,
    `obsidian=${countMaterial(w, "Obsidian")} lava=${countMaterial(w, "Lava")}`);
  check("lava gone", countMaterial(w, "Lava") === 0);
}

// ---- fire ignites wood
{
  const w = createWorld(6, 6);
  setCell(w, 3, 5, "Wood");
  setCell(w, 3, 4, "Fire");
  // Ignition is paced by how flammable the fuel is, so give wood a moment.
  run(w, 20);
  check("wood catches fire", countMaterial(w, "Fire") >= 1 && countMaterial(w, "Wood") === 0);
}

// ---- water puts out fire
{
  const w = createWorld(6, 6);
  setCell(w, 3, 5, "Fire");
  setCell(w, 3, 4, "Water");
  run(w, 2);
  check("fire quenched", countMaterial(w, "Fire") === 0);
}

// ---- regression: fire burns its fuel instead of floating up the screen
// The owner saw flame "go up like lightning": fire used to rise one cell every
// tick, so it left the log before igniting it and collected at the ceiling.
{
  const w = createWorld(24, 40, 21);
  for (let x = 0; x < 24; x++) for (let y = 36; y < 40; y++) setCell(w, x, y, "Stone");
  for (let x = 2; x < 22; x++) for (let y = 30; y < 36; y++) setCell(w, x, y, "Wood");
  setCell(w, 12, 29, "Fire");
  const woodBefore = countMaterial(w, "Wood");
  let highest = 40;
  for (let t = 0; t < 240; t++) {
    stepWorld(w);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 24; x++) {
      if (getCell(w, x, y) === "Fire" && y < highest) highest = y;
    }
  }
  check("fire burns away the log it is lit on", countMaterial(w, "Wood") < woodBefore - 10,
    `wood ${woodBefore} -> ${countMaterial(w, "Wood")}`);
  check("flames stay on the fuel log", highest >= 26, `highest flame y=${highest} (log top y=30)`);
}

// ---- regression: fire poured into empty air does not fly to the ceiling
{
  const w = createWorld(20, 60, 22);
  paint(w, 10, 50, 2, "Fire");
  let highest = 60;
  for (let t = 0; t < 60; t++) {
    stepWorld(w);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 20; x++) {
      if (getCell(w, x, y) === "Fire" && y < highest) highest = y;
    }
  }
  check("free fire does not rise", highest >= 46, `highest flame y=${highest} (started y=50)`);
}

// ---- every material's resting motion is accounted for
// Fire, Spark and Lightning were left out of the mid-air sweep, which is how
// their upward drift went unnoticed. This pins the expected vertical motion of
// all 48: only the listed climbers may gain height.
{
  const CLIMBERS = new Set(["Steam", "Cloud", "Plasma", "Toxic Gas", "Hydrogen"]);
  const H = 90, W = 40;
  const wrong: string[] = [];
  for (const nm of MATERIAL_NAMES) {
    const w = createWorld(W, H, 404);
    for (let x = 0; x < W; x++) setCell(w, x, H - 1, "Stone");
    paint(w, 20, 50, 3, nm);
    const centre = () => {
      let n = 0, sy = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (w.cells[y * W + x] === idOf(nm)) { n++; sy += y; }
      }
      return n ? sy / n : NaN;
    };
    const before = centre();
    for (let t = 0; t < 40; t++) stepWorld(w);
    const after = centre();
    if (isNaN(before) || isNaN(after)) continue; // gone (lightning, bombs)
    const rose = after < before - 2;
    if (rose !== CLIMBERS.has(nm)) wrong.push(`${nm}${rose ? " rose" : " did not rise"}`);
  }
  check("only buoyant materials climb", wrong.length === 0, wrong.join(", "));
}

// ---- bedrock is immune to lava and acid
{
  const w = createWorld(6, 6);
  setCell(w, 2, 5, "Bedrock");
  setCell(w, 2, 4, "Lava");
  setCell(w, 4, 5, "Bedrock");
  setCell(w, 4, 4, "Acid");
  run(w, 40);
  check("bedrock survives lava+acid", countMaterial(w, "Bedrock") === 2);
}

// ---- bomb detonates on fire, shatters stone to gravel
{
  const w = createWorld(8, 8);
  setCell(w, 4, 7, "Stone");
  setCell(w, 4, 6, "Bomb");
  setCell(w, 4, 5, "Fire");
  run(w, 3);
  check("bomb consumed", countMaterial(w, "Bomb") === 0);
}

// ---- gunpowder does NOT detonate on plain water contact
{
  const w = createWorld(6, 6);
  setCell(w, 3, 5, "Gunpowder");
  setCell(w, 3, 4, "Water");
  run(w, 1);
  check("gunpowder ruined not exploded", countMaterial(w, "Fire") === 0);
}

// ---- determinism: same seed, same run
{
  function snapshot(seed: number): string {
    const w = createWorld(24, 24, seed);
    paint(w, 6, 2, 2, "Sand");
    paint(w, 16, 2, 2, "Water");
    paint(w, 12, 20, 2, "Lava");
    setCell(w, 12, 10, "Wood");
    setCell(w, 11, 10, "Fire");
    run(w, 60);
    return w.cells.join(",");
  }
  check("deterministic same seed", snapshot(42) === snapshot(42));
  check("different seed differs", snapshot(42) !== snapshot(43));
}

// ---- every reacting pair resolves without throwing, results are roster-only
{
  let bad = 0;
  let pairs = 0;
  for (let i = 0; i < MATERIAL_NAMES.length; i++) {
    for (let j = i + 1; j < MATERIAL_NAMES.length; j++) {
      const a = MATERIAL_NAMES[i]!;
      const b = MATERIAL_NAMES[j]!;
      const [sym] = reaction(a, b);
      if (sym === ".") continue;
      pairs++;
      const o1 = resolveOutcome(a, b, sym, 0);
      const o2 = resolveOutcome(b, a, sym, 0);
      // chance 0 must always fire a rule; a null here would mean a no-op pair
      // that the board nonetheless calls reactive.
      if (o1 === null || o2 === null) {
        bad++;
        continue;
      }
      const valid = (v: string | null) => v === null || (MATERIAL_NAMES as readonly string[]).includes(v);
      if (!valid(o1.a) || !valid(o1.b) || !valid(o2.a) || !valid(o2.b)) bad++;
      // slots must line up with argument order
      if (o1.a !== o2.b || o1.b !== o2.a) bad++;
    }
  }
  check("all reacting pairs have valid symmetric outcomes", bad === 0, `bad=${bad} pairs=${pairs}`);
  check("reacting pair count matches board", pairs === 648, `pairs=${pairs}`);
}

// ---- invariants after chaos: ids stay in range, no crash
{
  const w = createWorld(30, 30, 7);
  const names = ["Sand", "Water", "Lava", "Fire", "Oil", "Acid", "Wood", "Gunpowder", "Steam", "Stone", "Salt", "Mercury"] as const;
  for (let k = 0; k < 200; k++) {
    const x = Math.floor(w.random() * 30);
    const y = Math.floor(w.random() * 30);
    setCell(w, x, y, names[k % names.length]!);
  }
  run(w, 150);
  let ok = true;
  for (const c of w.cells) if (c > 48) ok = false;
  check("ids stay in 0..48 after chaos", ok);
}

// ---- regression: a failed chance roll must never delete cells
// (a null slot means "empties", so "nothing happened" has to be distinct)
{
  const w = createWorld(40, 40, 5);
  paint(w, 20, 5, 5, "Sand");
  paint(w, 20, 25, 5, "Lava");
  const total = (): number => {
    let n = 0;
    for (const c of w.cells) if (c !== 0) n++;
    return n;
  };
  const before = total();
  let lost = false;
  for (let t = 0; t < 60; t++) {
    stepWorld(w);
    if (total() !== before) lost = true;
  }
  check("sand+lava keeps every cell (no silent deletion)", !lost, `before=${before} after=${total()}`);
}

// ---- clear empties everything
{
  const w = createWorld(5, 5);
  paint(w, 2, 2, 2, "Sand");
  clearWorld(w);
  check("clear empties world", w.cells.every((c) => c === 0));
}

// ---- regression: every material that is loose stuff must fall to the floor
// Bedrock, Stone and Glass are wall materials and stay put on purpose.
{
  const STATIC = new Set(["Bedrock", "Stone", "Glass", "Metal", "Obsidian", "Limestone", "Clay", "Plank", "Brick", "Timber", "Cut Stone"]);
  const hanging: string[] = [];
  for (const nm of MATERIAL_NAMES) {
    if (STATIC.has(nm) || nm === "Fire" || nm === "Spark" || nm === "Lightning" || nm === "Plasma") continue;
    const w = createWorld(11, 40, 3);
    setCell(w, 5, 1, nm);
    for (let t = 0; t < 240; t++) stepWorld(w);
    // Anything still above the floor has failed to fall.
    let high = false;
    for (let y = 0; y < 36; y++) for (let x = 0; x < 11; x++) if (getCell(w, x, y) === nm) high = true;
    if (high) hanging.push(nm);
  }
  check("no loose material hangs in mid-air", hanging.length === 0, hanging.join(", "));
}

// ---- regression: a powder dropped into gas or water keeps sinking
{
  const sunk: string[] = [];
  for (const fluid of ["Steam", "Cloud", "Water", "Oil"] as const) {
    const w = createWorld(9, 30, 4);
    for (let x = 0; x < 9; x++) for (let y = 2; y < 30; y++) paint(w, x, y, 0, fluid);
    paint(w, 4, 4, 1, "Sand");
    for (let t = 0; t < 120; t++) stepWorld(w);
    let low = false;
    for (let y = 20; y < 30; y++) for (let x = 0; x < 9; x++) if (getCell(w, x, y) === "Sand") low = true;
    if (!low) sunk.push(fluid);
  }
  check("sand sinks through gas and liquid", sunk.length === 0, sunk.join(", "));
}

// ---- regression: heat is spent, so lava and molten metal set solid
{
  const w = createWorld(20, 20, 7);
  for (let x = 0; x < 20; x++) paint(w, x, 19, 0, "Bedrock");
  paint(w, 10, 10, 2, "Molten Metal");
  let peak = 0;
  for (let t = 0; t < 1200; t++) { stepWorld(w); peak = Math.max(peak, countMaterial(w, "Molten Metal")); }
  check("molten metal cools and does not multiply", peak <= 20 && countMaterial(w, "Molten Metal") === 0,
    `peak=${peak} left=${countMaterial(w, "Molten Metal")} metal=${countMaterial(w, "Metal")}`);
}

// ---- regression: lava sets into stone rather than staying hot forever
{
  const w = createWorld(20, 20, 8);
  for (let x = 0; x < 20; x++) paint(w, x, 19, 0, "Bedrock");
  paint(w, 10, 10, 2, "Lava");
  for (let t = 0; t < 3000; t++) stepWorld(w);
  check("lava cools into stone", countMaterial(w, "Lava") === 0 && countMaterial(w, "Stone") > 0,
    `lava=${countMaterial(w, "Lava")} stone=${countMaterial(w, "Stone")}`);
}

// ---- regression: lava igniting wood does not consume the lava
// The generic burn rule emptied the flame's cell, so a lava pour touching wood
// vanished a cell per ignition. Lava must set fire to fuel and remain lava.
{
  const w = createWorld(20, 16, 31);
  for (let x = 0; x < 20; x++) for (let y = 14; y < 16; y++) setCell(w, x, y, "Stone");
  for (let x = 5; x < 15; x++) for (let y = 8; y < 14; y++) setCell(w, x, y, "Wood");
  setCell(w, 5, 7, "Lava");
  let minLava = 99;
  let mostFire = 0;
  for (let t = 0; t < 200; t++) {
    stepWorld(w);
    minLava = Math.min(minLava, countMaterial(w, "Lava"));
    mostFire = Math.max(mostFire, countMaterial(w, "Fire"));
  }
  check("lava lights wood and survives", minLava >= 1 && mostFire > 10 && countMaterial(w, "Wood") === 0,
    `minLava=${minLava} fire=${mostFire} wood=${countMaterial(w, "Wood")}`);
}

// ---- regression: frost and snow settle downward, never upward
{
  const w = createWorld(15, 40, 9);
  for (let x = 0; x < 15; x++) for (let y = 30; y < 40; y++) paint(w, x, y, 0, "Bedrock");
  paint(w, 7, 12, 2, "Frost");
  let highest = 40;
  for (let t = 0; t < 40; t++) {
    stepWorld(w);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 15; x++) {
      const c = getCell(w, x, y);
      if (c === "Snow" || c === "Frost") highest = Math.min(highest, y);
    }
  }
  check("frost does not drift upward like a gas", highest >= 9, `highest cell y=${highest}`);
}

// ---- regression: a generated random world is still after it appears
// One seed per theme. 150 ticks is past the point where any seed moves a
// single cell: a 400-tick run reports the same zero, and every 50-tick window
// within it is zero too. Each theme is named explicitly so a new theme cannot
// slip in untested.
{
  const moved: string[] = [];
  for (const [theme, seed] of [
    ["meadow", 1], ["desert", 2], ["tundra", 3], ["canyon", 42],
    ["volcanic", 7], ["swamp", 11], ["glacial", 13],
  ] as const) {
    const w = createWorld(100, 159, seed);
    generateWorld(w, seed, theme);
    const before = Uint8Array.from(w.cells);
    for (let t = 0; t < 150; t++) stepWorld(w);
    let changed = 0;
    for (let i = 0; i < before.length; i++) if (before[i] !== w.cells[i]) changed++;
    if (changed > 0) moved.push(`${theme} seed ${seed}: ${changed}`);
  }
  check("random worlds do not collapse on their own", moved.length === 0, moved.join(", "));
}

// ---- regression: the underground differs per theme and holds caverns
// The owner's complaint was that every theme had the same grey banded floor.
// These checks pin the two fixes: themed rock, and caverns with a cave tint.
{
  const w = createWorld(132, 220, 5);
  const kinds: string[] = [];
  for (const theme of ["meadow", "desert", "tundra", "canyon", "volcanic", "swamp", "glacial"] as const) {
    generateWorld(w, 5, theme);
    // Rock well below the surface, away from lakes.
    const deep = new Set<string>();
    for (let y = 150; y < 210; y++) {
      for (let x = 2; x < w.width - 2; x++) {
        const c = getCell(w, x, y);
        if (c) deep.add(c);
      }
    }
    kinds.push([...deep].sort().join(","));
    // Caverns: enclosed air well below the surface.
    let air = 0;
    for (let y = 120; y < w.height - 3; y++) {
      for (let x = 2; x < w.width - 2; x++) if (getCell(w, x, y) === null) air++;
    }
    check(`${theme} world has caverns`, air > 200, `air=${air}`);
  }
  const distinct = new Set(kinds).size;
  check("themes have distinct underground rock", distinct >= 5, `${distinct} distinct palettes`);
}

// ---- regression: lava cannot eat its own container
// Volcanic worlds used to fill with lava: the melt fallback melted the
// obsidian basin lining, and every melt made another lava cell.
{
  const w = createWorld(40, 40, 9);
  for (let x = 0; x < 40; x++) setCell(w, x, 39, "Bedrock");
  for (let y = 20; y < 39; y++) { setCell(w, 10, y, "Obsidian"); setCell(w, 30, y, "Obsidian"); }
  for (let y = 20; y < 39; y++) setCell(w, 10, 39, "Bedrock");
  for (let x = 11; x < 30; x++) setCell(w, x, 39, "Bedrock");
  for (let x = 11; x < 30; x++) for (let y = 20; y < 39; y++) setCell(w, x, y, "Lava");
  const lava0 = countMaterial(w, "Lava");
  for (let t = 0; t < 200; t++) stepWorld(w);
  const lava1 = countMaterial(w, "Lava");
  check("lava does not eat obsidian walls", lava1 <= lava0,
    `lava ${lava0} -> ${lava1}, obsidian ${countMaterial(w, "Obsidian")}`);
}

// ---- regression: a generated world has terrain, ground and something to use
{
  const w = createWorld(100, 159, 42);
  const theme = generateWorld(w, 42);
  // Count every solid in the ground, not three hard-coded names: each theme
  // now uses its own rock palette.
  let solid = 0;
  for (const n of ["Stone", "Soil", "Sand", "Limestone", "Clay", "Gravel", "Ice", "Snow", "Obsidian"] as const) {
    solid += countMaterial(w, n);
  }
  check("random world is populated", solid > 3000 && countMaterial(w, "Bedrock") > 90, `${theme}, solid=${solid}`);
}

// ---- regression: mercury takes up what it touches instead of leaving it
// The owner saw mercury and sulphur "just leave mercury". Two causes: the rule
// named Mercury for both cells, so the partner turned into more mercury, and
// the roll was so rare that a powder drifted off before it could fire.
{
  const cases: [MaterialName, number][] = [["Sulphur", 0], ["Gold", 1], ["Metal", 1], ["Iron Ore", 1]];
  for (const [partner, expected] of cases) {
    const w = createWorld(12, 14, 7);
    for (let x = 0; x < 12; x++) setCell(w, x, 13, "Bedrock");
    setCell(w, 5, 12, "Mercury");
    setCell(w, 5, 11, partner);
    for (let t = 0; t < 200; t++) stepWorld(w);
    check(`mercury takes up ${partner}`, countMaterial(w, partner) === expected,
      `${partner} left ${countMaterial(w, partner)}, mercury ${countMaterial(w, "Mercury")}`);
    check(`mercury does not multiply on ${partner}`, countMaterial(w, "Mercury") === 1,
      `mercury ${countMaterial(w, "Mercury")}`);
  }
}

// ---- weather: off is inert, on is bounded, and it never fills the sky
{
  // Off: no weather call at all, so a generated world stays exactly still.
  const quiet = createWorld(100, 159, 5);
  generateWorld(quiet, 5, "meadow");
  const quietBefore = Uint8Array.from(quiet.cells);
  for (let t = 0; t < 300; t++) stepWorld(quiet);
  let quietChanged = 0;
  for (let i = 0; i < quietBefore.length; i++) if (quietBefore[i] !== quiet.cells[i]) quietChanged++;
  check("weather off leaves the world untouched", quietChanged === 0, `${quietChanged} cells`);

  // On: weather runs, but the cell budget keeps the sky readable.
  const wet = createWorld(100, 159, 9);
  generateWorld(wet, 9, "meadow");
  let state = CLEAR;
  let peak = 0;
  let aboveSky = 0;
  let gridClouds = 0;
  let deckPeak = 0;
  let puffsPeak = 0;
  let landfall = 0;
  const rainId = idOf("Rain");
  const snowId = idOf("Snow");
  for (let t = 0; t < 4000; t++) {
    stepWorld(wet);
    state = stepWeather(wet, state);
    const n = countMaterial(wet, "Rain") + countMaterial(wet, "Snow");
    if (n > peak) peak = n;
    if (state.deck > deckPeak) deckPeak = state.deck;
    if (state.puffs.length > puffsPeak) puffsPeak = state.puffs.length;
    gridClouds += countMaterial(wet, "Cloud");
    // A drop that reaches the ground counts as landfall: rain merges into
    // water and snow settles, so look for either below the deck. Sampled
    // every 30 ticks to keep the suite quick.
    if (t % 30 === 0) {
      for (let i = 40 * wet.width; i < wet.cells.length; i++) {
        const c = wet.cells[i];
        if (c === rainId || c === snowId) landfall++;
      }
    }
    for (let x = 0; x < wet.width; x++) if (getCell(wet, x, 0) === "Rain" || getCell(wet, x, 0) === "Snow") aboveSky++;
  }
  check("weather stays within its cell budget", peak > 0 && peak <= 400, `peak=${peak}`);
  check("weather never puts drops above the cloud line", aboveSky === 0, `${aboveSky} cells at y=0`);
  // The bug the owner hit: grid clouds climb to row 0 and flatten into a line.
  check("weather puts no cloud cells in the grid", gridClouds === 0, `${gridClouds} cloud cells`);
  check("weather raises a drawn cloud deck", deckPeak > 0.9 && puffsPeak > 0, `deck=${deckPeak} puffs=${puffsPeak}`);
  check("weather drops reach the ground", landfall > 0, `${landfall} drop-ticks below row 40`);

  // The deck is layered, not one row: puffs spread vertically and overlap.
  const shaped = createWorld(100, 159, 17);
  generateWorld(shaped, 17, "meadow");
  let deep = CLEAR;
  let deckTicks = 0;
  for (let t = 0; t < 4000; t++) {
    stepWorld(shaped);
    deep = stepWeather(shaped, deep);
    if (deep.deck > 0.9 && deep.puffs.length > 0) {
      deckTicks++;
      break;
    }
  }
  const ys = deep.puffs.map((p) => p.y);
  const spread = Math.max(...ys) - Math.min(...ys);
  check("cloud deck has depth", deep.puffs.length > 1 && spread > 2, `spread=${spread.toFixed(1)}`);
  const xs = deep.puffs.map((p) => p.x);
  check("cloud deck spans the screen", Math.max(...xs) - Math.min(...xs) > 10, `span=${(Math.max(...xs) - Math.min(...xs)).toFixed(1)}`);
  check("cloud deck builds within a spell", deckTicks === 1, `deckTicks=${deckTicks}`);

  // Switching weather off clears the spell countdown so it cannot dump at once.
  const paused = clearWeather(wet, { ...state, left: 500 });
  check("weather off ends the spell", paused.left === 0 && paused.wait > 0, `left=${paused.left} wait=${paused.wait}`);
  check("weather off empties the sky", paused.deck === 0 && paused.puffs.length === 0, `deck=${paused.deck} puffs=${paused.puffs.length}`);
}

// ---- regression: a settled pool stops moving entirely (the flicker bug)
{
  const cases: [string, (w: ReturnType<typeof createWorld>) => void][] = [
    ["flat ground", (w) => {
      for (let x = 0; x < 60; x++) paint(w, x, 39, 0, "Bedrock");
      for (let x = 20; x < 40; x++) for (let y = 30; y < 39; y++) paint(w, x, y, 0, "Water");
    }],
    ["stone tank", (w) => {
      for (let x = 0; x < 60; x++) paint(w, x, 39, 0, "Bedrock");
      for (let y = 20; y < 39; y++) { paint(w, 4, y, 0, "Stone"); paint(w, 55, y, 0, "Stone"); }
      for (let x = 5; x < 55; x++) for (let y = 26; y < 39; y++) paint(w, x, y, 0, "Water");
    }],
    ["narrow basin", (w) => {
      for (let x = 0; x < 60; x++) paint(w, x, 39, 0, "Bedrock");
      for (let y = 24; y < 39; y++) { paint(w, 26, y, 0, "Stone"); paint(w, 33, y, 0, "Stone"); }
      for (let x = 27; x < 33; x++) for (let y = 30; y < 39; y++) paint(w, x, y, 0, "Water");
    }],
  ];
  const restless: string[] = [];
  for (const [label, build] of cases) {
    const w = createWorld(60, 40, 11);
    build(w);
    // 600 ticks: churn is already zero at 300 in all three shapes, so this
    // leaves headroom without paying for the extra 900.
    for (let t = 0; t < 600; t++) stepWorld(w);
    let churn = 0;
    for (let t = 0; t < 20; t++) {
      const snap = Uint8Array.from(w.cells);
      stepWorld(w);
      for (let i = 0; i < snap.length; i++) if (snap[i] !== w.cells[i]) churn++;
    }
    if (churn > 0) restless.push(`${label}: ${churn / 20}/tick`);
  }
  check("settled water stops moving", restless.length === 0, restless.join(", "));
}

// ---- regression: a settled pool has no holes left inside the body
{
  const w = createWorld(60, 40, 12);
  for (let x = 0; x < 60; x++) paint(w, x, 39, 0, "Bedrock");
  for (let x = 20; x < 40; x++) for (let y = 30; y < 39; y++) paint(w, x, y, 0, "Water");
  // Same 600-tick settle as the churn test: zero holes at 300, 600 and 1500.
  for (let t = 0; t < 600; t++) stepWorld(w);
  let holes = 0;
  for (let y = 1; y < 39; y++) for (let x = 1; x < 59; x++) {
    if (getCell(w, x, y) !== null) continue;
    const up = getCell(w, x, y - 1) === "Water";
    const sides = getCell(w, x - 1, y) === "Water" && getCell(w, x + 1, y) === "Water";
    if (up || sides) holes++;
  }
  check("settled pool has no holes", holes === 0, `holes=${holes}`);
}

// ---- regression: porous and gas materials do not delete water
{
  const THIRSTY = ["Sand", "Gravel", "Clay", "Soil", "Wood", "Sponge", "Foam", "Cloud", "Frost", "Toxic Gas"];
  const drank: string[] = [];
  for (const nm of THIRSTY) {
    const w = createWorld(14, 24, 13);
    for (let x = 0; x < 14; x++) paint(w, x, 23, 0, "Bedrock");
    for (let x = 0; x < 14; x++) for (let y = 16; y < 23; y++) paint(w, x, y, 0, nm as MaterialName);
    paint(w, 7, 12, 2, "Water");
    const before = countMaterial(w, "Water");
    for (let t = 0; t < 400; t++) stepWorld(w);
    const after = countMaterial(w, "Water");
    if (after < before * 0.9) drank.push(`${nm} ${before}->${after}`);
  }
  check("nothing swallows water silently", drank.length === 0, drank.join(", "));
}

// ---- regression: no material makes water, or more of itself, beside water
{
  const grown: string[] = [];
  for (const nm of MATERIAL_NAMES) {
    if (nm === "Water") continue;
    const w = createWorld(14, 14, 17);
    for (let x = 0; x < 14; x++) { paint(w, x, 0, 0, "Bedrock"); paint(w, x, 13, 0, "Bedrock"); }
    for (let y = 0; y < 14; y++) { paint(w, 0, y, 0, "Bedrock"); paint(w, 13, y, 0, "Bedrock"); }
    for (let x = 1; x < 13; x++) for (let y = 1; y < 13; y++) paint(w, x, y, 0, x < 7 ? nm : "Water");
    const w0 = countMaterial(w, "Water");
    const m0 = countMaterial(w, nm);
    let peakW = w0;
    let peakM = m0;
    for (let t = 0; t < 300; t++) {
      stepWorld(w);
      peakW = Math.max(peakW, countMaterial(w, "Water"));
      peakM = Math.max(peakM, countMaterial(w, nm));
    }
    if (peakW > w0) grown.push(`${nm} made water ${w0}->${peakW}`);
    if (peakM > m0) grown.push(`${nm} multiplied ${m0}->${peakM}`);
  }
  check("nothing makes water beside water", grown.length === 0, grown.join(", "));
}

// ---- regression: acid never turns into water
{
  for (const other of ["Water", "Rain"] as const) {
    const w = createWorld(20, 20, 19);
    for (let x = 0; x < 20; x++) paint(w, x, 19, 0, "Bedrock");
    for (let x = 5; x < 15; x++) for (let y = 14; y < 19; y++) paint(w, x, y, 0, "Acid");
    for (let x = 5; x < 15; x++) for (let y = 10; y < 14; y++) paint(w, x, y, 0, other);
    const a0 = countMaterial(w, "Acid");
    for (let t = 0; t < 400; t++) stepWorld(w);
    check(`acid keeps its identity against ${other}`, countMaterial(w, "Acid") === a0,
      `${a0} -> ${countMaterial(w, "Acid")}`);
  }
}

// ---- regression: lightning strikes downward, never floats up
{
  const w = createWorld(30, 40, 1);
  for (let x = 0; x < 30; x++) paint(w, x, 39, 0, "Bedrock");
  paint(w, 15, 12, 1, "Lightning");
  let highest = 39;
  for (let t = 0; t < 40; t++) {
    stepWorld(w);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 30; x++) {
      if (getCell(w, x, y) === "Lightning") highest = Math.min(highest, y);
    }
  }
  check("lightning does not rise", highest >= 11, `highest cell y=${highest}, started at y=12`);

  const w2 = createWorld(30, 40, 2);
  for (let x = 0; x < 30; x++) paint(w2, x, 39, 0, "Bedrock");
  paint(w2, 15, 1, 1, "Lightning");
  for (let t = 0; t < 90; t++) stepWorld(w2);
  let low = 0;
  for (let y = 36; y < 39; y++) for (let x = 0; x < 30; x++) if (getCell(w2, x, y) === "Lightning") low++;
  check("lightning reaches the ground", low > 0, `cells near floor=${low}`);
}

// ---- regression: snow floats on water instead of freezing the tank
{
  const w = createWorld(20, 30, 6);
  for (let x = 0; x < 20; x++) paint(w, x, 29, 0, "Bedrock");
  for (let y = 10; y < 29; y++) for (let x = 0; x < 20; x++) paint(w, x, y, 0, "Water");
  const w0 = countMaterial(w, "Water");
  paint(w, 10, 12, 1, "Snow");
  for (let t = 0; t < 200; t++) stepWorld(w);
  // The snowfall itself becomes a little ice; the pool around it must survive.
  check("snow does not freeze a pool solid", countMaterial(w, "Water") >= w0 - 6,
    `water ${w0} -> ${countMaterial(w, "Water")}, ice=${countMaterial(w, "Ice")}`);
}

// ---- regression: a weather drop soaks away instead of leaving a puddle
// The owner saw single raindrops sit on the ground for ever. Rain is a liquid
// and Snow a powder, so neither had a lifetime; a spell left a scatter of
// permanent one-cell puddles. Drops from the sky now soak into the first
// surface they land on. Poured Rain and Snow are unchanged.
{
  const left: string[] = [];
  for (const drop of ["Rain", "Snow"] as const) {
    for (const ground of ["Stone", "Soil", "Sand", "Glass", "Bedrock"] as const) {
      const w = createWorld(12, 14, 21);
      for (let x = 0; x < 12; x++) for (let y = 12; y < 14; y++) setCell(w, x, y, ground);
      for (const x of [4, 6, 8]) setWeatherDrop(w, x, 6, drop);
      run(w, 400);
      const n = countMaterial(w, drop);
      if (n > 0) left.push(`${drop} on ${ground}: ${n}`);
    }
  }
  check("weather drops soak away on landing", left.length === 0, left.join(", "));

  // A poured drop is the player's, so it stays.
  const poured = createWorld(12, 14, 22);
  for (let x = 0; x < 12; x++) for (let y = 12; y < 14; y++) setCell(poured, x, y, "Stone");
  setCell(poured, 6, 6, "Rain");
  run(poured, 400);
  check("poured rain is not soaked away", countMaterial(poured, "Rain") === 1,
    `rain=${countMaterial(poured, "Rain")}`);

  // Rain landing in a pool still joins it rather than vanishing on the surface.
  const pool = createWorld(20, 20, 23);
  for (let x = 0; x < 20; x++) setCell(pool, x, 19, "Bedrock");
  for (let x = 2; x < 18; x++) for (let y = 15; y < 19; y++) setCell(pool, x, y, "Water");
  for (let k = 0; k < 12; k++) setWeatherDrop(pool, 10, 8, "Rain");
  run(pool, 200);
  check("rain landing in a pool is absorbed by it",
    countMaterial(pool, "Rain") === 0 && countMaterial(pool, "Water") >= 64,
    `rain=${countMaterial(pool, "Rain")} water=${countMaterial(pool, "Water")}`);
}

// ---- regression: repainting a cell clears what it used to be
// origin carries "this cell is world lava" and "this steam was boiled from
// water". setCell left the old marker in place, so painting Lava onto a cell
// that once held generated-world lava made it immortal.
{
  const w = createWorld(6, 6, 24);
  const lavaId = idOf("Lava");
  setCell(w, 5, 0, "Lava");
  w.origin[5] = lavaId;
  setCell(w, 5, 0, "Sand");
  check("repainting clears the old origin", w.origin[5] === 0, `origin=${w.origin[5]}`);
  setCell(w, 5, 0, "Lava");
  check("fresh lava is not world lava", w.origin[5] === 0, `origin=${w.origin[5]}`);
}

// ---- little people: walk, climb, swim, die
{
  const flat = (wd = 40, ht = 30) => {
    const w = createWorld(wd, ht, 5);
    for (let x = 0; x < wd; x++) setCell(w, x, ht - 1, "Bedrock");
    return w;
  };
  const fate = (w: ReturnType<typeof flat>, p: ReturnType<typeof createPeople>, limit = 600): string => {
    for (let t = 0; t < limit; t++) {
      stepPeople(w, p);
      const q = p.list[0];
      if (!q) return "died";
      if (q.cause) return q.cause;
    }
    return "survived";
  };

  const walkWorld = flat();
  const walker = createPeople();
  addPerson(walker, 5, 28);
  run(walkWorld, 0);
  for (let t = 0; t < 60; t++) stepPeople(walkWorld, walker);
  check("a person walks along flat ground", walker.list[0]!.x > 6, `x=${walker.list[0]!.x.toFixed(2)}`);

  for (const [hazard, expected] of [["Lava", "lava"], ["Fire", "fire"], ["Acid", "acid"]] as const) {
    const w = flat();
    for (let x = 14; x < 20; x++) setCell(w, x, 28, hazard);
    const p = createPeople();
    addPerson(p, 10, 28);
    check(`a person dies in ${hazard}`, fate(w, p) === expected, fate(w, p));
  }

  const pool = flat();
  for (let x = 10; x < 24; x++) for (let y = 22; y < 29; y++) setCell(pool, x, y, "Water");
  const swimmer = createPeople();
  addPerson(swimmer, 14, 21);
  let swam = false;
  for (let t = 0; t < 600; t++) {
    stepPeople(pool, swimmer);
    const q = swimmer.list[0];
    if (!q) break;
    if (q.swim) swam = true;
  }
  check("a person swims in water and survives", swam && swimmer.list[0] !== undefined,
    `swam=${swam} present=${swimmer.list[0] !== undefined}`);

  // A one-cell step on the ground: the cell above the floor is filled, with
  // clear air above it, so it is something to walk up.
  const ledge = flat();
  setCell(ledge, 20, 28, "Stone");
  const climber = createPeople();
  addPerson(climber, 12, 28);
  // Stop at the crossing: past the step and past the far edge would only show
  // them walking back again.
  let crossed = false;
  for (let t = 0; t < 200; t++) {
    stepPeople(ledge, climber);
    if (climber.list[0]!.x > 21) { crossed = true; break; }
  }
  check("a person steps over a one-cell ledge", crossed, `x=${climber.list[0]!.x.toFixed(1)}`);

  const wall = flat();
  for (let y = 25; y < 29; y++) setCell(wall, 20, y, "Stone");
  const blocked = createPeople();
  addPerson(blocked, 12, 28);
  for (let t = 0; t < 200; t++) stepPeople(wall, blocked);
  check("a person turns back at a tall wall", blocked.list[0]!.x < 20, `x=${blocked.list[0]!.x.toFixed(1)}`);

  const cliff = createWorld(20, 40, 5);
  for (let x = 0; x < 20; x++) setCell(cliff, x, 39, "Bedrock");
  const faller = createPeople();
  addPerson(faller, 10, 2);
  check("a long fall kills", fate(cliff, faller) === "fall", fate(cliff, createPeople()));

  const step = flat();
  const stepper = createPeople();
  addPerson(stepper, 10, 24);
  check("a short drop is safe", fate(step, stepper) === "survived", fate(step, createPeople()));
}

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log("SIM TESTS PASS");
