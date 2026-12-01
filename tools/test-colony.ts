// Colony harness: does a settlement actually finish a cabin on rough ground?
// Run from the repo root: bun tools/test-colony.ts
import { createWorld, setCell } from "../src/sim";
import { createPeople, addPerson } from "../src/people";
import { createColony, think } from "../src/colony";
import { allowedWork } from "../src/behaviour";
import { getCell } from "../src/sim";
import { findBridge, bridgeStamp, bridgeCost } from "../src/bridges";
import { planPath, pathStamp } from "../src/paths";
import { createWorker, stepWorker, plotLevel, type BuildOrder } from "../src/work";
import { STAMP_BY_ID } from "../src/stamps";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = ""): void {
  if (ok) passed++;
  else {
    failed++;
    console.error(`FAIL: ${label}${detail ? " — " + detail : ""}`);
  }
}

/** A sloped meadow: rock floor climbing from y=40 to y=34 over 40 columns. */
function hillside(): ReturnType<typeof createWorld> {
  const w = createWorld(60, 60, 7);
  for (let x = 0; x < 60; x++) {
    const top = 40 - Math.round((x / 59) * 6);
    for (let y = top; y < 60; y++) setCell(w, x, y, y === top ? "Soil" : "Stone");
  }
  return w;
}

// Flat ground levels to itself: nothing to cut or fill.
{
  const w = createWorld(40, 40, 3);
  for (let x = 0; x < 40; x++) for (let y = 40 - 3; y < 40; y++) setCell(w, x, y, "Stone");
  const cabin = STAMP_BY_ID.get("cabin")!;
  const level = plotLevel(w, cabin, 10, 40 - 3 - cabin.h + 1);
  check("flat ground has a level line on the surface", level === 37, `level=${level}`);
}

// The levelling plan cuts the high side and fills the low side.
{
  const w = hillside();
  const cabin = STAMP_BY_ID.get("cabin")!;
  const people = createPeople();
  addPerson(people, 30, 30);
  const person = people.list[0]!;
  person.work = createWorker();
  // The anchor sits on the highest surface under the footprint.
  person.work.order = { stamp: cabin, x: 20, y: 20, next: 0, done: false };
  // One tick plans the plot.
  stepWorker(w, person, person.work);
  check("a sloped plot gets a level line", person.work.order.level !== undefined,
    `level=${person.work.order.level}`);
  check("a sloped plot needs levelling",
    person.work.order.levelDone !== true
      && ((person.work.order.levelCut?.length ?? 0) + (person.work.order.levelFill?.length ?? 0)) > 0,
    `cut=${person.work.order.levelCut?.length} fill=${person.work.order.levelFill?.length}`);
}

// Give a person enough time and the plot ends level across the footprint.
{
  const w = hillside();
  const cabin = STAMP_BY_ID.get("cabin")!;
  const people = createPeople();
  addPerson(people, 28, 30);
  const person = people.list[0]!;
  person.work = createWorker();
  person.work.carry.set("Stone", 200);
  person.work.carry.set("Soil", 200);
  person.work.order = { stamp: cabin, x: 20, y: 20, next: 0, done: false };
  // Spoil from the cut fills the low side, so a big stock makes the floor
  // reachable; a real settlement digs its own.
  person.work.carry.set("Stone", 200);
  // Levelling only: run the leveller straight until it reports done.
  const { stepPeople } = await import("../src/people");
  for (let t = 0; t < 4000 && !person.work.order.levelDone; t++) {
    stepPeople(w, people);
    stepWorker(w, person, person.work);
  }
  check("a person finishes levelling the plot", person.work.order.levelDone === true,
    `t=${person.work.order.levelDone}`);
  const level = person.work.order.level ?? -1;
  let uneven = 0;
  for (let dx = 0; dx < cabin.w; dx++) {
    const x = person.work.order.x + dx;
    const g = (() => { for (let y = 0; y < w.height; y++) if (w.cells[y * w.width + x]) return y; return -1; })();
    if (g !== level) uneven++;
  }
  check("the finished plot is flat across the footprint", uneven === 0, `uneven=${uneven} level=${level}`);
}

// A finished item is set down whole: one block of stock, then a placed item.
{
  const w = createWorld(40, 40, 5);
  for (let x = 0; x < 40; x++) for (let y = 37; y < 40; y++) setCell(w, x, y, "Stone");
  const people = createPeople();
  addPerson(people, 20, 36);
  const person = people.list[0]!;
  person.work = createWorker();
  const chair = STAMP_BY_ID.get("chair")!;
  person.work.order = { stamp: chair, x: 22, y: 36, next: 0, done: false, levelDone: true, level: 37 };
  person.work.carry.set("Wood", 5);
  const { stepPeople } = await import("../src/people");
  for (let t = 0; t < 400 && !person.work.order.done; t++) {
    stepPeople(w, people);
    stepWorker(w, person, person.work);
  }
  check("a person sets a chair down whole", person.work.order.done === true);
  check("the chair is in the world", w.items.some((i) => i.id === "chair"), JSON.stringify(w.items));
  check("setting the chair down spends one block of stock",
    (person.work.carry.get("Wood") ?? 0) === 4, `wood=${person.work.carry.get("Wood")}`);
}

// The colony hands a person a house job on bare ground.
{
  const w = hillside();
  const people = createPeople();
  addPerson(people, 30, 32);
  const person = people.list[0]!;
  person.work = createWorker();
  const colony = createColony();
  const got = think(w, person, colony);
  check("the colony gives the first person a job", got, "no job assigned");
  check("the first job is a cabin", person.work.order?.stamp.id === "cabin",
    `stamp=${person.work.order?.stamp.id}`);
}

// Rules 1-4: the settlement's own instruction sheet.
{
  const none = new Map<string, number>();
  const first = allowedWork(none).map((e) => e.id);
  check("with nothing built, only houses are offered",
    first.length > 0 && first.every((id) => ["cabin", "cottage", "workshop", "longhouse", "two_storey", "tower", "hall"].includes(id)),
    first.join(","));
  check("no furniture is offered before a house stands",
    !first.includes("table") && !first.includes("bed"), first.join(","));

  const oneHouse = new Map([["cabin", 1]]);
  const next = allowedWork(oneHouse).map((e) => e.id);
  check("after one house, more houses are still offered", next.includes("cottage"), next.join(","));

  const housesDone = new Map([["cabin", 2], ["cottage", 1], ["workshop", 1], ["longhouse", 1]]);
  const furn = allowedWork(housesDone).map((e) => e.id);
  check("once the houses are up, furniture opens", furn.includes("table"), furn.join(","));
  check("ornaments wait until the furniture is in", !furn.includes("gate"), furn.join(","));

  const furnished = new Map([...housesDone, ["table", 1], ["bed", 1], ["chair", 1], ["hearth_brick", 1], ["chest", 1], ["shelf_wall", 1], ["barrel", 1]]);
  const orn = allowedWork(furnished).map((e) => e.id);
  check("then the ornaments come out", orn.includes("gate"), orn.join(","));
}

// Rule 2: two people take two different jobs, not the same one.
{
  const w = hillside();
  const people = createPeople();
  addPerson(people, 20, 30);
  addPerson(people, 34, 30);
  const a = people.list[0]!;
  const b = people.list[1]!;
  a.work = createWorker();
  b.work = createWorker();
  const colony = createColony();
  const gotA = think(w, a, colony);
  const gotB = think(w, b, colony);
  check("both people get work", gotA && gotB, `${gotA}/${gotB}`);
  check("the two do not claim the same site",
    !(a.work.order!.stamp.id === b.work.order!.stamp.id && a.work.order!.x === b.work.order!.x),
    `${a.work.order?.stamp.id}@${a.work.order?.x} vs ${b.work.order?.stamp.id}@${b.work.order?.x}`);
}

// Rule 7: a site full of lava is refused.
{
  const w = createWorld(60, 60, 11);
  for (let x = 0; x < 60; x++) for (let y = 40; y < 60; y++) setCell(w, x, y, "Stone");
  for (let x = 10; x < 50; x++) for (let y = 34; y < 40; y++) setCell(w, x, y, "Lava");
  const people = createPeople();
  addPerson(people, 30, 33);
  const person = people.list[0]!;
  person.work = createWorker();
  const colony = createColony();
  think(w, person, colony);
  const order = person.work.order;
  const intoLava = order
    ? [...Array(order.stamp.w)].some((_, dx) => [...Array(order.stamp.h)].some((__, dy) =>
      getCell(w, order.x + dx, order.y + dy) === "Lava"))
    : false;
  check("nobody builds inside lava", !intoLava);
}

// Rule 7: a person will not dig lava to get stone.
{
  const w = createWorld(40, 40, 13);
  for (let x = 0; x < 40; x++) for (let y = 35; y < 40; y++) setCell(w, x, y, "Stone");
  setCell(w, 21, 35, "Lava");   // stone beside it, floor lava under that side
  const people = createPeople();
  addPerson(people, 20, 34);
  const person = people.list[0]!;
  person.work = createWorker();
  person.work.job = { kind: "wander" };
  person.work.patience = 40;
  const before = w.cells[35 * 40 + 21];
  for (let t = 0; t < 200; t++) stepWorker(w, person, person.work);
  check("lava is never dug out for stone", w.cells[35 * 40 + 21] === before,
    `cell=${w.cells[35 * 40 + 21]} was=${before}`);
}

// Rule 2, both sides: a crowd spreads over the houses the plan wants, and no
// more of them pile onto one piece than there are sites for.
{
  const w = hillside();
  const people = createPeople();
  const colony = createColony();
  for (let i = 0; i < 5; i++) addPerson(people, 18 + i * 5, 30);
  for (const p of people.list) p.work = createWorker();
  const got = people.list.map((p) => think(w, p, colony));
  const sites = people.list.flatMap((p) => (p.work?.order ? [`${p.work.order.stamp.id}@${p.work.order.x}`] : []));
  check("a crowd of five all find work", got.every(Boolean), got.join(","));
  check("they do not all queue on the same piece",
    new Set(sites).size === sites.length, sites.join(","));
  check("no two people raise the same piece of ground", new Set(sites).size === sites.length, sites.join(","));
  check("five people open five pieces from the plan", sites.length === 5, sites.join(","));
}

// Rule 10: bridges over water and hazards.
{
  const w = createWorld(60, 40, 1);
  for (let x = 0; x < 60; x++) for (let y = 30; y < 40; y++) setCell(w, x, y, "Stone");
  for (let x = 24; x < 34; x++) for (let y = 30; y < 40; y++) setCell(w, x, y, null);
  for (let x = 24; x < 34; x++) for (let y = 33; y < 40; y++) setCell(w, x, y, "Water");
  const plan = findBridge(w, 29);
  check("a river gets a bridge plan", plan !== null, "none found");
  check("the deck spans the water", plan !== null && plan.span === 11, `span=${plan?.span}`);
  check("the deck sits on the bank line", plan !== null && plan.y === 30, `y=${plan?.y}`);
  check("the bridge costs a post more than its deck", plan !== null && bridgeCost(plan) === plan.span + 2);
  const stamp = plan ? bridgeStamp(plan) : null;
  check("a bridge is a one-row plank stamp", stamp !== null && stamp.h === 1
    && stamp.cells.every((c) => c.mat === "Plank"), JSON.stringify(stamp?.cells.slice(0, 2)));
}

// Lava is crossable; a solid wall is not a gap, and dry land gets no bridge.
{
  const w = createWorld(60, 40, 2);
  for (let x = 0; x < 60; x++) for (let y = 30; y < 40; y++) setCell(w, x, y, "Stone");
  for (let x = 20; x < 27; x++) for (let y = 30; y < 40; y++) setCell(w, x, y, null);
  for (let x = 20; x < 27; x++) for (let y = 34; y < 40; y++) setCell(w, x, y, "Lava");
  check("lava gets a bridge, so nobody has to walk through it", findBridge(w, 23) !== null);

  const dry = createWorld(60, 40, 3);
  for (let x = 0; x < 60; x++) for (let y = 30; y < 40; y++) setCell(w, x, y, "Stone");
  check("dry land gets no bridge", findBridge(dry, 30) === null);
}

// A bridge is offered before furniture once a house stands.
{
  const w = createWorld(60, 40, 4);
  for (let x = 0; x < 60; x++) for (let y = 30; y < 40; y++) setCell(w, x, y, "Stone");
  for (let x = 24; x < 34; x++) for (let y = 30; y < 40; y++) setCell(w, x, y, null);
  for (let x = 24; x < 34; x++) for (let y = 32; y < 40; y++) setCell(w, x, y, "Water");
  const people = createPeople();
  addPerson(people, 20, 29);
  const person = people.list[0]!;
  person.work = createWorker();
  const colony = createColony();
  colony.built.set("cabin", 1);
  think(w, person, colony);
  check("with a house standing, the crossing is taken first",
    person.work.order?.stamp.id === "bridge", `got ${person.work.order?.stamp.id}`);
}

// Rule 11: paths join the houses up, along the ground.
{
  const w = createWorld(80, 40, 21);
  for (let x = 0; x < 80; x++) {
    const top = 30 + Math.round(Math.sin(x / 6) * 1);
    for (let y = top; y < 40; y++) setCell(w, x, y, "Soil");
  }
  const plan = planPath(w, 20, 44);
  check("a gentle slope gets a path", plan !== null, "none");
  check("the path follows the surface", plan !== null && plan.cells.length === 25,
    `cells=${plan?.cells.length}`);
  check("the path is one cell per column", plan !== null
    && new Set(plan.cells.map((c) => c.x)).size === plan.cells.length);
  const stamp = plan ? pathStamp(plan) : null;
  check("a path is paved in cut stone", stamp !== null
    && stamp.cells.every((c) => c.mat === "Cut Stone"), JSON.stringify(stamp?.cells[0]));

  // A cliff stops the path: the bridge handles that.
  const cliff = createWorld(80, 40, 22);
  for (let x = 0; x < 80; x++) {
    const top = x < 30 ? 28 : 34;
    for (let y = top; y < 40; y++) setCell(cliff, x, y, "Soil");
  }
  check("a cliff is not turned into a path", planPath(cliff, 20, 40) === null);

  // Water is not paved over.
  const river = createWorld(80, 40, 23);
  for (let x = 0; x < 80; x++) for (let y = 30; y < 40; y++) setCell(river, x, y, "Soil");
  for (let x = 34; x < 40; x++) for (let y = 30; y < 40; y++) setCell(river, x, y, "Water");
  check("water is not paved over", planPath(river, 20, 50) === null);
}

// B1: a two-cell sloping site. The builder must not leave a floating slab,
// and must reach the end of the order rather than freezing. This is the
// "floating platform, then everyone stands about" report, seen three times.
{
  const w = createWorld(40, 40, 7);
  for (let x = 0; x < 40; x++) {
    const top = 30 - Math.round((x / 39) * 2);
    for (let y = top; y < 40; y++) setCell(w, x, y, y === top ? "Soil" : "Stone");
  }
  // Loose stock on the ground beside the plot. It is scenery for this check:
  // the builder's carry is filled directly so the walk does not dominate.
  for (let i = 0; i < 8; i++) setCell(w, 1 + i, 29, "Wood");
  const cabin = STAMP_BY_ID.get("cabin")!;
  const people = createPeople();
  addPerson(people, 20, 29);
  const person = people.list[0]!;
  person.work = createWorker();
  person.work.carry.set("Stone", 40);
  person.work.carry.set("Wood", 40);
  const order: BuildOrder = { stamp: cabin, x: 8, y: 30 - cabin.h + 1, next: 0, done: false };
  person.work.order = order;
  const { stepPeople } = await import("../src/people");
  for (let t = 0; t < 40000 && !order.done; t++) {
    stepPeople(w, people);
    stepWorker(w, person, person.work);
  }
  check("B1: a sloping plot finishes its order", order.done === true,
    `next=${order.next}/${cabin.cells.length} level=${order.level}`);
  // No solid may hang over three empty cells: that is the floating slab.
  let floating = 0;
  for (let y = 4; y < w.height - 4; y++) {
    for (let x = 1; x < w.width - 1; x++) {
      if (w.cells[y * w.width + x] === 0) continue;
      let empty = 0;
      for (let k = 1; k <= 3; k++) if (w.cells[(y + k) * w.width + x] === 0) empty++;
      if (empty === 3) floating++;
    }
  }
  check("B1: nothing is left floating over air", floating === 0, `floating=${floating}`);
}

// B1b: the plot itself must sit on the level line. Levelling to one column
// left the house half buried on a slope and the rest on a tall block of fill.
{
  const w = createWorld(40, 40, 7);
  for (let x = 0; x < 40; x++) {
    const top = 30 - Math.round((x / 39) * 2);
    for (let y = top; y < 40; y++) setCell(w, x, y, y === top ? "Soil" : "Stone");
  }
  const cabin = STAMP_BY_ID.get("cabin")!;
  const people = createPeople();
  addPerson(people, 20, 29);
  const person = people.list[0]!;
  person.work = createWorker();
  person.work.carry.set("Stone", 200);
  person.work.carry.set("Wood", 200);
  const order: BuildOrder = { stamp: cabin, x: 8, y: 30 - cabin.h + 1, next: 0, done: false };
  person.work.order = order;
  const { stepPeople } = await import("../src/people");
  for (let t = 0; t < 4000 && !order.levelDone; t++) {
    stepPeople(w, people);
    stepWorker(w, person, person.work);
  }
  // A level line must be within the slope of the plot, not at one end of it.
  const tops: number[] = [];
  for (let dx = 0; dx < cabin.w; dx++) {
    let g = -1;
    for (let y = 0; y < w.height; y++) if (w.cells[y * w.width + order.x + dx]) { g = y; break; }
    if (g >= 0) tops.push(g);
  }
  tops.sort((a, b) => a - b);
  const spread = tops[tops.length - 1]! - tops[0]!;
  check("B1: the levelled plot is flat across its footprint", spread === 0,
    `spread=${spread} level=${order.level}`);
}

// B1c: a person walled into a pit works a way out instead of shuttling
// between the two walls for the rest of the session.
{
  const w = createWorld(40, 40, 9);
  for (let x = 0; x < 40; x++) for (let y = 30; y < 40; y++) setCell(w, x, y, "Stone");
  // Hollow a one-cell-wide slot with a floor, walls on both sides: the person
  // is shut in and the only way on is up the wall.
  for (let y = 30; y < 34; y++) setCell(w, 20, y, null);
  const people = createPeople();
  addPerson(people, 20, 33);
  const person = people.list[0]!;
  person.work = createWorker();
  person.target = 25;
  const { stepPeople } = await import("../src/people");
  for (let t = 0; t < 600; t++) stepPeople(w, people);
  check("B1: a person shut in a slot climbs out",
    person.y < 30, `x=${person.x.toFixed(1)} y=${person.y.toFixed(1)}`);
}

// B2: a builder carries a load, not one block. The pile beside them goes in
// one trip, so a house is not thousands of single-block walks.
{
  const w = createWorld(40, 40, 11);
  for (let x = 0; x < 40; x++) for (let y = 34; y < 40; y++) setCell(w, x, y, "Stone");
  // A block of loose stone on the floor, the way a settlement piles spoil.
  for (let x = 20; x <= 22; x++) for (let y = 30; y <= 31; y++) setCell(w, x, y, "Stone");
  const people = createPeople();
  addPerson(people, 24, 33);
  const person = people.list[0]!;
  person.work = createWorker();
  person.work.job = { kind: "build", stampId: "cabin", x: 28, y: 20 };
  person.work.order = { stamp: STAMP_BY_ID.get("cabin")!, x: 28, y: 20, next: 0, done: false, levelDone: true, level: 34 };
  // Fill the order list so the builder has walls to raise.
  person.work.order.sequence = [{ dx: 0, dy: 0, mat: "Stone" }];
  const { stepPeople } = await import("../src/people");
  for (let t = 0; t < 400; t++) {
    stepPeople(w, people);
    stepWorker(w, person, person.work);
    if ((person.work.carry.get("Stone") ?? 0) >= 4) break;
  }
  check("B2: a gather trip brings back a full load",
    (person.work.carry.get("Stone") ?? 0) >= 4,
    `carried=${person.work.carry.get("Stone") ?? 0}`);
}

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log("COLONY TESTS PASS");
