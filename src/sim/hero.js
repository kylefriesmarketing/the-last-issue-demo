// The player. Chassis-agnostic since M2 — this file knows about kits and stats,
// not about BRICK.
//
// GRAB, and why it works the way it does:
//
// §5.4 says grab resolves by "proximity + target state", and the natural target
// state is STAGGERED. But Nijman's step 2 says lower enemy HP, so a hollow has 12
// and a jab does 14: every hit kills, nothing is ever staggered, and a
// stagger-gated grab can literally never fire. Proximity alone is no better — in
// a crowd of 500 there is ALWAYS a hollow inside grab range, so proximity-first
// means you can never throw a punch.
//
// What ships, and it is still one button:
//   TAP attack        → punch, fired on press, zero added latency
//   HOLD attack 150ms → grab, fired the moment the threshold passes
//   RMB / Shift       → grab, explicitly
// The original rule is kept and takes priority: a staggered target in range is
// grabbed by the attack button. That path is dead against one-shot fodder and
// wakes up with the first enemy that survives a jab.
//
// ⚑ Holding does not root you (Streets of Rage 4). A grab that locks you in place
// is a punishment; a grab you can walk with is a weapon.

import {
  BRICK, INPUT, KNOCKBACK, SIM, WORLD, STAT, FLAG,
  TYPE, ST, TIER, EV, ENEMY, f60ToTicks, msToTicks, secToTicks,
  STRIKEABLE, BODY, DRIFT,
} from './tuning.js';
import { atan2Brad, sin, cos, bradDelta, degToBrad } from './lut.js';
import { INP, PA } from './world.js';
import { WK, weaponOf, fireWeapon, coneTick, beamTick } from './weapons.js';
import { damage, hitStop, launchThrow, shockwave } from './combat.js';
import { stealTokens } from './tokens.js';
import { stat, hasFlag } from './stats.js';
import { kitOf, ABILITY } from './chassis.js';
import { castSignature } from './signatures.js';

const BUF_ATTACK = msToTicks(INPUT.BUFFER_MS.attack);
const BUF_GRAB = msToTicks(INPUT.BUFFER_MS.grab);
const COMBO_WINDOW = msToTicks(INPUT.COMBO_WINDOW_MS);
const GRAB_CONE = degToBrad(INPUT.SOFT_LOCK.GRAB_CONE_DEG);
const LOCK_CONE = degToBrad(INPUT.SOFT_LOCK.CONE_DEG);
const LOCK_CONE_NEUTRAL = degToBrad(INPUT.SOFT_LOCK.CONE_NEUTRAL_DEG);
const TURN_RATE = 5200;

// Attack-speed stat shortens every phase of a swing, floored at one tick so a
// stacked build cannot make a swing take zero time and skip its own active frames.
function phase(f60, speedMul) {
  const t = f60ToTicks(f60 / speedMul);
  return t < 1 ? 1 : t;
}

export function heroUpdate(world, p) {
  const id = p;
  if (!world.alive[id]) return;
  if (world.pAction[p] === PA.DEAD) { world.vx[id] = 0; world.vy[id] = 0; return; }

  const K = kitOf(world, p);
  const W = weaponOf(world, p);
  const o = p * INP.STRIDE;
  const inp = world.input;
  let mx = inp[o + INP.MOVE_X];
  let my = inp[o + INP.MOVE_Y];
  const ax = inp[o + INP.AIM_X];
  const ay = inp[o + INP.AIM_Y];

  // ---- buffers: last input wins, never a queue ----
  if (inp[o + INP.ATTACK] > 0) {
    world.pBufAttack[p] = BUF_ATTACK;
    inp[o + INP.ATTACK] = 0;
    // ⚑ CLINGER shake-off. Every attack press while pinned is also a shake —
    // the swing still happens (fists can simply kill the thing), but four
    // presses ALWAYS break the pin, whatever you are armed with. A pin a gun
    // build cannot escape is not a threat, it is a coffin.
    if (world.pPins[p] > 0 && ++world.pShake[p] >= ENEMY.clinger.shakeToBreak) {
      flingPins(world, p, id);
    }
  }
  else if (world.pBufAttack[p] > 0) world.pBufAttack[p]--;
  if (inp[o + INP.GRAB] > 0) { world.pBufGrab[p] = BUF_GRAB; inp[o + INP.GRAB] = 0; }
  else if (world.pBufGrab[p] > 0) world.pBufGrab[p]--;
  if (inp[o + INP.CHARGE] > 0) { world.pBufCharge[p] = BUF_ATTACK; inp[o + INP.CHARGE] = 0; }
  else if (world.pBufCharge[p] > 0) world.pBufCharge[p]--;

  if (world.pIframe[p] > 0) world.pIframe[p]--;
  if (world.pSigCd[p] > 0) world.pSigCd[p]--;
  if (world.pChargeCd[p] > 0) {
    world.pChargeCd[p]--;
    if (world.pChargeCd[p] === 0 && world.pAbilityCharges[p] < K.ability.charges) {
      world.pAbilityCharges[p]++;
      if (world.pAbilityCharges[p] < K.ability.charges) {
        world.pChargeCd[p] = abilityCd(world, p, K);
      }
    }
  }
  if (world.pComboT[p] > 0) world.pComboT[p]--; else world.pCombo[p] = 0;

  if (world.freezeTicks[id] > 0) { world.freezeTicks[id]--; world.vx[id] = 0; world.vy[id] = 0; return; }

  let want = world.facing[id];
  if (ax !== 0 || ay !== 0) want = atan2Brad(ay, ax);
  else if (mx !== 0 || my !== 0) want = atan2Brad(my, mx);

  const act = world.pAction[p];
  const carrying = world.pHeld[p] >= 0;

  if (act !== PA.FREE) { advanceAction(world, p, id, want, K); return; }

  world.facing[id] = turn(world.facing[id], want);

  // ---- the signature: one button, long cooldown, screen-changing ----
  if (inp[o + INP.SIGNATURE] > 0) {
    inp[o + INP.SIGNATURE] = 0;
    if (castSignature(world, p)) {
      world.pAction[p] = PA.SIG;
      world.pActionT[p] = f60ToTicks(10);
      return;
    }
  }

  if (world.pBufCharge[p] > 0 && !carrying && world.pAbilityCharges[p] > 0) {
    world.pBufCharge[p] = 0;
    world.pAbilityCharges[p]--;
    if (world.pChargeCd[p] === 0) world.pChargeCd[p] = abilityCd(world, p, K);
    startAbility(world, p, id, K);
    return;
  }

  // ---- HELD weapons (the lance, the torch): fire while the button is down ----
  // ⚠️ This used to read `K.basic === BASIC.BEAM` — a CHASSIS test. The weapon
  // owns the left mouse button now, so a BRICK with a torch works and a BEAM with
  // fists works, which is the entire point of splitting the axis.
  if ((W.kind === WK.BEAM || W.kind === WK.CONE) && inp[o + INP.ATTACK_HELD] > 0) {
    world.pAction[p] = PA.BEAM;
    world.pActionT[p] = f60ToTicks(W.windupF60 || 0);
    world.pBeamT[p] = 0;
    return;
  }

  if (world.pBufAttack[p] > 0 || world.pBufGrab[p] > 0) {
    const explicitGrab = world.pBufGrab[p] > 0;
    world.pBufAttack[p] = 0;
    world.pBufGrab[p] = 0;

    if (carrying) {
      world.pAction[p] = PA.THROW_WINDUP;
      world.pActionT[p] = f60ToTicks(BRICK.THROW_WINDUP_F60);
      return;
    }
    if (K.grab) {
      const g = pickGrabTarget(world, id, mx, my);
      if (g >= 0 && (explicitGrab || world.hitstun[g] > 0 || world.state[g] === ST.HITSTUN)) {
        world.pAction[p] = PA.GRAB_WINDUP;
        world.pActionT[p] = f60ToTicks(BRICK.GRAB_WINDUP_F60);
        world.pHitId[p] = g;
        world.facing[id] = turn(world.facing[id],
          atan2Brad(world.py[g] - world.py[id], world.px[g] - world.px[id]));
        return;
      }
    }
    if (!explicitGrab || !K.grab) {
      const t = pickSoftLock(world, id, mx, my);
      if (t >= 0) {
        world.facing[id] = turn(world.facing[id],
          atan2Brad(world.py[t] - world.py[id], world.px[t] - world.px[id]));
      }
      // ⚑ RANGED weapons have no combo and no windup — the shot IS the beat, and
      // the whole feel of a gun is that it happens on the click. All the timing
      // lives in the recovery afterwards.
      if (W.kind === WK.HITSCAN || W.kind === WK.SPREAD || W.kind === WK.LOB) {
        fireWeapon(world, p, id, W);
        world.pAction[p] = PA.RECOVER;
        world.pActionT[p] = phase(W.fireF60, stat(world, p, STAT.ATTACK_SPEED_MUL));
        return;
      }
      // ⚠️ A HELD weapon that gets a TAP still has to do something. The lance and
      // the torch have no combo, so this line read `W.combo[...]` on undefined and
      // threw — a hard crash the instant anyone clicked instead of held. Start the
      // held fire; it stops itself on the next tick when the button is already up.
      if (!W.combo) {
        world.pAction[p] = PA.BEAM;
        world.pActionT[p] = f60ToTicks(W.windupF60 || 0);
        world.pBeamT[p] = 0;
        return;
      }
      world.pAction[p] = PA.WINDUP;
      world.pCombo[p] %= W.combo.length;
      world.pActionT[p] = phase(W.combo[world.pCombo[p]].windupF60, stat(world, p, STAT.ATTACK_SPEED_MUL));
      return;
    }
  }

  const l = Math.sqrt(mx * mx + my * my);
  if (l > 1) { mx /= l; my /= l; }
  const speed = moveSpeed(world, p, K) * (carrying ? K.carrySpeedMul : 1);
  world.vx[id] = mx * speed;
  world.vy[id] = my * speed;
  if (carrying) carryTo(world, p, id);
}

function moveSpeed(world, p, K) {
  // ⚑ §6.1: "a pinned hero is dead" is the fail state the whole moment-to-moment
  // game orbits, and the clinger is how it starts. One pin halves you; two or
  // more is a floor of 0.35, not a product — three clingers at 0.5³ would be a
  // stun, and stuns are on the mush list.
  const pins = world.pPins[p];
  const pinMul = pins === 0 ? 1 : (pins === 1 ? ENEMY.clinger.slow : 0.35);
  return K.speed * stat(world, p, STAT.MOVE_SPEED_MUL) * pinMul;
}

// Break every attached clinger off the hero: thrown a body-length clear, hurt,
// and staggered. Fired by the shake-off and by every traversal ability — a dash
// that did not shed the thing biting your shoulder would not read as a dash.
function flingPins(world, p, id) {
  let any = false;
  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i] || world.state[i] !== ST.CLING) continue;
    any = true;
    world.state[i] = ST.HITSTUN;         // leave CLING before damage(), or the
    world.hitstun[i] = 8;                // knockback guard glues it back on
    damage(world, i, 8, world.px[id], world.py[id], 'heavy', 'medium', false, p);
  }
  world.pShake[p] = 0;
  if (any) world.emit(EV.SHAKEOFF, world.px[id], world.py[id], world.facing[id], 1, id);
}

function abilityCd(world, p, K) {
  const t = secToTicks(K.ability.cd * stat(world, p, STAT.ABILITY_CD_MUL));
  return t < 1 ? 1 : t;
}

// Each chassis's traversal. BLINK resolves instantly; the rest run as a state.
function startAbility(world, p, id, K) {
  if (world.pPins[p] > 0) flingPins(world, p, id);
  const A = K.ability;
  const f = world.facing[id];
  const ticks = secToTicks(A.time);
  if (A.iframes) world.pIframe[p] = ticks + 2;
  world.emit(EV.CHARGE, world.px[id], world.py[id], f, A.kind, id);

  if (A.kind === ABILITY.BLINK) {
    // ⚑ STALKER. Teleport, but never THROUGH geometry — step along the line and
    // stop at the last open point, or blink becomes a wall clip.
    const want = A.dist * SIM.BW;
    let best = 0;
    for (let s = 1; s <= 12; s++) {
      const d = (want * s) / 12;
      const nx = world.px[id] + cos(f) * d;
      const ny = world.py[id] + sin(f) * d;
      if (world.solidAt(nx, ny)) break;
      best = d;
    }
    world.px[id] += cos(f) * best;
    world.py[id] += sin(f) * best;
    world.emit(EV.BLINK, world.px[id], world.py[id], f, best, id);
    world.pAction[p] = PA.FREE;
    return;
  }

  if (A.kind === ABILITY.LEAP) {
    world.pAction[p] = PA.LEAP;
    world.pActionT[p] = ticks;
    world.pAirborne[p] = 1;
    world.pLeapX[p] = world.px[id];
    world.pLeapY[p] = world.py[id];
    world.emit(EV.LEAP, world.px[id], world.py[id], f, A.dist, id);
    return;
  }

  world.pAction[p] = PA.CHARGE;
  world.pActionT[p] = ticks;
  if (A.kind === ABILITY.HOVER) world.pAirborne[p] = 1;
}

function advanceAction(world, p, id, want, K) {
  const act = world.pAction[p];
  const W = weaponOf(world, p);
  const combo = W.combo || K.combo;
  const step = combo[world.pCombo[p] % combo.length];

  if (act === PA.SIG) {
    world.vx[id] = 0;
    world.vy[id] = 0;
    if (--world.pActionT[p] <= 0) world.pAction[p] = PA.FREE;
    return;
  }

  // ---- BEAM: rooted while firing. ⚑ §3.3 — that is the entire trade. ----
  if (act === PA.BEAM) {
    const o2 = p * INP.STRIDE;
    world.facing[id] = turn(world.facing[id], want, 2400);
    // ⚑ The LANCE roots you — that is its whole trade. The TORCH does not: it is
    // short-ranged, so standing still with it is already a death sentence.
    const walk = W.kind === WK.CONE ? moveSpeed(world, p, K) * 0.45 : 0;
    const oi = p * INP.STRIDE;
    world.vx[id] = world.input[oi + INP.MOVE_X] * walk;
    world.vy[id] = world.input[oi + INP.MOVE_Y] * walk;
    if (world.pActionT[p] > 0) { world.pActionT[p]--; return; }   // spin-up
    if (W.kind === WK.CONE) coneTick(world, p, id, W);
    else beamTick(world, p, id, W);
    if (world.input[o2 + INP.ATTACK_HELD] <= 0) {
      world.pAction[p] = PA.FREE;
      world.pBeamT[p] = 0;
    }
    return;
  }

  if (act === PA.LEAP) {
    const A = K.ability;
    const f = world.facing[id];
    const sp = (A.dist * SIM.BW) / A.time;
    world.vx[id] = cos(f) * sp;
    world.vy[id] = sin(f) * sp;
    if (--world.pActionT[p] > 0) return;
    // land: the slam scales with how far you actually travelled, so a leap into a
    // wall is a weak landing and a full-length leap is the payoff
    world.pAirborne[p] = 0;
    world.vx[id] = 0;
    world.vy[id] = 0;
    const travelled = Math.sqrt(
      (world.px[id] - world.pLeapX[p]) ** 2 + (world.py[id] - world.pLeapY[p]) ** 2);
    const dmg = (K.slam.base + travelled * K.slam.perDistance) * stat(world, p, STAT.ABILITY_DAMAGE_MUL);
    shockwave(world, world.px[id], world.py[id], K.slam.radius * SIM.BW, dmg, p);
    hitStop(world, 'heavy', id, -1, 1);
    world.pAction[p] = PA.FREE;
    return;
  }

  if (act === PA.CHARGE) {
    const A = K.ability;
    if (A.steer) world.facing[id] = turn(world.facing[id], want, A.steer);
    const f = world.facing[id];
    const sp = A.speed * stat(world, p, STAT.MOVE_SPEED_MUL);
    world.vx[id] = cos(f) * sp;
    world.vy[id] = sin(f) * sp;
    if (A.damage > 0) chargeHits(world, p, id, K);
    if (hasFlag(world, p, FLAG.ABILITY_TRAIL)) world.trailT[p] = 6;
    if (--world.pActionT[p] === 0) {
      world.pAction[p] = PA.FREE;
      world.vx[id] = 0;
      world.vy[id] = 0;
      world.pAirborne[p] = 0;
      // ⚑ WARDEN drops a barrier where the dash ended: "turns terrain into a weapon"
      if (A.dropsBarrier) dropBarrier(world, p, id, K);
    }
    return;
  }

  const o = p * INP.STRIDE;
  // ⚑ A gun does not root you. Melee commits — that is the trade you took when
  // you picked it — but a hitscan/spread/lob weapon re-enters RECOVER on every
  // shot, so the melee recovery speed applied to it meant "hold fire and never
  // walk properly again". See DRIFT in tuning.js for the measurements.
  const ranged = W.kind === WK.HITSCAN || W.kind === WK.SPREAD || W.kind === WK.LOB;
  const recovering = act === PA.RECOVER || act === PA.THROW_RECOVER;
  const drift = recovering
    ? (ranged ? DRIFT.rangedRecover : DRIFT.meleeRecover)
    : DRIFT.meleeWindup;
  const sp = moveSpeed(world, p, K) * drift;
  world.vx[id] = world.input[o + INP.MOVE_X] * sp;
  world.vy[id] = world.input[o + INP.MOVE_Y] * sp;

  if (act === PA.WINDUP) {
    world.facing[id] = turn(world.facing[id], want, 2600);
    if (--world.pActionT[p] > 0) return;
    world.pAction[p] = PA.ACTIVE;
    world.pActionT[p] = phase(step.activeF60, stat(world, p, STAT.ATTACK_SPEED_MUL));
    swing(world, p, id, step, K, W);
    return;
  }
  if (act === PA.ACTIVE) {
    if (--world.pActionT[p] > 0) return;
    world.pAction[p] = PA.RECOVER;
    world.pActionT[p] = phase(step.recoverF60, stat(world, p, STAT.ATTACK_SPEED_MUL));
    return;
  }
  if (act === PA.RECOVER) {
    if (world.pBufGrab[p] > 0 && K.grab) {
      const g = pickGrabTarget(world, id, world.input[o + INP.MOVE_X], world.input[o + INP.MOVE_Y]);
      if (g >= 0) {
        world.pBufGrab[p] = 0;
        world.pAction[p] = PA.GRAB_WINDUP;
        world.pActionT[p] = f60ToTicks(BRICK.GRAB_WINDUP_F60);
        world.pHitId[p] = g;
        return;
      }
    }
    // ⚠️ COMBO CONTINUATION IS A SECOND ENTRY POINT INTO THE ATTACK, and it
    // bypassed heroUpdate's weapon branch entirely: a gun fired once on the first
    // click and every click after that came out of here as a MELEE swing. Traced
    // it as RECOVER → WINDUP → ACTIVE on a hitscan weapon; measured one shot in
    // six hundred ticks. Anything that can start an attack has to ask the weapon.
    if (world.pBufAttack[p] > 0 && !W.combo) {
      world.pBufAttack[p] = 0;
      if (W.kind === WK.HITSCAN || W.kind === WK.SPREAD || W.kind === WK.LOB) {
        fireWeapon(world, p, id, W);
        world.pActionT[p] = phase(W.fireF60, stat(world, p, STAT.ATTACK_SPEED_MUL));
        return;
      }
    }
    if (world.pBufAttack[p] > 0 && W.combo && world.pCombo[p] < combo.length - 1) {
      world.pBufAttack[p] = 0;
      world.pCombo[p]++;
      world.pComboT[p] = COMBO_WINDOW;
      world.pAction[p] = PA.WINDUP;
      world.pActionT[p] = phase(combo[world.pCombo[p]].windupF60, stat(world, p, STAT.ATTACK_SPEED_MUL));
      return;
    }
    if (--world.pActionT[p] > 0) return;
    world.pAction[p] = PA.FREE;
    world.pCombo[p] = (world.pCombo[p] + 1) % combo.length;
    world.pComboT[p] = COMBO_WINDOW;
    return;
  }
  if (act === PA.GRAB_WINDUP) {
    if (--world.pActionT[p] > 0) return;
    const g = world.pHitId[p];
    const reach = (INPUT.SOFT_LOCK.GRAB_RANGE_BW + 0.4) * SIM.BW * stat(world, p, STAT.GRAB_RANGE_MUL);
    if (g >= 0 && world.alive[g] && dist2(world, id, g) <= reach * reach) {
      world.pHeld[p] = g;
      world.holder[g] = p;
      world.state[g] = ST.GRABBED;
      world.hitstun[g] = 0;
      stealTokens(world, g);
      hitStop(world, 'grabConnect', id, g, 1);
      world.emit(EV.GRAB, world.px[g], world.py[g], world.facing[id], 1, g);
    }
    world.pAction[p] = PA.FREE;
    return;
  }
  if (act === PA.THROW_WINDUP) {
    world.facing[id] = turn(world.facing[id], want);
    if (--world.pActionT[p] > 0) return;
    const g = world.pHeld[p];
    world.pHeld[p] = -1;
    world.pAction[p] = PA.THROW_RECOVER;
    world.pActionT[p] = f60ToTicks(BRICK.THROW_RECOVER_F60);
    if (g >= 0 && world.alive[g]) {
      launchThrow(world, g, world.facing[id],
        KNOCKBACK.throw.base * stat(world, p, STAT.THROW_SPEED_MUL), p);
      hitStop(world, 'throwImpact', id, g, 1);
      world.pThrows[p]++;
    }
    return;
  }
  if (act === PA.THROW_RECOVER) {
    if (--world.pActionT[p] > 0) return;
    world.pAction[p] = PA.FREE;
  }
}

// ⚠️ Reach, arc and knockback come from the WEAPON now, not the chassis. The
// chassis still owns everything about WHO is swinging — backstab, speed-damage,
// grabs — so a STALKER with fists still gets ×4 from behind, across a 200° arc.
function swing(world, p, id, step, K, W) {
  const combo = W.combo || K.combo;
  const reachMul = stat(world, p, STAT.REACH_MUL);
  const reach = W.reach * step.reachMul * reachMul * SIM.BW + WORLD.AGENT_R;
  const half = degToBrad(W.arc * step.arcMul * stat(world, p, STAT.ARC_MUL) * 0.5);
  const face = world.facing[id];
  const r2 = reach * reach;
  const last = combo.length - 1;
  const finisher = world.pCombo[p] === last;

  let dmg = step.dmg * stat(world, p, STAT.DAMAGE_MUL);
  // ⚑ CHASSIS.bolt.speedDamage — you hit for as much as you are moving.
  if (hasFlag(world, p, FLAG.SPEED_DAMAGE)) {
    const sp = Math.sqrt(world.vx[id] * world.vx[id] + world.vy[id] * world.vy[id]);
    dmg *= 1 + Math.min(1.0, sp / K.speed) * 0.6;
  }
  dmg = Math.round(dmg);

  let kb = step.kb || W.kb;
  if (finisher && hasFlag(world, p, FLAG.LAUNCH_ON_FINISH)) kb = 'launcher';


  world.emit(EV.SWING, world.px[id], world.py[id], face, dmg, id);

  const N = world.hashW;
  const span = Math.ceil(reach / WORLD.HASH_CELL) + 1;
  const c = world.agentCell[id];
  if (c < 0) return;
  const cx = c % N;
  const cy = (c / N) | 0;
  let hits = 0;

  for (let oy = -span; oy <= span; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -span; ox <= span; ox++) {
      const axc = cx + ox;
      if (axc < 0 || axc >= N) continue;
      const nc = ay * N + axc;
      const s = world.cellStart[nc];
      const e = world.cellStart[nc + 1];
      for (let k = s; k < e; k++) {
        const j = world.cellItems[k];
        if (j === id || !world.alive[j]) continue;
        const ty = world.type[j];
        // A HOSTILE barrier (the turned warden's box, arch 1) is strikeable —
        // "break the barrier from inside" is the listed exploit. Your own
        // warden's walls are not, or every swing would chip your own cover.
        if (!STRIKEABLE[ty] && !(ty === TYPE.BARRIER && world.arch[j] === 1)) continue;
        if (world.state[j] === ST.GRABBED) continue;
        const dx = world.px[j] - world.px[id];
        const dy = world.py[j] - world.py[id];
        if (dx * dx + dy * dy > r2) continue;
        const ang = atan2Brad(dy, dx);
        const off = bradDelta(ang, face);
        if ((off < 0 ? -off : off) > half) continue;

        // ⚑ STALKER: ×4 from behind, almost nothing from the front. "From behind"
        // is measured against the VICTIM's facing, not the attacker's — walking
        // round something is the skill the chassis is asking for.
        let d = dmg;
        if (K.backstab) {
          const rel = bradDelta(face, world.facing[j]);
          const arel = rel < 0 ? -rel : rel;
          const frontCone = degToBrad(K.backstab.coneDeg * 0.5);
          d = Math.round(dmg * (arel < frontCone ? K.backstab.mul : K.backstab.frontMul));
          if (arel < frontCone) world.emit(EV.BACKSTAB, world.px[j], world.py[j], ang, d, j);
        }

        const dead = damage(world, j, d, world.px[id], world.py[id], kb, step.hitstop || W.hitstop, finisher, p);
        world.pDamageDealt[p] += d;
        if (dead && BODY[ty]) world.pKills[p]++;
        else if (!dead) hitStop(world, 'crowdChip', id, j, 1);
        hits++;
      }
    }
  }
  // ⚑ THE BLADE carries you through the cut — the melee answer to being
  // surrounded that is not "swing wider": you end the swing somewhere else.
  //
  // ⚠️ AFTER the hit scan, not before. Moving first left the scan centred on
  // `agentCell[id]` — the cell from the TOP of the tick — while the distance
  // tests used the new position, so the search window was offset from the player
  // by up to a body width and quietly dropped targets on the far side. Blade
  // measured 17 kills where fists got 326, and no amount of widening its arc
  // fixed it because the arc was never the problem.
  if (W.lunge) {
    const d = W.lunge * (finisher ? 1.6 : 1);
    const nx = world.px[id] + cos(face) * d;
    const ny = world.py[id] + sin(face) * d;
    if (!world.solidAt(nx, ny)) { world.px[id] = nx; world.py[id] = ny; }
  }
  if (finisher && hasFlag(world, p, FLAG.SHOCKWAVE)) {
    shockwave(world, world.px[id], world.py[id], 4.2 * SIM.BW, dmg * 0.6, p);
  }
  if (hits === 0) world.emit(EV.HIT, world.px[id], world.py[id], face, 0, -1);
}

function dropBarrier(world, p, id, K) {
  const B = K.barrier;
  const f = world.facing[id];
  const x = world.px[id] + cos(f) * B.dist;
  const y = world.py[id] + sin(f) * B.dist;
  if (world.solidAt(x, y)) return;

  const slot = p * 4;
  let use = -1;
  for (let i = 0; i < B.max; i++) if (world.pBarriers[slot + i] < 0) { use = i; break; }
  if (use < 0) {
    // recycle the oldest
    let oldest = 0;
    let bestT = 0xffff;
    for (let i = 0; i < B.max; i++) {
      const bid = world.pBarriers[slot + i];
      if (bid >= 0 && world.stT[bid] < bestT) { bestT = world.stT[bid]; oldest = i; }
    }
    removeBarrier(world, p, oldest);
    use = oldest;
  }

  const bid = world.spawn(TYPE.BARRIER, x, y);
  if (bid < 0) return;
  world.hp[bid] = 9999;
  world.state[bid] = ST.IDLE;
  world.tier[bid] = TIER.A;
  world.stT[bid] = secToTicks(B.life);
  world.facing[bid] = f;
  world.pBarriers[slot + use] = bid;
  stampBarrier(world, x, y, B.cells, true);
  world.emit(EV.BARRIER, x, y, f, B.cells, bid);
}

export function removeBarrier(world, p, i) {
  const slot = p * 4 + i;
  const bid = world.pBarriers[slot];
  if (bid < 0) return;
  stampBarrier(world, world.px[bid], world.py[bid], 3, false);
  world.kill(bid);
  world.pBarriers[slot] = -1;
}

// Write the barrier into the cost grid, and force the flow field to notice.
function stampBarrier(world, x, y, cells, solid) {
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
  // ⚠️ the field is baked from the cost grid, so a barrier that does not force a
  // rebuild is invisible to pathing and the hollows walk straight through it.
  world.flowGoal = -1;
}

// Barriers expire. Ticked from the run layer.
export function barriersUpdate(world) {
  for (let p = 0; p < world.playerCount; p++) {
    for (let i = 0; i < 4; i++) {
      const bid = world.pBarriers[p * 4 + i];
      if (bid < 0) continue;
      if (!world.alive[bid]) { world.pBarriers[p * 4 + i] = -1; continue; }
      if (world.stT[bid] > 0) world.stT[bid]--;
      else removeBarrier(world, p, i);
    }
  }
}

function chargeHits(world, p, id, K) {
  const reach = 1.5 * SIM.BW;
  const r2 = reach * reach;
  const dmg = Math.round(K.ability.damage * stat(world, p, STAT.ABILITY_DAMAGE_MUL));
  const N = world.hashW;
  const c = world.agentCell[id];
  if (c < 0) return;
  const cx = c % N;
  const cy = (c / N) | 0;
  for (let oy = -2; oy <= 2; oy++) {
    const ay = cy + oy;
    if (ay < 0 || ay >= N) continue;
    for (let ox = -2; ox <= 2; ox++) {
      const axc = cx + ox;
      if (axc < 0 || axc >= N) continue;
      const nc = ay * N + axc;
      for (let k = world.cellStart[nc]; k < world.cellStart[nc + 1]; k++) {
        const j = world.cellItems[k];
        if (!world.alive[j]) continue;
        const ty = world.type[j];
        if (!STRIKEABLE[ty]) continue;
        if (world.state[j] === ST.GRABBED || world.hitT[j] > 3) continue;
        const dx = world.px[j] - world.px[id];
        const dy = world.py[j] - world.py[id];
        if (dx * dx + dy * dy > r2) continue;
        const dead = damage(world, j, dmg, world.px[id], world.py[id], 'heavy', 'heavy', false, p);
        world.pDamageDealt[p] += dmg;
        if (dead && BODY[ty]) world.pKills[p]++;
      }
    }
  }
}

function carryTo(world, p, id) {
  const g = world.pHeld[p];
  if (g < 0) return;
  if (!world.alive[g]) { world.pHeld[p] = -1; return; }
  const f = world.facing[id];
  world.px[g] = world.px[id] + cos(f) * SIM.BW * 1.05;
  world.py[g] = world.py[id] + sin(f) * SIM.BW * 1.05;
  world.vx[g] = 0;
  world.vy[g] = 0;
  world.facing[g] = f;
}

function pickSoftLock(world, id, mx, my) {
  const neutral = (mx === 0 && my === 0);
  const stickAng = neutral ? world.facing[id] : atan2Brad(my, mx);
  const cone = neutral ? LOCK_CONE_NEUTRAL : LOCK_CONE;
  return pick(world, id, stickAng, cone, INPUT.SOFT_LOCK.RANGE_BW * SIM.BW, -1);
}

function pickGrabTarget(world, id, mx, my) {
  const neutral = (mx === 0 && my === 0);
  const ang = neutral ? world.facing[id] : atan2Brad(my, mx);
  const range = INPUT.SOFT_LOCK.GRAB_RANGE_BW * SIM.BW * stat(world, id, STAT.GRAB_RANGE_MUL);
  return pick(world, id, ang, GRAB_CONE, range, 1);
}

function pick(world, id, ang, cone, maxRange, staggerBonus) {
  const N = world.hashW;
  const c = world.agentCell[id];
  if (c < 0) return -1;
  const span = Math.ceil(maxRange / WORLD.HASH_CELL) + 1;
  const cx = c % N;
  const cy = (c / N) | 0;
  let best = -1;
  let bestScore = -1e9;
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
        if (world.state[j] === ST.GRABBED || world.state[j] === ST.THROWN) continue;
        const dx = world.px[j] - world.px[id];
        const dy = world.py[j] - world.py[id];
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > maxRange) continue;
        const a = atan2Brad(dy, dx);
        const off = bradDelta(a, ang);
        const aoff = off < 0 ? -off : off;
        if (aoff > cone) continue;
        const angFrac = 1 - aoff / cone;
        if (d > maxRange * (0.55 + 0.45 * angFrac)) continue;
        let s = INPUT.SOFT_LOCK.W_STICK * angFrac +
                INPUT.SOFT_LOCK.W_DIST * (1 - d / maxRange);
        if (staggerBonus > 0 && world.hitstun[j] > 0) s += 0.6;
        if (s > bestScore) { bestScore = s; best = j; }
      }
    }
  }
  return best;
}

function dist2(world, a, b) {
  const dx = world.px[a] - world.px[b];
  const dy = world.py[a] - world.py[b];
  return dx * dx + dy * dy;
}

function turn(from, to, rate) {
  const r = rate || TURN_RATE;
  const d = bradDelta(to, from);
  if (d > r) return (from + r) & 0xffff;
  if (d < -r) return (from - r) & 0xffff;
  return to & 0xffff;
}
