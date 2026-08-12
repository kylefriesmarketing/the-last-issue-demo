// The director.
//
// ⚑ Left 4 Dead: the important part is the REST phase. Sustain a peak for only
// 3-5 seconds, then relax for 30-45. Constant maximum pressure flattens into
// noise; valleys are what make peaks legible. L4D also counts nearby enemy DEATHS
// as player intensity — killing is stressful too, which is why an uninterrupted
// power fantasy still needs troughs.
//
// 75% of the crowd arrives from behind. Also L4D, also free.

import {
  ENCOUNTER, PACING, WORLD, SIM, TYPE, ST, TIER, EV,
} from './tuning.js';
import { rngNext } from './rng.js';
import { sin, cos } from './lut.js';
import { rollAgentCharacter } from './flow.js';
import { bodyFits } from './arena.js';

const ARC = PACING.MISSION_ARC_SEC;
const PHASE_T = new Float32Array([
  ARC.build1, ARC.peak1, ARC.relax1, ARC.peak2, ARC.relax2, ARC.finalPeak,
]);
const PHASE_MUL = new Float32Array([0.62, 1.0, 0.30, 1.0, 0.30, 1.0]);
const CYCLE = PHASE_T[0] + PHASE_T[1] + PHASE_T[2] + PHASE_T[3] + PHASE_T[4] + PHASE_T[5];

// ⚠️⚠️ THIS FIELD IS `dirPhase`, NOT `phase`, AND THAT COST AN AFTERNOON.
// The director's escalation stage and the RUN's phase (MISSION / OFFER / OVER)
// both wanted to be called "phase", and for M1-M3 the collision was invisible:
// the run layer did not exist yet in M1, and every automated test since has
// pinned `population`, which makes directorTarget return early before it writes.
// The moment a human loaded a real M4 mission, the director hit stage 1, the run
// layer read that as PHASE.OFFER, and the mission ended at 50 seconds with no
// salvage, no heal, and a card offer congratulating you.
//
// The lesson is not "rename the variable". It is that a struct-of-arrays world
// is one big shared namespace, and `world.<short common noun>` is a land grab.
// Namespace new state by its system.
export function directorTarget(world) {
  if (world.directorForce >= 0) return world.directorForce;
  let t = world.time % CYCLE;
  for (let i = 0; i < 6; i++) {
    if (t < PHASE_T[i]) {
      // ramp the build phases so pressure grows instead of stepping
      const mul = (i === 0) ? 0.35 + 0.35 * (t / PHASE_T[i]) : PHASE_MUL[i];
      world.dirPhase = i;
      return (ENCOUNTER.TARGET_ALIVE * mul) | 0;
    }
    t -= PHASE_T[i];
  }
  world.dirPhase = 5;
  return ENCOUNTER.TARGET_ALIVE;
}

export function spawnUpdate(world, playerId) {
  const target = directorTarget(world);
  world.spawnAccum += ENCOUNTER.SPAWN_PER_SEC / SIM.TICK_HZ;
  let budget = world.spawnAccum | 0;
  if (budget <= 0) return;
  world.spawnAccum -= budget;
  if (world.count >= target) return;
  if (budget > 16) budget = 16;

  const px = world.px[playerId];
  const py = world.py[playerId];
  const face = world.facing[playerId];

  for (let n = 0; n < budget && world.count < target; n++) {
    let placed = false;
    for (let attempt = 0; attempt < 6 && !placed; attempt++) {
      const behind = rngNext(world.simRng) < ENCOUNTER.SPAWN_BEHIND_FRAC;
      // behind = the half-circle away from the player's facing
      const spread = (rngNext(world.simRng) - 0.5) * 30000;
      const ang = (behind ? face + 32768 + spread : face + spread * 0.7) & 0xffff;
      const r = ENCOUNTER.SPAWN_RING_MIN +
        rngNext(world.simRng) * (ENCOUNTER.SPAWN_RING_MAX - ENCOUNTER.SPAWN_RING_MIN);
      const x = px + cos(ang) * r;
      const y = py + sin(ang) * r;
      if (x < 2 || y < 2 || x > WORLD.SIZE - 2 || y > WORLD.SIZE - 2) continue;
      if (!bodyFits(world, x, y)) continue;
      placed = spawnHollow(world, x, y) >= 0;
    }
  }
}

export function spawnHollow(world, x, y) {
  const id = world.spawn(TYPE.HOLLOW, x, y);
  if (id < 0) return -1;
  world.hp[id] = ENCOUNTER.HOLLOW_HP;
  world.state[id] = ST.SEEK;
  world.tier[id] = TIER.C;
  world.facing[id] = (rngNext(world.simRng) * 65535) | 0;
  rollAgentCharacter(world, id);
  world.emit(EV.SPAWN, x, y, world.facing[id], 0, id);
  return id;
}

// Test / demo helper: drop N hollows in a ring immediately, no director.
export function seedCrowd(world, n, cx, cy, rMin, rMax) {
  let made = 0;
  for (let i = 0; i < n * 8 && made < n; i++) {
    const ang = (rngNext(world.simRng) * 65535) | 0;
    const r = rMin + rngNext(world.simRng) * (rMax - rMin);
    const x = cx + cos(ang) * r;
    const y = cy + sin(ang) * r;
    if (x < 2 || y < 2 || x > WORLD.SIZE - 2 || y > WORLD.SIZE - 2) continue;
    if (world.solidAt(x, y)) continue;
    if (spawnHollow(world, x, y) >= 0) made++;
  }
  return made;
}
