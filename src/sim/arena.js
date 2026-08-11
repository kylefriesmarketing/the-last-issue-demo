// The M1 arena — one intersection of Foundry Row, authored, not generated.
//
// Shape matters more than art here, and it has exactly two jobs.
//
// 1. A PLAZA big enough to be buried in. 48×48 cells = 36×36 world units = 1,296
//    square units. Five hundred hollows at one body width apart occupy about 405,
//    so the mob can genuinely surround you and still have somewhere to stand.
//
// 2. DOORWAYS worth single-filing through. The bible's flow-field note is that
//    vanilla 8-direction fields make crowds hug corners and single-file, and that
//    for a hollow horde this is CORRECT and desirable — the failure mode is the
//    feature. So the plaza is walled, and everything comes in through:
//        4 STREET gates, 6 cells ≈ 5 body widths — a river of them
//        8 ALLEY  gates, 2 cells ≈ 1.7 body widths — strictly one at a time
//
// Outside the wall is a band of city blocks. That's where they spawn, and it's
// what makes the approach read as a street rather than a spawn ring.

import { SIM, WORLD } from './tuning.js';

const OPEN = 1;
const SOLID = WORLD.WALL_COST;

const N = SIM.ARENA_CELLS;       // 128
const BORDER = 3;
const WALL_OUT = 36;             // plaza wall outer edge
const WALL_IN = 40;              // plaza wall inner edge → 4 cells thick
const PLAZA_LO = WALL_IN;        // 40
const PLAZA_HI = N - WALL_IN;    // 88
const GATE_W = 6;                // street gate, cells
const ALLEY_W = 2;               // alley gate, cells
const MID = N >> 1;              // 64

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

// Outer city blocks: four corners plus two flanking each side, leaving a street
// aligned with every street gate.
const BLOCK = 14;
const BX = new Int8Array([8, 106, 8, 106, 44, 70, 44, 70, 8, 8, 106, 106]);
const BY = new Int8Array([8, 8, 106, 106, 8, 8, 106, 106, 44, 70, 44, 70]);

export function buildArena(world) {
  const cost = world.cost;
  cost.fill(OPEN);

  // outer wall
  fill(cost, 0, 0, N, BORDER, SOLID);
  fill(cost, 0, N - BORDER, N, N, SOLID);
  fill(cost, 0, 0, BORDER, N, SOLID);
  fill(cost, N - BORDER, 0, N, N, SOLID);

  // outer city blocks
  for (let b = 0; b < BX.length; b++) {
    fill(cost, BX[b], BY[b], BX[b] + BLOCK, BY[b] + BLOCK, SOLID);
  }

  // the plaza wall: a solid square, then the plaza carved back out of it
  fill(cost, WALL_OUT, WALL_OUT, N - WALL_OUT, N - WALL_OUT, SOLID);
  fill(cost, PLAZA_LO, PLAZA_LO, PLAZA_HI, PLAZA_HI, OPEN);

  // gates, four sides
  const g0 = MID - (GATE_W >> 1);
  const g1 = MID + (GATE_W >> 1);
  const a0 = PLAZA_LO + 5;                 // alley, near corner
  const a1 = PLAZA_HI - 5 - ALLEY_W;       // alley, far corner
  for (let s = 0; s < 2; s++) {
    const lo = s === 0 ? WALL_OUT : N - WALL_IN;
    const hi = s === 0 ? WALL_IN : N - WALL_OUT;
    fill(cost, g0, lo, g1, hi, OPEN);                      // N/S street gate
    fill(cost, lo, g0, hi, g1, OPEN);                      // W/E street gate
    fill(cost, a0, lo, a0 + ALLEY_W, hi, OPEN);            // N/S alleys
    fill(cost, a1, lo, a1 + ALLEY_W, hi, OPEN);
    fill(cost, lo, a0, hi, a0 + ALLEY_W, OPEN);            // W/E alleys
    fill(cost, lo, a1, hi, a1 + ALLEY_W, OPEN);
  }

  // Two pillars inside the plaza — cover, and something for a thrown body to
  // bounce off. Off-centre so the plaza isn't a featureless disc.
  fill(cost, MID - 15, MID - 15, MID - 11, MID - 11, SOLID);
  fill(cost, MID + 11, MID + 11, MID + 15, MID + 15, SOLID);

  return world;
}

// World-space centre of the plaza — where the player starts.
export function arenaStart() {
  return MID * WORLD.CELL + WORLD.CELL * 0.5;
}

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
