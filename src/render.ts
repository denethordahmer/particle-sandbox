// Rendering (Step C). Canvas 2D, hybrid look:
//   solids and powders  crisp one-cell rectangles, no glow
//   liquids             crisp body plus a soft halo
//   gases and energy    soft glow only, with trails
//
// How it works: the world is painted into two tiny offscreen buffers, one
// pixel per cell. The crisp buffer is upscaled with smoothing OFF so cells
// stay sharp; the glow buffer is upscaled with smoothing ON so a mass of
// liquid or gas blooms into a soft cloud. That is two drawImage calls per
// frame regardless of how many cells are on screen, which keeps a busy
// scene fast.
import { MATERIAL_NAMES, MATERIALS, type MaterialName } from "./materials";
import { EMPTY, type World } from "./sim";

export interface Palette {
  readonly bg: readonly [number, number, number];
  /** Solid/powder colours, fully opaque. */
  readonly body: Record<MaterialName, string>;
  /** Soft glow colours for liquids, gases and energy. */
  readonly glow: Record<MaterialName, string>;
  /** Extra-bright core for energy materials. */
  readonly core: Record<MaterialName, string>;
}

function rgb(c: readonly [number, number, number]): string {
  return `rgb(${c[0]} ${c[1]} ${c[2]})`;
}

function rgba(c: readonly [number, number, number], a: number): string {
  return `rgb(${c[0]} ${c[1]} ${c[2]} / ${a})`;
}

/** Lift a colour toward white; used for the hot core of energy materials. */
function lighten(c: readonly [number, number, number], t: number): readonly [number, number, number] {
  return [
    Math.round(c[0] + (255 - c[0]) * t),
    Math.round(c[1] + (255 - c[1]) * t),
    Math.round(c[2] + (255 - c[2]) * t),
  ];
}

export function buildPalette(): Palette {
  const body: Record<string, string> = {};
  const glow: Record<string, string> = {};
  const core: Record<string, string> = {};
  for (const name of MATERIAL_NAMES) {
    const p = MATERIALS[name];
    body[name] = rgb(p.col);
    switch (p.state) {
      case "solid":
      case "powder":
        glow[name] = "transparent";
        core[name] = "transparent";
        break;
      case "liquid":
        glow[name] = rgba(p.col, 0.75);
        core[name] = rgb(lighten(p.col, 0.3));
        break;
      case "gas":
        glow[name] = rgba(p.col, 0.5);
        core[name] = rgb(lighten(p.col, 0.45));
        break;
      case "energy":
        glow[name] = rgba(p.col, 0.9);
        core[name] = rgb(lighten(p.col, 0.8));
        break;
    }
  }
  return {
    bg: [15, 17, 21],
    body: body as Record<MaterialName, string>,
    glow: glow as Record<MaterialName, string>,
    core: core as Record<MaterialName, string>,
  };
}

export interface Renderer {
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  draw(world: World): void;
  /** Paint the weather's cloud deck over the scene; pass null for a clear sky. */
  drawSky(sky: Sky | null): void;
  /** Paint the little people over the world. */
  drawPeople(people: readonly PersonView[]): void;
  readonly palette: Palette;
}

/** What the renderer needs to paint one person, in world cells. */
export interface PersonView {
  readonly x: number;
  readonly y: number;
  readonly dir: 1 | -1;
  readonly walk: number;
  readonly swim: boolean;
  /** 1 alive, falling to 0 through the death puff. */
  readonly alive: number;
  readonly cause: string | null;
  /** Tunic colour as a CSS colour. */
  readonly tunic: string;
}

/** What the renderer needs to paint the weather's cloud deck. */
export interface Sky {
  /** The drifting puffs, in world cells. */
  readonly puffs: readonly { x: number; y: number; r: number; alpha: number }[];
  /** 0..1 overall strength, so the deck fades in and out. */
  readonly deck: number;
  /** Rain or snow, which tints the underside of the deck. */
  readonly kind: "rain" | "snow";
}

/**
 * Screen layout: the world is measured in cells, and the canvas is sized so
 * cells land on whole device pixels where possible. Returned dimensions are
 * in cells, which is what createWorld() wants.
 */
export function worldSizeFor(
  cssWidth: number,
  cssHeight: number,
  cellPx: number,
): { width: number; height: number } {
  const width = Math.max(1, Math.floor(cssWidth / cellPx));
  const height = Math.max(1, Math.floor(cssHeight / cellPx));
  return { width, height };
}

/** Pre-parsed RGB triples so the pixel loop never parses strings. */
interface RgbTriple {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function parseColours(palette: Palette): {
  body: RgbTriple[];
  glow: RgbTriple[];
  core: RgbTriple[];
} {
  const parse = (s: string): RgbTriple => {
    if (s === "transparent") return { r: 0, g: 0, b: 0 };
    const m = /rgb\((\d+) (\d+) (\d+)/.exec(s);
    if (!m) return { r: 0, g: 0, b: 0 };
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) };
  };
  const body: RgbTriple[] = [];
  const glow: RgbTriple[] = [];
  const core: RgbTriple[] = [];
  for (let i = 0; i < MATERIAL_NAMES.length; i++) {
    const name = MATERIAL_NAMES[i]!;
    body[i] = parse(palette.body[name]);
    glow[i] = parse(palette.glow[name]);
    core[i] = parse(palette.core[name]);
  }
  return { body, glow, core };
}

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("2D canvas unavailable");
  const palette = buildPalette();
  const colours = parseColours(palette);

  // Two offscreen buffers, one pixel per world cell.
  const crisp = document.createElement("canvas");
  const glow = document.createElement("canvas");
  const crispCtx = crisp.getContext("2d")!;
  const glowCtx = glow.getContext("2d")!;
  let crispImage: ImageData | null = null;
  let glowImage: ImageData | null = null;
  let bufW = 0;
  let bufH = 0;

  function ensureBuffers(w: number, h: number): void {
    if (bufW === w && bufH === h && crispImage && glowImage) return;
    bufW = w;
    bufH = h;
    crisp.width = w;
    crisp.height = h;
    glow.width = w;
    glow.height = h;
    crispImage = crispCtx.createImageData(w, h);
    glowImage = glowCtx.createImageData(w, h);
  }

  let cssW = 0;
  let cssH = 0;
  let dprScale = 1;
  /** World size of the last drawn frame, so the sky can line up with it. */
  let lastW = 1;
  let lastH = 1;

  function resize(w: number, h: number, dpr: number): void {
    cssW = w;
    cssH = h;
    dprScale = dpr;
    // Only the backing store is set here; the CSS box (100% of the stage) is
    // left to stylesheet layout so the canvas always fills its container.
    const pxW = Math.max(1, Math.round(w * dpr));
    const pxH = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== pxW) canvas.width = pxW;
    if (canvas.height !== pxH) canvas.height = pxH;
  }

  /** 1 where a cell is above the first solid in its column, i.e. open sky. */
  let openToSky = new Uint8Array(0);

  function markSky(world: World): void {
    const W = world.width;
    const H = world.height;
    if (openToSky.length !== W * H) openToSky = new Uint8Array(W * H);
    else openToSky.fill(0);
    for (let x = 0; x < W; x++) {
      let y = 0;
      for (; y < H; y++) {
        if (world.cells[y * W + x] !== 0) break;
        openToSky[y * W + x] = 1;
      }
    }
  }

  function paintBuffers(world: World): void {
    ensureBuffers(world.width, world.height);
    markSky(world);
    const cd = crispImage!.data;
    const gd = glowImage!.data;
    const cells = world.cells;
    const total = world.width * world.height;

    for (let i = 0; i < total; i++) {
      const id = cells[i]!;
      const p = i * 4;
      if (id === EMPTY) {
        // Air under the surface gets a faint tint, so a cavern reads as a
        // space inside rock rather than a hole cut in the picture. Air with
        // rock above it is sky; air below rock is cave.
        const above = i >= world.width ? cells[i - world.width] : 0;
        if (above !== EMPTY && !openToSky[i]!) {
          cd[p] = 26; cd[p + 1] = 29; cd[p + 2] = 36; cd[p + 3] = 255;
          gd[p + 3] = 0;
        } else {
          cd[p + 3] = 0;
          gd[p + 3] = 0;
        }
        continue;
      }
      const idx = id - 1;
      const name = MATERIAL_NAMES[idx];
      const state = name ? MATERIALS[name].state : "solid";

      // Crisp buffer: the cell's own colour. Energy materials use their hot
      // core colour so flames and lightning stay bright against their glow.
      const bc = state === "energy" ? colours.core[idx]! : colours.body[idx]!;
      cd[p] = bc.r;
      cd[p + 1] = bc.g;
      cd[p + 2] = bc.b;
      cd[p + 3] = 255;

      // Glow buffer: only soft materials bloom; solids stay transparent so
      // they never smear into a halo.
      if (state === "liquid" || state === "gas" || state === "energy") {
        const gc = colours.glow[idx]!;
        gd[p] = gc.r;
        gd[p + 1] = gc.g;
        gd[p + 2] = gc.b;
        // Energy and gas read stronger than liquids.
        gd[p + 3] = state === "liquid" ? 110 : state === "gas" ? 130 : 210;
      } else {
        gd[p + 3] = 0;
      }
    }

    crispCtx.putImageData(crispImage!, 0, 0);
    glowCtx.putImageData(glowImage!, 0, 0);
  }

  function draw(world: World): void {
    // Setting canvas.width/height resets every context property, transform
    // included, so the device-pixel scale is applied here on each frame
    // rather than once at resize time. Without it, drawing lands in a
    // scaled-down rectangle in the top-left corner.
    ctx!.setTransform(dprScale, 0, 0, dprScale, 0, 0);

    lastW = world.width;
    lastH = world.height;
    const fit = Math.min(cssW / world.width, cssH / world.height);
    const drawW = world.width * fit;
    const drawH = world.height * fit;
    const offsetX = (cssW - drawW) / 2;
    const offsetY = (cssH - drawH) / 2;

    ctx!.fillStyle = rgb(palette.bg);
    ctx!.fillRect(0, 0, cssW, cssH);

    paintBuffers(world);

    // Glow pass: smooth upscale, slightly enlarged so the bloom spills past
    // the cell edges into the surrounding dark.
    const bloom = Math.max(2, fit * 1.8);
    ctx!.imageSmoothingEnabled = true;
    ctx!.globalAlpha = 0.85;
    ctx!.drawImage(
      glow,
      offsetX - bloom / 2,
      offsetY - bloom / 2,
      drawW + bloom,
      drawH + bloom,
    );
    ctx!.globalAlpha = 1;

    // Crisp pass: nearest-neighbour upscale keeps cells as sharp squares.
    ctx!.imageSmoothingEnabled = false;
    ctx!.drawImage(crisp, offsetX, offsetY, drawW, drawH);
  }

  // The weather's deck: soft blobs above the world. They are painted in CSS
  // pixels rather than grid cells, so they stay round and layered instead of
  // collapsing into the one-cell line a gas cloud turns into at row 0.
  function drawSky(sky: Sky | null): void {
    if (!sky || sky.deck <= 0 || sky.puffs.length === 0) return;
    const fit = Math.min(cssW / lastW, cssH / lastH);
    const offsetX = (cssW - lastW * fit) / 2;
    const offsetY = (cssH - lastH * fit) / 2;
    // Slightly brighter grey for rain, blue-white for snow.
    const tint: readonly [number, number, number] =
      sky.kind === "snow" ? [206, 220, 236] : [150, 164, 182];
    // Lighter tops catch the light, so the bank has a bright edge.
    const crown: readonly [number, number, number] =
      sky.kind === "snow" ? [242, 247, 253] : [214, 223, 235];
    const strength = sky.deck * 0.9;

    ctx!.save();
    ctx!.imageSmoothingEnabled = true;
    for (const p of sky.puffs) {
      const cx = offsetX + p.x * fit;
      const cy = offsetY + p.y * fit;
      const r = Math.max(2, p.r * fit);
      // Fade a puff out as it reaches a side edge, so the half-puff a wrapping
      // band leaves there does not read as a stray blob.
      const edge = Math.min(p.x, lastW - 1 - p.x) / 7;
      const edgeFade = edge >= 1 ? 1 : edge <= 0 ? 0 : edge * edge * (3 - 2 * edge);
      const a = Math.min(0.8, p.alpha * strength * edgeFade);
      // A puff is a wide grey base with lighter bumps on top, so the deck's
      // upper edge is irregular and reads as cloud rather than a row of
      // circles. Each lobe fades to nothing at its rim; neighbours overlap.
      const base: [number, number, number, number][] = [
        [0, 0.3, 1.8, 0.38],
        [-0.8, 0.05, 1.0, 0.3],
        [0.7, 0.0, 1.05, 0.3],
      ];
      const crowns: [number, number, number, number][] = [
        [-0.62, -0.42, 0.95, 0.55],
        [0.5, -0.5, 1.0, 0.55],
        [0.0, -0.85, 0.75, 0.5],
        [-0.1, -0.25, 0.8, 0.35],
      ];
      for (const [dx, dy, size, weight] of base) {
        const lx = cx + dx * r;
        const ly = cy + dy * r;
        const lr = r * size;
        const la = a * weight;
        const grad = ctx!.createRadialGradient(lx, ly, 0, lx, ly, lr);
        grad.addColorStop(0, rgba(tint, la));
        grad.addColorStop(0.55, rgba(tint, la * 0.7));
        grad.addColorStop(1, rgba(tint, 0));
        ctx!.fillStyle = grad;
        ctx!.beginPath();
        ctx!.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx!.fill();
      }
      for (const [dx, dy, size, weight] of crowns) {
        const lx = cx + dx * r;
        const ly = cy + dy * r;
        const lr = r * size;
        const la = Math.min(0.85, a * weight * 1.25);
        const grad = ctx!.createRadialGradient(lx, ly, 0, lx, ly, lr);
        grad.addColorStop(0, rgba(crown, la));
        grad.addColorStop(0.5, rgba(crown, la * 0.65));
        grad.addColorStop(1, rgba(crown, 0));
        ctx!.fillStyle = grad;
        ctx!.beginPath();
        ctx!.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx!.fill();
      }
    }
    ctx!.restore();
  }

  // Little people. The sprite is a pixel-art string grid, so the figure can be
  // edited by eye without touching drawing code, and every pixel is a crisp
  // block at any size. At 12 x 24 CSS px a person is about 3 cells wide and 6
  // tall, which leaves room for doorways and furniture at a usable scale.
  function drawPeople(people: readonly PersonView[]): void {
    if (people.length === 0) return;
    const fit = Math.min(cssW / lastW, cssH / lastH);
    const offsetX = (cssW - lastW * fit) / 2;
    const offsetY = (cssH - lastH * fit) / 2;
    const h = PERSON_PX;
    const w = Math.round((h * SPRITE_W) / SPRITE_H);

    for (const p of people) {
      const alpha = p.alive;
      if (alpha <= 0) continue;
      const cx = offsetX + p.x * fit;
      const feet = offsetY + p.y * fit + fit;

      ctx!.save();
      ctx!.globalAlpha = alpha;
      ctx!.imageSmoothingEnabled = false;

      const unit = h / SPRITE_H;
      const bx = cx - w / 2;
      const by = feet - h;
      const facing = p.dir === 1 ? 1 : -1;
      // One leg lifts every few ticks so a walking figure reads as walking.
      const step = p.swim ? 0 : Math.floor(p.walk / 4) % 2;
      const rows = step === 1 ? SPRITE_B : SPRITE_A;
      const ink: Record<string, string> = { ...SPRITE_INK, T: p.tunic, D: shade(p.tunic, -22) };

      for (let y = 0; y < SPRITE_H; y++) {
        const row = rows[y]!;
        for (let x = 0; x < SPRITE_W; x++) {
          const ch = row[x]!;
          if (ch === ".") continue;
          const col = ink[ch];
          if (!col) continue;
          const px = facing === 1 ? x : SPRITE_W - 1 - x;
          // Snap to whole device pixels. Without this a 12 px sprite spread
          // over a 3x screen picks up smoothing and the tunic bands.
          const x0 = Math.round((bx + px * unit) * dprScale) / dprScale;
          const y0 = Math.round((by + y * unit) * dprScale) / dprScale;
          const x1 = Math.round((bx + (px + 1) * unit) * dprScale) / dprScale;
          const y1 = Math.round((by + (y + 1) * unit) * dprScale) / dprScale;
          ctx!.fillStyle = col;
          ctx!.fillRect(x0, y0, Math.max(1 / dprScale, x1 - x0), Math.max(1 / dprScale, y1 - y0));
        }
      }

      if (p.swim) {
        ctx!.fillStyle = "rgba(90, 150, 220, 0.55)";
        ctx!.fillRect(Math.round(bx), Math.round(feet - 5 * unit),
          Math.round(w), Math.max(1, Math.round(3 * unit)));
      }

      ctx!.restore();
    }
  }

  return { resize, draw, drawSky, drawPeople, palette };
}

/** Lighten (positive) or darken (negative) a #rrggbb colour by an amount. */
function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number): number => Math.max(0, Math.min(255, v));
  const r = clamp(((n >> 16) & 255) + amount);
  const g = clamp(((n >> 8) & 255) + amount);
  const b = clamp((n & 255) + amount);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

/** On-screen height of a person in CSS px. */
const PERSON_PX = 24;

// A 12 x 24 person. H hair, S skin, E eye, T tunic, D dark tunic, P satchel,
// R trousers, B boot. Two frames, A standing, B mid-stride.
const SPRITE_W = 12;
const SPRITE_H = 24;

const SPRITE_INK: Readonly<Record<string, string>> = {
  H: "#4a3529",
  S: "#e0b48c",
  s: "#b98a63",
  E: "#2a1e18",
  T: "#b8623c",
  D: "#8e4629",
  P: "#8a7550",
  R: "#3f4a5c",
  B: "#2f2620",
};

const SPRITE_A: readonly string[] = [
  "....HHHH....",
  "...HHHHHH...",
  "...HSSSSH...",
  "...HSSESH...",
  "...HSSSSH...",
  "....SSSS....",
  "....ssss....",
  "...TTTTTT...",
  "..TTTTTTTT..",
  "..TTTTTTTT..",
  "..TTTTTTTT..",
  "..TTTTTTTT..",
  "..TTTTTTTT..",
  "..DTTTTTTD..",
  "...TTTTTT...",
  "...PPPPPP...",
  "...RR..RR...",
  "...RR..RR...",
  "...RR..RR...",
  "...RR..RR...",
  "...RR..RR...",
  "...BB..BB...",
  "...BB..BB...",
  "............",
];

const SPRITE_B: readonly string[] = [
  "....HHHH....",
  "...HHHHHH...",
  "...HSSSSH...",
  "...HSSESH...",
  "...HSSSSH...",
  "....SSSS....",
  "....ssss....",
  "...TTTTTT...",
  "..TTTTTTTT..",
  "..TTTTTTTT..",
  "..TTTTTTTT..",
  "..TTTTTTTT..",
  "..TTTTTTTT..",
  "..DTTTTTTD..",
  "...TTTTTT...",
  "...PPPPPP...",
  "..RR...RR...",
  "..RR...RR...",
  "..RR....RR..",
  "..RR....RR..",
  "..BB....BB..",
  "..BB....BB..",
  "............",
  "............",
];
