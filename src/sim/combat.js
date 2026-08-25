// Damage, hit-stop, knockback, and the thrown body.
//
// Hit-stop is the ONE piece of juice that lives in the sim, because it gates
// entity updates and therefore is simulation state. It is an integer tick counter
// per entity, never a global timescale hack.
//
//   LOCAL  freezes attacker and victim only (the Smash model — uninvolved actors
//          keep moving). Crowd hits are always LOCAL.
//   GLOBAL freezes the sim. Budgeted to one per 250ms; later requests inside the
//          window silently downgrade to LOCAL. Without that budget, 200 hits/sec
//          locks the game solid.
//   RENDER is sub-tick (one 60fps frame): the sim is untouched and the renderer
//          holds its interpolation alpha instead. 30Hz can't express 33ms.

import {
  HITSTOP, KNOCKBACK, THROW, ENCOUNTER, BRICK, TOKENS, AGGRO,
  TYPE, ST, EV, STAT, FLAG, ARCH, ENEMY, ELITE, ELITE_VULN, msToTicks, f60ToTicks, secToTicks, SIM, WORLD,
  STRIKEABLE, BODY,
} from './tuning.js';
import { atan2Brad, sin, cos } from './lut.js';
import { rngNext } from './rng.js';
import { releaseTokens } from './tokens.js';
import { stat, hasFlag } from './stats.js';
import { wakeAround } from './run.js';
import { shatter, lightCloud } from './signatures.js';
import { stampEliteBarrier } from './barrierstamp.js';
import { PA } from './world.js';
import { targetOf } from './step.js';

const PA_DEAD = PA.DEAD;

const GLOBAL_GAP_TICKS = msToTicks(HITSTOP.GLOBAL_GAP_MS);         // 27 ticks
const RENDER_GAP_TICKS = msToTicks(HITSTOP.RENDER_GAP_MS);         // 8 ticks

// ---------- hit-stop ----------

export function hitStop(world, eventKey, a, b, mul) {
  const spec = HITSTOP.BY_EVENT[eventKey];
  if (!spec) return;
  let f60 = spec[0] * (mul || 1);
  if (f60 > 18) f60 = 18;                       // hard cap, Appendix A
  const scope = spec[1];

  if (scope === 'RENDER') {
    // view-only: the renderer holds interpolation for a frame or two.
    // ⚠️ RATE-LIMITED AT THE SOURCE. crowdChip is RENDER and fires once per victim
    // per damage tick — the torch requested 201 holds in 600 ticks. The renderer's
    // own cap (2 frames per 66ms) then turns a continuous request into a
    // permanent half-rate stutter, which reads as the character sticking.
    if (world.tick - world.lastRenderHoldTick < RENDER_GAP_TICKS) return;
    world.lastRenderHoldTick = world.tick;
    world.renderHold = world.renderHold > f60 ? world.renderHold : f60;
    return;
  }

  const ticks = f60ToTicks(f60);
  if (ticks <= 0) return;

  if (scope === 'GLOBAL') {
    // ⚠️ THE GAP IS MEASURED FROM THE END OF THE LAST FREEZE, not its start. The
    // old form compared against the START, so a 5-tick freeze inside an 8-tick
    // window left a 62% duty-cycle ceiling and the game hitched constantly.
    if (world.tick - world.lastGlobalFreezeTick >= GLOBAL_GAP_TICKS) {
      world.globalFreeze = ticks;
      world.lastGlobalFreezeTick = world.tick + ticks;
      return;
    }
    // inside the quiet window → downgrade, do not skip
  }

  if (a >= 0 && world.freezeTicks[a] < ticks) world.freezeTicks[a] = ticks;
  if (b >= 0 && world.freezeTicks[b] < ticks) world.freezeTicks[b] = ticks;
}

// ---------- knockback ----------

export function applyKnockback(world, id, key, nx, ny, mul) {
  // ⚑ An attached CLINGER clings THROUGH damage. If a stray chip hit shook it
  // loose, the aura alone would make the archetype toothless — the only ways off
  // are killing it, the four-press shake, or a traversal ability. The pin is the
  // point.
  if (world.state[id] === ST.CLING) {
    const k0 = KNOCKBACK[key];
    if (world.hitstun[id] < k0.hitstun) world.hitstun[id] = k0.hitstun;
    return;
  }
  const k = KNOCKBACK[key];
  const kty = world.type[id];
  const weight = (kty === TYPE.PLAYER || kty === TYPE.TURNED)
    ? KNOCKBACK.WEIGHT.elite : KNOCKBACK.WEIGHT.crowd;
  const kb = (k.base + k.growth * (world.dmgAcc[id] / 100)) * (mul === undefined ? 1 : mul);
  const speed = KNOCKBACK.speedFrom(kb, weight) * SIM.BW;   // bw/s → world units/s
  world.kbx[id] = nx * speed;
  world.kby[id] = ny * speed;
  const hs = k.hitstun;
  if (world.hitstun[id] < hs) world.hitstun[id] = hs;
  if (world.state[id] !== ST.THROWN && kty !== TYPE.TURNED) world.state[id] = ST.HITSTUN;
}

// Strike Assist: bend the launch vector back toward the screen so the best hits
// don't throw bodies out of frame. ⚑ GoW — "the larger the delta, the larger the
// correction". Screen-inward is approximated in the sim as toward the player,
// which is what the camera is following.
export function strikeAssist(world, nx, ny, fromX, fromY, toCentreX, toCentreY, k) {
  let ix = toCentreX - fromX;
  let iy = toCentreY - fromY;
  const l = Math.sqrt(ix * ix + iy * iy);
  if (l < 1e-4) { world.saX = nx; world.saY = ny; return; }
  ix /= l; iy /= l;
  // only correct the component heading away from the focus
  const away = -(nx * ix + ny * iy);
  const t = away > 0 ? k * away : 0;
  let rx = nx * (1 - t) + ix * t;
  let ry = ny * (1 - t) + iy * t;
  const rl = Math.sqrt(rx * rx + ry * ry);
  if (rl > 1e-5) { rx /= rl; ry /= rl; }
  world.saX = rx;
  world.saY = ry;
}

// ---------- damage ----------

// Returns true if the hit killed.
// `by` is the player index responsible, or -1. It carries the whole M2 stat block
// into the hit: knockback scaling, lifesteal, chain kills, and the damage-taken
// multiplier when the victim is the hero.
let chainDepth = 0;

export function damage(world, victim, amount, srcX, srcY, kbKey, hitstopKey, finishing, by) {
  if (!world.alive[victim]) return false;
  const isPlayer = world.type[victim] === TYPE.PLAYER;
  const isRelay = world.type[victim] === TYPE.RELAY;
  const isElite = world.type[victim] === TYPE.TURNED;

  // The RECOVER window IS the fight (§6.2): an elite mid-recovery takes
  // ELITE_VULN x damage, so every exploit pays in the same currency.
  if (isElite && world.state[victim] === ST.RECOVER) {
    amount = Math.round(amount * ELITE_VULN);
  }

  if (isPlayer) {
    amount = Math.round(amount * stat(world, victim, STAT.DAMAGE_TAKEN_MUL));
    if (amount < 1) amount = 1;
  }

  world.hp[victim] -= amount;
  world.dmgAcc[victim] += amount;
  world.hitT[victim] = 6;

  let nx = world.px[victim] - srcX;
  let ny = world.py[victim] - srcY;
  const l = Math.sqrt(nx * nx + ny * ny);
  if (l < 1e-4) { nx = 1; ny = 0; } else { nx /= l; ny /= l; }

  const dead = world.hp[victim] <= 0;

  if (!isPlayer && !isRelay) {
    // interrupting an attacker buys real space: it keeps its tokens for another
    // half second, blocking anyone else from starting. ⚑ the power-play rule.
    if (world.gridTok[victim] || world.atkTok[victim]) {
      world.tokHold[victim] = msToTicks(TOKENS.POWER_PLAY_HOLD_MS);
    }
    // The TURNED BRICK is immune to knockback — its whole line in the bible's
    // table. Other elites take it only while SEEK/LOITER: knockback that lands
    // mid-phase would let chip damage cancel every windup, and an elite that
    // never finishes an attack is scenery.
    const eliteNoKb = (isElite && (world.arch[victim] === ELITE.BRICK ||
      (world.state[victim] !== ST.SEEK && world.state[victim] !== ST.LOITER))) ||
      world.type[victim] === TYPE.BARRIER;
    if (!eliteNoKb &&
        world.state[victim] !== ST.THROWN && world.state[victim] !== ST.GRABBED) {
      // CO-OP: bend the launch toward whoever is actually FIGHTING this thing —
      // "screen-inward" with four cameras means "toward its own hero".
      const focus = by >= 0 && by < world.playerCount ? by : targetOf(world, victim);
      strikeAssist(world, nx, ny, world.px[victim], world.py[victim],
        world.px[focus], world.py[focus], KNOCKBACK.STRIKE_ASSIST_K);
      const kbMul = by >= 0 ? stat(world, by, STAT.KNOCKBACK_MUL) : 1;
      applyKnockback(world, victim, kbKey, world.saX, world.saY, kbMul);
    }
  }

  let mul = isPlayer ? 1 : (isElite ? HITSTOP.MUL.eliteVictim : HITSTOP.MUL.crowdVictim);
  if (finishing) mul *= HITSTOP.MUL.finishingBlow;
  hitStop(world, hitstopKey, -1, victim, mul);

  const dir = atan2Brad(ny, nx);
  if (dead) {
    if (isPlayer) {
      // ⚠️ never free the player's entity id — it is reserved, and recycling it
      // hands the hero's slot to a hollow on the next spawn.
      world.hp[victim] = 0;
      world.pAction[victim] = PA_DEAD;
      world.emit(EV.PLAYER_DEATH, world.px[victim], world.py[victim], dir, amount, victim);
      return true;
    }
    if (isRelay) {
      world.emit(EV.RELAY_DOWN, world.px[victim], world.py[victim], dir, 0, victim);
      killAgent(world, victim);
      return true;
    }
    world.emit(EV.KILL, world.px[victim], world.py[victim], dir, amount, victim);
    // ⚑ CRYO: a frozen body does not fall over, it comes apart
    if (world.boundKind[victim] === 1) {
      world.boundKind[victim] = 0;      // clear FIRST, or it can shatter twice
      world.bound[victim] = 0;
      shatter(world, victim, by);
    }
    if (by >= 0) onKill(world, by, world.px[victim], world.py[victim]);
    if (world.state[victim] === ST.THROWN) {
      // a dead body is still ammunition — let it finish its flight
      world.hp[victim] = 0;
    } else {
      killAgent(world, victim);
    }
  } else {
    if (isRelay) world.emit(EV.RELAY_HIT, world.px[victim], world.py[victim], dir, amount, victim);
    world.emit(isPlayer ? EV.PLAYER_HIT : EV.HIT, world.px[victim], world.py[victim], dir, amount, victim);
  }
  return dead;
}

// Everything a kill pays out. One place, so a new card that reacts to kills has
// one place to hook.
function onKill(world, p, x, y) {
  const heal = stat(world, p, STAT.HEAL_PER_KILL);
  if (heal > 0 && world.hp[p] > 0) {
    const max = world.pMaxHp[p];
    if (world.hp[p] < max) {
      world.hp[p] = Math.min(max, world.hp[p] + heal);
      world.emit(EV.HEAL, world.px[p], world.py[p], 0, heal, p);
    }
  }
  // HOLLOW HEART: you start almost empty and fill up on what you kill
  if (hasFlag(world, p, FLAG.HP_PER_KILL)) {
    world.pMaxHp[p] += 1;
    world.hp[p] += 1;
  }
  // a kill is noise, and noise wakes the room
  wakeAround(world, x, y, AGGRO.NOISE_RADIUS);

  if (hasFlag(world, p, FLAG.CHAIN_KILL) && chainDepth < 3) {
    chainDepth++;
    chainTo(world, p, x, y);
    chainDepth--;
  }
}

// CHAIN KILL — the death jumps to the nearest hollow. Depth-capped, because a
// crowd of 500 at one body width apart is an unbroken conductor and an uncapped
// chain would clear the screen from one punch.
function chainTo(world, p, x, y) {
  const range = 3.2 * SIM.BW;
  const r2 = range * range;
  const N = world.hashW;
  let cx = (x / WORLD.HASH_CELL) | 0;
  let cy = (y / WORLD.HASH_CELL) | 0;
  if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
  if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
  let best = -1;
  let bestD = r2;
  const span = Math.ceil(range / WORLD.HASH_CELL) + 1;
  for (let oy = -span; oy <= span; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -span; ox <= span; ox++) {
      const axc = cx + ox;
      if (axc < 0 || axc >= N) continue;
      const nc = ay * N + axc;
      for (let k = world.cellStart[nc]; k < world.cellStart[nc + 1]; k++) {
        const j = world.cellItems[k];
        if (!world.alive[j] || world.type[j] !== TYPE.HOLLOW) continue;
        if (world.hitT[j] > 0) continue;
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = j; }
      }
    }
  }
  if (best < 0) return;
  world.emit(EV.CHAIN, world.px[best], world.py[best], atan2Brad(world.py[best] - y, world.px[best] - x), 0, best);
  const dmg = Math.round(14 * stat(world, p, STAT.DAMAGE_MUL));
  const dead = damage(world, best, dmg, x, y, 'jab', 'lightJab', false, p);
  if (dead) world.pKills[p]++;
}

// A radial burst. Used by SHOCKWAVE on a finisher and by DEMOLITION when a thrown
// body lands.
export function shockwave(world, x, y, radius, dmg, p) {
  const r2 = radius * radius;
  const N = world.hashW;
  let cx = (x / WORLD.HASH_CELL) | 0;
  let cy = (y / WORLD.HASH_CELL) | 0;
  if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
  if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
  const span = Math.ceil(radius / WORLD.HASH_CELL) + 1;
  const d = Math.round(dmg);
  world.emit(EV.SHOCKWAVE, x, y, 0, radius, p);
  for (let oy = -span; oy <= span; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -span; ox <= span; ox++) {
      const axc = cx + ox;
      if (axc < 0 || axc >= N) continue;
      const nc = ay * N + axc;
      for (let k = world.cellStart[nc]; k < world.cellStart[nc + 1]; k++) {
        const j = world.cellItems[k];
        if (!world.alive[j]) continue;
        const ty = world.type[j];
        if (!STRIKEABLE[ty]) continue;
        if (world.state[j] === ST.GRABBED) continue;
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        if (dx * dx + dy * dy > r2) continue;
        const dead = damage(world, j, d, x, y, 'heavy', 'medium', false, p);
        if (p >= 0) world.pDamageDealt[p] += d;
        if (dead && BODY[ty] && p >= 0) world.pKills[p]++;
      }
    }
  }
}

// The AURA slot, ticked at 5Hz rather than every tick: a persistent field is not
// a per-frame decision and 500 distance checks six times a second is free.
export function auraTick(world, p) {
  const radius = stat(world, p, STAT.AURA_RADIUS) * SIM.BW;
  const dps = stat(world, p, STAT.AURA_DPS);
  if (radius <= 0 || dps <= 0) return;
  const dmg = Math.max(1, Math.round(dps * (AURA_EVERY / SIM.TICK_HZ)));
  shockwaveQuiet(world, world.px[p], world.py[p], radius, dmg, p);
  if (hasFlag(world, p, FLAG.AURA_SELF_HARM)) {
    // PLAGUE HEART: the field does not know you from them
    damage(world, p, Math.max(1, Math.round(dmg * 0.35)), world.px[p], world.py[p], 'jab', 'crowdChip', false, -1);
  }
}

export const AURA_EVERY = 6;   // ticks

// Same sweep as shockwave, without the event or the knockback — an aura that
// emitted a ring six times a second would bury the event channel.
function shockwaveQuiet(world, x, y, radius, dmg, p) {
  const r2 = radius * radius;
  const N = world.hashW;
  let cx = (x / WORLD.HASH_CELL) | 0;
  let cy = (y / WORLD.HASH_CELL) | 0;
  if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
  if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
  const span = Math.ceil(radius / WORLD.HASH_CELL) + 1;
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
        if (world.state[j] === ST.GRABBED || world.state[j] === ST.THROWN) continue;
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        if (dx * dx + dy * dy > r2) continue;
        const dead = damage(world, j, dmg, x, y, 'jab', 'crowdChip', false, p);
        if (dead) world.pKills[p]++;
      }
    }
  }
}

export function killAgent(world, id) {
  // ⚠️ A hostile barrier that dies by DAMAGE comes through here, not through
  // eliteBarriersUpdate — and the first draft killed it without unstamping the
  // cost grid. A phantom wall, the exact failure the stamp comment warns about,
  // reached from a third direction. The unstamp lives at the kill site now, so
  // no path can retire a barrier and leave its ghost in the grid.
  if (world.type[id] === TYPE.BARRIER && world.arch[id] === 1) {
    stampEliteBarrier(world, world.px[id], world.py[id], 3, false);
  }
  // ⚑ ELITE DOWN: the biggest beat the sim can emit. The view answers with the
  // eliteDeath freeze and a quarter-second of slow motion.
  if (world.type[id] === TYPE.TURNED) {
    world.emit(EV.ELITE_DOWN, world.px[id], world.py[id], world.facing[id], world.arch[id], id);
    world.emit(EV.SPEAK, world.px[id], world.py[id], world.arch[id], 4, id);
    hitStop(world, 'eliteDeath', -1, -1, 1);
  }
  // ⚑ BLOATER: it bursts WHERE IT DIES — and a thrown bloater dies where it
  // LANDS, which is the §6.1 "area denial you can weaponize" line made literal:
  // grab one, bowl it into a choke, and the cloud is yours to aim.
  if (world.arch[id] === ARCH.BLOATER && world.type[id] === TYPE.HOLLOW) {
    lightCloud(world, world.px[id], world.py[id], ENEMY.bloater.cloudRadius,
      secToTicks(ENEMY.bloater.cloudSec));
    world.emit(EV.CLOUD, world.px[id], world.py[id], 0, ENEMY.bloater.cloudRadius, id);
  }
  releaseTokens(world, id);
  if (world.holder[id] >= 0) {
    const h = world.holder[id];
    if (h < world.playerCount) world.pHeld[h] = -1;
    world.holder[id] = -1;
  }
  world.kill(id);
}

// ---------- the thrown body: the core toy ----------

export function launchThrow(world, id, dirBrad, speedBw, byPlayer) {
  const nx = cos(dirBrad);
  const ny = sin(dirBrad);
  world.state[id] = ST.THROWN;
  world.stT[id] = 120;                       // safety fuse, ticks
  world.throwHits[id] = 0;
  world.holder[id] = -1;
  world.thrownBy[id] = byPlayer === undefined ? -1 : byPlayer;
  world.hitstun[id] = KNOCKBACK.throw.hitstun;
  world.kbx[id] = nx * speedBw * SIM.BW;
  world.kby[id] = ny * speedBw * SIM.BW;
  world.facing[id] = dirBrad;
  releaseTokens(world, id);
  world.emit(EV.THROW, world.px[id], world.py[id], dirBrad, speedBw, id);
}

// SCATTER and CLUSTER MUNITION widen the cap. The cap itself stays — §5.4 has it
// preventing lane-clearing degeneracy, and a card should raise a ceiling, not
// delete it.
function maxVictims(world, id) {
  const by = world.thrownBy[id];
  return THROW.MAX_VICTIMS + (by >= 0 ? stat(world, by, STAT.THROW_VICTIMS_ADD) : 0);
}

// Called from the combat phase for every entity in ST.THROWN.
export function updateThrown(world, id) {
  const speedW = Math.sqrt(world.kbx[id] * world.kbx[id] + world.kby[id] * world.kby[id]);
  const speedBw = speedW / SIM.BW;

  // settle → tumble → gone
  if (speedBw < THROW.PROJECTILE_MIN_SPEED || world.stT[id] === 0) {
    world.state[id] = ST.TUMBLE;
    world.stT[id] = 10;
    if (world.hp[id] <= 0) {
      world.emit(EV.KILL, world.px[id], world.py[id], world.facing[id], 0, id);
      killAgent(world, id);
    }
    return;
  }
  world.stT[id]--;

  // A thrown body SMASHES an elite barrier — the WARDEN's box has a door if you
  // are willing to use a hollow as the key. Only hostile barriers (arch 1)
  // break; your own warden's walls shrug it off.
  {
    const sx2 = world.px[id] + world.kbx[id] * (1 / SIM.TICK_HZ);
    const sy2 = world.py[id] + world.kby[id] * (1 / SIM.TICK_HZ);
    for (let j = 0; j < world.hi; j++) {
      if (!world.alive[j] || world.type[j] !== TYPE.BARRIER || world.arch[j] !== 1) continue;
      const ddx = world.px[j] - sx2;
      const ddy = world.py[j] - sy2;
      if (ddx * ddx + ddy * ddy > 2.6) continue;
      world.hp[j] = 0;                    // eliteBarriersUpdate unstamps and clears it
      hitStop(world, 'throwImpact', -1, -1, 1);
      world.emit(EV.WALL_BOUNCE, world.px[j], world.py[j], world.facing[id], 1, j);
    }
  }

  // wall bounce
  if (speedBw >= THROW.WALL_BOUNCE.minSpeed) {
    const nx = world.px[id] + world.kbx[id] * (1 / SIM.TICK_HZ);
    const ny = world.py[id] + world.kby[id] * (1 / SIM.TICK_HZ);
    const hitX = world.solidAt(nx, world.py[id]);
    const hitY = world.solidAt(world.px[id], ny);
    if (hitX || hitY) {
      if (hitX) world.kbx[id] = -world.kbx[id] * THROW.WALL_BOUNCE.restitution;
      if (hitY) world.kby[id] = -world.kby[id] * THROW.WALL_BOUNCE.restitution;
      if (!hitX && !hitY) {
        world.kbx[id] = -world.kbx[id] * THROW.WALL_BOUNCE.restitution;
        world.kby[id] = -world.kby[id] * THROW.WALL_BOUNCE.restitution;
      }
      world.hitstun[id] += THROW.WALL_BOUNCE.hitstunBonus;
      world.hp[id] -= THROW.WALL_BOUNCE.damage;
      world.emit(EV.WALL_BOUNCE, world.px[id], world.py[id], world.facing[id], speedBw, id);
      return;
    }
  }

  if (world.throwHits[id] >= maxVictims(world, id)) return;

  // bowl through whoever is in the way
  const r = WORLD.AGENT_R * 2.1;
  const r2 = r * r;
  const items = world.cellItems;
  const cellStart = world.cellStart;
  const N = world.hashW;
  const c = world.agentCell[id];
  if (c < 0) return;
  const cx = c % N;
  const cy = (c / N) | 0;

  for (let oy = -1; oy <= 1; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -1; ox <= 1; ox++) {
      const ax = cx + ox;
      if (ax < 0 || ax >= N) continue;
      const nc = ay * N + ax;
      const s = cellStart[nc];
      const e = cellStart[nc + 1];
      for (let k = s; k < e; k++) {
        const j = items[k];
        if (j === id || !world.alive[j]) continue;
        if (world.type[j] === TYPE.PLAYER) continue;
        if (world.state[j] === ST.THROWN) continue;
        const dx = world.px[j] - world.px[id];
        const dy = world.py[j] - world.py[id];
        if (dx * dx + dy * dy > r2) continue;

        const sp = Math.sqrt(world.kbx[id] * world.kbx[id] + world.kby[id] * world.kby[id]) / SIM.BW;
        if (sp < THROW.PROJECTILE_MIN_SPEED) return;
        const by0 = world.thrownBy[id];
        const dmg = THROW.DAMAGE(sp) * (by0 >= 0 ? stat(world, by0, STAT.THROW_DAMAGE_MUL) : 1);
        world.emit(EV.BODY_BODY, world.px[j], world.py[j], world.facing[id], sp, j);
        hitStop(world, 'bodyToBody', id, j, 1);
        damage(world, j, dmg, world.px[id], world.py[id], 'heavy', 'bodyToBody', false, by0);
        // the projectile takes half of what it dishes out, and sheds speed
        world.hp[id] -= dmg * THROW.SELF_DAMAGE_FRACTION;
        world.kbx[id] *= (1 - THROW.SPEED_LOSS_PER_VICTIM);
        world.kby[id] *= (1 - THROW.SPEED_LOSS_PER_VICTIM);
        world.throwHits[id]++;
        const by = world.thrownBy[id];
        if (by >= 0) {
          world.pBowled[by]++;
          world.pDamageDealt[by] += dmg | 0;
          if (!world.alive[j]) world.pKills[by]++;
        }
        if (world.throwHits[id] >= maxVictims(world, id)) return;
      }
    }
  }
}

// ---------- crowd swing resolution ----------

export function hollowSwing(world, id, playerId) {
  const dx = world.px[playerId] - world.px[id];
  const dy = world.py[playerId] - world.py[id];
  const range = ENCOUNTER.HOLLOW_ATTACK_RANGE * SIM.BW + WORLD.AGENT_R + WORLD.PLAYER_R;
  if (dx * dx + dy * dy > range * range) {
    world.emit(EV.SWING, world.px[id], world.py[id], world.facing[id], 0, id);
    return;
  }
  // ⚑ Nijman step 4: enemies that miss are what make the player feel fast.
  if (rngNext(world.simRng) > ENCOUNTER.HOLLOW_ACCURACY) {
    world.emit(EV.SWING, world.px[id], world.py[id], world.facing[id], 0, id);
    return;
  }
  if (world.pIframe[playerId] > 0 || world.pAirborne[playerId]) {
    world.emit(EV.SWING, world.px[id], world.py[id], world.facing[id], 0, id);
    return;
  }
  damage(world, playerId, ENCOUNTER.HOLLOW_DAMAGE, world.px[id], world.py[id], 'jab', 'playerHit', false);
  world.pDamageTaken[playerId] += ENCOUNTER.HOLLOW_DAMAGE;
  world.pIframe[playerId] = f60ToTicks(BRICK.IFRAME_ON_HIT_F60);
}
