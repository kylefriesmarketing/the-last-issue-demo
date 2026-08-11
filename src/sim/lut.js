// Brad-indexed trigonometry.
//
// A brad is 1/65536 of a turn stored in a Uint16: it wraps for free, never drifts,
// indexes a table directly, and is faster than Math.sin. More importantly it is
// DETERMINISTIC — ECMAScript specifies Math.sin/cos/atan2 as
// "implementation-approximated" and they have historically differed between V8,
// SpiderMonkey and JavaScriptCore. IEEE-754 guarantees exact results for only
// + - * / and sqrt.
//
// ⚠️ The tables ARE built with Math.sin/cos, once, at module load. That is
// deliberate and safe for one reason: the results are stored in a Float32Array,
// which rounds each entry to 24 bits of mantissa. Cross-engine disagreement in
// Math.sin is on the order of 1 ULP of a *double* (53 bits), which is ~2^29 times
// finer than the quantisation — so every engine lands on the same float32. The
// sim then only ever reads the table, never the transcendental.

/* eslint-disable no-restricted-properties -- table construction only; see the note above */

export const BRAD_TURN = 65536;
export const BRAD_HALF = 32768;
export const BRAD_QUARTER = 16384;

const BITS = 13;                       // 8192 entries — 32KB per table, stays in cache
const SIZE = 1 << BITS;                // 8192
const SHIFT = 16 - BITS;               // brad >>> 3
const MASK = SIZE - 1;

const SIN = new Float32Array(SIZE);
const COS = new Float32Array(SIZE);

for (let i = 0; i < SIZE; i++) {
  const a = (i / SIZE) * Math.PI * 2;
  SIN[i] = Math.sin(a);
  COS[i] = Math.cos(a);
}

/* eslint-enable no-restricted-properties */

export const RAD_PER_BRAD = (Math.PI * 2) / BRAD_TURN;
export const BRAD_PER_RAD = BRAD_TURN / (Math.PI * 2);
export const DEG_PER_BRAD = 360 / BRAD_TURN;
export const BRAD_PER_DEG = BRAD_TURN / 360;

// Round to the nearest table entry rather than truncating — halves the worst-case
// error for one add, and the add is free next to the memory load.
const HALF_STEP = 1 << (SHIFT - 1);

export function sin(brad) {
  return SIN[((brad + HALF_STEP) >>> SHIFT) & MASK];
}

export function cos(brad) {
  return COS[((brad + HALF_STEP) >>> SHIFT) & MASK];
}

export function degToBrad(deg) {
  return (deg * BRAD_PER_DEG) & 0xffff;
}

export function bradToRad(brad) {
  return brad * RAD_PER_BRAD;
}

// Shortest signed difference a-b, in brads, in [-32768, 32767].
export function bradDelta(a, b) {
  let d = ((a - b) & 0xffff);
  if (d > BRAD_HALF) d -= BRAD_TURN;
  return d;
}

// Rotate `from` toward `to` by at most `maxStep` brads.
export function bradTurnToward(from, to, maxStep) {
  const d = bradDelta(to, from);
  if (d > maxStep) return (from + maxStep) & 0xffff;
  if (d < -maxStep) return (from - maxStep) & 0xffff;
  return to & 0xffff;
}

// atan2 → brads, using only + - * / and comparisons.
//
// Rational approximation of atan on [-1,1]:  atan(z) ≈ z / (1 + 0.28125 z²)  is
// too coarse (1.6°); this is the standard octant form with a cubic correction,
// max error ≈ 0.085° ≈ 15 brads. That is finer than one table entry (8 brads is
// the table's own resolution at BITS=13), so it costs nothing in practice.
const RAD_TO_TURN = 0.15915494309189535;        // 1 / (2π)
const EIGHTH = 0.125;                           // (π/4) rad expressed in turns

export function atan2Brad(y, x) {
  if (x === 0 && y === 0) return 0;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  let a;                                        // angle in [0, 16384] for the first quadrant
  if (ax >= ay) {
    const z = ay / ax;
    // atan(z) ≈ (π/4)z − z(z−1)(0.2447 + 0.0663z), converted radians → turns → brads
    a = (EIGHTH * z - z * (z - 1) * (0.2447 + 0.0663 * z) * RAD_TO_TURN) * BRAD_TURN;
  } else {
    const z = ax / ay;
    a = (0.25 - (EIGHTH * z - z * (z - 1) * (0.2447 + 0.0663 * z) * RAD_TO_TURN)) * BRAD_TURN;
  }
  if (x < 0) a = BRAD_HALF - a;
  if (y < 0) a = -a;
  return a & 0xffff;
}

// Length, using the one transcendental IEEE-754 does guarantee.
export function len(x, y) {
  return Math.sqrt(x * x + y * y);
}
