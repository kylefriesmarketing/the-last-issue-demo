// The one function that writes a barrier into the cost grid.
//
// ⚠️ Extracted from hero.js when the TURNED WARDEN arrived: elites.js needed to
// stamp hostile barriers, combat.js needed to UNSTAMP one a thrown body smashes,
// and hero.js already owned a private copy. Three copies of grid-mutation code
// is how the arena fills with phantom walls — this is the only one now.

import { WORLD } from './tuning.js';

export function stampEliteBarrier(world, x, y, cells, solid) {
  const N = world.cells;
  const cx = (x / WORLD.CELL) | 0;
  const cy = (y / WORLD.CELL) | 0;
  const h = cells >> 1;
  for (let dy = -h; dy <= h; dy++) {
    for (let dx = -h; dx <= h; dx++) {
      const ax = cx + dx;
      const ay = cy + dy;
      if (ax < 1 || ay < 1 || ax >= N - 1 || ay >= N - 1) continue;
      const c = ay * N + ax;
      if (solid) {
        if (world.cost[c] === 1) world.cost[c] = WORLD.WALL_COST;
      } else if (world.cost[c] === WORLD.WALL_COST) {
        world.cost[c] = 1;
      }
    }
  }
  // ⚠️ the flow field is baked from the cost grid — a barrier that does not
  // force a rebuild is invisible to pathing and the hollows walk through it
  world.flowGoal = -1;
}
