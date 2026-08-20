// Flow field: one BFS per goal, O(1) per agent to sample.
//
// Per-agent A* at 2000 agents is ~200ms/frame. Not a close call.
//
// ⚠️ DELIBERATE DEVIATION FROM THE BIBLE, flagged for Kyle in the handoff:
// Appendix B.6 puts flow-field generation in a worker. A worker's result arrives
// on a wall-clock schedule, so the tick on which a new field lands depends on how
// busy the machine is — which means two machines running the same seed get
// different fields on different ticks and the sim diverges. Determinism is
// invariant #3 and it outranks a 0.2ms saving.
//
// So generation is in-sim and TICK-amortised instead: a fixed node budget per
// tick, double-buffered, swapped when the build completes. Same amortisation, same
// cost, deterministic by construction. Measured full rebuild ≈ 0.35ms over 16,384
// cells; at BUDGET nodes/tick it lands in three ticks and costs ~0.12ms/tick.
// If profiling ever makes this hurt, the worker can come back — but it has to
// deliver on a fixed tick offset, not "whenever it's ready".
//
// Three quality fixes ship from day one, per the bible:
//   · bilinear blend of flow vectors across cells (kills the 8-direction jitter)
//   · line-of-sight shortcut (clear line to the goal ⇒ steer direct, ignore field)
//   · per-agent gait bias + small deterministic heading noise, so 700 hollows
//     don't move as one rigid organism.

import { WORLD, TIER } from './tuning.js';
import { rngNext } from './rng.js';

const BUDGET = 6000;             // cells expanded per tick
const REBUILD_MIN_TICKS = 4;     // hysteresis: never restart a build more often than this
const LOS_MAX_CELLS = 44;
const LOS_STRIDE = 4;            // each agent re-tests line of sight every 4th tick

// 8-neighbour offsets and their unit vectors. Module level: allocated once.
const NX = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
const NY = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);
const DX = new Float32Array([1, -1, 0, 0, 0.70710678, 0.70710678, -0.70710678, -0.70710678]);
const DY = new Float32Array([0, 0, 1, -1, 0.70710678, -0.70710678, 0.70710678, -0.70710678]);

export function flowInit(world) {
  world.distB = new Uint16Array(world.cells * world.cells);
  world.flowXB = new Float32Array(world.cells * world.cells);
  world.flowYB = new Float32Array(world.cells * world.cells);
  world.los = new Uint8Array(world.px.length);
  world.flowBuilding = false;
  world.lastRebuildTick = -9999;
  world.dist.fill(0xffff);
  staticFieldInit(world);
}

// Start or continue building the field. Call once per tick, before sampling.
//
// ⚑ CO-OP: this is a MULTI-SOURCE BFS. The bible's plan was "one field per
// player" (CUT 3), which is four full rebuilds and four times the memory. Seeding
// one queue with EVERY living hero at distance zero gives the same answer for a
// quarter of the cost: each cell's flow points at whichever hero is nearest BY
// PATH, so the horde splits along the Voronoi boundary between the heroes with
// no per-agent decision at all. Four heroes in a doorway, one field, 0.35ms.
export function flowUpdate(world) {
  // the goal "key" is every living hero's cell, order-independent
  let key = 0;
  let live = 0;
  for (let p = 0; p < world.playerCount; p++) {
    if (world.hp[p] <= 0) continue;
    key = (key * 31 + world.cellOf(world.px[p], world.py[p])) | 0;
    live++;
  }
  if (live === 0) return;

  if (!world.flowBuilding &&
      key !== world.flowGoal &&
      world.tick - world.lastRebuildTick >= REBUILD_MIN_TICKS) {
    startBuild(world, key);
  }
  if (world.flowBuilding) expand(world, BUDGET);
}

// Nudge a goal cell out of geometry — a hero clipped into a wall must not seed
// an unreachable field.
function openCellNear(world, g) {
  if (world.cost[g] !== WORLD.WALL_COST) return g;
  const N = world.cells;
  const gx = g % N, gy = (g / N) | 0;
  for (let r = 1; r <= 6; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const ax = gx + dx, ay = gy + dy;
        if (ax < 0 || ay < 0 || ax >= N || ay >= N) continue;
        const c = ay * N + ax;
        if (world.cost[c] !== WORLD.WALL_COST) return c;
      }
    }
  }
  return -1;
}

function startBuild(world, key) {
  // ⚠️ remember the REQUESTED key, not the cells we actually seeded from. If a
  // hero is standing in geometry and we compare against the seeded cell, the
  // comparison never matches and the field rebuilds every four ticks forever.
  world.flowRequested = key;

  world.distB.fill(0xffff);
  world.bfsHead = 0;
  world.bfsTail = 0;
  let seeded = 0;
  for (let p = 0; p < world.playerCount; p++) {
    if (world.hp[p] <= 0) continue;
    const g = openCellNear(world, world.cellOf(world.px[p], world.py[p]));
    if (g < 0 || world.distB[g] === 0) continue;
    world.distB[g] = 0;
    world.flowXB[g] = 0;
    world.flowYB[g] = 0;
    world.bfsQueue[world.bfsTail++] = g;
    seeded++;
  }
  if (seeded === 0) return;
  world.flowBuilding = true;
  world.lastRebuildTick = world.tick;
}

function expand(world, budget) {
  const N = world.cells;
  const cap = world.bfsQueue.length;
  const q = world.bfsQueue;
  const dist = world.distB;
  const fx = world.flowXB;
  const fy = world.flowYB;
  const cost = world.cost;
  let head = world.bfsHead;
  let tail = world.bfsTail;
  let n = 0;

  while (head !== tail && n < budget) {
    const c = q[head];
    head = (head + 1) % cap;
    n++;
    const cx = c % N;
    const cy = (c / N) | 0;
    const d = dist[c] + 1;

    for (let k = 0; k < 8; k++) {
      const ax = cx + NX[k];
      const ay = cy + NY[k];
      if (ax < 0 || ay < 0 || ax >= N || ay >= N) continue;
      const nc = ay * N + ax;
      if (cost[nc] === WORLD.WALL_COST) continue;
      if (dist[nc] !== 0xffff) continue;
      // no corner-cutting: a diagonal needs both orthogonals open, or hollows
      // squeeze through the corner of a building and the crowd looks like it
      // is clipping through walls.
      if (k >= 4) {
        if (cost[cy * N + ax] === WORLD.WALL_COST) continue;
        if (cost[ay * N + cx] === WORLD.WALL_COST) continue;
      }
      dist[nc] = d;
      // the flow of the cell we just reached points back at the cell we came from
      fx[nc] = -DX[k];
      fy[nc] = -DY[k];
      q[tail] = nc;
      tail = (tail + 1) % cap;
    }
  }

  world.bfsHead = head;
  world.bfsTail = tail;

  if (head === tail) {
    // done — swap the buffers. Reference swap, no allocation.
    const td = world.dist; world.dist = world.distB; world.distB = td;
    const tx = world.flowX; world.flowX = world.flowXB; world.flowXB = tx;
    const ty = world.flowY; world.flowY = world.flowYB; world.flowYB = ty;
    world.flowGoal = world.flowRequested;
    world.flowBuilding = false;
    world.flowRebuilds++;
  }
}

// ---------- the second field: a goal that never moves ----------
//
// ⚠️ M4 needed civilians to walk to a shelter, and three increasingly clever
// steering hacks were built and measured before this one: a forward probe
// (oscillated in corners, seed 47 paced a wall for 200s), committed deflection
// (fixed 7 of 10 seeds), and full bug2 wall-following (fixed 4 of 12 and made the
// good seeds worse). All three were reinventing pathfinding badly.
//
// The actual answer was already in the file. The shelter NEVER MOVES, so its
// field is built ONCE — no amortisation, no double buffer, no hysteresis, one
// synchronous BFS at mission start over 16,384 cells (~0.35ms measured). It has
// its own queue because the player's field may be mid-build when a mission starts.
export function staticFieldInit(world) {
  const n = world.cells * world.cells;
  world.sDist = new Uint16Array(n);
  world.sFlowX = new Float32Array(n);
  world.sFlowY = new Float32Array(n);
  world.sQueue = new Int32Array(n + 1);
  world.sGoal = -1;
}

export function buildStaticField(world, goalX, goalY) {
  const N = world.cells;
  const cost = world.cost;
  const dist = world.sDist;
  const fx = world.sFlowX;
  const fy = world.sFlowY;
  const q = world.sQueue;

  let g = world.cellOf(goalX, goalY);
  if (cost[g] === WORLD.WALL_COST) {
    const gx = g % N, gy = (g / N) | 0;
    let found = -1;
    for (let r = 1; r <= 8 && found < 0; r++) {
      for (let dy = -r; dy <= r && found < 0; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const ax = gx + dx, ay = gy + dy;
          if (ax < 0 || ay < 0 || ax >= N || ay >= N) continue;
          const c = ay * N + ax;
          if (cost[c] !== WORLD.WALL_COST) { found = c; break; }
        }
      }
    }
    if (found < 0) { world.sGoal = -1; return false; }
    g = found;
  }

  dist.fill(0xffff);
  dist[g] = 0;
  fx[g] = 0;
  fy[g] = 0;
  q[0] = g;
  let head = 0, tail = 1;

  while (head < tail) {
    const c = q[head++];
    const cx = c % N;
    const cy = (c / N) | 0;
    const d = dist[c] + 1;
    for (let k = 0; k < 8; k++) {
      const ax = cx + NX[k];
      const ay = cy + NY[k];
      if (ax < 0 || ay < 0 || ax >= N || ay >= N) continue;
      const nc = ay * N + ax;
      if (cost[nc] === WORLD.WALL_COST) continue;
      if (dist[nc] !== 0xffff) continue;
      if (k >= 4) {
        if (cost[cy * N + ax] === WORLD.WALL_COST) continue;
        if (cost[ay * N + cx] === WORLD.WALL_COST) continue;
      }
      dist[nc] = d;
      fx[nc] = -DX[k];
      fy[nc] = -DY[k];
      q[tail++] = nc;
    }
  }
  world.sGoal = g;
  return true;
}

// Bilinear sample of the static field at a world position. Writes sampleX/sampleY
// like flowSample and returns false when there is no route (walled-off pocket).
export function staticSample(world, x, y) {
  if (world.sGoal < 0) { world.sampleX = 0; world.sampleY = 0; return false; }
  return bilinear(world, x, y, world.sDist, world.sFlowX, world.sFlowY);
}

// ---------- sampling ----------

// Writes the steering direction for agent `id` into world.sampleX / world.sampleY.
// Returns false if the agent has no route (unreachable pocket) — the caller falls
// back to steering straight at the goal.
export function flowSample(world, id, goalX, goalY) {
  const px = world.px[id];
  const py = world.py[id];

  // 1. line-of-sight shortcut. Amortised: each agent re-tests every LOS_STRIDE
  //    ticks, on a slot decided by its id so the cost is spread evenly and the
  //    schedule is identical on every machine.
  if (((id + world.tick) % LOS_STRIDE) === 0) {
    world.los[id] = lineOpen(world, px, py, goalX, goalY) ? 1 : 0;
  }
  if (world.los[id]) {
    let dx = goalX - px;
    let dy = goalY - py;
    const l = Math.sqrt(dx * dx + dy * dy);
    if (l > 1e-5) { dx /= l; dy /= l; }
    world.sampleX = dx;
    world.sampleY = dy;
    return true;
  }

  // 2. bilinear blend of the four surrounding cells' flow vectors. Vanilla
  //    8-direction fields have ~5.5% mean path error and read as jitter and
  //    corner-hugging; blending is the cheap fix.
  return bilinear(world, px, py, world.dist, world.flowX, world.flowY);
}

function bilinear(world, px, py, dist, fx, fy) {
  const inv = 1 / WORLD.CELL;
  const gx = px * inv - 0.5;
  const gy = py * inv - 0.5;
  let x0 = gx | 0;
  let y0 = gy | 0;
  const tx = gx - x0;
  const ty = gy - y0;
  const N = world.cells;
  if (x0 < 0) x0 = 0; else if (x0 > N - 2) x0 = N - 2;
  if (y0 < 0) y0 = 0; else if (y0 > N - 2) y0 = N - 2;

  let sx = 0, sy = 0, wsum = 0;

  for (let k = 0; k < 4; k++) {
    const ax = x0 + (k & 1);
    const ay = y0 + (k >> 1);
    const c = ay * N + ax;
    if (dist[c] === 0xffff) continue;                    // wall or unreached: no vote
    const wx = (k & 1) ? tx : 1 - tx;
    const wy = (k >> 1) ? ty : 1 - ty;
    const w = wx * wy;
    if (w <= 0) continue;
    sx += fx[c] * w;
    sy += fy[c] * w;
    wsum += w;
  }

  if (wsum < 1e-4) {
    world.sampleX = 0;
    world.sampleY = 0;
    return false;
  }
  const l = Math.sqrt(sx * sx + sy * sy);
  if (l < 1e-5) {
    // standing on the goal cell
    world.sampleX = 0;
    world.sampleY = 0;
    return true;
  }
  world.sampleX = sx / l;
  world.sampleY = sy / l;
  return true;
}

// Bresenham-ish walk over the cost grid. Bounded so a far agent can't burn the
// budget testing a 120-cell line it was never going to pass.
export function lineOpen(world, x0, y0, x1, y1) {
  const inv = 1 / WORLD.CELL;
  let cx = (x0 * inv) | 0;
  let cy = (y0 * inv) | 0;
  const tx = (x1 * inv) | 0;
  const ty = (y1 * inv) | 0;
  const N = world.cells;
  const cost = world.cost;

  let dx = tx - cx; if (dx < 0) dx = -dx;
  let dy = ty - cy; if (dy < 0) dy = -dy;
  if (dx + dy > LOS_MAX_CELLS) return false;
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;

  for (let step = 0; step <= LOS_MAX_CELLS; step++) {
    if (cx < 0 || cy < 0 || cx >= N || cy >= N) return false;
    if (cost[cy * N + cx] === WORLD.WALL_COST) return false;
    if (cx === tx && cy === ty) return true;
    const e2 = err + err;
    if (e2 > -dy) { err -= dy; cx += sx; }
    if (e2 < dx) { err += dx; cy += sy; }
  }
  return false;
}

// Per-agent character: gait bias and a slow heading wobble. Without these, 700
// hollows sampling one field move as a single rigid organism.
export function agentNoise(world, id) {
  const ph = (world.wobble[id] + world.tick * 3) & 0xffff;
  const t = ph / 32768;                        // 0..2
  return t < 1 ? (t * 2 - 1) : (3 - 2 * t);    // triangle wave in [-1,1]
}

export function rollAgentCharacter(world, id) {
  world.gait[id] = 0.94 + rngNext(world.simRng) * 0.12;
  world.wobble[id] = (rngNext(world.simRng) * 65535) | 0;
  world.los[id] = 0;
}

export function tierOf(world, id, cx, cy, aR2, bR2) {
  const dx = world.px[id] - cx;
  const dy = world.py[id] - cy;
  const d2 = dx * dx + dy * dy;
  if (d2 <= aR2) return TIER.A;
  if (d2 <= bR2) return TIER.B;
  return TIER.C;
}
