/**
 * The building catalogue: what a person can raise.
 *
 * Two kinds of entry:
 *
 *  - a HOUSE, a thin-shell stamp of cells. Uppercase art letters are solid
 *    (roof, frame, floor), lowercase are background panelling, '.' is open and
 *    stays open for a separate door. A person places it one cell at a time,
 *    gathering each material first.
 *  - an ITEM, a finished sprite from the art catalogue: a chair, a door, a
 *    window, a barrel. A person carries the raw stock, then sets it down in
 *    one go.
 *
 * Both are data, generated from tools/gen-art.py into src/art.ts, so the shapes
 * in the pictures and the shapes in the game cannot drift apart.
 */

import type { MaterialName } from "./materials";
import { HOUSES, ITEMS, type HouseDef, type ItemDef } from "./art";

export interface StampCell {
  readonly dx: number;
  readonly dy: number;
  readonly mat: MaterialName;
  /**
   * A background cell is a wall you can see through: it is painted into the
   * back layer, so the room behind it, the furniture and the people inside
   * all stay visible. Solid cells are the parts you actually touch: the roof,
   * the floor, the frame.
   */
  readonly back?: boolean;
}

/** A finished piece placed in one go rather than built cell by cell. */
export interface StampItem {
  readonly itemId: string;
  readonly costMat: MaterialName;
  readonly cost: number;
  /** Wall-mounted pieces hang from their anchor instead of standing on it. */
  readonly mount?: "wall";
}

export interface Stamp {
  readonly id: string;
  readonly name: string;
  readonly w: number;
  readonly h: number;
  readonly cells: readonly StampCell[];
  /** Set when this stamp is a single finished piece rather than a shell. */
  readonly item?: StampItem;
}

/** Build a stamp from an explicit cell list, used by the generated tables. */
/** Whether a stamp cell is a background wall rather than a solid part. */
export function isBackCell(c: StampCell): boolean {
  return c.back === true;
}

function stampCells(
  id: string,
  name: string,
  w: number,
  h: number,
  ...cells: readonly StampCell[]
): Stamp {
  return { id, name, w, h, cells };
}

/** Turn a house definition into a stamp: uppercase solid, lowercase panelling. */
function houseStamp(def: HouseDef): Stamp {
  const cells: StampCell[] = [];
  for (let y = 0; y < def.rows.length; y++) {
    const row = def.rows[y]!;
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!;
      if (ch === ".") continue;
      const mat = def.ink[ch];
      if (!mat) continue;
      cells.push({ dx: x, dy: y, mat, back: ch === ch.toLowerCase() });
    }
  }
  return stampCells(def.id, def.name, def.w, def.h, ...cells);
}

/** Turn an art item into a single-piece stamp. */
function itemStamp(def: ItemDef): Stamp {
  const w = Math.ceil(def.pw / 4);
  const h = Math.ceil(def.ph / 4);
  return {
    id: def.id,
    name: def.name,
    w,
    h,
    cells: [{ dx: 0, dy: 0, mat: def.costMat, back: false }],
    item: { itemId: def.id, costMat: def.costMat, cost: def.cost, mount: def.mount },
  };
}

/** The eight house shells from the picture sheet. */
export const HOUSES_OUT: readonly Stamp[] = HOUSES.map(houseStamp);

/** Every finished piece: structure and furniture alike. */
export const ITEM_STAMPS: readonly Stamp[] = ITEMS.map(itemStamp);

/** A plain wall segment, kept for partitions and fences. */
const WALL = stampCells(
  "wall", "Wall", 7, 3,
  ...Array.from({ length: 7 }, (_, x) => ({ dx: x, dy: 0, mat: "Plank" as MaterialName })),
  ...Array.from({ length: 7 }, (_, x) => ({ dx: x, dy: 1, mat: "Plank" as MaterialName })),
  ...Array.from({ length: 7 }, (_, x) => ({ dx: x, dy: 2, mat: "Timber" as MaterialName })),
);

/**
 * The whole catalogue. A build order picks one of these; a person then either
 * places its cells one at a time or sets the finished piece down in one go.
 */
export const STAMPS: readonly Stamp[] = [...HOUSES_OUT, ...ITEM_STAMPS, WALL];

export const STAMP_BY_ID: ReadonlyMap<string, Stamp> = new Map(STAMPS.map((s) => [s.id, s]));

/** The house ids, so placement can tell a building from a chair. */
export const HOUSE_IDS: ReadonlySet<string> = new Set(HOUSES.map((h) => h.id));

/** Materials a person can gather from the ground. */
export const GATHERABLE: ReadonlySet<MaterialName> = new Set<MaterialName>([
  "Stone", "Wood", "Clay", "Sand", "Gravel", "Soil", "Limestone",
]);

/**
 * Raw stock that a person turns into building material. A plank is sawn wood,
 * a brick is fired clay, a timber is a heavier beam, and cut stone is dressed
 * rock. They are what a settlement actually builds with once it is going.
 */
export const WORKED: ReadonlyMap<MaterialName, MaterialName> = new Map<MaterialName, MaterialName>([
  ["Wood", "Plank"],
  ["Clay", "Brick"],
  ["Stone", "Cut Stone"],
]);

/** What a stamp costs, counted by material. A finished item costs its stock. */
export function stampCost(s: Stamp): ReadonlyMap<MaterialName, number> {
  const cost = new Map<MaterialName, number>();
  if (s.item) {
    cost.set(s.item.costMat, s.item.cost);
    return cost;
  }
  for (const c of s.cells) cost.set(c.mat, (cost.get(c.mat) ?? 0) + 1);
  return cost;
}
