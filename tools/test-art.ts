// Catalogue check: every house and every item, laid out and measured.
// Run from the repo root: bun tools/test-art.ts
import { createWorld, setCell } from "../src/sim";
import { HOUSES, ITEMS, ITEM_BY_ID, HOUSE_BY_ID } from "../src/art";
import { placeItem, itemAt, itemSize, removeItemsAt } from "../src/items";
import { STAMP_BY_ID } from "../src/stamps";
import { plotLevel } from "../src/work";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = ""): void {
  if (ok) passed++;
  else {
    failed++;
    console.error(`FAIL: ${label}${detail ? " — " + detail : ""}`);
  }
}

function ground(w: ReturnType<typeof createWorld>, from = 0): number {
  for (let y = from; y < w.height; y++) if (w.cells[y * w.width + 1]) return y;
  return -1;
}

// ---- every house builds into a stamp with a floor, walls and a roof
{
  for (const h of HOUSES) {
    const stamp = STAMP_BY_ID.get(h.id);
    if (!stamp) { check(`${h.id} is in the catalogue`, false); continue; }
    check(`${h.id} has cells`, stamp.cells.length > 0, `${stamp.cells.length}`);
    check(`${h.id} has a roof at the top`, stamp.cells.some((c) => !c.back && c.dy === 0),
      h.id);
    check(`${h.id} has background panelling`, stamp.cells.some((c) => c.back), h.id);
    // The doorway is checked on the laid-out shell below, where a clear gap
    // between two solid columns is what matters. Mountain towers and the
    // workshop are entered over a step, not through ground-level panelling.
    check(`${h.id} is big enough for a person to stand in`,
      stamp.w >= 10 && stamp.h >= 10, `${stamp.w}x${stamp.h}`);
  }
}

// ---- laying every house onto flat ground leaves the shell where it belongs
{
  for (const h of HOUSES) {
    const stamp = STAMP_BY_ID.get(h.id)!;
    const w = createWorld(80, 90, 3);
    const surface = 70;
    for (let x = 0; x < 80; x++) for (let y = surface; y < 90; y++) setCell(w, x, y, "Stone");
    const X = 4, Y = surface - stamp.h;
    for (const c of stamp.cells) {
      if (c.back) w.back[(Y + c.dy) * 80 + X + c.dx] = 1;
      else setCell(w, X + c.dx, Y + c.dy, c.mat);
    }
    // The floor must sit on the ground, and the door gap must be walkable.
    check(`${h.id} stands on the ground`,
      [...Array(stamp.w)].some((_, dx) => w.cells[(Y + stamp.h - 1) * 80 + X + dx] !== 0),
      h.id);
    check(`${h.id} leaves a doorway gap above the ground line`,
      (() => {
        // The floor row must have at least two clear cells in a row, so a
        // person can walk in and stand inside at ground level.
        // The floor is solid; the row above it must have a clear gap, which
        // is where the separate door piece goes and a person walks through.
        const row = Y + stamp.h - 2;
        let run = 0;
        for (let dx = 1; dx < stamp.w - 1; dx++) {
          const solid = w.cells[row * 80 + X + dx] !== 0 || w.back[row * 80 + X + dx] !== 0;
          run = solid ? 0 : run + 1;
          if (run >= 2) return true;
        }
        return false;
      })(), h.id);
    check(`${h.id} has a visible room behind the panelling`,
      w.back.slice(0, 80 * 90).some((v) => v !== 0), h.id);
  }
}

// ---- every item has art that fits its stated size, and a real palette
{
  for (const def of ITEMS) {
    const w = createWorld(40, 40, 2);
    for (let x = 0; x < 40; x++) for (let y = 36; y < 40; y++) setCell(w, x, y, "Stone");
    const ok = placeItem(w, def.id, 10, 36 - itemSize(def).h + 1);
    check(`${def.id} places`, ok);
    check(`${def.id} rows are the stated width`,
      def.rows.every((r) => r.length === def.pw), `${def.pw}`);
    check(`${def.id} rows match its height`, def.rows.length === def.ph, `${def.ph}`);
    check(`${def.id} is not blank`, def.rows.some((r) => /[^. ]/.test(r)), def.id);
    check(`${def.id} is found at its own anchor`, itemAt(w, 10, 36 - itemSize(def).h + 1)?.id === def.id);
  }
}

// ---- every item is reachable from the stamp catalogue by id
{
  for (const def of ITEMS) {
    check(`${def.id} has a catalogue stamp`, STAMP_BY_ID.has(def.id), def.id);
  }
  check("every catalogue item stamp maps back to art",
    [...STAMP_BY_ID.values()].filter((s) => s.item).every((s) => ITEM_BY_ID.has(s.item!.itemId)));
}

// ---- erasing takes the whole piece away
{
  const w = createWorld(40, 40, 2);
  for (let x = 0; x < 40; x++) for (let y = 36; y < 40; y++) setCell(w, x, y, "Stone");
  placeItem(w, "bed", 10, 33);
  check("bed is placed", w.items.length === 1);
  const removed = removeItemsAt(w, 10, 34);
  check("erasing a bed removes it whole", removed === 1 && w.items.length === 0, `${removed}`);
}

// ---- a plot on a slope is levelled, not refused
{
  const w = createWorld(80, 90, 9);
  for (let x = 0; x < 80; x++) {
    const top = 70 - Math.round(x / 8);
    for (let y = top; y < 90; y++) setCell(w, x, y, "Stone");
  }
  for (const h of HOUSES) {
    const stamp = STAMP_BY_ID.get(h.id)!;
    if (stamp.w > 26) continue;
    const y0 = ground(w) - stamp.h + 1;
    const level = plotLevel(w, stamp, 20, y0);
    check(`${h.id} plot on a slope finds a level line`, level > 0 && level < 90, `${level}`);
  }
}

// House defs and stamps agree on size.
{
  for (const h of HOUSES) {
    const stamp = STAMP_BY_ID.get(h.id)!;
    check(`${h.id} stamp matches its art size`, stamp.w === h.w && stamp.h === h.h,
      `${stamp.w}x${stamp.h} vs ${h.w}x${h.h}`);
  }
  check("all 8 houses are in the catalogue", HOUSE_BY_ID.size === HOUSES.length && HOUSES.length === 8);
}

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log("ART TESTS PASS");
