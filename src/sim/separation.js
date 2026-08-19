// Relaxed symmetric separation — NOT ORCA/RVO.
//
// ORCA's collision-free guarantee holds for two agents with no obstacles. Three
// agents oscillate, agents stick on corners, and a small number of neighbours can
// rule out every velocity. Every one of those failure modes is our default
// condition, so we use the cheap thing that behaves well under abuse: a
// under-relaxed positional impulse, 1-2 iterations, never solved to convergence.
//
// Full resolution makes the horde behave like billiard balls. Under-relaxation
// makes it behave like a crowd. That difference is the entire feel of the mob.

import { WORLD, TIER, TYPE, ST } from './tuning.js';
import { CELL_CAP } from './hash.js';

const RELAX = 0.42;      // 0.3-0.5 per the bible; 0.42 reads as a crowd rather than a rack of balls
const ITERS = 2;
const MAX_DISP = 0.30;   // world units of push per agent per tick — caps the pile's energy

// Indexed by TYPE: 1 = an immovable fixture. NONE PLAYER HOLLOW RELAY BARRIER
// CIVILIAN SHELTER CACHE TURNED
const FIXTURE = new Uint8Array([0, 0, 0, 1, 1, 0, 1, 1, 0]);

export function separate(world) {
  const px = world.px;
  const py = world.py;
  const tier = world.tier;
  const type = world.type;
  const state = world.state;
  const alive = world.alive;
  const items = world.cellItems;
  const cellStart = world.cellStart;
  const N = world.hashW;
  const hc = world.hashCells;

  const minD = WORLD.AGENT_R * 2;
  const minD2 = minD * minD;
  let pairs = 0;

  for (let iter = 0; iter < ITERS; iter++) {
    for (let c = 0; c < hc; c++) {
      const s = cellStart[c];
      const e = cellStart[c + 1];
      if (e === s) continue;
      const n = (e - s) > CELL_CAP ? CELL_CAP : (e - s);
      const cx = c % N;

      for (let a = 0; a < n; a++) {
        const i = items[s + a];
        if (!alive[i] || tier[i] !== TIER.A) continue;
        if (state[i] === ST.GRABBED) continue;

        // pairs inside this cell, each visited once
        for (let b = a + 1; b < n; b++) {
          pairs += resolve(world, i, items[s + b], minD, minD2, px, py, type, state, alive, tier);
        }

        // forward half of the neighbourhood only (E, SW, S, SE) — the reverse
        // pairs are covered when those cells take their turn.
        pairs += vsCell(world, i, c + 1, cx + 1 < N, minD, minD2, px, py, type, state, alive, tier);
        pairs += vsCell(world, i, c + N - 1, cx - 1 >= 0, minD, minD2, px, py, type, state, alive, tier);
        pairs += vsCell(world, i, c + N, true, minD, minD2, px, py, type, state, alive, tier);
        pairs += vsCell(world, i, c + N + 1, cx + 1 < N, minD, minD2, px, py, type, state, alive, tier);
      }
    }
  }
  world.sepPairs = pairs;
}

function vsCell(world, i, c, inRange, minD, minD2, px, py, type, state, alive, tier) {
  if (!inRange || c < 0 || c >= world.hashCells) return 0;
  const items = world.cellItems;
  const s = world.cellStart[c];
  const e = world.cellStart[c + 1];
  if (e === s) return 0;
  const n = (e - s) > CELL_CAP ? CELL_CAP : (e - s);
  let pairs = 0;
  for (let k = 0; k < n; k++) {
    pairs += resolve(world, i, items[s + k], minD, minD2, px, py, type, state, alive, tier);
  }
  return pairs;
}

function resolve(world, i, j, minD, minD2, px, py, type, state, alive, tier) {
  if (!alive[j]) return 1;
  if (state[j] === ST.GRABBED) return 1;
  let dx = px[i] - px[j];
  let dy = py[i] - py[j];
  const d2 = dx * dx + dy * dy;
  // early-out BEFORE the sqrt — this rejects the large majority of pairs
  if (d2 >= minD2) return 1;

  let d;
  if (d2 < 1e-8) {
    // exactly coincident: nudge along a deterministic per-pair axis rather than
    // calling the RNG, so a pile-up cannot consume a different number of random
    // draws depending on how it formed.
    dx = ((i * 7 + j * 13) & 3) - 1.5;
    dy = ((i * 11 + j * 5) & 3) - 1.5;
    d = 1.5;
  } else {
    d = Math.sqrt(d2);
  }

  const overlap = (minD - d) * RELAX;
  const nx = dx / d;
  const ny = dy / d;

  // Asymmetric mass: a player pushes the whole overlap onto the hollow and walks
  // through. One line, and it is the entire musou feel.
  const iIsPlayer = type[i] === TYPE.PLAYER;
  const jIsPlayer = type[j] === TYPE.PLAYER;
  // a leaping or hovering hero is OVER the crowd — no contact in either direction
  if (iIsPlayer && world.pAirborne[i]) return 1;
  if (jIsPlayer && world.pAirborne[j]) return 1;
  // ⚠️ A DASHING ELITE passes THROUGH, like a thrown body. Without this the
  // player-shoves-everything rule made the HERO a wall: the speedster dash
  // measured 7.9u/s against its authored 15 while overlapping the player, and
  // ground to a stop AT the hero — so baiting it into the masonry behind you,
  // the exploit the bible lists, was physically impossible. The whole fantasy
  // is that it CANNOT stop for you.
  if (type[i] === TYPE.TURNED && state[i] === ST.ACTIVE) return 1;
  if (type[j] === TYPE.TURNED && state[j] === ST.ACTIVE) return 1;
  // ⚠️ Fixtures (barriers, relays, shelters, caches) are TERRAIN, not bodies.
  // Left movable, separation walks a WARDEN barrier off the cost-grid stamp it
  // owns and the arena fills with invisible walls — that bug cost an hour. The
  // M4 objective props inherit the same rule for the same reason: a shelter that
  // drifts is a door that moves.
  const iBarrier = FIXTURE[type[i]] === 1;
  const jBarrier = FIXTURE[type[j]] === 1;
  let wi = 0.5, wj = 0.5;
  if (iBarrier && jBarrier) return 1;
  if (iBarrier) { wi = 0; wj = 1; }
  else if (jBarrier) { wi = 1; wj = 0; }
  else if (iIsPlayer && !jIsPlayer) { wi = 0; wj = 1; }
  else if (jIsPlayer && !iIsPlayer) { wi = 1; wj = 0; }
  // a thrown body is a projectile: it does not get shoved aside by what it hits
  else if (state[i] === ST.THROWN) { wi = 0; wj = 1; }
  else if (state[j] === ST.THROWN) { wi = 1; wj = 0; }
  // an attached clinger is glued to the hero every tick — separation shoving it
  // and the glue snapping it back reads as vibration
  if (state[i] === ST.CLING) wi = 0;
  if (state[j] === ST.CLING) wj = 0;

  let ox = nx * overlap;
  let oy = ny * overlap;
  if (ox > MAX_DISP) ox = MAX_DISP; else if (ox < -MAX_DISP) ox = -MAX_DISP;
  if (oy > MAX_DISP) oy = MAX_DISP; else if (oy < -MAX_DISP) oy = -MAX_DISP;

  if (wi !== 0) { px[i] += ox * wi; py[i] += oy * wi; }
  if (wj !== 0 && tier[j] !== TIER.DEAD) { px[j] -= ox * wj; py[j] -= oy * wj; }
  return 1;
}
