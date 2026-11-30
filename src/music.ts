// Background music: six tracks, shuffled once per visit, and each track starts
// at a random point inside the file rather than at the beginning.
//
// Two constraints shape this file:
//   - Browsers refuse to start audio until the page has been touched, so
//     nothing plays on load. start() is called from the first tap or key press,
//     which is the same gesture that dismisses the title card.
//   - Only one track plays at a time, so every track change tears the old
//     element down before building the next one.
/** File stem and display title for each track, in folder order. */
const TRACK_FILES: readonly (readonly [string, string])[] = [
  ["driftwood", "Driftwood"],
  ["floating-point", "Floating Point"],
  ["genisis", "Genesis"],
  ["kinetic-calm", "Kinetic Calm"],
  ["soft-focus", "Soft Focus"],
  ["stardust", "Stardust"],
];

export interface Track {
  readonly file: string;
  readonly title: string;
  readonly src: string;
}

export const TRACKS: readonly Track[] = TRACK_FILES.map(([file, title]) => ({
  file,
  title,
  src: `music/${file}.mp3`,
}));

/** Where playback may begin, as a fraction of the track. Starting anywhere in
 *  the first 55 percent leaves a decent stretch before the end, and skipping
 *  the first 5 percent avoids the fade-in many generated tracks open with. */
const START_MIN = 0.05;
const START_MAX = 0.55;

const DEFAULT_VOLUME = 0.45;
const VOLUME_KEY = "particle-sandbox.volume";
const MUTED_KEY = "particle-sandbox.muted";
const FADE_IN_MS = 1400;
/** The last two seconds of a track fade to silence, then a two-second gap. */
export const FADE_OUT_MS = 2000;
export const GAP_MS = 2000;

export interface MusicStatus {
  readonly started: boolean;
  readonly playing: boolean;
  readonly title: string | null;
  readonly index: number;
  readonly volume: number;
  readonly muted: boolean;
}

/** The surface the rest of the app talks to. */
export interface Music {
  start(): void;
  next(): void;
  setVolume(next: number): void;
  toggleMute(): boolean;
  isMuted(): boolean;
  status(): MusicStatus;
  order(): string[];
  subscribe(listener: (status: MusicStatus) => void): () => void;
  dispose(): void;
}

type Listener = (status: MusicStatus) => void;

function readStoredNumber(key: string, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  } catch {
    // Private mode and some embedded browsers throw on storage access.
    return fallback;
  }
}

function storeNumber(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    void 0;
  }
}

/** Fisher-Yates on a copy, so TRACKS itself is never reordered. */
export function shuffledOrder(count: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

export function createMusic(): Music {
  let order: number[] = [];
  let position = 0;
  let audio: HTMLAudioElement | null = null;
  let started = false;
  let playing = false;
  let volume = Math.min(1, Math.max(0, readStoredNumber(VOLUME_KEY, DEFAULT_VOLUME)));
  let muted = readStoredNumber(MUTED_KEY, 0) === 1;

  let fadeTimer = 0;
  let gapTimer = 0;
  const listeners = new Set<Listener>();

  const targetVolume = (): number => (muted ? 0 : volume);

  function emit(): void {
    const status: MusicStatus = {
      started,
      playing,
      title: audio ? TRACKS[order[position]!]!.title : null,
      index: position,
      volume,
      muted,
    };
    for (const listener of listeners) listener(status);
  }

  /** Ramp the live element's volume. Any earlier ramp is abandoned first. */
  function fadeTo(target: number, ms: number): void {
    window.clearInterval(fadeTimer);
    const el = audio;
    if (!el || ms <= 0) {
      if (el) el.volume = target;
      return;
    }
    const from = el.volume;
    const steps = Math.max(1, Math.round(ms / 50));
    let step = 0;
    fadeTimer = window.setInterval(() => {
      step++;
      const t = Math.min(1, step / steps);
      el.volume = Math.min(1, Math.max(0, from + (target - from) * t));
      if (t >= 1) window.clearInterval(fadeTimer);
    }, 50);
  }

  function stopAudio(): void {
    window.clearInterval(fadeTimer);
    window.clearTimeout(gapTimer);
    if (!audio) return;
    const el = audio;
    audio = null;
    playing = false;
    el.pause();
    el.removeAttribute("src");
    el.load();
    el.remove();
  }

  /** Start the track at `position` from a random point inside the file. */
  function playCurrent(): void {
    stopAudio();
    const track = TRACKS[order[position]!]!;
    const el = new Audio();
    el.preload = "auto";
    el.src = track.src;
    el.volume = 0;
    // In the document rather than detached: it costs nothing, keeps the element
    // inspectable, and some mobile browsers are happier with a connected one.
    el.setAttribute("data-music", "");
    document.body.append(el);
    audio = el;

    // Pick the offset once, when the duration first becomes known, and apply it
    // whenever the browser says the file is seekable. Seeking before then is
    // silently dropped, which is why the track used to start at the top.
    let startAt: number | null = null;
    let seeked = false;

    const chooseStart = (): void => {
      if (startAt !== null) return;
      const duration = el.duration;
      if (!Number.isFinite(duration) || duration <= 4) return;
      startAt = duration * (START_MIN + Math.random() * (START_MAX - START_MIN));
    };

    const applyStart = (): void => {
      chooseStart();
      if (seeked || startAt === null) return;
      if (el.seekable.length === 0) return;
      seeked = true;
      el.currentTime = startAt;
    };

    let begun = false;
    const begin = (): void => {
      if (begun || audio !== el) return;
      begun = true;
      chooseStart();
      applyStart();
      playing = true;
      el.play().then(
        () => fadeTo(targetVolume(), FADE_IN_MS),
        () => {
          // The gesture was too old to count. Leave the element in place; the
          // next start() call from a fresh touch retries this.
          playing = false;
          emit();
        },
      );
      emit();
    };

    el.addEventListener("loadedmetadata", begin, { once: true });
    // Some browsers fire canplay before metadata for very small files; whichever
    // arrives first is fine because begin() only runs once.
    el.addEventListener("canplay", begin, { once: true });
    // Seekable ranges often appear a moment after the metadata, so keep trying
    // until the seek sticks.
    for (const type of ["progress", "canplaythrough", "loadeddata"] as const) {
      el.addEventListener(type, applyStart);
    }
    // Fade the last two seconds down to silence, so the track never stops
    // dead. A poll rather than a timer, because a seek or a pause would leave
    // a fixed timer pointing at the wrong moment.
    let fadingOut = false;
    const watch = window.setInterval(() => {
      if (audio !== el) {
        window.clearInterval(watch);
        return;
      }
      if (fadingOut || !Number.isFinite(el.duration) || el.paused) return;
      // Start a touch early so the ramp lands on silence just before the
      // file ends, rather than being cut off by the last sample.
      if (el.duration - el.currentTime <= FADE_OUT_MS / 1000 + 0.2) {
        fadingOut = true;
        fadeTo(0, FADE_OUT_MS);
      }
    }, 200);

    el.addEventListener(
      "ended",
      () => {
        if (audio !== el) return;
        window.clearInterval(watch);
        playing = false;
        emit();
        // A two-second pause between tracks, then the next one in the shuffled
        // order. Picking Next during the gap starts that track at once.
        window.clearTimeout(gapTimer);
        gapTimer = window.setTimeout(() => {
          if (audio !== el) return;
          advance(1);
        }, GAP_MS);
      },
      { once: true },
    );
    el.addEventListener(
      "error",
      () => {
        if (audio !== el) return;
        // A missing or unreadable file must not wedge the player; step on to
        // the next track so the rest of the set still plays.
        advance(1);
      },
      { once: true },
    );
  }

  /** Move forward or back through the shuffled order, wrapping at the ends. */
  function advance(delta: number): void {
    if (order.length === 0) return;
    position = (position + delta + order.length) % order.length;
    playCurrent();
  }

  return {
    start(): void {
      if (started) {
        // A second tap after a blocked autoplay is the retry path.
        if (audio && audio.paused) {
          audio.play().then(
            () => {
              playing = true;
              fadeTo(targetVolume(), FADE_IN_MS);
              emit();
            },
            () => void 0,
          );
        }
        return;
      }
      started = true;
      order = shuffledOrder(TRACKS.length);
      position = 0;
      playCurrent();
    },

    next(): void {
      if (!started) return;
      window.clearInterval(fadeTimer);
      window.clearTimeout(gapTimer);
      advance(1);
    },

    setVolume(next: number): void {
      volume = Math.min(1, Math.max(0, next));
      storeNumber(VOLUME_KEY, volume);
      // A user drag should be immediate, so any fade in progress is dropped.
      window.clearInterval(fadeTimer);
      if (audio) audio.volume = targetVolume();
      emit();
    },

    toggleMute(): boolean {
      muted = !muted;
      storeNumber(MUTED_KEY, muted ? 1 : 0);
      window.clearInterval(fadeTimer);
      if (audio) audio.volume = targetVolume();
      emit();
      return muted;
    },

    isMuted(): boolean {
      return muted;
    },

    status(): MusicStatus {
      return {
        started,
        playing,
        title: audio ? TRACKS[order[position]!]!.title : null,
        index: position,
        volume,
        muted,
      };
    },

    /** The full shuffled running order, titles in play order. */
    order(): string[] {
      return order.map((i) => TRACKS[i]!.title);
    },

    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    dispose(): void {
      stopAudio();
      listeners.clear();
    },
  };
}
