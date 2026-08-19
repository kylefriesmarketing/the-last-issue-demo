// The fixed tick. System order lives here and does not move.
//
// ⚠️ ORDER DEVIATES FROM APPENDIX B.3, deliberately, and this is the reason:
// B.3 runs combat at step 5, after integration. But every hit test queries the
// spatial hash, and the hash is built from the positions at the TOP of the tick —
// the positions the player was just looking at. Resolving hits after integration
// tests a fresh set of positions against a stale broadphase, which is both slower
// (more misses) and worse (you don't hit what you saw). So all hit resolution
// happens while the hash is fresh, and everything that MOVES an entity runs last:
//
//   1  rebuildSpatialHash + LOD tiering
//   2  attack tokens        (must precede steering — ring discipline reads tokens)
//   3  hero                 (input → action machine → swings, grabs, throws)
//   4  crowd                (flow sample → steering → attack machines → thrown bodies)
//   5  separation           (tier A, relaxed, per-cell capped)
//   6  integrate + clamp    (velocity, knockback, walls, bounds)
//   7  spawn from pool
//
// Nothing here allocates. If you add a system that does, the alloc test fails and
// it fails for a reason: a V8 major GC is 30-50ms, three dropped frames, and the
// game will average 60fps while feeling broken.

import { SIM, WORLD, LOD, TYPE, ST, TIER, KNOCKBACK, DT } from './tuning.js';
import { rebuildHash } from './hash.js';
import { separate } from './separation.js';
import { flowUpdate } from './flow.js';
import { tokenUpdate } from './tokens.js';
import { heroUpdate } from './hero.js';
import { crowdUpdate, crowdCoarse } from './crowd.js';
import { spawnUpdate } from './spawn.js';
import { auraTick, AURA_EVERY } from './combat.js';
import { runUpdate, relayUpdate } from './run.js';
import { hazardUpdate, boundUpdate } from './signatures.js';
import { shellsUpdate } from './weapons.js';
import { eliteBarriersUpdate } from './elites.js';
import { barriersUpdate } from './hero.js';

const KB_DECAY = KNOCKBACK.DECAY_PER_TICK * SIM.BW;
const THROW_DECAY_MUL = 3;
const C_SLOTS = Math.round(SIM.TICK_HZ / LOD.C_HZ);       // 6

export function step(world) {
  world.tick++;
  world.time += DT;

  // Global hit-stop: the whole sim holds. Per-entity freeze counters hold too —
  // they are ticked by their owners, and nothing owns them during a global freeze.
  if (world.globalFreeze > 0) {
    world.globalFreeze--;
    return;
  }

  const p = 0;                                   // M1: one player, id 0
  const px = world.px[p];
  const py = world.py[p];

  // ---- 1. broadphase + LOD ----
  rebuildHash(world, px, py);
  assignTiers(world, px, py);

  // ---- 2. tokens ----
  tokenUpdate(world, p);

  // ---- 3. hero ----
  heroUpdate(world, p);

  // ---- 4. crowd ----
  flowUpdate(world, px, py);
  crowdUpdate(world, p);
  crowdCoarse(world, p, world.tick % C_SLOTS, C_SLOTS);

  // ---- 5. separation ----
  separate(world);

  // ---- 6. integrate ----
  integrate(world);

  // ---- 7. spawn ----
  spawnUpdate(world, p);

  // ---- 8. run layer: aura, the objective, the two ways it ends ----
  // Last on purpose: everything above has resolved, so the objective check reads
  // the state the player is about to be shown.
  if ((world.tick % AURA_EVERY) === 0) auraTick(world, p);
  if (world.trailT[p] > 0) {
    world.trailT[p]--;
    auraTick(world, p);                       // the ability's burning trail
  }
  hazardUpdate(world);
  shellsUpdate(world);
  eliteBarriersUpdate(world);
  boundUpdate(world);
  barriersUpdate(world);
  relayUpdate(world);
  runUpdate(world, p);
}

export function assignTiers(world, px, py) {
  // Radii are in world units. LOD.A_RADIUS/B_RADIUS are multiples of the screen
  // half-diagonal; at the M1 zoom that half-diagonal is ~33 world units.
  const half = world.viewHalfDiag;
  const aR = half * LOD.A_RADIUS;
  const bR = half * LOD.B_RADIUS;
  const a2 = aR * aR;
  const b2 = bR * bR;
  let na = 0, nb = 0, nc = 0;
  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i]) continue;
    if (world.type[i] === TYPE.PLAYER) { world.tier[i] = TIER.A; na++; continue; }
    const dx = world.px[i] - px;
    const dy = world.py[i] - py;
    const d2 = dx * dx + dy * dy;
    // anything mid-throw or held stays full-fidelity wherever it is — a body
    // sailing off-screen still has to hit things.
    const st = world.state[i];
    if (d2 <= a2 || st === ST.THROWN || st === ST.GRABBED || st === ST.TUMBLE) { world.tier[i] = TIER.A; na++; }
    else if (d2 <= b2) { world.tier[i] = TIER.B; nb++; }
    else { world.tier[i] = TIER.C; nc++; }
  }
  world.tierA = na; world.tierB = nb; world.tierC = nc;
}

function integrate(world) {
  const hi = world.hi;
  const r = WORLD.AGENT_R;
  const lim = WORLD.SIZE - 1.5;

  for (let i = 0; i < hi; i++) {
    if (!world.alive[i]) continue;
    if (world.freezeTicks[i] > 0) continue;
    if (world.state[i] === ST.GRABBED) continue;

    // knockback decays linearly (⚑ Smash). A thrown body sheds speed faster or
    // the flight reads as floating.
    let kx = world.kbx[i];
    let ky = world.kby[i];
    if (kx !== 0 || ky !== 0) {
      const s = Math.sqrt(kx * kx + ky * ky);
      const dec = KB_DECAY * (world.state[i] === ST.THROWN ? THROW_DECAY_MUL : 1);
      const ns = s - dec;
      if (ns <= 0) { kx = 0; ky = 0; } else { kx = kx / s * ns; ky = ky / s * ns; }
      world.kbx[i] = kx;
      world.kby[i] = ky;
    }

    const vx = world.vx[i] + kx;
    const vy = world.vy[i] + ky;
    if (vx === 0 && vy === 0) continue;

    let nx = world.px[i] + vx * DT;
    let ny = world.py[i] + vy * DT;

    // axis-separated wall slide: probe a body-radius ahead so agents stop at the
    // face of a building instead of half inside it
    const probeX = nx + (vx > 0 ? r : -r);
    if (world.solidAt(probeX, world.py[i])) nx = world.px[i];
    const probeY = ny + (vy > 0 ? r : -r);
    if (world.solidAt(world.px[i], probeY)) ny = world.py[i];

    if (nx < 1.5) nx = 1.5; else if (nx > lim) nx = lim;
    if (ny < 1.5) ny = 1.5; else if (ny > lim) ny = lim;

    world.px[i] = nx;
    world.py[i] = ny;

    if (world.hitT[i] > 0) world.hitT[i]--;
  }

  // separation can shove an agent into geometry; walk it back out.
  for (let i = 0; i < hi; i++) {
    if (!world.alive[i]) continue;
    if (!world.solidAt(world.px[i], world.py[i])) continue;
    unstick(world, i);
  }
}

const UX = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
const UY = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);

function unstick(world, i) {
  const c = WORLD.CELL;
  const cx = ((world.px[i] / c) | 0) * c + c * 0.5;
  const cy = ((world.py[i] / c) | 0) * c + c * 0.5;
  // step toward the centre of the nearest open neighbouring cell
  let bx = 0, by = 0, found = false;
  for (let k = 0; k < 8 && !found; k++) {
    const tx = cx + UX[k] * c;
    const ty = cy + UY[k] * c;
    if (!world.solidAt(tx, ty)) { bx = tx; by = ty; found = true; }
  }
  if (!found) return;
  const dx = bx - world.px[i];
  const dy = by - world.py[i];
  const l = Math.sqrt(dx * dx + dy * dy);
  if (l < 1e-4) return;
  const s = 0.25;
  world.px[i] += dx / l * s;
  world.py[i] += dy / l * s;
}
