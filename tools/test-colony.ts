// Colony harness: does a settlement actually finish a cabin on rough ground?
// Run from the repo root: bun tools/test-colony.ts
import { createWorld, setCell } from "../src/sim";
import { createPeople, addPerson } from "../src/people";
import { createColony, think } from "../src/colony";
import { allowedWork } from "../src/behaviour";
import { getCell } from "../src/sim";
import { createWorker, stepWorker, plotLevel } from "../src/work";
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

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log("COLONY TESTS PASS");
