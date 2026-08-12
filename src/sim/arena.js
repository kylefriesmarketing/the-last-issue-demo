// The arenas of Cape Fall.
//
// ⚑ CUT 1 (§1.3): districts are DISTINCT ARENA MAPS reached from a map screen,
// not a contiguous streamed city. Megabonk shipped with two maps and made $23.7M.
// Nine districts share six layouts.
//
// Shape matters more than art, and every layout has to answer the same two
// questions the flow-field note in §11.1 raises:
//
//   Where can 500 hollows physically fit?   (a room big enough to be buried in)
//   What do they have to SINGLE-FILE through to reach me?
//
// Vanilla 8-direction flow fields make crowds hug corners and single-file, and
// for a hollow horde that is CORRECT and desirable — the failure mode is the
// feature. So every map is built out of two widths:
//
//   STREET  6 cells ≈ 5 body widths — five hollows abreast, a river of them
//   ALLEY   2 cells ≈ 1.7 body widths — strictly one at a time

import { SIM, WORLD } from './tuning.js';
import { sin, cos } from './lut.js';
import { rngNext } from './rng.js';

const OPEN = 1;
const SOLID = WORLD.WALL_COST;
const N = SIM.ARENA_CELLS;       // 128
const BORDER = 3;
const MID = N >> 1;

export const MAPS = ['plaza', 'yards', 'rows', 'halls', 'tunnels', 'spire'];

// Layout tables at module level: an array literal built inside a sim function is
// an allocation, and the lint rightly refuses it.
const PLAZA_BX = [8, 106, 8, 106, 44, 70, 44, 70, 8, 8, 106, 106];
const PLAZA_BY = [8, 8, 106, 106, 8, 8, 106, 106, 44, 70, 44, 70];
const TUNNEL_X = [20, 44, 64, 84, 104];
const HALL_FX = [22, 62, 100, 22, 100, 62];
const HALL_FY = [22, 24, 22, 100, 100, 62];

function fill(cost, x0, y0, x1, y1, v) {
  const ax = x0 < 0 ? 0 : x0;
  const ay = y0 < 0 ? 0 : y0;
  const bx = x1 > N ? N : x1;
  const by = y1 > N ? N : y1;
  for (let y = ay; y < by; y++) {
    const row = y * N;
    for (let x = ax; x < bx; x++) cost[row + x] = v;
  }
}

function border(cost) {
  fill(cost, 0, 0, N, BORDER, SOLID);
  fill(cost, 0, N - BORDER, N, N, SOLID);
  fill(cost, 0, 0, BORDER, N, SOLID);
  fill(cost, N - BORDER, 0, N, N, SOLID);
}

export function buildArena(world, mapKey) {
  const cost = world.cost;
  cost.fill(OPEN);
  border(cost);
  switch (mapKey) {
    case 'yards': yards(cost); break;
    case 'rows': rows(cost); break;
    case 'halls': halls(cost); break;
    case 'tunnels': tunnels(cost); break;
    case 'spire': spire(cost); break;
    default: plaza(cost); break;
  }
  world.mapKey = mapKey || 'plaza';
  return world;
}

// ---------------------------------------------------------------- PLAZA
// The M1 arena, and still the best one. A walled square you can be buried in,
// four street gates and eight alleys, and a band of city blocks outside.
// Downtown and Foundry Row.
function plaza(cost) {
  const WALL_OUT = 36;
  const WALL_IN = 40;
  const GATE_W = 6;
  const ALLEY_W = 2;
  const BLOCK = 14;
  for (let b = 0; b < PLAZA_BX.length; b++) {
    fill(cost, PLAZA_BX[b], PLAZA_BY[b], PLAZA_BX[b] + BLOCK, PLAZA_BY[b] + BLOCK, SOLID);
  }

  fill(cost, WALL_OUT, WALL_OUT, N - WALL_OUT, N - WALL_OUT, SOLID);
  fill(cost, WALL_IN, WALL_IN, N - WALL_IN, N - WALL_IN, OPEN);

  const g0 = MID - (GATE_W >> 1);
  const g1 = MID + (GATE_W >> 1);
  const a0 = WALL_IN + 5;
  const a1 = N - WALL_IN - 5 - ALLEY_W;
  for (let s = 0; s < 2; s++) {
    const lo = s === 0 ? WALL_OUT : N - WALL_IN;
    const hi = s === 0 ? WALL_IN : N - WALL_OUT;
    fill(cost, g0, lo, g1, hi, OPEN);
    fill(cost, lo, g0, hi, g1, OPEN);
    fill(cost, a0, lo, a0 + ALLEY_W, hi, OPEN);
    fill(cost, a1, lo, a1 + ALLEY_W, hi, OPEN);
    fill(cost, lo, a0, hi, a0 + ALLEY_W, OPEN);
    fill(cost, lo, a1, hi, a1 + ALLEY_W, OPEN);
  }
  fill(cost, MID - 15, MID - 15, MID - 11, MID - 11, SOLID);
  fill(cost, MID + 11, MID + 11, MID + 15, MID + 15, SOLID);
}

// ---------------------------------------------------------------- YARDS
// Harborworks and Kestrel Heights. Long container rows with wide lanes between
// them — the map that rewards running, because you can see a long way down a lane
// and the crowd arrives as a column rather than a ring.
function yards(cost) {
  const CW = 9;          // container width
  const CL = 34;         // container length
  for (let col = 0; col < 5; col++) {
    const x = 12 + col * 23;
    for (let r = 0; r < 2; r++) {
      const y = 16 + r * 62;
      fill(cost, x, y, x + CW, y + CL, SOLID);
      // a gap punched through the middle of each stack — the alley
      fill(cost, x, y + (CL >> 1) - 1, x + CW, y + (CL >> 1) + 1, OPEN);
    }
  }
  // a wide cross-lane through the middle of the yard, so there is one open place
  // to actually fight rather than an endless corridor
  fill(cost, BORDER, MID - 9, N - BORDER, MID + 9, OPEN);
  // two crane feet in the open lane, for cover and for throwing people into
  fill(cost, 40, MID - 4, 46, MID + 2, SOLID);
  fill(cost, 84, MID - 2, 90, MID + 4, SOLID);
}

// ---------------------------------------------------------------- ROWS
// Ashgrove and Little Verona. Terraced houses: a dense grid of small blocks with
// narrow alleys everywhere. The most claustrophobic map, and the one where
// BRAMBLE and the WARDEN's barriers do the most work.
function rows(cost) {
  const B = 11;
  const GAP = 5;
  const P = B + GAP;
  for (let gy = 0; gy < 7; gy++) {
    for (let gx = 0; gx < 7; gx++) {
      const x = 8 + gx * P;
      const y = 8 + gy * P;
      if (x + B > N - BORDER || y + B > N - BORDER) continue;
      // leave a crossroads open in the middle so there is somewhere to stand
      if (gx === 3 && gy === 3) continue;
      fill(cost, x, y, x + B, y + B, SOLID);
      // every other house has a back alley cut through it
      if (((gx + gy) & 1) === 0) fill(cost, x + 4, y, x + 6, y + B, OPEN);
    }
  }
}

// ---------------------------------------------------------------- HALLS
// The Stacks and Meridian General. Big interior rooms joined by doorways: the map
// where you fight in one room at a time and the doorway is the whole tactic.
function halls(cost) {
  // a 3x3 grid of rooms with 4-cell walls between them
  const R = 38;
  const T = 4;
  for (let i = 1; i < 3; i++) {
    const x = BORDER + i * R;
    fill(cost, x, BORDER, x + T, N - BORDER, SOLID);
    const y = BORDER + i * R;
    fill(cost, BORDER, y, N - BORDER, y + T, SOLID);
  }
  // doorways: one wide and one narrow through every internal wall
  for (let i = 1; i < 3; i++) {
    const x = BORDER + i * R;
    const y = BORDER + i * R;
    for (let j = 0; j < 3; j++) {
      const c = BORDER + j * R + (R >> 1);
      fill(cost, x, c - 3, x + T, c + 3, OPEN);          // street door
      fill(cost, x, c - 14, x + T, c - 12, OPEN);        // alley door
      fill(cost, c - 3, y, c + 3, y + T, OPEN);
      fill(cost, c - 14, y, c - 12, y + T, OPEN);
    }
  }
  // furniture, so the rooms are not empty boxes
  for (let i = 0; i < HALL_FX.length; i++) {
    fill(cost, HALL_FX[i], HALL_FY[i], HALL_FX[i] + 7, HALL_FY[i] + 7, SOLID);
  }
}

// ---------------------------------------------------------------- TUNNELS
// The Undercity. Almost all alley: two long platforms joined by narrow crossings.
// This is where single-filing stops being a curiosity and becomes the whole fight.
function tunnels(cost) {
  fill(cost, BORDER, BORDER, N - BORDER, N - BORDER, SOLID);
  // two platforms
  fill(cost, 10, 24, N - 10, 44, OPEN);
  fill(cost, 10, 84, N - 10, 104, OPEN);
  // the track between them, and the crossings over it
  fill(cost, 10, 60, N - 10, 68, OPEN);
  for (let i = 0; i < TUNNEL_X.length; i++) {
    fill(cost, TUNNEL_X[i], 44, TUNNEL_X[i] + 2, 60, OPEN);      // alley crossings
    fill(cost, TUNNEL_X[i], 68, TUNNEL_X[i] + 2, 84, OPEN);
  }
  // one wide stair at each end, so there is a route that is not single file
  fill(cost, 12, 44, 18, 84, OPEN);
  fill(cost, N - 18, 44, N - 12, 84, OPEN);
}

// ---------------------------------------------------------------- SPIRE
// The Vanguard Spire. A round arena with a raised core — where a run ends.
function spire(cost) {
  fill(cost, BORDER, BORDER, N - BORDER, N - BORDER, SOLID);
  const R = 54;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = x - MID;
      const dy = y - MID;
      if (dx * dx + dy * dy < R * R) cost[y * N + x] = OPEN;
    }
  }
  // the core, and four buttresses radiating from it
  const CR = 11;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = x - MID;
      const dy = y - MID;
      if (dx * dx + dy * dy < CR * CR) cost[y * N + x] = SOLID;
    }
  }
  for (let k = 0; k < 4; k++) {
    const hx = k < 2 ? 1 : 0;
    const s = (k & 1) ? 1 : -1;
    if (hx) fill(cost, MID + s * 34 - 2, MID - 12, MID + s * 34 + 2, MID + 12, SOLID);
    else fill(cost, MID - 12, MID + s * 34 - 2, MID + 12, MID + s * 34 + 2, SOLID);
  }
}

// ---------------------------------------------------------------- shared

// ⚠️ Returns a scalar and publishes the pair through startX/startY rather than
// returning an object — every caller is sim code, and an object literal here is
// an allocation the lint refuses.
export let startX = 0;
export let startY = 0;

export function arenaStart(world, mapKey) {
  if (mapKey === 'tunnels') {          // tunnels has no centre — it is solid there
    startX = 20 * WORLD.CELL;
    startY = 34 * WORLD.CELL;
  } else {
    startX = MID * WORLD.CELL + WORLD.CELL * 0.5;
    startY = startX;
  }
  // ⚠️ HALLS and SPIRE both put a structure at the centre of the map, so the
  // nominal start was INSIDE it — the hero spawned in a wall, unstick() shoved
  // them out over the first few ticks, and every distance measured from the start
  // was wrong. Never trust a hardcoded spawn against a layout you did not write:
  // spiral out to the first spot a whole body fits. Deterministic ring scan, no rng.
  if (world && !bodyFits(world, startX, startY)) {
    const c = WORLD.CELL;
    for (let r = 1; r <= 40; r++) {
      for (let k = 0; k < 8; k++) {
        const x = startX + SPIRAL_X[k] * r * c;
        const y = startY + SPIRAL_Y[k] * r * c;
        if (x < 4 || y < 4 || x > WORLD.SIZE - 4 || y > WORLD.SIZE - 4) continue;
        if (!bodyFits(world, x, y)) continue;
        startX = x; startY = y;
        return startX;
      }
    }
  }
  return startX;
}

const SPIRAL_X = new Int8Array([0, 0, 1, -1, 1, 1, -1, -1]);
const SPIRAL_Y = new Int8Array([1, -1, 0, 0, 1, -1, 1, -1]);

// True if a whole body fits here, not just its centre point. The cost grid is
// 0.75 units per cell and an agent is 0.9 across, so a point test happily places
// a hollow half inside a building.
export function bodyFits(world, x, y) {
  const r = WORLD.AGENT_R;
  return !world.solidAt(x - r, y - r) && !world.solidAt(x + r, y - r) &&
         !world.solidAt(x - r, y + r) && !world.solidAt(x + r, y + r);
}

export function arenaStats(world) {
  let open = 0;
  for (let i = 0; i < world.cost.length; i++) if (world.cost[i] !== SOLID) open++;
  return open;
}

// Deterministic scan for an open spot near a target, used by everything that has
// to place something in the world — relays, shelters, caches, civilians.
//
// ⚠️ Draws from world.simRng directly rather than taking an rng callback: every
// call site is sim code, and `() => rngNext(world.simRng)` allocates a closure.
// Publishes through world.openX/openY and returns a boolean for the same reason
// an object literal is banned here.
export function findOpenNear(world, x, y, minR, maxR) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const a = (rngNext(world.simRng) * 65535) | 0;
    const r = minR + rngNext(world.simRng) * (maxR - minR);
    const nx = x + cos(a) * r;
    const ny = y + sin(a) * r;
    if (nx < 4 || ny < 4 || nx > WORLD.SIZE - 4 || ny > WORLD.SIZE - 4) continue;
    if (!bodyFits(world, nx, ny)) continue;
    world.openX = nx;
    world.openY = ny;
    return true;
  }
  return false;
}
