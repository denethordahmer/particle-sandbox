// Checks on the soundtrack's pure parts: the running order and the timing
// constants the track-change behaviour depends on. The player itself needs a
// browser, so it is checked there; these catch a broken shuffle or a changed
// fade/gap without one.
import { TRACKS, shuffledOrder, FADE_OUT_MS, GAP_MS } from "../src/music";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = ""): void {
  if (ok) passed++;
  else {
    failed++;
    console.error(`FAIL: ${label}${detail ? " — " + detail : ""}`);
  }
}

// ---- the order is a true shuffle: every track once, and not always the same
{
  const first = shuffledOrder(TRACKS.length);
  check("order holds every track once", first.length === TRACKS.length &&
    new Set(first).size === TRACKS.length, first.join(","));

  let identical = 0;
  for (let i = 0; i < 40; i++) {
    if (shuffledOrder(TRACKS.length).join(",") === first.join(",")) identical++;
  }
  check("order changes between visits", identical < 3, `${identical}/40 repeats`);

  // A shuffle that always starts on the same track is the bug this guards.
  const starts = new Set<number>();
  for (let i = 0; i < 200; i++) starts.add(shuffledOrder(TRACKS.length)[0]!);
  check("any track can open the set", starts.size === TRACKS.length, `${starts.size} different openers`);
}

// ---- the owner asked for a 2 s fade and a 2 s gap
check("fade out is two seconds", FADE_OUT_MS === 2000, `${FADE_OUT_MS}`);
check("gap between tracks is two seconds", GAP_MS === 2000, `${GAP_MS}`);

// ---- every track has a distinct file and title
{
  check("six tracks", TRACKS.length === 6, `${TRACKS.length}`);
  check("files are distinct", new Set(TRACKS.map((t) => t.file)).size === TRACKS.length);
  check("titles are distinct", new Set(TRACKS.map((t) => t.title)).size === TRACKS.length);
}

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log("MUSIC TESTS PASS");
