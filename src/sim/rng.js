// Two RNG streams, structurally separated.
//
//   simRng  — seeded, snapshotted, cursor-counted, hashed into stateHash().
//   viewRng — free. Sparks, screen shake, particle jitter, bark selection.
//
// The separation is the whole point: a spark that consumes simRng desyncs every
// replay in the corpus, and you find out months later. Keeping them as different
// objects with different names makes the mistake visible at the call site.
//
// State lives in a Uint32Array rather than an object so it snapshots by copy,
// hashes by iteration, and never allocates.
//   [0] = mulberry32 state
//   [1] = call cursor (how many numbers this stream has produced)

export const RNG_WORDS = 2;

export function rngCreate(seed) {
  const st = new Uint32Array(RNG_WORDS);
  st[0] = seed >>> 0;
  st[1] = 0;
  return st;
}

export function rngSeed(st, seed) {
  st[0] = seed >>> 0;
  st[1] = 0;
}

export function rngCopy(dst, src) {
  dst[0] = src[0];
  dst[1] = src[1];
}

// mulberry32. Uses only integer ops and one division by a power of two, so it is
// bit-identical on every JS engine.
export function rngNext(st) {
  st[0] = (st[0] + 0x6d2b79f5) >>> 0;
  let t = st[0];
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  st[1] = (st[1] + 1) >>> 0;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Raw 32-bit draw — for anything that wants integers, no float round-trip.
export function rngU32(st) {
  st[0] = (st[0] + 0x6d2b79f5) >>> 0;
  let t = st[0];
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  st[1] = (st[1] + 1) >>> 0;
  return (t ^ (t >>> 14)) >>> 0;
}

// [0, n) — unbiased enough at our scale, and one multiply.
export function rngInt(st, n) {
  return (rngU32(st) * n / 4294967296) | 0;
}

export function rngRange(st, lo, hi) {
  return lo + rngNext(st) * (hi - lo);
}

// [-1, 1]
export function rngSigned(st) {
  return rngNext(st) * 2 - 1;
}

export function rngChance(st, p) {
  return rngNext(st) < p;
}
