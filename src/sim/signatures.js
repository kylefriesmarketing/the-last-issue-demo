// SIGNATURES — the one big button.
//
// ⚑ §3.5: one button, long cooldown, screen-changing. Six at first playable.
//
// The bar every one of these has to clear is §3.1's LEGIBILITY RULE: "if a
// creator choice does not visibly change the screen when 400 enemies are on it,
// it is not a creator choice." So none of these is a damage number with a
// different colour. Each one makes a SHAPE:
//
//   ARC      a branching tree of death through the crowd
//   CRYO     a pause, then a spray of shrapnel
//   GRAVITY  the horde becomes a single ball, then isn't
//   PYRE     a wildfire you steer, that spreads on every kill
//   SONIC    a wedge, cleared
//   BRAMBLE  the geometry of the fight, frozen in place
//
// Signatures are also what mutations mostly act on, which is the whole reason
// Brick/Bramble and Brick/Gravity play nothing alike.

import {
  SIGNATURE, SIGNATURE_ORDER, HZ, ST, EV, STAT, SIM, WORLD, CORRUPTION, secToTicks,
  BODY,
} from './tuning.js';
import { atan2Brad, sin, cos, bradDelta, degToBrad } from './lut.js';
import { damage, applyKnockback, hitStop } from './combat.js';
import { stat } from './stats.js';
import { wakeAround } from './run.js';
import { addCorruption } from './mutations.js';

export function sigDef(world, p) {
  return SIGNATURE[SIGNATURE_ORDER[world.pSig[p]]];
}

export function sigReady(world, p) {
  return world.pSigCd[p] === 0;
}

export function sigCooldownTicks(world, p) {
  return Math.max(1, secToTicks(sigDef(world, p).cd * stat(world, p, STAT.ABILITY_CD_MUL)));
}

// Fire the signature at the point the player is aiming at.
export function castSignature(world, p) {
  if (world.pSigCd[p] > 0) return false;
  const key = SIGNATURE_ORDER[world.pSig[p]];
  const def = SIGNATURE[key];
  const f = world.facing[p];
  const px = world.px[p];
  const py = world.py[p];
  const mul = stat(world, p, STAT.ABILITY_DAMAGE_MUL);

  world.pSigCd[p] = sigCooldownTicks(world, p);
  world.emit(EV.SIGNATURE, px, py, f, world.pSig[p], p);
  // every signature is loud enough to be heard across a district
  wakeAround(world, px, py, 18);

  switch (key) {
    case 'arc':     castArc(world, p, px, py, f, def, mul); break;
    case 'cryo':    castCryo(world, p, px, py, def, mul); break;
    case 'gravity': castGravity(world, p, px, py, f, def); break;
    case 'pyre':    castPyre(world, p, px, py, f, def, mul); break;
    case 'sonic':   castSonic(world, p, px, py, f, def, mul); break;
    case 'bramble': castBramble(world, p, px, py, def, mul); break;
    default: break;
  }
  return true;
}

// ---------------------------------------------------------------- ARC
// Chain lightning. Each jump picks the nearest un-struck hollow, so the bolt
// walks the densest part of the crowd on its own — the branching tree is an
// emergent property of where the bodies are, not an authored effect.
function castArc(world, p, px, py, f, def, mul) {
  let x = px;
  let y = py;
  const jumps = def.jumps + Math.round(stat(world, p, STAT.THROW_VICTIMS_ADD));
  const dmg = Math.round(def.damage * mul);
  for (let j = 0; j < jumps; j++) {
    const t = nearestUnstruck(world, x, y, def.range * SIM.BW);
    if (t < 0) break;
    world.emit(EV.CHAIN, world.px[t], world.py[t], atan2Brad(world.py[t] - y, world.px[t] - x), j, t);
    const dead = damage(world, t, dmg, x, y, 'heavy', j === 0 ? 'heavy' : 'medium', false, p);
    if (dead) world.pKills[p]++;
    x = world.px[t];
    y = world.py[t];
    world.arcMark[t] = world.tick;
  }
}

function nearestUnstruck(world, x, y, range) {
  const r2 = range * range;
  const N = world.hashW;
  let cx = (x / WORLD.HASH_CELL) | 0;
  let cy = (y / WORLD.HASH_CELL) | 0;
  if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
  if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
  const span = Math.ceil(range / WORLD.HASH_CELL) + 1;
  let best = -1;
  let bestD = r2;
  for (let oy = -span; oy <= span; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -span; ox <= span; ox++) {
      const axc = cx + ox;
      if (axc < 0 || axc >= N) continue;
      const nc = ay * N + axc;
      for (let k = world.cellStart[nc]; k < world.cellStart[nc + 1]; k++) {
        const j = world.cellItems[k];
        if (!world.alive[j] || !BODY[world.type[j]]) continue;
        if (world.arcMark[j] === world.tick) continue;      // already on this tree
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = j; }
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------- CRYO
// Freeze, then shatter. A frozen hollow cannot move and cannot swing; killing one
// sprays its neighbours. The pause is the point — the crowd stops, and you get a
// second to look at it.
function castCryo(world, p, px, py, def, mul) {
  const r = def.radius * SIM.BW;
  const ticks = secToTicks(def.freeze);
  forEachHollowInRadius(world, px, py, r, (j) => {
    world.bound[j] = ticks > 255 ? 255 : ticks;
    world.boundKind[j] = 1;
    world.vx[j] = 0;
    world.vy[j] = 0;
    world.kbx[j] = 0;
    world.kby[j] = 0;
    const dead = damage(world, j, Math.round(def.damage * mul), px, py, 'jab', 'crowdChip', false, p);
    if (dead) world.pKills[p]++;
  });
  world.emit(EV.FREEZE, px, py, 0, r, p);
}

// A frozen body that dies breaks apart and cuts everything around it. Called from
// the kill path in combat.js.
let shatterDepth = 0;
const SHATTER_MAX_DEPTH = 2;

export function shatter(world, id, byPlayer) {
  if (shatterDepth >= SHATTER_MAX_DEPTH) return;
  shatterDepth++;
  try { shatterInner(world, id, byPlayer); } finally { shatterDepth--; }
}

function shatterInner(world, id, byPlayer) {
  const def = SIGNATURE.cryo;
  const r = 2.4 * SIM.BW;
  const x = world.px[id];
  const y = world.py[id];
  world.emit(EV.SHATTER, x, y, world.facing[id], r, id);
  const mul = byPlayer >= 0 ? stat(world, byPlayer, STAT.ABILITY_DAMAGE_MUL) : 1;
  forEachHollowInRadius(world, x, y, r, (j) => {
    if (j === id) return;
    const dead = damage(world, j, Math.round(def.shatter * mul), x, y, 'heavy', 'medium', false, byPlayer);
    if (dead && byPlayer >= 0) world.pKills[byPlayer]++;
  });
}

// ---------------------------------------------------------------- GRAVITY
// A well that drags everything in, holds it, and lets go. The single most
// legible thing in the game at 400 enemies: the crowd stops being a crowd and
// becomes one object.
function castGravity(world, p, px, py, f, def) {
  const reach = 4.5;
  const x = px + cos(f) * reach;
  const y = py + sin(f) * reach;
  const h = allocHazard(world);
  if (h < 0) return;
  world.hzKind[h] = HZ.WELL;
  world.hzX[h] = x;
  world.hzY[h] = y;
  world.hzR[h] = def.radius * SIM.BW;
  world.hzTtl[h] = secToTicks(def.hold);
  world.hzDps[h] = def.pull;
  world.hzOwner[h] = p;
  world.hzAge[h] = 0;
  world.emit(EV.WELL, x, y, f, world.hzR[h], p);
}

// ---------------------------------------------------------------- PYRE
// Ground fire that spreads on every kill. Steerable because it follows the
// bodies, and the bodies follow you.
function castPyre(world, p, px, py, f, def, mul) {
  const x = px + cos(f) * 3.2;
  const y = py + sin(f) * 3.2;
  lightFire(world, x, y, def.radius * SIM.BW, def.dps * mul, secToTicks(def.life), p);
}

// ⚑ BLOATER cloud (§6.1). Two effects, one per side of the fight:
//   · players inside gain corruption at BLOATER_CLOUD_PER_SEC — the risk economy
//     leaking into positioning, which is the whole point of the archetype
//   · hollows inside take LIGHT damage. ⚠️ That half is a DEVIATION: the bible
//     only specifies the corruption. But it also calls the cloud "area denial
//     you can weaponize", and corruption-only denies area to exactly one actor —
//     you. A thrown bloater bursting where it lands (see killAgent) plus a cloud
//     that chews the crowd is what makes the sentence true.
export function lightCloud(world, x, y, r, ttl) {
  const h = allocHazard(world);
  if (h < 0) return -1;
  world.hzKind[h] = HZ.CLOUD;
  world.hzX[h] = x;
  world.hzY[h] = y;
  world.hzR[h] = r;
  world.hzTtl[h] = ttl;
  world.hzDps[h] = CLOUD_HOLLOW_DPS;
  world.hzOwner[h] = -1;
  world.hzAge[h] = 0;
  return h;
}

const CLOUD_HOLLOW_DPS = 6;
const CLOUD_CORR_PER_TICK6 = CORRUPTION.BLOATER_CLOUD_PER_SEC * (6 / SIM.TICK_HZ);

export function lightFire(world, x, y, r, dps, ttl, owner) {
  const h = allocHazard(world);
  if (h < 0) return -1;
  world.hzKind[h] = HZ.FIRE;
  world.hzX[h] = x;
  world.hzY[h] = y;
  world.hzR[h] = r;
  world.hzTtl[h] = ttl;
  world.hzDps[h] = dps;
  world.hzOwner[h] = owner;
  world.hzAge[h] = 0;
  world.emit(EV.FIRE, x, y, 0, r, owner);
  return h;
}

// ---------------------------------------------------------------- SONIC
// A cone of knockback and stagger. Clears a wedge; the shape is the escape route.
function castSonic(world, p, px, py, f, def, mul) {
  const r = def.radius * SIM.BW;
  const half = degToBrad(def.coneDeg * 0.5);
  const stun = secToTicks(def.stun);
  forEachHollowInRadius(world, px, py, r, (j) => {
    const ang = atan2Brad(world.py[j] - py, world.px[j] - px);
    const off = bradDelta(ang, f);
    if ((off < 0 ? -off : off) > half) return;
    let nx = world.px[j] - px;
    let ny = world.py[j] - py;
    const l = Math.sqrt(nx * nx + ny * ny) || 1;
    nx /= l; ny /= l;
    const dead = damage(world, j, Math.round(def.damage * mul), px, py, 'jab', 'crowdChip', false, p);
    if (dead) { world.pKills[p]++; return; }
    applyKnockback(world, j, 'heavy', nx, ny, def.knock * 0.25 * stat(world, p, STAT.KNOCKBACK_MUL));
    if (world.hitstun[j] < stun) world.hitstun[j] = stun > 255 ? 255 : stun;
  });
  hitStop(world, 'heavy', p, -1, 1);
}

// ---------------------------------------------------------------- BRAMBLE
// Roots. Everything in radius stops where it stands for three seconds — the
// fight's geometry freezes and you get to choose where to be when it thaws.
function castBramble(world, p, px, py, def, mul) {
  const r = def.radius * SIM.BW;
  const ticks = secToTicks(def.root);
  forEachHollowInRadius(world, px, py, r, (j) => {
    world.bound[j] = ticks > 255 ? 255 : ticks;
    world.boundKind[j] = 2;
    world.vx[j] = 0;
    world.vy[j] = 0;
    const dead = damage(world, j, Math.round(def.damage * mul), px, py, 'jab', 'crowdChip', false, p);
    if (dead) world.pKills[p]++;
  });
  world.emit(EV.ROOT, px, py, 0, r, p);
}

// ---------------------------------------------------------------- hazards

// The fire only jumps to ground that is not already burning. Without this the
// pool saturates instantly and the wildfire is a flash rather than a front.
export const MAX_FIRES = 10;

function fireCount(world) {
  let n = 0;
  for (let i = 0; i < world.hzKind.length; i++) if (world.hzKind[i] === HZ.FIRE) n++;
  return n;
}

function fireNear(world, x, y, r) {
  const r2 = r * r;
  for (let i = 0; i < world.hzKind.length; i++) {
    if (world.hzKind[i] !== HZ.FIRE) continue;
    const dx = world.hzX[i] - x;
    const dy = world.hzY[i] - y;
    if (dx * dx + dy * dy < r2) return true;
  }
  return false;
}

function allocHazard(world) {
  for (let i = 0; i < world.hzKind.length; i++) if (world.hzKind[i] === 0) return i;
  // full: steal the oldest rather than dropping the new one, so the thing the
  // player just pressed always does something
  let oldest = 0;
  for (let i = 1; i < world.hzKind.length; i++) if (world.hzAge[i] > world.hzAge[oldest]) oldest = i;
  return oldest;
}

export function hazardUpdate(world) {
  const dt = 1 / SIM.TICK_HZ;
  for (let h = 0; h < world.hzKind.length; h++) {
    const kind = world.hzKind[h];
    if (kind === 0) continue;
    world.hzAge[h]++;
    if (world.hzTtl[h] === 0) { world.hzKind[h] = 0; continue; }
    world.hzTtl[h]--;

    const x = world.hzX[h];
    const y = world.hzY[h];
    const r = world.hzR[h];
    const owner = world.hzOwner[h];

    if (kind === HZ.FIRE) {
      // ticked at 5Hz like the aura — a persistent field is not a per-frame decision
      if ((world.tick % 6) !== (h % 6)) continue;
      const dmg = Math.max(1, Math.round(world.hzDps[h] * (6 / SIM.TICK_HZ)));
      forEachHollowInRadius(world, x, y, r, (j) => {
        const wasAlive = world.alive[j];
        const dead = damage(world, j, dmg, x, y, 'jab', 'crowdChip', false, owner);
        if (dead && wasAlive) {
          if (owner >= 0) world.pKills[owner]++;
          // ⚑ PYRE spreads on kill. Capped by the hazard pool, and each child is
          // smaller and shorter-lived than its parent or the arena catches fire
          // permanently and the mechanic stops being a decision.
          if (world.hzR[h] > 1.2 * SIM.BW && world.hzTtl[h] > 8 && fireCount(world) < MAX_FIRES) {
            // push the child out to the parent's edge, along the kill direction,
            // so the wildfire advances as a FRONT instead of piling up in place
            let ox = world.px[j] - x;
            let oy = world.py[j] - y;
            const ol = Math.sqrt(ox * ox + oy * oy);
            if (ol < 0.05) { ox = 1; oy = 0; } else { ox /= ol; oy /= ol; }
            const cr = world.hzR[h] * 0.86;
            const nx2 = x + ox * (world.hzR[h] + cr * 0.55);
            const ny2 = y + oy * (world.hzR[h] + cr * 0.55);
            if (!fireNear(world, nx2, ny2, cr * 0.8) && !world.solidAt(nx2, ny2)) {
              lightFire(world, nx2, ny2, cr, world.hzDps[h] * 0.94, (world.hzTtl[h] * 0.85) | 0, owner);
            }
          }
        }
      });
    } else if (kind === HZ.CLOUD) {
      if ((world.tick % 6) !== (h % 6)) continue;
      const dmg = Math.max(1, Math.round(world.hzDps[h] * (6 / SIM.TICK_HZ)));
      forEachHollowInRadius(world, x, y, r, (j) => {
        if (world.arch[j] === 2) return;         // bloaters are immune to their own kind
        const dead = damage(world, j, dmg, x, y, 'none', 'crowdChip', false, -1);
        void dead;                               // no owner: cloud kills pay nobody
      });
      const r2c = r * r;
      for (let p = 0; p < world.playerCount; p++) {
        if (world.hp[p] <= 0) continue;
        const dx = world.px[p] - x;
        const dy = world.py[p] - y;
        if (dx * dx + dy * dy > r2c) continue;
        addCorruption(world, p, CLOUD_CORR_PER_TICK6);
      }
    } else if (kind === HZ.WELL) {
      forEachHollowInRadius(world, x, y, r, (j) => {
        let nx = x - world.px[j];
        let ny = y - world.py[j];
        const l = Math.sqrt(nx * nx + ny * ny) || 1;
        nx /= l; ny /= l;
        // pull scales with how close the well is to releasing, so the crowd
        // accelerates into the ball rather than sliding in at a constant rate
        const grip = world.hzDps[h] * (1 + world.hzAge[h] * 0.03);
        world.px[j] += nx * grip * dt * 6;
        world.py[j] += ny * grip * dt * 6;
        world.bound[j] = 3;
        world.boundKind[j] = 2;
      });
      if (world.hzTtl[h] === 0) releaseWell(world, h);
    }
  }
}

// The well lets go: everything it gathered is flung outward, hard.
function releaseWell(world, h) {
  const def = SIGNATURE.gravity;
  const x = world.hzX[h];
  const y = world.hzY[h];
  const r = world.hzR[h];
  const owner = world.hzOwner[h];
  const mul = owner >= 0 ? stat(world, owner, STAT.ABILITY_DAMAGE_MUL) : 1;
  world.emit(EV.SHOCKWAVE, x, y, 0, r, owner);
  forEachHollowInRadius(world, x, y, r, (j) => {
    let nx = world.px[j] - x;
    let ny = world.py[j] - y;
    const l = Math.sqrt(nx * nx + ny * ny);
    if (l < 0.05) { nx = 1; ny = 0; } else { nx /= l; ny /= l; }
    world.bound[j] = 0;
    world.boundKind[j] = 0;
    const dead = damage(world, j, Math.round(def.release * mul), x, y, 'heavy', 'medium', false, owner);
    if (dead && owner >= 0) { world.pKills[owner]++; return; }
    applyKnockback(world, j, 'throw', nx, ny,
      0.5 * (owner >= 0 ? stat(world, owner, STAT.KNOCKBACK_MUL) : 1));
  });
}

// ---------------------------------------------------------------- bound state

// Frozen and rooted hollows do not move and do not swing. Ticked once per tick
// for everything, which is 2048 decrements — cheaper than branching on it in
// four different systems.
export function boundUpdate(world) {
  for (let i = 0; i < world.hi; i++) {
    if (world.bound[i] > 0) {
      world.bound[i]--;
      if (world.bound[i] === 0) world.boundKind[i] = 0;
    }
  }
}

// ---------------------------------------------------------------- shared

// Callback takes an entity id. The callback is a module-level or closure function
// passed by the caller — this runs a handful of times a second, not per agent per
// tick, so the closure is not in the allocation path that matters.
export function forEachHollowInRadius(world, x, y, r, fn) {
  const r2 = r * r;
  const N = world.hashW;
  let cx = (x / WORLD.HASH_CELL) | 0;
  let cy = (y / WORLD.HASH_CELL) | 0;
  if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
  if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
  const span = Math.ceil(r / WORLD.HASH_CELL) + 1;
  for (let oy = -span; oy <= span; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -span; ox <= span; ox++) {
      const axc = cx + ox;
      if (axc < 0 || axc >= N) continue;
      const nc = ay * N + axc;
      for (let k = world.cellStart[nc]; k < world.cellStart[nc + 1]; k++) {
        const j = world.cellItems[k];
        if (!world.alive[j] || !BODY[world.type[j]]) continue;
        if (world.state[j] === ST.GRABBED) continue;
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        if (dx * dx + dy * dy > r2) continue;
        fn(j);
      }
    }
  }
}
