// Uniform-grid broadphase, rebuilt every tick with a counting sort.
//
// Optimal for uniform same-size agents (~0.1ms at 2000) and branch-free to fill.
// Cell size is 2 × agent radius. Long thin static geometry stays OUT of this grid —
// uniform grids degrade exponentially on high aspect ratios; walls live in the
// cost grid instead.
//
// 🔴 The per-cell cap is the thing that stops the game detonating. When 400
// hollows converge on one tile they land in one cell: 400 agents in a cell is
// 79,800 pair tests and the separation pass goes quadratic at the single most
// dramatic moment in the game. So each cell publishes at most CELL_CAP members,
// selected by distance to the player — the ones you can actually see resolve,
// the ones buried in the middle of the pile do not, and nobody can tell.

import { WORLD, TIER } from './tuning.js';

export const CELL_CAP = 16;

export function rebuildHash(world, focusX, focusY) {
  const N = world.hashW;
  const inv = 1 / WORLD.HASH_CELL;
  const cellStart = world.cellStart;
  const cellFill = world.cellFill;
  const items = world.cellItems;
  const agentCell = world.agentCell;
  const alive = world.alive;
  const px = world.px;
  const py = world.py;
  const hi = world.hi;
  const hc = world.hashCells;

  cellStart.fill(0);

  // count
  let live = 0;
  for (let i = 0; i < hi; i++) {
    if (!alive[i]) { agentCell[i] = -1; continue; }
    let cx = (px[i] * inv) | 0;
    let cy = (py[i] * inv) | 0;
    if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
    if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
    const c = cy * N + cx;
    agentCell[i] = c;
    cellStart[c + 1]++;
    live++;
  }
  world.liveHashed = live;

  // prefix sum
  // ⚠️ hand-copied, not `.set(subarray(...))` — subarray allocates a view object
  // every tick, which is exactly the kind of invisible 30-per-second allocation
  // that adds up to a major GC.
  for (let c = 0; c < hc; c++) cellStart[c + 1] += cellStart[c];
  for (let c = 0; c <= hc; c++) cellFill[c] = cellStart[c];

  // scatter (id order → deterministic layout for identical inputs)
  for (let i = 0; i < hi; i++) {
    const c = agentCell[i];
    if (c < 0) continue;
    items[cellFill[c]++] = i;
  }

  // per-cell selection: pull the CELL_CAP nearest-to-focus members to the front.
  // Only runs for over-full cells, so it costs nothing in the normal case.
  let overfull = 0;
  for (let c = 0; c < hc; c++) {
    const s = cellStart[c];
    const n = cellStart[c + 1] - s;
    if (n <= CELL_CAP) continue;
    overfull++;
    // ⚑ CO-OP: judge the cell against whichever hero is nearest to IT. A cell is
    // two world units across, so every member answers the same question — one
    // lookup per over-full cell, not per member.
    let fx = focusX, fy = focusY;
    if (world.playerCount > 1) {
      const ax = px[items[s]], ay = py[items[s]];
      let bd2 = Infinity;
      for (let q = 0; q < world.playerCount; q++) {
        if (world.hp[q] <= 0) continue;
        const d = (px[q] - ax) * (px[q] - ax) + (py[q] - ay) * (py[q] - ay);
        if (d < bd2) { bd2 = d; fx = px[q]; fy = py[q]; }
      }
    }
    for (let k = 0; k < CELL_CAP; k++) {
      let best = k;
      const bi = items[s + k];
      let bd = (px[bi] - fx) * (px[bi] - fx) + (py[bi] - fy) * (py[bi] - fy);
      for (let m = k + 1; m < n; m++) {
        const id = items[s + m];
        const d = (px[id] - fx) * (px[id] - fx) + (py[id] - fy) * (py[id] - fy);
        if (d < bd) { bd = d; best = m; }
      }
      if (best !== k) {
        const t = items[s + k];
        items[s + k] = items[s + best];
        items[s + best] = t;
      }
    }
  }
  world.hashOverfull = overfull;
}

// Count of tier-A agents actually eligible for separation this tick — the number
// the stress test asserts against.
export function separableCount(world) {
  const cellStart = world.cellStart;
  const items = world.cellItems;
  const tier = world.tier;
  let n = 0;
  for (let c = 0; c < world.hashCells; c++) {
    const s = cellStart[c];
    const e = cellStart[c + 1];
    const cap = (e - s) > CELL_CAP ? s + CELL_CAP : e;
    for (let k = s; k < cap; k++) if (tier[items[k]] === TIER.A) n++;
  }
  return n;
}
