// The hollows.
//
// Steering, the ring discipline, and the attack state machine. Everything an
// individual hollow does is here; everything about how many of them are ALLOWED
// to act is in tokens.js, and the split is deliberate — aggression throttling is
// a global property and hiding it inside per-agent AI is how horde combat turns
// to mush.
//
// Rings (⚑ §5.5, radii in body widths from the player):
//   ≤1.6   attack   — token holders only
//   1.6-4  approach — waiting for a slot. This band is where the mob lives.
//   4-9    loiter   — visible, passive
//   >9     pathing in on the flow field

import {
  ENCOUNTER, TOKENS, SIM, WORLD, TIER, TYPE, ST, EV, AGGRO, FLAG, LOD,
  ARCH, ARCH_SPEED, ENEMY, f60ToTicks, secToTicks, TELEGRAPH_F60,
} from './tuning.js';
import { atan2Brad, sin, cos, bradDelta, bradTurnToward } from './lut.js';
import { flowSample, agentNoise } from './flow.js';
import { tryLaunch, endAttack } from './tokens.js';
import { hollowSwing, updateThrown, killAgent } from './combat.js';
import { rngRange, rngNext } from './rng.js';
import { spawnFodder } from './spawn.js';
import { wakeAround } from './run.js';
import { hasFlag } from './stats.js';
import { targetOf } from './step.js';

const WINDUP_TICKS = f60ToTicks(TELEGRAPH_F60.crowdMelee);      // 7
const ACTIVE_TICKS = f60ToTicks(ENCOUNTER.ATTACK_ACTIVE_F60);   // 3
const RECOVER_TICKS = f60ToTicks(ENCOUNTER.ATTACK_RECOVER_F60); // 10
const TURN_RATE = 2600;                                          // brads per tick
const CRESCENT = 14200;                                          // ±78° from player facing

// Which of the hollow's three swings this one throws. Derived from the id, so it
// needs no storage and is identical on every machine. The view reads the same
// function to pick an animation, which is why the crowd doesn't punch in unison.
export function swingVariant(id) {
  return id % 3;
}

export function crowdUpdate(world, playerId) {
  const hi = world.hi;
  // ⚑ Stigma 25 SCENT: "hollows track you across the whole district". That line is
  // only a stigma if the DEFAULT is that they don't — so a hollow past AGGRO.RADIUS
  // has not noticed you and stands where it is until noise or proximity wakes it.
  // CO-OP: SCENT is per-hero, so it is read inside the loop against whichever
  // hero the hollow is actually coming for.
  const aggro2 = AGGRO.RADIUS * AGGRO.RADIUS;
  const multi = world.playerCount > 1;
  const attackR = TOKENS.RING.attack * SIM.BW;
  const loiterR = TOKENS.RING.loiter * SIM.BW;
  const dt = 1 / SIM.TICK_HZ;

  for (let i = 0; i < hi; i++) {
    if (!world.alive[i] || world.type[i] !== TYPE.HOLLOW) continue;
    if (world.freezeTicks[i] > 0) { world.freezeTicks[i]--; continue; }
    const st = world.state[i];
    // CO-OP: rebind "the player" for this agent to the hero it is hunting.
    const playerId = multi ? targetOf(world, i) : 0;
    const px = world.px[playerId];
    const py = world.py[playerId];
    const face = world.facing[playerId];
    const scent = hasFlag(world, playerId, FLAG.SCENT);

    // ---- states that own their own motion ----
    if (st === ST.GRABBED) continue;                 // the carrier moves it
    if (st === ST.THROWN) { updateThrown(world, i); continue; }
    if (st === ST.TUMBLE) {
      if (world.stT[i] > 0) world.stT[i]--;
      else {
        world.emit(EV.KILL, world.px[i], world.py[i], world.facing[i], 0, i);
        killAgent(world, i);
      }
      continue;
    }
    // ⚑ CRYO / BRAMBLE: bound hollows hold position and cannot act. Checked
    // before the attack machine so a frozen mid-windup swing never lands.
    if (world.bound[i] > 0) { world.vx[i] = 0; world.vy[i] = 0; continue; }
    if (world.hitstun[i] > 0) {
      world.hitstun[i]--;
      if (world.hitstun[i] === 0 && world.state[i] === ST.HITSTUN) world.state[i] = ST.SEEK;
      continue;                                      // knockback velocity carries it
    }
    if (world.cd[i] > 0) world.cd[i]--;

    // ⚑ CLINGER, attached: ride the hero. Position is glued each tick (the hero
    // moves, the pin comes along), and everything else about the pin — the slow,
    // the shake-off — lives on the PLAYER side in hero.js. Detach conditions are
    // there too; this branch only keeps the body where the teeth are.
    if (st === ST.CLING) {
      const ca = world.clingAng[i];
      world.px[i] = px + cos(ca) * CLING_DIST;
      world.py[i] = py + sin(ca) * CLING_DIST;
      world.vx[i] = 0; world.vy[i] = 0;
      world.facing[i] = (ca + 32768) & 0xffff;
      continue;
    }

    const dx = px - world.px[i];
    const dy = py - world.py[i];
    const d2 = dx * dx + dy * dy;

    if (!world.awake[i]) {
      if (scent || d2 <= aggro2) world.awake[i] = 1;
      else { world.vx[i] = 0; world.vy[i] = 0; continue; }
    }

    // ⚑ CHORUS-CALLER: never closes, never swings. It kites at the edge of the
    // loiter ring and SCREAMS on a timer — a wave arrives, and the room wakes.
    // §6.1 calls it the one fodder unit with kill-on-sight priority, and the way
    // to earn that label is to make ignoring it measurably expensive.
    if (world.arch[i] === ARCH.CHORUS) {
      chorusUpdate(world, i, playerId, dx, dy, d2, dt);
      continue;
    }

    const d = Math.sqrt(d2);
    const toPlayer = atan2Brad(dy, dx);

    // ---- the swing ----
    if (st === ST.WINDUP) {
      world.facing[i] = bradTurnToward(world.facing[i], toPlayer, TURN_RATE);
      if (world.stT[i] > 0) { world.stT[i]--; continue; }
      world.state[i] = ST.ACTIVE;
      world.stT[i] = ACTIVE_TICKS;
      hollowSwing(world, i, playerId);
      continue;
    }
    if (st === ST.ACTIVE) {
      if (world.stT[i] > 0) { world.stT[i]--; continue; }
      world.state[i] = ST.RECOVER;
      world.stT[i] = RECOVER_TICKS;
      continue;
    }
    if (st === ST.RECOVER) {
      if (world.stT[i] > 0) { world.stT[i]--; continue; }
      endAttack(world, i, secToTicks(rngRange(world.simRng,
        TOKENS.COOLDOWN.perEnemy[0], TOKENS.COOLDOWN.perEnemy[1])));
      world.state[i] = ST.SEEK;
      continue;
    }

    // ⚑ HOLD: the crowd wants the DOOR. Without this the mission has no stakes —
    // hollows path to the hero, so walking twenty units away means the shelter is
    // never touched and an abandoned door survives the night. Caught by the
    // "HOLD is losable" test, which is the mirror of "HOLD is winnable" and the
    // more important of the two.
    if (siege(world, i, dt)) continue;

    // ---- tier B: flow and integrate only. No ring discipline, no animation. ----
    if (world.tier[i] === TIER.B) {
      steerFlow(world, i, px, py, 1);
      continue;
    }
    if (world.tier[i] === TIER.C) continue;          // handled by the coarse pass

    // ---- ring discipline ----
    const holder = world.gridTok[i] > 0;

    if (holder) {
      // token holders bias into a crescent in FRONT of the player's facing, so
      // the fight stays where the camera is looking.
      let ang = toPlayer + 32768;                    // angle from player to me
      const off = bradDelta(ang, face);
      if (off > CRESCENT) ang = (face + CRESCENT) & 0xffff;
      else if (off < -CRESCENT) ang = (face - CRESCENT) & 0xffff;
      const tx = px + cos(ang) * attackR;
      const ty = py + sin(ang) * attackR;
      seekPoint(world, i, tx, ty, 1.0, dt);

      if (d <= attackR + WORLD.AGENT_R + WORLD.PLAYER_R + 0.25 &&
          world.cd[i] === 0 && tryLaunch(world, i, TYPE.HOLLOW, swingVariant(i))) {
        // ⚑ CLINGER: its "attack" is the pin. Gated on the SAME token machinery
        // as a swing — that is what bounds simultaneous pins to the grid budget
        // instead of letting ten of them dogpile the first mistake.
        if (world.arch[i] === ARCH.CLINGER && !world.pAirborne[playerId] &&
            world.pPins[playerId] < 3) {
          releaseAllTokens(world, i);
          world.state[i] = ST.CLING;
          world.clingAng[i] = (toPlayer + 32768) & 0xffff;   // hang where it bit
          // pPins is recomputed from ST.CLING in tokenUpdate — no increment here,
          // for the same reason the token pools are counted, not maintained
          world.emit(EV.CLING, world.px[i], world.py[i], toPlayer, 1, i);
        } else {
          world.state[i] = ST.WINDUP;
          world.stT[i] = WINDUP_TICKS;
          world.emit(EV.SWING, world.px[i], world.py[i], toPlayer, 1, i);
        }
      }
      world.facing[i] = bradTurnToward(world.facing[i], toPlayer, TURN_RATE);
      continue;
    }

    if (d < loiterR) {
      // waiting for a slot: hold a personal stand-off distance and mill.
      // The spread is per-agent and fixed, so the band reads as a crowd of
      // individuals rather than a ring of clones.
      const want = (2.1 + ((i * 37) % 11) * 0.19) * SIM.BW;
      const slack = 0.35;
      if (d > want + slack) {
        steerFlow(world, i, px, py, 1);
      } else if (d < want - slack) {
        moveDir(world, i, -dx / d, -dy / d, 0.55, dt);
      } else {
        // tangential drift — lateral separation without competing for attention
        const s = ((i & 1) ? 1 : -1) * 0.45;
        moveDir(world, i, -dy / d * s, dx / d * s, 1, dt);
      }
      world.facing[i] = bradTurnToward(world.facing[i], toPlayer, TURN_RATE);
      continue;
    }

    steerFlow(world, i, px, py, 1);
    world.facing[i] = bradTurnToward(world.facing[i], toPlayer, TURN_RATE);
  }
}

// The far crowd, round-robin at LOD.C_HZ. Coarse position only: no separation,
// no ring logic, no attack machine. They are walking to the party.
export function crowdCoarse(world, playerId, slot, slots) {
  const multi = world.playerCount > 1;
  for (let i = slot; i < world.hi; i += slots) {
    if (!world.alive[i] || world.type[i] !== TYPE.HOLLOW) continue;
    if (world.tier[i] !== TIER.C) continue;
    if (!world.awake[i]) continue;
    if (world.state[i] === ST.THROWN || world.state[i] === ST.GRABBED) continue;
    // ⚠️ the siege override belongs here too: kite far enough and the besiegers
    // drop to tier C, and without this they would abandon the door and follow.
    if (siege(world, i, 1 / LOD.C_HZ)) continue;
    // velocity persists between visits, so they walk at normal speed on a stale
    // heading rather than teleporting in bursts.
    const t = multi ? targetOf(world, i) : playerId;
    steerFlow(world, i, world.px[t], world.py[t], 1);
  }
}

function steerFlow(world, i, px, py, mul) {
  const ok = flowSample(world, i, px, py);
  let dx = world.sampleX;
  let dy = world.sampleY;
  if (!ok || (dx === 0 && dy === 0)) {
    dx = px - world.px[i];
    dy = py - world.py[i];
    const l = Math.sqrt(dx * dx + dy * dy);
    if (l > 1e-4) { dx /= l; dy /= l; }
  }
  // small deterministic heading noise so 700 hollows don't move as one organism
  const w = agentNoise(world, i) * 0.16;
  const nx = dx - dy * w;
  const ny = dy + dx * w;
  moveDir(world, i, nx, ny, mul, 1 / SIM.TICK_HZ);
  world.facing[i] = atan2Brad(ny, nx);
}

// A hollow closer to the besieged prop than to the hero goes for the prop and
// stands at its face. Damage is applied by the objective's own scan (one place,
// so the rate is tunable in one number) — this only owns the walking.
function siege(world, i, dt) {
  const s = world.siegeId;
  if (s < 0 || !world.alive[s]) return false;
  const sdx = world.px[s] - world.px[i];
  const sdy = world.py[s] - world.py[i];
  const sd2 = sdx * sdx + sdy * sdy;
  const t = targetOf(world, i);
  const pdx = world.px[t] - world.px[i];
  const pdy = world.py[t] - world.py[i];
  if (sd2 >= pdx * pdx + pdy * pdy) return false;      // the hero is nearer: normal rules

  const sd = Math.sqrt(sd2);
  if (sd > world.siegeR) seekPoint(world, i, world.px[s], world.py[s], 1, dt);
  else { world.vx[i] = 0; world.vy[i] = 0; }
  world.facing[i] = atan2Brad(sdy, sdx);
  return true;
}

const CLING_DIST = WORLD.PLAYER_R + WORLD.AGENT_R * 0.55;
const CHORUS_NEAR = 7;              // closer than this, it backs away
const CHORUS_FAR = 11;              // farther than this, it creeps in
const SCREAM_RANGE = 15;            // it only screams when you can hear it coming

function releaseAllTokens(world, i) {
  const own = targetOf(world, i);
  world.gridUsedP[own] -= world.gridTok[i];
  world.atkUsedP[own] -= world.atkTok[i];
  world.gridTok[i] = 0;
  world.atkTok[i] = 0;
  world.tokHold[i] = 0;
}

function chorusUpdate(world, i, playerId, dx, dy, d2, dt) {
  const d = Math.sqrt(d2) || 1;
  world.facing[i] = atan2Brad(dy, dx);

  if (d < CHORUS_NEAR) moveDir(world, i, -dx / d, -dy / d, 1, dt);
  else if (d > CHORUS_FAR) steerFlow(world, i, world.px[playerId], world.py[playerId], 0.8);
  else {
    // strafe: hold the band, keep moving, stay annoying to hit
    const s = ((i & 1) ? 1 : -1) * 0.7;
    moveDir(world, i, -dy / d * s, dx / d * s, 1, dt);
  }

  if (world.cd[i] === 0 && d < SCREAM_RANGE) {
    world.cd[i] = secToTicks(ENEMY.chorus.summonCd);
    world.emit(EV.SCREAM, world.px[i], world.py[i], world.facing[i], ENEMY.chorus.summonCount, i);
    // the scream is a real summon, not a mood: a wave spawns in a ring around
    // the CALLER, and the whole room turns its head
    let made = 0;
    for (let a = 0; a < 40 && made < ENEMY.chorus.summonCount; a++) {
      const ang = (rngNext(world.simRng) * 65535) | 0;
      const r = 4 + rngNext(world.simRng) * 5;
      const x = world.px[i] + cos(ang) * r;
      const y = world.py[i] + sin(ang) * r;
      if (x < 2 || y < 2 || x > WORLD.SIZE - 2 || y > WORLD.SIZE - 2) continue;
      if (world.solidAt(x, y)) continue;
      const id = spawnFodder(world, x, y, ARCH.HOLLOW);
      if (id >= 0) { world.awake[id] = 1; made++; }
    }
    wakeAround(world, world.px[i], world.py[i], 30);
  }
}

function seekPoint(world, i, tx, ty, mul, dt) {
  let dx = tx - world.px[i];
  let dy = ty - world.py[i];
  const l = Math.sqrt(dx * dx + dy * dy);
  if (l < 0.02) { world.vx[i] = 0; world.vy[i] = 0; return; }
  dx /= l; dy /= l;
  const speed = ARCH_SPEED[world.arch[i]] * world.gait[i] * mul;
  const cap = l / dt;
  const s = speed < cap ? speed : cap;
  world.vx[i] = dx * s;
  world.vy[i] = dy * s;
}

function moveDir(world, i, dx, dy, mul, dt) {
  const l = Math.sqrt(dx * dx + dy * dy);
  if (l < 1e-5) { world.vx[i] = 0; world.vy[i] = 0; return; }
  const speed = ARCH_SPEED[world.arch[i]] * world.gait[i] * mul;
  world.vx[i] = (dx / l) * speed;
  world.vy[i] = (dy / l) * speed;
}
