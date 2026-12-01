// Entry point: wires the world, renderer, fixed-timestep loop and touch
// controls together. Game logic lives in sim.ts / outcomes.ts, drawing in
// render.ts, so this file only coordinates.
import { MATERIAL_NAMES, MATERIALS, type Category, type MaterialName } from "./materials";
import {
  clearWorld,
  createWorld,
  getCell,
  paint,
  setBack,
  setCell,
  stepWorld,
  EMPTY,
  type World,
} from "./sim";
import { STAMPS, STAMP_BY_ID } from "./stamps";
import { ITEMS, ITEM_INK } from "./art";
import { placeItem, removeItemsAt } from "./items";
import { generateWorld, THEMES, type WorldTheme } from "./worlds";
import { forgetWorld, loadWorld, saveWorld } from "./save";
import { cellFit, createRenderer, worldSizeFor, type PersonView, type PlacedItemView, type Renderer, type WorldSpan } from "./render";
import { createMusic, type Music, type MusicStatus } from "./music";
import { CLEAR, clearWeather, stepWeather, type Weather } from "./weather";
import {
  addPerson, clearPeople, createPeople, jobOf, restorePerson, stepPeople,
  type People,
} from "./people";
import { createColony, pruneClaims, think, type Colony } from "./colony";
import { HAIRS, SKINS } from "./personart";
import { createWorker, stepWorker } from "./work";

/** Aim for roughly this many cells across the short edge of the screen. */
const TARGET_CELLS_ACROSS = 132;
/** How many screens wide a new world is. Set in the New World sheet. */
let worldSpan: WorldSpan = "medium";
/** Fixed simulation rate; rendering is free to run faster or slower. */
const TICK_MS = 1000 / 60;
/** Never simulate more than this much catch-up in one frame. */
const MAX_CATCHUP_MS = 200;

interface Group {
  readonly cat: Category | "items";
  readonly label: string;
}

/** Picker tabs, in the order the roster was designed. */
const GROUPS: readonly Group[] = [
  { cat: "structure", label: "Solid" },
  { cat: "granular", label: "Grain" },
  { cat: "liquid", label: "Liquid" },
  { cat: "gas", label: "Gas" },
  { cat: "fire", label: "Fire" },
  { cat: "reactive", label: "Reactive" },
  { cat: "metal", label: "Metal" },
  { cat: "items", label: "Items" },
];

const stage = document.querySelector<HTMLDivElement>("#stage")!;
const canvas = document.querySelector<HTMLCanvasElement>("#sim")!;
const tabsEl = document.querySelector<HTMLDivElement>("#tabs")!;
const materialsEl = document.querySelector<HTMLDivElement>("#materials")!;
const brushEl = document.querySelector<HTMLInputElement>("#brush")!;
const brushValEl = document.querySelector<HTMLSpanElement>("#brushVal")!;
const eraseEl = document.querySelector<HTMLButtonElement>("#erase")!;
const peopleEl = document.querySelector<HTMLButtonElement>("#people")!;
const pauseEl = document.querySelector<HTMLButtonElement>("#pause")!;
const clearEl = document.querySelector<HTMLButtonElement>("#clear")!;
const hintEl = document.querySelector<HTMLParagraphElement>("#hint")!;
const titleEl = document.querySelector<HTMLDivElement>("#title")!;
const beginEl = document.querySelector<HTMLButtonElement>("#begin")!;
const ringEl = document.querySelector<HTMLDivElement>("#ring")!;
const currentDotEl = document.querySelector<HTMLElement>("#current .dot")!;
const currentNameEl = document.querySelector<HTMLSpanElement>("#currentName")!;

const optionsBtn = document.querySelector<HTMLButtonElement>("#optionsBtn")!;
const optionsEl = document.querySelector<HTMLDivElement>("#options")!;
const optionsCloseEl = document.querySelector<HTMLButtonElement>("#optionsClose")!;
const volumeEl = document.querySelector<HTMLInputElement>("#volume")!;
const volumeValEl = document.querySelector<HTMLSpanElement>("#volumeVal")!;
const muteEl = document.querySelector<HTMLButtonElement>("#muteBtn")!;
const trackNameEl = document.querySelector<HTMLSpanElement>("#trackName")!;
const nextTrackEl = document.querySelector<HTMLButtonElement>("#nextTrack")!;
const weatherEl = document.querySelector<HTMLButtonElement>("#weatherBtn")!;
const weatherValEl = document.querySelector<HTMLSpanElement>("#weatherVal")!;

const music: Music = createMusic();

let selected: MaterialName = "Sand";
let activeCat: Category | "items" = MATERIALS[selected].cat;
/** When set, a tap places this finished piece instead of pouring material. */
let placingItem: string | null = null;
let erasing = false;
let paused = false;
let brush = Number(brushEl.value);

/** Weather is off unless the player turns it on; nothing is placed while off. */
let weatherOn = false;
let weather: Weather = CLEAR;
const people: People = createPeople();
const colony: Colony = createColony();
let placingPeople = false;

let world: World = null as unknown as World;
let renderer: Renderer;

function rgbCss(c: readonly [number, number, number]): string {
  return `rgb(${c[0]} ${c[1]} ${c[2]})`;
}

/** Cells per CSS pixel, chosen so the short screen edge holds ~100 cells. */
function cellPxFor(cssWidth: number, cssHeight: number): number {
  const shortEdge = Math.min(cssWidth, cssHeight);
  return Math.max(1, shortEdge / TARGET_CELLS_ACROSS);
}

/** Carry existing contents into a resized world, anchored at the bottom. */
function resizeWorld(next: { width: number; height: number }): void {
  const prev = world;
  const nextWorld = createWorld(next.width, next.height, prev ? prev.tick + 1 : 1);
  if (prev) {
    const copyW = Math.min(prev.width, next.width);
    const copyH = Math.min(prev.height, next.height);
    for (let y = 0; y < copyH; y++) {
      for (let x = 0; x < copyW; x++) {
        const srcY = prev.height - copyH + y;
        const dstY = nextWorld.height - copyH + y;
        const id = prev.cells[srcY * prev.width + x]!;
        if (id === EMPTY) continue;
        const di = dstY * nextWorld.width + x;
        nextWorld.cells[di] = id;
        nextWorld.life[di] = prev.life[srcY * prev.width + x]!;
        nextWorld.heat[di] = prev.heat[srcY * prev.width + x]!;
        // origin must travel with the cell. Without it a generated-world lava
        // lake lost its stay-hot marker on the first resize (rotating the
        // phone is enough) and set into stone a few seconds later.
        nextWorld.origin[di] = prev.origin[srcY * prev.width + x]!;
        nextWorld.dir[di] = prev.dir[srcY * prev.width + x]!;
        nextWorld.back[di] = prev.back[srcY * prev.width + x]!;
      }
    }
    // Items are anchored by cell, so carry them up with the ground they sit on.
    const shiftY = nextWorld.height - prev.height;
    for (const it of prev.items) {
      nextWorld.items.push({ id: it.id, x: it.x, y: it.y + shiftY });
    }
    // Keep the seed stream moving so a resize does not replay the same rolls.
    nextWorld.tick = prev.tick;
  }
  world = nextWorld;
}

/**
 * Left edge of the view in cells; the stage is panned horizontally.
 * Declared here, above the mapping, so tapping and drawing agree.
 */
let cameraX = 0;

/**
 * Scale from world cells to CSS pixels, and the offset of the visible window.
 * This must match the renderer's own `measure()` exactly: it uses the cell
 * size fixed by the short screen edge (so cells stay square and the world is
 * taller than the screen), and the camera pans across the extra width. Tapping
 * with a different scale than drawing lands the brush somewhere else.
 */
function viewFit(cssWidth: number, cssHeight: number): {
  fit: number;
  offsetX: number;
  offsetY: number;
} {
  // The one cell size the renderer uses, so a tap lands on the cell under the
  // finger. Asking the renderer keeps the two from drifting apart again.
  const fit = cellFit(cssWidth, cssHeight, world.height);
  return {
    fit,
    offsetX: -cameraX * fit,
    offsetY: (cssHeight - world.height * fit) / 2,
  };
}

function layout(): void {
  const rect = stage.getBoundingClientRect();
  const cssW = Math.max(1, Math.floor(rect.width));
  const cssH = Math.max(1, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const cellPx = cellPxFor(cssW, cssH);
  const size = worldSizeFor(cssW, cssH, cellPx, worldSpan);

  if (!renderer) {
    renderer = createRenderer(canvas);
  }
  renderer.resize(cssW, cssH, dpr);

  if (!world || world.width !== size.width || world.height !== size.height) {
    resizeWorld(size);
  }
}

// ---------------------------------------------------------------- material picker

function buildTabs(): void {
  const frag = document.createDocumentFragment();
  for (const group of GROUPS) {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "tab";
    tab.dataset.cat = group.cat;
    tab.textContent = group.label;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", group.cat === activeCat ? "true" : "false");
    tab.addEventListener("click", () => {
      activeCat = group.cat;
      buildPicker();
    });
    frag.append(tab);
  }
  tabsEl.append(frag);
}

/** Rebuild the material strip for the active category. */
function buildPicker(): void {
  for (const tab of tabsEl.querySelectorAll<HTMLButtonElement>(".tab")) {
    tab.setAttribute("aria-selected", tab.dataset.cat === activeCat ? "true" : "false");
  }

  materialsEl.replaceChildren();
  const frag = document.createDocumentFragment();
  if (activeCat === "items") {
    buildItemChips(frag);
    materialsEl.append(frag);
    materialsEl.scrollLeft = 0;
    return;
  }
  for (const name of MATERIAL_NAMES) {
    if (MATERIALS[name].cat !== activeCat) continue;
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.material = name;
    chip.setAttribute("role", "option");
    chip.setAttribute("aria-selected", name === selected ? "true" : "false");

    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = rgbCss(MATERIALS[name].col);

    const label = document.createElement("span");
    label.textContent = name;

    chip.append(dot, label);
    chip.addEventListener("click", () => selectMaterial(name));
    frag.append(chip);
  }
  materialsEl.append(frag);
  materialsEl.scrollLeft = 0;
}

/** A tiny preview of an item's sprite, for its picker chip. */
function itemThumb(id: string): HTMLCanvasElement {
  const def = ITEMS.find((i) => i.id === id)!;
  const c = document.createElement("canvas");
  const scale = Math.max(1, Math.floor(18 / Math.max(def.pw, def.ph)));
  c.width = def.pw * scale;
  c.height = def.ph * scale;
  c.className = "thumb";
  const cx = c.getContext("2d")!;
  for (let y = 0; y < def.ph; y++) {
    const row = def.rows[y]!;
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!;
      if (ch === ".") continue;
      const col = ITEM_INK[ch];
      if (!col) continue;
      cx.fillStyle = col;
      cx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return c;
}

/** The scenery catalogue, as chips with a picture of the piece. */
function buildItemChips(frag: DocumentFragment): void {
  for (const def of ITEMS) {
    // Colourways are chosen at random when placed, so the picker lists the
    // base piece once.
    if (def.variantOf) continue;
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.item = def.id;
    chip.setAttribute("role", "option");
    chip.setAttribute("aria-selected", placingItem === def.id ? "true" : "false");
    chip.append(itemThumb(def.id));
    const label = document.createElement("span");
    label.textContent = def.name;
    chip.append(label);
    chip.addEventListener("click", () => selectItem(def.id));
    frag.append(chip);
  }
}

/** Pick a finished piece; the next tap on the stage sets it down. */
function selectItem(id: string): void {
  placingItem = id;
  erasing = false;
  eraseEl.setAttribute("aria-pressed", "false");
  placingPeople = false;
  peopleEl.setAttribute("aria-pressed", "false");
  const def = ITEMS.find((i) => i.id === id);
  currentNameEl.textContent = def?.name ?? id;
  currentDotEl.style.background = "#a87640";
  for (const chip of materialsEl.querySelectorAll<HTMLButtonElement>(".chip")) {
    chip.setAttribute("aria-selected", chip.dataset.item === id ? "true" : "false");
  }
}

function setPlacingPeople(on: boolean): void {
  placingPeople = on;
  if (on) placingItem = null;
  peopleEl.setAttribute("aria-pressed", on ? "true" : "false");
  if (on) {
    erasing = false;
    eraseEl.setAttribute("aria-pressed", "false");
    currentNameEl.textContent = "Person";
  } else {
    currentNameEl.textContent = erasing ? "Erase" : selected;
  }
}

function selectMaterial(name: MaterialName): void {
  selected = name;
  erasing = false;
  eraseEl.setAttribute("aria-pressed", "false");
  placingPeople = false;
  placingItem = null;
  peopleEl.setAttribute("aria-pressed", "false");
  currentNameEl.textContent = name;
  currentDotEl.style.background = rgbCss(MATERIALS[name].col);
  for (const chip of materialsEl.querySelectorAll<HTMLButtonElement>(".chip")) {
    chip.setAttribute("aria-selected", chip.dataset.material === name ? "true" : "false");
  }
  const active = materialsEl.querySelector<HTMLButtonElement>(
    `.chip[data-material="${CSS.escape(name)}"]`,
  );
  active?.scrollIntoView({ inline: "nearest", block: "nearest" });
}

// ---------------------------------------------------------------- painting

let painting = false;
let lastPoint: { x: number; y: number } | null = null;

/**
 * Touch panning. One finger pours, which is the heart of the toy, so the
 * camera is moved with two: hold a finger down and drag a second one sideways
 * to look along the world. A second finger also cancels any pour in progress
 * so the world does not get painted while the player is only looking around.
 */
const touches = new Map<number, { x: number; y: number }>();
let panLast: { x: number; y: number } | null = null;

/**
 * Take the pointer, so a drag that leaves the canvas keeps painting.
 * setPointerCapture throws when the pointer is no longer active (a fast
 * flick, or a synthetic event); that must not abort the paint itself.
 */
function capture(e: PointerEvent): void {
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    // The pointer has already gone: nothing to capture.
  }
}

function panBy(dxPx: number): void {
  const rect = canvas.getBoundingClientRect();
  const { fit } = viewFit(rect.width, rect.height);
  const cols = renderer.visibleCols();
  const maxCam = Math.max(0, world.width - cols);
  cameraX = Math.max(0, Math.min(maxCam, cameraX - dxPx / fit));
}

function toCell(clientX: number, clientY: number): { x: number; y: number } | null {
  const rect = canvas.getBoundingClientRect();
  const { fit, offsetX, offsetY } = viewFit(rect.width, rect.height);
  const x = Math.floor((clientX - rect.left - offsetX) / fit);
  const y = Math.floor((clientY - rect.top - offsetY) / fit);
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return null;
  return { x, y };
}

/**
 * The title screen is a full page, so the world behind it is held still and
 * the controls are hidden. Leaving it hands the sandbox back exactly as the
 * player left it: if they had pressed Pause before, it stays paused.
 */
let titleUp = true;
let pausedBeforeTitle = false;

function dismissTitle(): void {
  if (!titleUp) return;
  titleUp = false;
  titleEl.classList.add("gone");
  titleEl.setAttribute("aria-hidden", "true");
  document.body.classList.remove("on-title");
  paused = pausedBeforeTitle;
  pauseEl.textContent = paused ? "Resume" : "Pause";
  pauseEl.setAttribute("aria-pressed", paused ? "true" : "false");
  lastFrame = performance.now();
  accumulator = 0;
  // The canvas was laid out while the full-page title screen was covering the
  // top bar and controls, so the stage was taller than it is now. Re-measure
  // once the title has gone, or the backing store keeps the old height and
  // cells are drawn squashed until the next resize.
  requestAnimationFrame(() => layout());
}

beginEl.addEventListener("click", dismissTitle);
// The page covers the canvas, so a tap anywhere on it starts the game. The
// Begin button is inside the page, which makes it a shortcut for the same act.
titleEl.addEventListener("pointerdown", dismissTitle);

function stampAt(x: number, y: number): void {
  if (placingPeople) {
    // One person per tap. A drag would otherwise drop a crowd on one spot.
    if (!lastPoint) addPerson(people, x, y);
  } else if (placingItem) {
    // One piece per tap, standing on the cell that was tapped: the sprite is
    // anchored by its top-left, so lift it by its own height.
    if (!lastPoint) {
      const def = ITEMS.find((i) => i.id === placingItem);
      if (def) {
        const w = Math.ceil(def.pw / 4);
        const h = Math.ceil(def.ph / 4);
        placeItem(world, def.id, x - Math.floor(w / 2), y - h + 1);
        persist();
      }
    }
  } else {
    if (erasing) removeItemsAt(world, x, y);
    paint(world, x, y, brush, erasing ? null : selected);
  }
  if (hintEl && !hintEl.classList.contains("gone")) hintEl.classList.add("gone");
}

function paintStroke(clientX: number, clientY: number): void {
  const cell = toCell(clientX, clientY);
  if (!cell) return;
  if (lastPoint) {
    // Interpolate so a fast drag paints a continuous line rather than dots.
    const dx = cell.x - lastPoint.x;
    const dy = cell.y - lastPoint.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    for (let s = 1; s <= steps; s++) {
      stampAt(
        Math.round(lastPoint.x + (dx * s) / steps),
        Math.round(lastPoint.y + (dy * s) / steps),
      );
    }
  } else {
    stampAt(cell.x, cell.y);
  }
  lastPoint = cell;
}

/** Show a ring the size of the brush under the finger. */
function moveRing(clientX: number, clientY: number): void {
  const rect = canvas.getBoundingClientRect();
  const { fit } = viewFit(rect.width, rect.height);
  const diameter = Math.max(18, (brush * 2 + 1) * fit);
  ringEl.style.inlineSize = `${diameter}px`;
  ringEl.style.blockSize = `${diameter}px`;
  ringEl.style.left = `${clientX - rect.left}px`;
  ringEl.style.top = `${clientY - rect.top}px`;
  ringEl.classList.add("on");
}

function hideRing(): void {
  ringEl.classList.remove("on");
}

canvas.addEventListener("pointerdown", (e) => {
  // The title page covers the canvas; the tap that leaves it must not also
  // drop a blob of material where the user aimed.
  if (titleUp) {
    dismissTitle();
    return;
  }
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size >= 2) {
    // A second finger means "look", not "pour".
    painting = false;
    lastPoint = null;
    hideRing();
    panLast = averageTouch();
    capture(e);
    return;
  }
  // The options sheet floats over the sandbox; the tap that dismisses it
  // should not also drop a blob of material where the user aimed.
  if (!optionsEl.hidden) {
    setOptionsOpen(false);
    return;
  }
  e.preventDefault();
  painting = true;
  lastPoint = null;
  capture(e);
  moveRing(e.clientX, e.clientY);
  paintStroke(e.clientX, e.clientY);
});

canvas.addEventListener("pointermove", (e) => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size >= 2) {
    const now = averageTouch();
    if (panLast && now) panBy(now.x - panLast.x);
    panLast = now;
    hideRing();
    return;
  }
  if (e.pointerType === "mouse" && !painting) {
    moveRing(e.clientX, e.clientY);
  }
  if (!painting) return;
  e.preventDefault();
  moveRing(e.clientX, e.clientY);
  paintStroke(e.clientX, e.clientY);
});

canvas.addEventListener("pointerleave", hideRing);

function endStroke(e: PointerEvent): void {
  touches.delete(e.pointerId);
  if (touches.size < 2) panLast = null;
  if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  if (!painting) return;
  painting = false;
  lastPoint = null;
}

/** Centre of the fingers down on the canvas, for two-finger panning. */
function averageTouch(): { x: number; y: number } | null {
  if (touches.size === 0) return null;
  let x = 0;
  let y = 0;
  for (const t of touches.values()) { x += t.x; y += t.y; }
  return { x: x / touches.size, y: y / touches.size };
}

canvas.addEventListener("pointerup", (e) => {
  endStroke(e);
  if (e.pointerType !== "mouse") hideRing();
});
canvas.addEventListener("pointercancel", (e) => {
  endStroke(e);
  hideRing();
});

// A finger that lifts off the canvas, or off the screen, never sends a
// pointerup here. If its place in the touch table is left behind, the next
// one-finger drag looks like a two-finger pan and paints nothing, which is
// exactly the "painting broke" feeling. Clear the table on anything that
// means no finger is down any more.
function clearTouches(): void {
  touches.clear();
  panLast = null;
  painting = false;
  lastPoint = null;
}
window.addEventListener("pointerup", (e) => {
  touches.delete(e.pointerId);
  if (touches.size < 2) panLast = null;
  if (touches.size === 0) painting = false;
});
window.addEventListener("pointercancel", (e) => {
  touches.delete(e.pointerId);
  if (touches.size === 0) clearTouches();
});
window.addEventListener("blur", clearTouches);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTouches();
});

canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// ---------------------------------------------------------------- controls

brushEl.addEventListener("input", () => {
  brush = Number(brushEl.value);
  brushValEl.textContent = String(brush);
});

peopleEl.addEventListener("click", () => setPlacingPeople(!placingPeople));

eraseEl.addEventListener("click", () => {
  erasing = !erasing;
  eraseEl.setAttribute("aria-pressed", erasing ? "true" : "false");
  if (erasing && placingPeople) setPlacingPeople(false);
});

pauseEl.addEventListener("click", () => {
  paused = !paused;
  if (paused) persist();
  pauseEl.textContent = paused ? "Resume" : "Pause";
  pauseEl.setAttribute("aria-pressed", paused ? "true" : "false");
});

// ---------------------------------------------------------------- new world

const newWorldEl = document.querySelector<HTMLDivElement>("#newWorld")!;
const newWorldBtn = document.querySelector<HTMLButtonElement>("#newWorldBtn")!;
const newWorldClose = document.querySelector<HTMLButtonElement>("#newWorldClose")!;
const newWorldRandom = document.querySelector<HTMLButtonElement>("#newWorldRandom")!;
const themeListEl = document.querySelector<HTMLDivElement>("#themeList")!;
const worldAgeEl = document.querySelector<HTMLSpanElement>("#worldAge")!;

/** Build a fresh world, replacing everything the player had. */
function startNewWorld(theme?: WorldTheme): void {
  forgetWorld();
  const seed = Math.floor(Math.random() * 0x7fffffff);
  generateWorld(world, seed, theme);
  clearPeople(people);
  weather = clearWeather(world, weather);
  weatherOn = false;
  renderWeather();
  hintEl.classList.remove("gone");
  setNewWorldOpen(false);
  setOptionsOpen(false);
  // A new world is worth keeping, so it is saved straight away.
  persist();
}

function buildThemeList(): void {
  const frag = document.createDocumentFragment();
  for (const theme of THEMES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "themeBtn";
    btn.textContent = theme;
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", "false");
    btn.dataset.theme = theme;
    btn.addEventListener("click", () => {
      for (const other of themeListEl.querySelectorAll<HTMLElement>(".themeBtn")) {
        other.setAttribute("aria-selected", "false");
      }
      btn.setAttribute("aria-selected", "true");
      startNewWorld(theme);
    });
    frag.append(btn);
  }
  themeListEl.append(frag);
}
buildThemeList();

function setNewWorldOpen(open: boolean): void {
  newWorldEl.hidden = !open;
}

newWorldBtn.addEventListener("click", () => {
  // One sheet at a time: New World replaces the Options sheet.
  setOptionsOpen(false);
  setNewWorldOpen(true);
});
newWorldClose.addEventListener("click", () => setNewWorldOpen(false));
newWorldRandom.addEventListener("click", () => startNewWorld());

// ---------------------------------------------------------------- persistence

let saveTimer: number | null = null;

/** Write the world to storage, coalescing bursts of activity into one write. */
function persist(): void {
  if (saveTimer !== null) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const ok = saveWorld(world, people.list, weatherOn);
    worldAgeEl.textContent = ok ? "Saved" : "Not saved";
  }, 400);
}

/** The world survives leaving and coming back until a new one is started. */
function restore(): void {
  const saved = loadWorld();
  if (!saved) {
    worldAgeEl.textContent = "Not saved yet";
    return;
  }
  world = saved.world;
  for (const p of saved.people) {
    restorePerson(people, p.x, p.y, p.dir, p.tunic ?? 0, p);
  }
  weatherOn = saved.weather;
  renderWeather();
  worldAgeEl.textContent = "Restored";
}

clearEl.addEventListener("click", () => {
  clearWorld(world);
  clearPeople(people);
  persist();
  weather = clearWeather(world, weather);
  hintEl.classList.remove("gone");
});

// ---------------------------------------------------------------- music

/** Reflect the player's state back into the options panel. */
function renderMusic(status: MusicStatus): void {
  const percent = Math.round(status.volume * 100);
  volumeEl.value = String(percent);
  volumeValEl.textContent = status.muted ? "Muted" : `${percent}%`;
  muteEl.setAttribute("aria-pressed", status.muted ? "true" : "false");
  muteEl.textContent = status.muted ? "Unmute" : "Mute";
  trackNameEl.textContent = status.title ?? "Not started";
}

music.subscribe(renderMusic);
renderMusic(music.status());

function setOptionsOpen(open: boolean): void {
  optionsEl.hidden = !open;
  optionsBtn.setAttribute("aria-expanded", open ? "true" : "false");
}

optionsBtn.addEventListener("click", () => {
  setOptionsOpen(optionsEl.hidden);
});

optionsCloseEl.addEventListener("click", () => {
  setOptionsOpen(false);
});

// Tapping the dark page behind the sheet closes it, the way a phone menu does.
document.addEventListener("pointerdown", (e) => {
  if (optionsEl.hidden) return;
  const target = e.target as Node;
  if (optionsEl.contains(target) || optionsBtn.contains(target)) return;
  setOptionsOpen(false);
});

volumeEl.addEventListener("input", () => {
  music.setVolume(Number(volumeEl.value) / 100);
});

muteEl.addEventListener("click", () => {
  music.toggleMute();
});

/** Show the weather switch's state in the options sheet. */
function renderWeather(): void {
  weatherEl.textContent = weatherOn ? "On" : "Off";
  weatherEl.setAttribute("aria-pressed", weatherOn ? "true" : "false");
  weatherValEl.textContent = weatherOn ? "On" : "Off";
}
renderWeather();

weatherEl.addEventListener("click", () => {
  weatherOn = !weatherOn;
  // Switching off empties the sky at once and restarts the countdown, so a
  // quick re-toggle does not dump rain at once.
  if (!weatherOn) weather = clearWeather(world, weather);
  renderWeather();
});

nextTrackEl.addEventListener("click", () => {
  // Starting counts as "next" the first time, since it picks its own track.
  if (music.status().started) music.next();
  else music.start();
});

// Browsers block audio until the page has been touched, so the first real
// gesture starts the music. The same gesture dismisses the title card.
for (const type of ["pointerdown", "keydown"] as const) {
  window.addEventListener(type, () => music.start(), { once: true, passive: true });
}

// ---------------------------------------------------------------- loop

function peopleViews(): readonly PersonView[] {
  return people.list.map((p) => {
    let carrying = false;
    if (p.work) {
      for (const n of p.work.carry.values()) {
        if (n > 0) { carrying = true; break; }
      }
    }
    return {
      x: p.x,
      y: p.y,
      dir: p.dir,
      walk: p.walk,
      swim: p.swim,
      alive: p.cause === null ? 1 : Math.max(0, p.dead / 26),
      cause: p.cause,
      skin: SKINS[p.skin] ?? SKINS[0]!,
      hair: HAIRS[p.hairColour] ?? HAIRS[0]!,
      hairStyle: p.hairStyle,
      outfit: jobOf(p),
      action: p.action,
      actionTimer: p.actionTimer,
      carrying,
    };
  });
}

/**
 * Give the settlement one tick of thought. Each person without a live order
 * asks the colony what to do next, then works it. Claims held by the dead are
 * released so somebody else can pick the job up.
 */
const THINK_COOLDOWN = 45;

function stepColony(): void {
  if (people.list.length === 0) return;
  for (const person of people.list) {
    if (person.cause !== null) continue;
    if (!person.work) person.work = createWorker();
    const w = person.work;
    if ((!w.order || w.order.done) && (w.thinkIn ?? 0) <= 0) {
      // Finding a site scans thousands of cells, so an idle person asks
      // again only every few seconds instead of every tick.
      if (!think(world, person, colony)) w.thinkIn = THINK_COOLDOWN;
    }
    if ((w.thinkIn ?? 0) > 0) w.thinkIn! -= 1;
    stepWorker(world, person, w);
  }
  pruneClaims(colony, people.list);
}

/** World items as the renderer wants them: sprite rows plus their palette. */
function itemViews(): readonly PlacedItemView[] {
  const out: PlacedItemView[] = [];
  for (const it of world.items) {
    const def = ITEMS.find((d) => d.id === (it.variant ?? it.id));
    if (!def) continue;
    out.push({ x: it.x, y: it.y, rows: def.rows, ink: ITEM_INK });
  }
  return out;
}

let lastFrame = performance.now();
let accumulator = 0;

function frame(now: number): void {
  const elapsed = Math.min(now - lastFrame, MAX_CATCHUP_MS);
  lastFrame = now;

  if (!paused && !titleUp) {
    accumulator += elapsed;
    let steps = 0;
    while (accumulator >= TICK_MS && steps < 12) {
      stepWorld(world);
      stepPeople(world, people);
      stepColony();
      if (weatherOn) weather = stepWeather(world, weather);
      accumulator -= TICK_MS;
      steps++;
    }
  } else {
    accumulator = 0;
  }

  renderer.setCamera(cameraX);
  renderer.draw(world);
  renderer.drawSky(weatherOn ? weather : null);
  renderer.drawItems(itemViews());
  renderer.drawPeople(peopleViews());
  requestAnimationFrame(frame);

// A key press also leaves the title page, so a desktop or keyboard player is
// never stuck on it.
window.addEventListener("keydown", dismissTitle, { once: true, passive: true });
}

// Pause automatically when the tab or app goes away, and catch up on return
// without a burst of simulation.
document.addEventListener("visibilitychange", () => {
  // The loop already stops while the tab is hidden, so the player's own Pause
  // choice is left alone and the sim carries on when they come back.
  lastFrame = performance.now();
  accumulator = 0;
});


// ---------------------------------------------------------------- boot

let resizeTimer = 0;
window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    layout();
  }, 120);
});

pausedBeforeTitle = paused;

// The world must survive leaving the page, including a phone killing the tab.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") persist();
});
window.addEventListener("pagehide", persist);
window.addEventListener("beforeunload", persist);
buildTabs();
buildPicker();
layout();
// Come back to the world that was left, or start a meadow if there is none.
restore();
if (world.tick === 1 && world.cells.every((c) => c === 0)) {
  generateWorld(world, Math.floor(Math.random() * 0x7fffffff), "meadow");
}
selectMaterial(selected);
brushValEl.textContent = String(brush);
requestAnimationFrame(frame);

// Expose a small probe so the app can be checked from a console or an
// automated browser without reading internals.
declare global {
  interface Window {
    __particle?: {
      world: () => World;
      select: (name: MaterialName) => void;
      cellAt: (x: number, y: number) => string | null;
      step: (n: number) => void;
      paused: () => boolean;
      brush: (n: number) => void;
      paintAt: (x: number, y: number) => void;
      music: () => MusicStatus;
      musicOrder: () => string[];
      optionsOpen: () => boolean;
      titleUp: () => boolean;
      weather: () => { kind: string; left: number; deck: number; puffs: number };
      setWeather: (on: boolean) => void;
      stepWeather: (n: number) => void;
      addPerson: (x: number, y: number) => void;
      people: () => { x: number; y: number; swim: boolean; cause: string | null; dead: number }[];
      stepPeople: (n: number) => void;
      /** Advance people and the colony without redrawing, for long runs. */
      runOnce: (n: number) => void;
      colonyState: () => {
        built: number;
        orders: (string | null)[];
        claims: number;
        progress: ({ id: string; next: number; of: number; levelDone: boolean; climbing: boolean } | null)[];
      };
      persist: () => void;
      restore: () => boolean;
      newWorld: (theme?: string) => void;
      savedAt: () => number | null;
      stampAt: (id: string, x: number, y: number) => boolean;
      placeItem: (id: string, x: number, y: number) => boolean;
      items: () => { id: string; variant?: string; x: number; y: number }[];
      setCamera: (x: number) => void;
      camera: () => number;
      /** Cell a screen point maps to, the same maths the painter uses. */
      cellAtPoint: (clientX: number, clientY: number) => { x: number; y: number } | null;
      stamps: () => { id: string; name: string; w: number; h: number }[];
    };
  }
}

window.__particle = {
  world: () => world,
  select: (name) => selectMaterial(name),
  cellAt: (x, y) => getCell(world, x, y),
  step: (n) => {
    for (let i = 0; i < n; i++) stepWorld(world);
    renderer.draw(world);
    renderer.drawSky(weatherOn ? weather : null);
    renderer.drawItems(itemViews());
  },
  paused: () => paused,
  brush: (n) => {
    brush = n;
    brushEl.value = String(n);
    brushValEl.textContent = String(n);
  },
  paintAt: (x, y) => {
    paint(world, x, y, brush, erasing ? null : selected);
    renderer.draw(world);
    renderer.drawSky(weatherOn ? weather : null);
    renderer.drawItems(itemViews());
  },
  music: () => music.status(),
  musicOrder: () => music.order(),
  optionsOpen: () => !optionsEl.hidden,
  titleUp: () => titleUp,
  weather: () => ({ kind: weather.kind, left: weather.left, deck: weather.deck, puffs: weather.puffs.length }),
  setWeather: (on) => {
    weatherOn = on;
    if (!on) weather = clearWeather(world, weather);
    renderWeather();
  },
  addPerson: (x, y) => { addPerson(people, x, y); },
  persist: () => persist(),
  setCamera: (x) => { cameraX = x; },
  camera: () => cameraX,
  cellAtPoint: (clientX, clientY) => toCell(clientX, clientY),
  stampAt: (id, x, y) => {
    const s = STAMP_BY_ID.get(id);
    if (!s) return false;
    if (s.item) {
      placeItem(world, s.item.itemId, x, y);
    } else {
      for (const c of s.cells) {
        if (c.back) setBack(world, x + c.dx, y + c.dy, c.mat);
        else setCell(world, x + c.dx, y + c.dy, c.mat);
      }
    }
    renderer.draw(world);
    renderer.drawItems(itemViews());
    return true;
  },
  placeItem: (id, x, y) => {
    const ok = placeItem(world, id, x, y);
    renderer.draw(world);
    renderer.drawItems(itemViews());
    return ok;
  },
  items: () => world.items.map((it) => ({ id: it.id, variant: it.variant, x: it.x, y: it.y })),
  stamps: () => STAMPS.map((s) => ({ id: s.id, name: s.name, w: s.w, h: s.h })),
  restore: () => { restore(); return true; },
  newWorld: (theme) => startNewWorld(theme as WorldTheme | undefined),
  savedAt: () => {
    try {
      const raw = localStorage.getItem("particle-sandbox/world/v1");
      return raw ? (JSON.parse(raw) as { savedAt: number }).savedAt : null;
    } catch {
      return null;
    }
  },
  people: () => people.list.map((p) => ({ x: p.x, y: p.y, swim: p.swim, cause: p.cause, dead: p.dead })),
  stepPeople: (n) => {
    for (let i = 0; i < n; i++) { stepWorld(world); stepPeople(world, people); }
    renderer.draw(world);
    renderer.drawItems(itemViews());
    renderer.drawPeople(peopleViews());
  },
  runOnce: (n) => {
    for (let i = 0; i < n; i++) {
      stepWorld(world);
      stepPeople(world, people);
      stepColony();
    }
    renderer.draw(world);
    renderer.drawItems(itemViews());
    renderer.drawPeople(peopleViews());
  },
  colonyState: () => ({
    built: Array.from(colony.built.values()).reduce((a, b) => a + b, 0),
    orders: people.list.map((p) => p.work?.order?.stamp.id ?? null),
    claims: colony.claims.length,
    // Progress per order, so a check can tell "working" from "frozen".
    progress: people.list.map((p) => {
      const o = p.work?.order;
      if (!o) return null;
      return {
        id: o.stamp.id,
        next: o.next,
        of: o.sequence?.length ?? o.stamp.cells.length,
        levelDone: o.levelDone === true,
        climbing: o.climbing === true,
      };
    }),
  }),
  // Advance the sim and the weather together, as the frame loop does, without
  // waiting on animation frames. Used by automated checks only.
  stepWeather: (n) => {
    for (let i = 0; i < n; i++) {
      stepWorld(world);
      if (weatherOn) weather = stepWeather(world, weather);
    }
    renderer.draw(world);
    renderer.drawSky(weatherOn ? weather : null);
    renderer.drawItems(itemViews());
  },
};
