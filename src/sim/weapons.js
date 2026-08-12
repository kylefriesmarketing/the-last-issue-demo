// WEAPONS — what the left mouse button actually does.
//
// ⚠️ THIS EXISTS BECAUSE THE GAME FAILED A PLAYTEST. Kyle, playing M4: "there
// needs to be more variety in the normal left mouse button attacks — some heroes
// should be melee, some elemental, some guns, some explosive." He was right and
// it was measurable: five of the six chassis ran `basic: BASIC.COMBO`, which is
// the same cone-shaped melee swing with different numbers in it. Only BEAM was
// actually a different verb. Six heroes, two verbs.
//
// So the weapon is now its own axis, chosen in the creator alongside the chassis.
// The chassis owns how you MOVE and what your ability is; the weapon owns how you
// HIT. Six weapons × six chassis is thirty-six openings instead of six, and the
// combinations are legible rather than combinatorial because each side answers a
// different question.
//
// ⚠️ MELEE BALANCE — the second half of the same report: "the melee should have
// some sort of balance because it's so easy to just get surrounded." That is a
// real structural problem and NOT one you fix with damage. A gun deletes the
// thing at range; melee has to buy SPACE. So both melee weapons clear room as
// their identity: FISTS with a 200° arc and knockback on every hit (a swing
// physically opens a pocket), BLADE with a lunge that moves you THROUGH the gap
// it just cut. Guns hit harder per target and cannot do either.
//
// Everything here is sim code: no Math.random, no trig, no literals in functions.

import {
  SIM, WORLD, ST, EV, STAT, STRIKEABLE, BODY, secToTicks,
} from './tuning.js';
import { atan2Brad, sin, cos, bradDelta, degToBrad } from './lut.js';
import { stat } from './stats.js';
import { damage, hitStop, shockwave } from './combat.js';
import { lightFire } from './signatures.js';
import { wakeAround } from './run.js';

export const WK = { MELEE: 0, HITSCAN: 1, SPREAD: 2, CONE: 3, LOB: 4, BEAM: 5 };

// ⚑ Six weapons, and the design rule is that each one answers "I am surrounded"
// differently. That is the question the game actually asks every ten seconds.
export const WEAPONS = [
  {
    key: 'fists', name: 'FISTS', family: 'MELEE',
    blurb: 'A 200° swing that throws everything it touches. You make the room.',
    answer: 'Surrounded? Good. Clear a pocket and step into it.',
    kind: WK.MELEE,
    arc: 200, reach: 2.0, kb: 'finisher', hitstop: 'medium',
    combo: [
      { dmg: 13, windupF60: 4, activeF60: 3, recoverF60: 8, arcMul: 1.0, reachMul: 1.0 },
      { dmg: 13, windupF60: 4, activeF60: 3, recoverF60: 8, arcMul: 1.0, reachMul: 1.05 },
      { dmg: 24, windupF60: 7, activeF60: 5, recoverF60: 15, arcMul: 1.15, reachMul: 1.2 },
    ],
  },
  {
    key: 'blade', name: 'THE BLADE', family: 'MELEE',
    blurb: 'A narrow cut that carries you through the gap. Fast, and it never stops moving.',
    answer: 'Surrounded? Cut a line and be somewhere else.',
    // ⚠️ MEASURED, AND THE GAP IS REAL: against 260 hollows the blade clears
    // 55-60 in twenty seconds where FISTS clears 326, while taking barely half
    // the damage. Widening the arc barely helps (85°→180° only reached 113), and
    // the reason is not area — it is RATE. The blade swings roughly twice as
    // often as fists, so it empties the pocket around itself and then cuts air
    // while the crowd walks back in. It is a genuinely different weapon: it wins
    // by not being hit, not by body count.
    //
    // ⚠️ It is also the weapon that most needs M5. Precision has nothing to be
    // precise about until elites exist. Re-measure this row the day a hollow
    // with real health ships, and expect it to look completely different.
    kind: WK.MELEE,
    arc: 130, reach: 2.7, kb: 'jab', hitstop: 'lightJab', lunge: 1.1,
    combo: [
      { dmg: 18, windupF60: 3, activeF60: 3, recoverF60: 5, arcMul: 1.0, reachMul: 1.0 },
      { dmg: 18, windupF60: 3, activeF60: 3, recoverF60: 5, arcMul: 1.0, reachMul: 1.1 },
      { dmg: 34, windupF60: 5, activeF60: 4, recoverF60: 11, arcMul: 1.3, reachMul: 1.35 },
    ],
  },
  {
    key: 'sidearm', name: 'SIDEARM', family: 'GUNS',
    blurb: 'One round, a long way, right now. It will not push anybody off you.',
    answer: 'Surrounded? You should not have let it happen.',
    kind: WK.HITSCAN,
    range: 16, dmg: 20, pierce: 1, fireF60: 9, kb: 'jab', hitstop: 'lightJab', noise: 16,
  },
  {
    key: 'scatter', name: 'SCATTERGUN', family: 'GUNS',
    blurb: 'Nine pellets in a short cone. Everything in front of you goes backwards.',
    answer: 'Surrounded? Point at the thickest part and pull.',
    kind: WK.SPREAD,
    range: 6.5, dmg: 7, pellets: 9, spreadDeg: 46, fireF60: 26,
    kb: 'heavy', hitstop: 'medium', noise: 20,
  },
  {
    key: 'torch', name: 'THE TORCH', family: 'ELEMENTAL',
    blurb: 'A short cone of fire that stays on the ground and keeps burning.',
    answer: 'Surrounded? Burn the floor and stop them arriving.',
    kind: WK.CONE,
    range: 5.2, arc: 62, dmg: 5, tickEvery: 3, fireEvery: 10, kb: 'jab', hitstop: 'crowdChip',
    fire: { r: 1.5, dps: 26, ttl: 2.4 },
  },
  {
    key: 'lobber', name: 'THE LOBBER', family: 'EXPLOSIVE',
    blurb: 'A shell, an arc, and a hole where the crowd was. Mind your feet.',
    answer: 'Surrounded? Throw it long and walk into the gap.',
    kind: WK.LOB,
    range: 13, speed: 15, dmg: 34, radius: 3.4, fireF60: 40,
    kb: 'launcher', hitstop: 'heavy', selfHurt: 0.35, noise: 26,
  },
  {
    key: 'lance', name: 'THE LANCE', family: 'ELEMENTAL',
    blurb: 'A held beam, nine body-widths long. You cannot move while it burns.',
    answer: 'Surrounded? You are not going to like the answer.',
    kind: WK.BEAM,
    // ⚠️ This WAS the BEAM chassis's hardcoded `basic: BASIC.BEAM`. Making the
    // weapon its own axis turned the chassis's one unique verb into something any
    // hero can pick, which is the whole point — but it also means BEAM the chassis
    // is now defined by HOVER, low health and the floating stance, not by the
    // beam. §3.3's "cuts a permanent lane, a positioning game" is this row now.
    range: 9, arc: 12, dps: 62, tickEvery: 2, windupF60: 6, kb: 'jab', hitstop: 'crowdChip',
  },
];

export const WEAPON_KEYS = [];
for (let i = 0; i < WEAPONS.length; i++) WEAPON_KEYS.push(WEAPONS[i].key);

export function weaponOf(world, p) {
  return WEAPONS[world.pWeapon[p]] || WEAPONS[0];
}

// ---------------------------------------------------------------- shells

// In-flight explosive rounds. A fixed pool, because a Float32Array of eight is
// free and an array of objects is a per-shot allocation in the tick path.
export const MAX_SHELLS = 8;

export function shellsInit(world) {
  world.shX = new Float32Array(MAX_SHELLS);
  world.shY = new Float32Array(MAX_SHELLS);
  world.shVX = new Float32Array(MAX_SHELLS);
  world.shVY = new Float32Array(MAX_SHELLS);
  world.shT = new Float32Array(MAX_SHELLS);      // seconds of flight left
  world.shOwner = new Int8Array(MAX_SHELLS);
  world.shLive = new Uint8Array(MAX_SHELLS);
}

function launchShell(world, p, x, y, dirBrad, W) {
  let slot = -1;
  for (let i = 0; i < MAX_SHELLS; i++) if (!world.shLive[i]) { slot = i; break; }
  if (slot < 0) return;
  world.shLive[slot] = 1;
  world.shOwner[slot] = p;
  world.shX[slot] = x;
  world.shY[slot] = y;
  world.shVX[slot] = cos(dirBrad) * W.speed;
  world.shVY[slot] = sin(dirBrad) * W.speed;
  world.shT[slot] = W.range / W.speed;
  world.emit(EV.SHELL, x, y, dirBrad, slot, p);
}

// Called once per tick from step(). Shells fly, then detonate on time-out, on a
// wall, or on the first body they reach.
export function shellsUpdate(world) {
  const dt = 1 / SIM.TICK_HZ;
  for (let i = 0; i < MAX_SHELLS; i++) {
    if (!world.shLive[i]) continue;
    const p = world.shOwner[i];
    const W = WEAPONS[world.pWeapon[p]];
    const nx = world.shX[i] + world.shVX[i] * dt;
    const ny = world.shY[i] + world.shVY[i] * dt;
    world.shT[i] -= dt;

    let boom = world.shT[i] <= 0 || world.solidAt(nx, ny);
    if (!boom && nearestBodyWithin(world, nx, ny, WORLD.AGENT_R + 0.35) >= 0) boom = true;

    world.shX[i] = nx;
    world.shY[i] = ny;
    if (!boom) continue;

    world.shLive[i] = 0;
    detonate(world, p, nx, ny, W);
  }
}

function detonate(world, p, x, y, W) {
  const dmg = Math.round(W.dmg * stat(world, p, STAT.DAMAGE_MUL));
  const r = W.radius * stat(world, p, STAT.REACH_MUL);
  shockwave(world, x, y, r, dmg, p);
  world.emit(EV.BLAST, x, y, 0, r, p);
  hitStop(world, W.hitstop, -1, -1, 1);
  wakeAround(world, x, y, W.noise);

  // ⚠️ "Mind your feet" is a real rule, not flavour. Without self-damage the
  // LOBBER is strictly the best weapon in the game: an AoE nuke with no downside
  // that also answers being surrounded. The cost is that panic-firing into your
  // own boots hurts.
  const dx = world.px[p] - x;
  const dy = world.py[p] - y;
  if (dx * dx + dy * dy < r * r && world.pIframe[p] === 0) {
    const self = Math.max(1, Math.round(dmg * W.selfHurt));
    damage(world, p, self, x, y, 'jab', 'playerHit', false);
    world.pDamageTaken[p] += self;
  }
}

function nearestBodyWithin(world, x, y, r) {
  const r2 = r * r;
  const N = world.hashW;
  let cx = (x / WORLD.HASH_CELL) | 0;
  let cy = (y / WORLD.HASH_CELL) | 0;
  if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
  if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
  for (let oy = -1; oy <= 1; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -1; ox <= 1; ox++) {
      const axc = cx + ox;
      if (axc < 0 || axc >= N) continue;
      const nc = ay * N + axc;
      for (let k = world.cellStart[nc]; k < world.cellStart[nc + 1]; k++) {
        const j = world.cellItems[k];
        if (!world.alive[j] || !BODY[world.type[j]]) continue;
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        if (dx * dx + dy * dy <= r2) return j;
      }
    }
  }
  return -1;
}

// One cone, one damage number, every body inside it. Shared by the torch and the
// lance so there is exactly one place that decides what "in front of me" means.
function coneDamage(world, p, id, rangeBw, arcDeg, dmg, kb, hitstopKey) {
  const range = rangeBw * stat(world, p, STAT.REACH_MUL);
  const half = degToBrad(arcDeg * stat(world, p, STAT.ARC_MUL) * 0.5);
  const face = world.facing[id];
  const x = world.px[id];
  const y = world.py[id];
  const r2 = range * range;
  const N = world.hashW;
  const span = Math.ceil(range / WORLD.HASH_CELL) + 1;
  let cx = (x / WORLD.HASH_CELL) | 0;
  let cy = (y / WORLD.HASH_CELL) | 0;
  if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
  if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
  for (let oy = -span; oy <= span; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -span; ox <= span; ox++) {
      const axc = cx + ox;
      if (axc < 0 || axc >= N) continue;
      const nc = ay * N + axc;
      for (let k = world.cellStart[nc]; k < world.cellStart[nc + 1]; k++) {
        const j = world.cellItems[k];
        // ⚠️ CAPTURE THE TYPE BEFORE DEALING DAMAGE. A kill recycles the entity
        // id immediately, so `world.type[j]` reads TYPE.NONE on the way back out
        // and BODY[NONE] is 0 — the lance dealt 1,904 damage and reported ZERO
        // kills. Reads nothing like a bug in the kill counter; reads like the
        // weapon not working.
        const ty = world.type[j];
        if (j === id || !world.alive[j] || !STRIKEABLE[ty]) continue;
        if (world.state[j] === ST.GRABBED) continue;
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        if (dx * dx + dy * dy > r2) continue;
        const off = bradDelta(atan2Brad(dy, dx), face);
        if ((off < 0 ? -off : off) > half) continue;
        const dead = damage(world, j, dmg, x, y, kb, hitstopKey, false, p);
        world.pDamageDealt[p] += dmg;
        if (dead && BODY[ty]) world.pKills[p]++;
      }
    }
  }
}

// ---------------------------------------------------------------- firing

// The non-melee weapons. Returns the recovery in ticks; hero.js owns the state
// machine, this owns what the shot DOES.
export function fireWeapon(world, p, id, W) {
  const face = world.facing[id];
  const x = world.px[id];
  const y = world.py[id];
  const dmgMul = stat(world, p, STAT.DAMAGE_MUL);

  if (W.kind === WK.HITSCAN) {
    const range = W.range * stat(world, p, STAT.REACH_MUL);
    world.emit(EV.SHOT, x, y, face, range, id);
    let left = W.pierce;
    let travelled = range;
    for (let step = 0; step < 64 && left > 0; step++) {
      const t = (step + 1) * 0.5;
      if (t > range) break;
      const hx = x + cos(face) * t;
      const hy = y + sin(face) * t;
      if (world.solidAt(hx, hy)) { travelled = t; break; }
      const j = nearestBodyWithin(world, hx, hy, 0.55);
      if (j < 0) continue;
      const d = Math.round(W.dmg * dmgMul);
      const dead = damage(world, j, d, x, y, W.kb, W.hitstop, false, p);
      world.pDamageDealt[p] += d;
      if (dead) world.pKills[p]++;
      left--;
      travelled = t;
    }
    world.emit(EV.TRACER, x, y, face, travelled, id);
    wakeAround(world, x, y, W.noise);
    return;
  }

  if (W.kind === WK.SPREAD) {
    // Nine pellets across a cone. Every pellet is its own short hitscan, so the
    // damage falls off naturally with distance as the cone spreads past bodies.
    const range = W.range * stat(world, p, STAT.REACH_MUL);
    const halfSpread = degToBrad(W.spreadDeg * 0.5);
    world.emit(EV.SHOT, x, y, face, range, id);
    for (let n = 0; n < W.pellets; n++) {
      // deterministic fan, not a random spray — the pattern is readable and the
      // sim never touches rng for a thing the player is aiming
      const f = W.pellets === 1 ? 0 : (n / (W.pellets - 1)) * 2 - 1;
      const a = (face + f * halfSpread) & 65535;
      for (let step = 0; step < 24; step++) {
        const t = (step + 1) * 0.4;
        if (t > range) break;
        const hx = x + cos(a) * t;
        const hy = y + sin(a) * t;
        if (world.solidAt(hx, hy)) break;
        const j = nearestBodyWithin(world, hx, hy, 0.5);
        if (j < 0) continue;
        const d = Math.round(W.dmg * dmgMul);
        const dead = damage(world, j, d, x, y, W.kb, W.hitstop, false, p);
        world.pDamageDealt[p] += d;
        if (dead) world.pKills[p]++;
        break;                                    // a pellet stops in the first body
      }
      world.emit(EV.TRACER, x, y, a, range, id);
    }
    wakeAround(world, x, y, W.noise);
    return;
  }

  if (W.kind === WK.LOB) {
    launchShell(world, p, x, y, face, W);
    return;
  }
}

// ⚑ THE TORCH is held, like BEAM, but short and wide and it leaves the floor
// burning. Called every tick the button is down.
// The LANCE: a tight cone out to nine body-widths, damaging every other tick it
// is held. Same held-fire shape as the torch, different numbers and no fire.
export function beamTick(world, p, id, W) {
  world.pBeamT[p]++;
  if ((world.pBeamT[p] % W.tickEvery) !== 0) return;
  const dmg = Math.max(1, Math.round(
    W.dps * (W.tickEvery / SIM.TICK_HZ) * stat(world, p, STAT.DAMAGE_MUL)));
  coneDamage(world, p, id, W.range, W.arc, dmg, W.kb, W.hitstop);
}

export function coneTick(world, p, id, W) {
  const range = W.range * stat(world, p, STAT.REACH_MUL);
  const face = world.facing[id];
  const x = world.px[id];
  const y = world.py[id];

  world.pBeamT[p]++;
  if ((world.pBeamT[p] % W.tickEvery) === 0) {
    const dmg = Math.max(1, Math.round(W.dmg * stat(world, p, STAT.DAMAGE_MUL)));
    coneDamage(world, p, id, W.range, W.arc, dmg, W.kb, W.hitstop);
  }

  // and the floor keeps burning after you stop
  if ((world.pBeamT[p] % W.fireEvery) === 0) {
    const t = range * 0.62;
    lightFire(world, x + cos(face) * t, y + sin(face) * t, W.fire.r, W.fire.dps,
      secToTicks(W.fire.ttl), p);
  }
  world.emit(EV.FLAME, x, y, face, range, id);
}
