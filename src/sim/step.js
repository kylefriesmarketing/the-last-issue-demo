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
import { runUpdate, relayUpdate, reviveUpdate, leadHero } from './run.js';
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

  // ⚠️ world.kitOpen does NOT halt the sim. The loop that draws the choice stops
  // stepping (main.js, same as PHASE.OFFER) — but the SIM must always be able to
  // run, or a headless test, a soak or a replay deadlocks the moment a scripted
  // hero walks over a crate. The first version returned here and three city
  // tests caught it: civilians stopped arriving, an abandoned shelter never fell.
  if (world.kitGrace > 0) world.kitGrace--;

  // ⚑ CO-OP: every hero ticks, in id order — deterministic under lockstep.
  // The LEAD is the lowest-numbered hero still standing; every system that used
  // to say "the player" and can only take one answer takes that one.
  const n = world.playerCount;
  const lead = n === 1 ? 0 : leadHero(world);
  const px = world.px[lead];
  const py = world.py[lead];

  // ---- 1. broadphase + LOD ----
  rebuildHash(world, px, py);
  assignTiers(world, px, py);

  // ---- 1b. who is each hollow coming for? Everything downstream reads this. ----
  assignTargets(world);

  // ---- 2. tokens ----
  tokenUpdate(world, lead);

  // ---- 3. heroes ----
  for (let p = 0; p < n; p++) heroUpdate(world, p);
  reviveUpdate(world);

  // ---- 4. crowd ----
  flowUpdate(world);
  crowdUpdate(world, lead);
  crowdCoarse(world, lead, world.tick % C_SLOTS, C_SLOTS);

  // ---- 5. separation ----
  separate(world);

  // ---- 6. integrate ----
  integrate(world);

  // ---- 7. spawn ----
  spawnUpdate(world, anchorHero(world, lead));

  // ---- 8. run layer: aura, the objective, the two ways it ends ----
  // Last on purpose: everything above has resolved, so the objective check reads
  // the state the player is about to be shown.
  for (let p = 0; p < n; p++) {
    if ((world.tick % AURA_EVERY) === 0) auraTick(world, p);
    if (world.trailT[p] > 0) {
      world.trailT[p]--;
      auraTick(world, p);                     // the ability's burning trail
    }
  }
  hazardUpdate(world);
  shellsUpdate(world);
  eliteBarriersUpdate(world);
  boundUpdate(world);
  barriersUpdate(world);
  relayUpdate(world);
  runUpdate(world, lead);
}

// ⚑ CO-OP. The spawn ring is drawn around ONE hero, so with a split party it has
// to rotate or one flank stays quiet all night. Every second it moves to the next
// living hero — deterministic (it is a function of the tick), and slow enough
// that a wave still arrives as a wave rather than a sprinkle from four sides.
function anchorHero(world, lead) {
  const n = world.playerCount;
  if (n === 1) return 0;
  const base = ((world.tick / SIM.TICK_HZ) | 0) % n;
  for (let k = 0; k < n; k++) {
    const q = (base + k) % n;
    if (world.hp[q] > 0) return q;
  }
  return lead;
}

// ⚑ CO-OP. Every hollow belongs to exactly one hero: the nearest LIVING one.
// The multi-source flow field already walks them to that hero; this is what the
// ring discipline, the token pools and the attack machine read so that a hollow
// swinging at hero B is not scored against hero A's budget.
//
// ⚠️ Amortised over 4 ticks by id. Re-picking every hollow every tick is 2000
// distance tests a tick for information that changes on the scale of seconds,
// and it makes the target FLICKER at the boundary between two heroes — a hollow
// that swaps allegiance mid-windup drops its token and starts over.
export function assignTargets(world) {
  const n = world.playerCount;
  if (n === 1) return;                     // solo: target is already 0 everywhere
  const slot = world.tick & 3;
  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i] || world.type[i] !== TYPE.HOLLOW) continue;
    if ((i & 3) !== slot) continue;
    let best = world.target[i];
    let bd = Infinity;
    for (let p = 0; p < n; p++) {
      if (world.hp[p] <= 0) continue;
      const dx = world.px[p] - world.px[i];
      const dy = world.py[p] - world.py[i];
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = p; }
    }
    world.target[i] = best;
  }
}

// The hero an agent is dealing with. One place, so "nearest living hero" cannot
// drift out of sync between the crowd, the tokens and the combat resolution.
export function targetOf(world, i) {
  const t = world.target[i];
  if (world.hp[t] > 0) return t;
  for (let p = 0; p < world.playerCount; p++) if (world.hp[p] > 0) return p;
  return 0;
}

export function assignTiers(world, px, py) {
  // Radii are in world units. LOD.A_RADIUS/B_RADIUS are multiples of the screen
  // half-diagonal; at the M1 zoom that half-diagonal is ~33 world units.
  // ⚠️ see LOD.COOP_HALF_DIAG — the window must not reach the sim in co-op.
  const half = world.playerCount > 1 ? LOD.COOP_HALF_DIAG : world.viewHalfDiag;
  const aR = half * LOD.A_RADIUS;
  const bR = half * LOD.B_RADIUS;
  const a2 = aR * aR;
  const b2 = bR * bR;
  let na = 0, nb = 0, nc = 0;
  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i]) continue;
    if (world.type[i] === TYPE.PLAYER) { world.tier[i] = TIER.A; na++; continue; }
    // ⚑ CO-OP: tier by the NEAREST hero. Tiering against hero 0 alone would put
    // everything around hero 2 into the coarse round-robin — their fight would
    // run at 5Hz with no separation while they watched.
    let d2 = Infinity;
    for (let q = 0; q < world.playerCount; q++) {
      if (world.hp[q] <= 0) continue;
      const dx = world.px[i] - world.px[q];
      const dy = world.py[i] - world.py[q];
      const d = dx * dx + dy * dy;
      if (d < d2) d2 = d;
    }
    if (d2 === Infinity) d2 = (world.px[i] - px) ** 2 + (world.py[i] - py) ** 2;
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
