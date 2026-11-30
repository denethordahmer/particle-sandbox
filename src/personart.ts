/**
 * How a person looks.
 *
 * A person is assembled from parts that change independently:
 *
 *   skin    one tone, fixed for life
 *   hair    a style and colour, fixed for life. Changing outfit leaves the
 *           hair exactly as it was, the way a change of clothes does not
 *           change somebody's hair
 *   outfit  chosen by the job being done: a miner wears the miner's kit while
 *           mining, a farmer wears theirs while tending crops
 *
 * Sprites are 12 x 20 pixels, which is 3 x 5 world cells. The old figure was
 * 3 x 6 and read as too tall beside the furniture.
 *
 * Layout of every frame:
 *   rows 0-7    head: face from BODY, hair from HAIR_STYLES, hood from HOODS
 *   rows 8-14   torso and arms, from the outfit
 *   rows 15-19  legs and boots, from the outfit, overridden by a pose
 */

/** A 12 x 20 sprite, one character per pixel, '.' transparent. */
export type Frame = readonly string[];

export const PERSON_W = 12;
export const PERSON_H = 20;

/**
 * Generic pixel letters used by outfits and poses. Each outfit maps them to
 * its own colours, so one set of poses serves every job.
 *
 *   T torso   t torso shadow   V torso light
 *   P legs    p legs shadow
 *   B boots
 *   A apron / accent   a accent shadow
 *   S hand (skin comes from the body layer)
 *   M tool head   W tool haft
 */
export const PERSON_INK: Readonly<Record<string, string>> = {
  S: "#e8bf98",
  s: "#c09470",
  E: "#241a16",
  M: "#8a949e",
  W: "#845c30",
};

/** Skin tones, fixed at birth. */
export const SKINS: readonly string[] = [
  "#f0c8a2", "#e2b48c", "#c89468", "#a87048", "#7e5236", "#5c3a26",
];

/** Hair colours, fixed at birth. */
export const HAIRS: readonly string[] = [
  "#2a1c14", "#402c20", "#6a4630", "#9c6c3c", "#c49a5c",
  "#e0c07a", "#a05a2c", "#b8b4ac", "#e8e4dc",
];

/**
 * Face and hands, with nothing on the head. The hair layer goes over the top.
 * Rows 8 downwards are transparent so the outfit shows through.
 */
export const BODY: Frame = [
  "............",
  "............",
  "............",
  "............",
  "..SSSSSSSS..",
  "..sEsSSEsS..",
  "..sSSSSSSs..",
  "...sSSSSs...",
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
];

/**
 * Hairstyles, laid over the crown. H hair, h hair shadow. Each is fixed for
 * life once rolled, so the same head sits above every outfit.
 */
export const HAIR_STYLES: readonly Frame[] = [
  // 0: cropped
  [
    "...hhhhhh...",
    "..hHHHHHHh..",
    "..hHHHHHHh..",
    "..hhHHHHhh..",
  ],
  // 1: side part
  [
    "...hHHHHH...",
    "..hHHHHHHh..",
    ".hHHHHHHHHh.",
    ".hHHhhhhHHh.",
  ],
  // 2: long, past the ears. The side strands fall beside the face, so the
  // cheeks stay visible.
  [
    "...hHHHHh...",
    "..hHHHHHHh..",
    ".hHHHHHHHHh.",
    ".hhHHHHHHhh.",
  ],
  // 3: tied back, small bun
  [
    "....hHHh....",
    "...hHHHHh...",
    "..hHHHHHHh..",
    "..hhHHHHhh..",
  ],
  // 4: receding, short at the sides
  [
    "....hhhh....",
    "...h....h...",
    "..h......h..",
    "..h......h..",
  ],
  // 5: shaggy fringe
  [
    "...hHhHhH...",
    "..hHhHhHhH..",
    "..hHHHHHHh..",
    ".hHHHHHHHHh.",
  ],
  // 6: side-swept
  [
    "...hHHHHh...",
    "..hHHHHHHh..",
    ".hHHHHHHHHh.",
    ".hHHhhhhHHh.",
  ],
  // 7: flat and very short
  [
    "....hhhh....",
    "...hHHHHh...",
    "...hHHHHh...",
    "....hhhh....",
  ],
];

/**
 * A plait, drawn over the shoulder rather than over the face, so a person can
 * have long hair without losing their face.
 */
export const PLAITS: Readonly<Record<number, Frame>> = {
  6: [
    "............", "............", "............", "............",
    "............", "............", "............", "............",
    "..hH........", "..hH........", "...hH.......", "...hH.......",
    "...hH.......", "............", "............", "............",
    "............", "............", "............", "............",
  ],
};

/** An outfit: what a job wears, and the colours its letters mean. */
export interface Outfit {
  readonly id: string;
  readonly name: string;
  /** Worker job that wears it; 'idle' is the no-job outfit. */
  readonly job: string;
  /** Colour for each generic letter. Missing letters fall back to PERSON_INK. */
  readonly ink: Readonly<Record<string, string>>;
  /** Torso and arms, rows 8-14 plus the head-covering shape if any. */
  readonly cloth: Frame;
}

/** The head coverings that are part of a job's kit. */
export const OUTFITS: readonly Outfit[] = [
  {
    id: "labourer",
    name: "Labourer",
    job: "build",
    ink: { T: "#8a5a3c", t: "#6a422a", V: "#a87048", P: "#3e4756", p: "#2b323d", B: "#30251b" },
    cloth: [
      "............", "............", "............", "............",
      "............", "............", "............", "............",
      "..VVTTTTtt..", ".STTTTTTTTS.", ".sTTtTTtTTs.", ".sTTTTTTTTs.",
      "..tTTTTTTt..", "..TTTTTTTT..", "...TTTTTT...",
      "...PP..PP...", "...PP..PP...", "...pp..pp...", "...BB..BB...", "...BB..BB...",
    ],
  },
  {
    id: "miner",
    name: "Miner",
    job: "mine",
    ink: {
      T: "#3a4a5c", t: "#28343f", V: "#556a80", P: "#3a4a5c", p: "#28343f", B: "#232c36",
      Y: "#e0b03c", y: "#b08428", L: "#fff2b0",
    },
    cloth: [
      "...yYYYYy...", "..yYYYYYYy..", "..yLyyyyLy..", "............",
      "............", "............", "............", "............",
      "..VVTTTTtt..", ".STTTTTTTTS.", ".sTTtTTtTTs.", ".sTTTTTTTTs.",
      "..tTTTTTTt..", "..TTTTTTTT..", "...TTTTTT...",
      "...PP..PP...", "...PP..PP...", "...pp..pp...", "...BB..BB...", "...BB..BB...",
    ],
  },
  {
    id: "farmer",
    name: "Farmer",
    job: "farm",
    ink: {
      T: "#3f5f8a", t: "#2c4466", V: "#5a7aa8", P: "#3f5f8a", p: "#2c4466", B: "#2a2018",
      K: "#c04a3c", k: "#8a3028", g: "#c8b070",
    },
    cloth: [
      "............", "..yYYYYYYy..", ".yYYYYYYYYy.", "yyYYYYYYYYyy",
      "............", "............", "............", "............",
      "..KKkKKkKK..", ".SDDDDDDDDS.", ".sDDgDDgDDs.", ".sDDgDDgDDs.",
      "..DDDgDDDD..", "..DDgDDgDD..", "...DDDDDD...",
      "...PP..PP...", "...PP..PP...", "...pp..pp...", "...BB..BB...", "...BB..BB...",
    ],
  },
  {
    id: "artisan",
    name: "Artisan",
    job: "craft",
    ink: { T: "#c05a3a", t: "#8c3c26", V: "#d87858", P: "#4a3b2c", p: "#2a2018", B: "#2a2018", A: "#e8e0cc", a: "#c4bca4" },
    cloth: [
      "............", "............", "............", "............",
      "............", "............", "............", "............",
      "..VVTTTTtt..", ".STTAaAATTTS.", ".sTTaAAaTTs.", ".sTTAaAaATs.",
      "..TTAaAaAT..", "..TAaAaAT...", "...TTTTTT...",
      "...PP..PP...", "...PP..PP...", "...pp..pp...", "...BB..BB...", "...BB..BB...",
    ],
  },
  {
    id: "ranger",
    name: "Ranger",
    job: "hunt",
    ink: {
      T: "#8a6a44", t: "#644a2e", V: "#a88860", P: "#5a4a34", p: "#3c2e20", B: "#2a2118",
      J: "#4a5a38", M: "#6a8256", Y: "#d8b050", F: "#c05a3a", f: "#8a3c26",
    },
    cloth: [
      "...cCCCCc..f", "..cCCCCCCcfF", "..cCCCCCCcc.", "............",
      "............", "............", "............", "............",
      ".MVTTTTTTVM.", "MMTtYYYYtTMM", "MMTttttttTMM", ".MTtTTTTtTM.",
      ".STtTTTTtTS.", ".sTtTTTTtTs.", "..TTTTTTTT..",
      "...PP..PP...", "...PP..PP...", "...pp..pp...", "...BB..BB...", "...BB..BB...",
    ],
  },
  {
    id: "trapper",
    name: "Trapper",
    job: "snare",
    ink: { T: "#5d7a58", t: "#445c42", V: "#789670", P: "#4a3b2c", p: "#2c2219", B: "#2c2219", G: "#5d7a58", Y: "#c8a24a" },
    cloth: [
      "............", "............", "............", "............",
      "............", "............", "............", "............",
      "..GGGGGGGG..", ".SGGTGGTGGGS.", ".sGGGGGGGGs.", ".sGGGTGGGGs.",
      "..tGGGGGGt..", "..TTTTTTTT..", "...TTTTTT...",
      "...PP..PP...", "...PP..PP...", "...pp..pp...", "...BB..BB...", "...BB..BB...",
    ],
  },
];

/** What is worn when there is no job. */
export const IDLE_OUTFIT = 0;

/** Hoods that cover the hair entirely, one per outfit id that has one. */
export const HOODS: Readonly<Record<string, Frame>> = {
  trapper: [
    "..hhhhhhhh..",
    ".hHHHHHHHHh.",
    "hHHHHHHHHHHh",
    "hHHSSSSSSHHh",
    "hHHsEsSEsHHh",
    "hHHsSSSSsHHh",
    ".hHSSSSSSHh.",
    "..hHHHHHHh..",
  ],
  ranger: [
    "...chhhhh...",
    "..cCCCCCCc..",
    "..cCCCCCCc..",
    "..hhHHHHhh..",
  ],
  miner: [
    "...yYYYYy...",
    "..yYYYYYYy..",
    "..yLyyyyLy..",
    "............",
  ],
};

/** Which worker job maps to which outfit, including the idle default. */
const BY_JOB: ReadonlyMap<string, Outfit> = new Map(
  OUTFITS.map((o) => [o.job, o] as const),
);

/** The outfit a person wears while doing a given job. */
export function outfitForJob(job: string | null | undefined): Outfit {
  if (job) {
    const found = BY_JOB.get(job);
    if (found) return found;
  }
  return OUTFITS[IDLE_OUTFIT]!;
}

/** Roll a hairstyle and colour, fixed for life. */
export function rollHair(random: () => number): { style: number; colour: number } {
  const n = HAIR_STYLES.length;
  const m = HAIRS.length;
  return {
    style: Math.min(n - 1, Math.floor(random() * n)),
    colour: Math.min(m - 1, Math.floor(random() * m)),
  };
}

/** Leg poses, rows 15-19. P leg, p leg shadow, B boot. */
export type PoseId =
  | "stand" | "strideA" | "strideB" | "strideC" | "strideD"
  | "fall" | "climbA" | "climbB" | "swimA" | "swimB";

const POSES: Readonly<Record<PoseId, Frame>> = {
  stand: [
    "...PP..PP...", "...PP..PP...", "...pp..pp...", "...BB..BB...", "...BB..BB...",
  ],
  strideA: [
    "...PP..PP...", "..PP....PP..", "..pp.....pp.", "..BB.....BB.", ".BB.......BB",
  ],
  strideB: [
    "...PP..PP...", "...PP..PP...", "...pp..pp...", "...BB..BB...", "...BB..BB...",
  ],
  strideC: [
    "...PP..PP...", "..PP....PP..", ".pp......pp.", ".BB......BB.", "BB........BB",
  ],
  strideD: [
    "...PPPP.....", "...PPPP.....", "..ppPPpp....", "..BBBBBB....", "..BB..BB....",
  ],
  fall: [
    "..PP....PP..", ".PP......PP.", ".pp......pp.", "BB........BB", "............",
  ],
  climbA: [
    "...PP..PP...", "..PPP..PP...", "..pp...pp...", "..BB...BB...", "..BB...BB...",
  ],
  climbB: [
    "...PP..PP...", "...PP..PPP..", "...pp...pp..", "...BB...BB..", "...BB...BB..",
  ],
  swimA: [
    "...PPPPPPP..", "..PP....PP..", "..pp....pp..", "..BB....BB..", "............",
  ],
  swimB: [
    "..PPPPPPP...", ".PP.....PP..", ".pp.....pp..", ".BB.....BB..", "............",
  ],
};

/** Tool overlays for mining and building, rows 6-13. */
const TOOLS: Readonly<Record<string, Frame>> = {
  up: [
    ".........MM.",
    ".........MW.",
    "........MW..",
    ".......MW...",
    "......SW....",
    "......W.....",
    "............",
    "............",
  ],
  down: [
    "............",
    "............",
    "............",
    "............",
    "......SW....",
    ".....MW.....",
    "....MWMM....",
    "...MW.......",
  ],
};

/** Every visual frame a person can be drawn in. */
export type FrameId =
  | "idle" | "strideA" | "strideB" | "strideC" | "strideD"
  | "fallA" | "fallB" | "climbA" | "climbB"
  | "mineUp" | "mineDown" | "buildUp" | "buildDown"
  | "swimA" | "swimB";

/** How each frame is built: which leg pose, and whether a tool shows. */
export const FRAMES: Readonly<Record<FrameId, { pose: PoseId; tool?: "up" | "down" }>> = {
  idle: { pose: "stand" },
  strideA: { pose: "strideA" },
  strideB: { pose: "strideB" },
  strideC: { pose: "strideC" },
  strideD: { pose: "strideD" },
  fallA: { pose: "fall" },
  fallB: { pose: "fall" },
  climbA: { pose: "climbA" },
  climbB: { pose: "climbB" },
  mineUp: { pose: "stand", tool: "up" },
  mineDown: { pose: "stand", tool: "down" },
  buildUp: { pose: "stand", tool: "up" },
  buildDown: { pose: "stand", tool: "down" },
  swimA: { pose: "swimA" },
  swimB: { pose: "swimB" },
};

/**
 * Compose one frame from its parts. Clothing first, then the body (face and
 * hands), then hair, then a hood over everything.
 */
export function composeFrame(
  cloth: Frame,
  body: Frame,
  hair: Frame | null,
  hood: Frame | null,
  pose: Frame | null,
  tool: Frame | null,
  plait: Frame | null = null,
): Frame {
  const out: string[] = [];
  for (let y = 0; y < PERSON_H; y++) {
    const row: string[] = [];
    for (let x = 0; x < PERSON_W; x++) {
      const c = cloth[y]?.[x] ?? ".";
      const b = body[y]?.[x] ?? ".";
      const h = hair?.[y]?.[x] ?? ".";
      const o = hood?.[y]?.[x] ?? ".";
      const pz = y >= 15 ? pose?.[y - 15]?.[x] ?? "." : ".";
      const tl = y >= 6 && y <= 13 ? tool?.[y - 6]?.[x] ?? "." : ".";
      const pl = plait?.[y]?.[x] ?? ".";
      // Order: cloth, then legs from the pose, then body, then hair, then
      // hood, then a tool held in front.
      let ch = c;
      if (pz !== ".") ch = pz;
      if (b !== ".") ch = b;
      if (h !== "." && o === ".") ch = h;
      if (o !== ".") ch = o;
      if (pl !== ".") ch = pl;
      if (tl !== ".") ch = tl;
      row.push(ch);
    }
    out.push(row.join(""));
  }
  return out;
}

/** Cache of built frames, keyed by everything that affects the pixels. */
const cache = new Map<string, Frame>();

/** The frame for one person in one action. Built once, then reused. */
export function frameFor(
  outfit: Outfit,
  hairStyle: number,
  hooded: boolean,
  frame: FrameId,
): Frame {
  const key = `${outfit.id}|${hooded ? "hood" : hairStyle}|${frame}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const spec = FRAMES[frame];
  const hair = hooded ? null : HAIR_STYLES[hairStyle] ?? HAIR_STYLES[0]!;
  const hood = hooded ? HOODS[outfit.id] ?? null : null;
  const built = composeFrame(
    outfit.cloth,
    BODY,
    hair,
    hood,
    POSES[spec.pose],
    spec.tool ? TOOLS[spec.tool]! : null,
    hooded ? null : PLAITS[hairStyle] ?? null,
  );
  cache.set(key, built);
  return built;
}

/** The full colour table for one person: skin, hair and outfit. */
export function inkFor(
  outfit: Outfit,
  skin: string,
  hairColour: string,
): Record<string, string> {
  return {
    ...PERSON_INK,
    ...outfit.ink,
    S: skin,
    s: shadeHex(skin, -28),
    H: hairColour,
    h: shadeHex(hairColour, 24),
  };
}

/** Lighten or darken a hex colour. */
function shadeHex(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number): number => Math.max(0, Math.min(255, v));
  const r = clamp(((n >> 16) & 255) + amount);
  const g = clamp(((n >> 8) & 255) + amount);
  const b = clamp((n & 255) + amount);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}
