// Attack tokens — the anti-mush system.
//
// Two weighted capacity pools (⚑ Beyond the Kung-Fu Circle) on top of God of War's
// aggression tokens. Uncapped aggression is the #1 cause of horde combat feeling
// like mush: unavoidable chip damage, unreadable threat, combat that plays itself.
//
//   GRID   16 — who may occupy attack position
//   ATTACK 10 — who may be swinging right now
//
// A crowd hollow weighs [2,2], so 8 may crowd you and 5 may swing. That is the
// number the M1 acceptance test checks: 500 on screen, 4-5 actually attacking.
//
// Difficulty changes ONLY the two capacities. Creature weights never change —
// one knob, global effect.
//
// The used totals are RECOMPUTED from the per-agent arrays every tick rather than
// maintained as counters. A counter that leaks by one on some rare death path
// makes the horde go permanently passive, and it is almost impossible to spot by
// eye. 2048 additions a tick is not worth that risk.

import { TOKENS, TYPE, ST, SIM, ARCH, ARCH_GRIDW, ARCH_ATKW, msToTicks } from './tuning.js';
import { atan2Brad, bradDelta } from './lut.js';
import { targetOf } from './step.js';

const K = 64;                                    // candidates considered per rescore
const RESCORE_TICKS = Math.round(SIM.TICK_HZ / TOKENS.RESCORE_HZ);

export function setDifficulty(world, name) {
  const cap = TOKENS.CAPACITY[name] || TOKENS.CAPACITY.normal;
  world.gridCap = cap[0];
  world.atkCap = cap[1];
}

export function releaseTokens(world, id) {
  world.gridTok[id] = 0;
  world.atkTok[id] = 0;
  world.tokHold[id] = 0;
}

export function tokenUpdate(world, playerId) {
  const hi = world.hi;
  const alive = world.alive;
  const type = world.type;
  const state = world.state;

  // 1. tick the power-play holds, then recompute the pools from ground truth.
  //    Pins ride the same loop: pPins is COUNTED from ST.CLING every tick, never
  //    maintained by increments — the same reasoning as the token pools. A pin
  //    counter that leaks by one leaves the hero permanently slowed, and nothing
  //    on screen would ever say why.
  // CO-OP: recount every hero's pools and pins from ground truth — same
  // reasoning as the solo version. A counter that leaks by one on ONE seat makes
  // that seat's horde go permanently passive, and nothing on screen says why.
  const np = world.playerCount;
  world.gridUsedP.fill(0);
  world.atkUsedP.fill(0);
  for (let q = 0; q < np; q++) world.pPins[q] = 0;
  for (let i = 0; i < hi; i++) {
    if (!alive[i] || type[i] !== TYPE.HOLLOW) continue;
    const t = targetOf(world, i);
    if (state[i] === ST.CLING) world.pPins[t]++;
    if (world.tokHold[i] > 0) {
      world.tokHold[i]--;
      if (world.tokHold[i] === 0) { world.gridTok[i] = 0; world.atkTok[i] = 0; }
    }
    world.gridUsedP[t] += world.gridTok[i];
    world.atkUsedP[t] += world.atkTok[i];
  }
  for (let q = 0; q < np; q++) if (world.pPins[q] === 0) world.pShake[q] = 0;

  for (let q = 0; q < world.playerCount; q++) {
    if (world.globalAtkCdP[q] > 0) world.globalAtkCdP[q]--;
    const base = q * 32;
    for (let a = 0; a < 32; a++) if (world.archCdP[base + a] > 0) world.archCdP[base + a]--;
  }

  // 2. revoke from anyone who wandered out of the approach ring or can no longer
  //    use the slot. Holding a grid slot from four body widths away is how a
  //    horde ends up with a static, silent front rank.
  const loiter = TOKENS.RING.loiter * SIM.BW;
  const loiter2 = loiter * loiter;
  for (let i = 0; i < hi; i++) {
    if (!alive[i] || type[i] !== TYPE.HOLLOW) continue;
    if (!world.gridTok[i] && !world.atkTok[i]) continue;
    if (world.tokHold[i] > 0) continue;
    const own = targetOf(world, i);
    const dx = world.px[i] - world.px[own];
    const dy = world.py[i] - world.py[own];
    const st = state[i];
    const gone = (dx * dx + dy * dy) > loiter2 ||
      st === ST.GRABBED || st === ST.THROWN || st === ST.TUMBLE || st === ST.DEAD;
    if (gone) {
      const t = targetOf(world, i);
      world.gridUsedP[t] -= world.gridTok[i];
      world.atkUsedP[t] -= world.atkTok[i];
      releaseTokens(world, i);
    }
  }

  // the HUD reads these two; the pools that MATTER are the per-hero arrays
  world.gridUsed = world.gridUsedP[playerId];
  world.atkUsed = world.atkUsedP[playerId];

  // 3. rescore twice a second (⚑ RESCORE_HZ 2)
  world.rescoreT--;
  if (world.rescoreT > 0) return;
  world.rescoreT = RESCORE_TICKS;

  // CO-OP: score a ring for EVERY hero, in id order.
  for (let q = 0; q < np; q++) {
    if (world.hp[q] <= 0) continue;
    rescoreFor(world, q);
  }
}

function rescoreFor(world, playerId) {
  const hi = world.hi;
  const alive = world.alive;
  const type = world.type;
  const state = world.state;
  const px = world.px[playerId];
  const py = world.py[playerId];

  // the cheapest candidate weighs 2; if even that can't fit, skip the scan
  if (world.gridUsedP[playerId] + 2 > world.gridCap) return;

  const face = world.facing[playerId];
  const approach = TOKENS.RING.approach * SIM.BW;
  const approach2 = approach * approach;
  const ids = world.candId;
  const scores = world.candScore;
  let n = 0;

  for (let i = 0; i < hi; i++) {
    if (!alive[i] || type[i] !== TYPE.HOLLOW) continue;
    if (world.gridTok[i] || world.atkTok[i]) continue;
    const st = state[i];
    // availability: an enemy in a hit reaction is not a candidate — and the
    // chorus-caller never wants a slot (it kites; it does not close), and an
    // attached clinger already IS its attack.
    if (st === ST.HITSTUN || st === ST.GRABBED || st === ST.THROWN || st === ST.TUMBLE ||
        st === ST.CLING || world.arch[i] === ARCH.CHORUS) continue;
    if (targetOf(world, i) !== playerId) continue;   // CO-OP: this hero's ring only
    if (world.hitstun[i] > 0 || world.cd[i] > 0 || world.bound[i] > 0) continue;
    const dx = world.px[i] - px;
    const dy = world.py[i] - py;
    const d2 = dx * dx + dy * dy;
    if (d2 > approach2) continue;

    // distance falloff + Action Rank. The sim has no camera, so "on screen" is
    // approximated by angle from the player's facing — which is what the camera
    // is pointed at anyway, and keeps attackers where the player is looking.
    const d = Math.sqrt(d2);
    const ang = atan2Brad(dy, dx);
    const off = bradDelta(ang, face);
    const frontness = 1 - (off < 0 ? -off : off) / 32768;      // 1 = dead ahead
    const score = 100 - d * 9 + frontness * 26;

    // insertion into a fixed-size top-K — no sort, no allocation
    if (n < K) {
      let p = n++;
      while (p > 0 && scores[p - 1] < score) { scores[p] = scores[p - 1]; ids[p] = ids[p - 1]; p--; }
      scores[p] = score; ids[p] = i;
    } else if (score > scores[K - 1]) {
      let p = K - 1;
      while (p > 0 && scores[p - 1] < score) { scores[p] = scores[p - 1]; ids[p] = ids[p - 1]; p--; }
      scores[p] = score; ids[p] = i;
    }
  }

  for (let k = 0; k < n; k++) {
    const id = ids[k];
    // ⚑ per-archetype weights (Kung-Fu Circle): a bloater weighs 3 where a hollow
    // weighs 2, so the same grid budget admits fewer of the heavy things — the
    // pressure composition changes without a single behaviour flag.
    const wGrid = ARCH_GRIDW[world.arch[id]];
    if (world.gridUsedP[playerId] + wGrid > world.gridCap) continue;
    world.gridTok[id] = wGrid;
    world.gridUsedP[playerId] += wGrid;
    world.state[id] = ST.APPROACH;
  }
}

// A grid-token holder tries to convert its slot into a swing. Three cooldown
// tiers gate it: per-enemy 2-3s, per-archetype 600ms, and a global 220ms floor
// between ANY two enemy attack starts. That last one is what turns simultaneous
// swings into a rhythm.
// ⚠️ MEASURED, THEN CHANGED — see the handoff note. The per-archetype tier reads
// "no two of a type start THE SAME ATTACK within 600ms", i.e. it is an
// anti-synchronisation device, not a throughput cap. Scoped to the archetype
// alone it is a throughput cap, and a brutal one: in M1 there is exactly one
// archetype, so 500 hollows collectively got 1.67 attack starts per second and
// measured 1.24 concurrent attackers against a design target of 4-5. Scoping it
// to (archetype, attack variant) restores the intent — the hollow has three
// swing variants, so identical swings still can't stack up, and the 220ms global
// floor becomes the binding constraint again, which is what it is for.
export function tryLaunch(world, id, archetype, variant) {
  // ⚑ CO-OP: every clock in here belongs to the hero being attacked. See the
  // note in World — sharing them made one seat's ring silent.
  const own = targetOf(world, id);
  if (world.globalAtkCdP[own] > 0) return false;
  // ⚠️ the anti-sync slot is now keyed by the FODDER archetype, not the caller's
  // constant — five archetypes × 4 variants fits the same 32-entry table
  const slot = own * 32 + ((world.arch[id] << 2) | (variant & 3));
  if (world.archCdP[slot] > 0) return false;
  const wAtk = ARCH_ATKW[world.arch[id]];
  if (world.atkUsedP[own] + wAtk > world.atkCap) return false;
  void archetype;

  // ⚑ RELEASE_ON_LAUNCH: the grid slot frees the instant the swing starts, so the
  // front rank rotates continuously instead of standing there.
  world.gridUsedP[own] -= world.gridTok[id];
  world.gridTok[id] = 0;
  world.atkTok[id] = wAtk;
  world.atkUsedP[own] += wAtk;
  world.globalAtkCdP[own] = msToTicks(TOKENS.COOLDOWN.globalMs);
  world.archCdP[slot] = msToTicks(TOKENS.COOLDOWN.perArchetypeMs);
  return true;
}

export function endAttack(world, id, cooldownTicks) {
  world.atkUsedP[targetOf(world, id)] -= world.atkTok[id];
  world.atkTok[id] = 0;
  world.cd[id] = cooldownTicks;
}

// Grabbing releases the victim's tokens instantly — grabbing is how the player
// manually reduces incoming pressure. ⚑ GRAB_RELEASES_TOKEN.
export function stealTokens(world, id) {
  const own = targetOf(world, id);
  world.gridUsedP[own] -= world.gridTok[id];
  world.atkUsedP[own] -= world.atkTok[id];
  releaseTokens(world, id);
}

// Diagnostic: how many enemies are mid-swing right now. The M1 acceptance number.
export function swingingCount(world) {
  let n = 0;
  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i]) continue;
    if (world.atkTok[i] > 0) n++;
  }
  return n;
}
