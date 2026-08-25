// THE TURNED — the five elites. §6.2, the roster's whole personality.
//
// ⚑ The design rule everything here obeys: "you don't out-punch them. You
// exploit the fact that the power has no judgment behind it." Every elite is a
// state machine whose ATTACK is also its weakness, and the shared grammar is:
//
//   SEEK / LOITER   moving. Mostly safe to ignore.
//   WINDUP          the telegraph. Get out of the way.
//   ACTIVE          the power, running WITHOUT judgment.
//   RECOVER         the price. Every elite takes ELITE_VULN × damage here.
//
// The exploits, from the bible's table:
//   BRICK      immune to knockback; throws a wreck that kills ITS OWN horde.
//              Bait the throw into the crowd, then hit it in the recover.
//   SPEEDSTER  cannot steer mid-dash. A wall (or a WARDEN barrier) turns the
//              dash into a 2.4-second stun — the only real damage window.
//   BLASTER    the sweeping beam carves its own horde. Stand behind the crowd,
//              let it clear the room, punish the vent.
//   WARDEN     boxes YOU in with barriers. Break them from inside with melee,
//              or bowl a thrown hollow through the wall.
//   STALKER    invisible except when striking — but the horde PARTS around it.
//              Read the crowd, not the enemy.
//
// ⚠️ Elites keep their minds (§2.3). They talk — EV.SPEAK carries a line index;
// the TEXT lives view-side in meta/elitelines.js, because words are not sim
// state. No elite gets a villain speech; they plead, apologise, and keep killing
// you. That is the whole tragedy.

import {
  SIM, WORLD, TYPE, ST, TIER, EV, ELITE, ELITES, ELITE_ORDER, ELITE_VULN,
  BODY, BRICK, secToTicks, f60ToTicks,
} from './tuning.js';
import { atan2Brad, sin, cos, bradDelta } from './lut.js';
import { rngNext } from './rng.js';
import { damage, hitStop } from './combat.js';
import { lightFire } from './signatures.js';
import { wakeAround } from './run.js';
import { findOpenNear } from './arena.js';
import { stampEliteBarrier } from './barrierstamp.js';

export { ELITE, ELITES, ELITE_ORDER, ELITE_VULN };

const DT = 1 / SIM.TICK_HZ;

// ---------------------------------------------------------------- spawn

// One elite per HUNT. `kind` is stable per district (their district, their
// rules) — the same block always grieves the same hero.
export function spawnElite(world, p, kind, x, y) {
  const id = world.spawn(TYPE.TURNED, x, y);
  if (id < 0) return -1;
  const def = ELITES[ELITE_ORDER[kind]];
  world.arch[id] = kind;                 // arch doubles as elite kind for TURNED
  world.hp[id] = def.hp;
  world.state[id] = kind === ELITE.STALKER ? ST.LOITER : ST.SEEK;
  world.tier[id] = TIER.A;
  world.gait[id] = 1;
  world.awake[id] = 1;
  world.cd[id] = secToTicks(def.firstIn);
  world.huntId = id;
  world.objTotal = 1;
  world.elSpoke = 0;
  world.emit(EV.SPEAK, x, y, kind, 0, id);          // line 0: they see you
  return id;
}

// ---------------------------------------------------------------- update

// Called from runUpdate while a hunt target is alive. One elite at a time, so
// none of this is in the per-agent hot path.
export function eliteUpdate(world, lead) {
  const h = world.huntId;
  if (h < 0 || !world.alive[h]) return;
  // ⚠️⚠️ THIS LINE USED TO ONLY READ THE COUNTER, NEVER TICK IT DOWN. Nothing else
  // decrements an elite's freeze — the crowd loop only walks TYPE.HOLLOW and the
  // hero loop only walks players — so a LOCAL hit-stop on an elite froze it
  // PERMANENTLY. It was unreachable only because every hit-stop an elite could
  // receive happened to be scoped GLOBAL; the moment `heavy` and `eliteHit` were
  // demoted to LOCAL (see HITSTOP.BY_EVENT), one hit disabled the boss forever
  // and its own test caught it: the brick never threw again.
  if (world.freezeTicks[h] > 0) { world.freezeTicks[h]--; return; }

  // ⚑ CO-OP: an elite is a duel, and in co-op the duel is with whoever walked
  // into range. Re-picked every tick on purpose — a windup that has already
  // committed to a POSITION stays committed (they all store coordinates, not
  // ids), so this changes who gets swatted, not where the attack lands.
  let p = lead;
  if (world.playerCount > 1) {
    let bd = Infinity;
    for (let q = 0; q < world.playerCount; q++) {
      if (world.hp[q] <= 0) continue;
      const dx = world.px[q] - world.px[h];
      const dy = world.py[q] - world.py[h];
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; p = q; }
    }
    if (bd === Infinity) return;                     // everyone is down
  }

  speakOnThresholds(world, p, h);
  wreckUpdate(world, p);

  // a long stun (the speedster's wall) is spent in RECOVER with stT — hitstun
  // does not gate elites, or fast weapons would stunlock the whole roster
  if (world.hitstun[h] > 0) world.hitstun[h] = Math.min(world.hitstun[h], 2);

  const kind = world.arch[h];
  if (kind === ELITE.BRICK) brickUpdate(world, p, h);
  else if (kind === ELITE.SPEEDSTER) speedsterUpdate(world, p, h);
  else if (kind === ELITE.BLASTER) blasterUpdate(world, p, h);
  else if (kind === ELITE.WARDEN) wardenUpdate(world, p, h);
  else stalkerUpdate(world, p, h);
}

function speakOnThresholds(world, p, h) {
  const def = ELITES[ELITE_ORDER[world.arch[h]]];
  const f = world.hp[h] / def.hp;
  if (f < 0.5 && !(world.elSpoke & 1)) {
    world.elSpoke |= 1;
    world.emit(EV.SPEAK, world.px[h], world.py[h], world.arch[h], 1, h);
  }
  if (f < 0.15 && !(world.elSpoke & 2)) {
    world.elSpoke |= 2;
    world.emit(EV.SPEAK, world.px[h], world.py[h], world.arch[h], 2, h);
  }
}

// ⚠️ EVERY elite hit on the player goes through here, and the iframes are the
// whole point. The first draft called damage() raw, so the speedster's dash —
// overlapping the hero for ~3 ticks — dealt 20 damage PER TICK and killed a
// full-health hero in one pass. hollowSwing has granted on-hit iframes since
// M1; the elites were the only attackers in the game that skipped them.
function hurtPlayer(world, p, h, dmg) {
  if (world.pIframe[p] > 0 || world.pAirborne[p]) return false;
  damage(world, p, dmg, world.px[h], world.py[h], 'heavy', 'playerHit', false);
  world.pDamageTaken[p] += dmg;
  world.pIframe[p] = f60ToTicks(BRICK.IFRAME_ON_HIT_F60);
  return true;
}

// Shared: walk straight at a point at `speed`, face it.
function walkTo(world, h, tx, ty, speed) {
  const dx = tx - world.px[h];
  const dy = ty - world.py[h];
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  world.vx[h] = (dx / d) * speed;
  world.vy[h] = (dy / d) * speed;
  world.facing[h] = atan2Brad(dy, dx);
  return d;
}

// Shared: every elite hurts to stand next to, whatever its speciality — a swat,
// not a combo. Without this the WARDEN and BLASTER could be hugged to death.
function swat(world, p, h, def) {
  if (world.elSwatT > 0) world.elSwatT--;
  const dx = world.px[p] - world.px[h];
  const dy = world.py[p] - world.py[h];
  const reach = def.reach * SIM.BW + WORLD.AGENT_R + WORLD.PLAYER_R;
  if (dx * dx + dy * dy > reach * reach) return false;
  if (world.elSwatT > 0) return true;
  world.elSwatT = secToTicks(def.swatEvery);
  hurtPlayer(world, p, h, def.swat);
  world.emit(EV.SWING, world.px[h], world.py[h], world.facing[h], 1, h);
  return true;
}

// ---------------------------------------------------------------- BRICK

// ⚑ "Throws vehicles, immune to knockback. Too slow to corner you; bait its
// throw into its own horde." The wreck kills hollows in its path AND in the
// blast — the crowd is the brick's own worst enemy, which is the point.
function brickUpdate(world, p, h) {
  const def = ELITES.brick;
  const st = world.state[h];

  if (st === ST.WINDUP) {
    world.vx[h] = 0; world.vy[h] = 0;
    // track the player through most of the windup, lock near the end — dodging
    // the wreck is a read, not a twitch
    if (world.stT[h] > 8) {
      world.facing[h] = atan2Brad(world.py[p] - world.py[h], world.px[p] - world.px[h]);
    }
    if (--world.stT[h] > 0) return;
    launchWreck(world, h, def);
    world.state[h] = ST.RECOVER;
    world.stT[h] = secToTicks(def.recoverSec);
    return;
  }
  if (st === ST.RECOVER) {
    world.vx[h] = 0; world.vy[h] = 0;
    if (--world.stT[h] <= 0) world.state[h] = ST.SEEK;
    return;
  }

  if (world.cd[h] > 0) world.cd[h]--;
  const d = walkTo(world, h, world.px[p], world.py[p], def.speed);
  if (world.cd[h] === 0 && d > 5 && d < 22) {
    world.cd[h] = secToTicks(def.throwEvery);
    world.state[h] = ST.WINDUP;
    world.stT[h] = secToTicks(def.throwWindup);
    world.emit(EV.WRECK, world.px[h], world.py[h], world.facing[h], 0, h);
    return;
  }
  swat(world, p, h, def);
}

function launchWreck(world, h, def) {
  world.elWreckLive = 1;
  world.elWreckX = world.px[h];
  world.elWreckY = world.py[h];
  world.elWreckVX = cos(world.facing[h]) * def.wreckSpeed;
  world.elWreckVY = sin(world.facing[h]) * def.wreckSpeed;
  world.elWreckT = def.wreckRange / def.wreckSpeed;
  world.emit(EV.WRECK, world.px[h], world.py[h], world.facing[h], 1, h);
}

function wreckUpdate(world, p) {
  if (!world.elWreckLive) return;
  const def = ELITES.brick;
  const nx = world.elWreckX + world.elWreckVX * DT;
  const ny = world.elWreckY + world.elWreckVY * DT;
  world.elWreckT -= DT;

  // it flattens the crowd along its whole flight — the exploit made visible
  crowdDamageAround(world, nx, ny, 1.3, def.wreckCrowdDmg);

  const dx = world.px[p] - nx;
  const dy = world.py[p] - ny;
  const nearPlayer = dx * dx + dy * dy < 1.4;
  const boom = world.elWreckT <= 0 || world.solidAt(nx, ny) || nearPlayer;
  world.elWreckX = nx;
  world.elWreckY = ny;
  if (!boom) return;

  world.elWreckLive = 0;
  crowdDamageAround(world, nx, ny, def.wreckR, def.wreckCrowdDmg);
  const bx = world.px[p] - nx;
  const by = world.py[p] - ny;
  if (bx * bx + by * by < def.wreckR * def.wreckR) {
    hurtPlayer(world, p, world.huntId >= 0 ? world.huntId : p, def.wreckDmg);
  }
  hitStop(world, 'throwImpact', -1, -1, 1);
  world.emit(EV.BLAST, nx, ny, 0, def.wreckR, -1);
  wakeAround(world, nx, ny, 20);
}

// ---------------------------------------------------------------- SPEEDSTER

// ⚑ "Closes any gap instantly; damaging afterimage trail. It cannot steer —
// bait it into a wall." A dash that connects with a WALL is a 2.4s stun at
// ELITE_VULN; a dash that merely misses costs it half a second.
function speedsterUpdate(world, p, h) {
  const def = ELITES.speedster;
  const st = world.state[h];

  if (st === ST.WINDUP) {
    world.vx[h] = 0; world.vy[h] = 0;
    world.facing[h] = atan2Brad(world.py[p] - world.py[h], world.px[p] - world.px[h]);
    if (--world.stT[h] > 0) return;
    // ⚑ the heading LOCKS here. Everything after this line is physics.
    world.elDirX = cos(world.facing[h]);
    world.elDirY = sin(world.facing[h]);
    world.state[h] = ST.ACTIVE;
    world.stT[h] = secToTicks(def.dashRange / def.dashSpeed);
    return;
  }

  if (st === ST.ACTIVE) {
    const nx = world.px[h] + world.elDirX * def.dashSpeed * DT;
    const ny = world.py[h] + world.elDirY * def.dashSpeed * DT;
    // the afterimage: a short-lived burn along the line, and it carves the
    // horde as much as it threatens you
    if ((world.tick & 1) === 0) {
      lightFire(world, world.px[h], world.py[h], 0.9, def.trailDps,
        secToTicks(def.trailSec), -1);
    }
    const pdx = world.px[p] - nx;
    const pdy = world.py[p] - ny;
    if (pdx * pdx + pdy * pdy < 1.2) hurtPlayer(world, p, h, def.dashDmg);
    if (world.solidAt(nx, ny)) {
      // ⚑ THE EXPLOIT. Full stop, long recover, and the vuln multiplier.
      world.vx[h] = 0; world.vy[h] = 0;
      world.state[h] = ST.RECOVER;
      world.stT[h] = secToTicks(def.stunSec);
      hitStop(world, 'eliteHit', h, -1, 1);
      world.emit(EV.SPEAK, world.px[h], world.py[h], ELITE.SPEEDSTER, 3, h);
      return;
    }
    world.px[h] = nx;
    world.py[h] = ny;
    if (--world.stT[h] <= 0) {
      world.state[h] = ST.RECOVER;
      world.stT[h] = secToTicks(0.5);                // a miss costs, a wall costs MORE
    }
    return;
  }

  if (st === ST.RECOVER) {
    world.vx[h] = 0; world.vy[h] = 0;
    if (--world.stT[h] <= 0) world.state[h] = ST.SEEK;
    return;
  }

  // orbit at range, then commit
  if (world.cd[h] > 0) world.cd[h]--;
  orbit(world, p, h, def.orbit, def.cruise);
  const dx = world.px[p] - world.px[h];
  const dy = world.py[p] - world.py[h];
  if (world.cd[h] === 0 && dx * dx + dy * dy < def.dashRange * def.dashRange * 0.7) {
    world.cd[h] = secToTicks(def.dashEvery);
    world.state[h] = ST.WINDUP;
    world.stT[h] = secToTicks(def.windupSec);
  }
}

// ---------------------------------------------------------------- BLASTER

// ⚑ "Uncontrolled sweeping beam. The beam carves its own horde — use it as your
// weapon, stand behind the crowd." The sweep is authored to be survivable by
// MOVING WITH it and lethal to anything mindless standing in it.
function blasterUpdate(world, p, h) {
  const def = ELITES.blaster;
  const st = world.state[h];

  if (st === ST.WINDUP) {
    world.vx[h] = 0; world.vy[h] = 0;
    world.facing[h] = atan2Brad(world.py[p] - world.py[h], world.px[p] - world.px[h]);
    if (--world.stT[h] > 0) return;
    world.state[h] = ST.ACTIVE;
    world.stT[h] = secToTicks(def.sweepSec);
    world.elAux = -def.sweepArc / 2;                 // sweep angle offset, brads
    return;
  }

  if (st === ST.ACTIVE) {
    world.vx[h] = 0; world.vy[h] = 0;
    const total = secToTicks(def.sweepSec);
    world.elAux += def.sweepArc / total;
    const ang = (world.facing[h] + world.elAux) & 0xffff;
    beamLine(world, p, h, ang, def);
    world.emit(EV.SWEEP, world.px[h], world.py[h], ang, def.beamRange, h);
    if (--world.stT[h] <= 0) {
      world.state[h] = ST.RECOVER;                   // the vent
      world.stT[h] = secToTicks(def.ventSec);
      world.emit(EV.SPEAK, world.px[h], world.py[h], ELITE.BLASTER, 3, h);
    }
    return;
  }

  if (st === ST.RECOVER) {
    world.vx[h] = 0; world.vy[h] = 0;
    if (--world.stT[h] <= 0) world.state[h] = ST.SEEK;
    return;
  }

  if (world.cd[h] > 0) world.cd[h]--;
  const d = walkTo(world, h, world.px[p], world.py[p], def.speed);
  if (d < def.holdAt) { world.vx[h] = 0; world.vy[h] = 0; }
  if (world.cd[h] === 0 && d < def.beamRange * 0.9) {
    world.cd[h] = secToTicks(def.sweepEvery);
    world.state[h] = ST.WINDUP;
    world.stT[h] = secToTicks(def.windupSec);
  }
  swat(world, p, h, def);
}

// March down the beam, killing what it touches. The horde dies wholesale; the
// player takes survivable-but-serious ticks.
function beamLine(world, p, h, ang, def) {
  const ux = cos(ang);
  const uy = sin(ang);
  const x0 = world.px[h];
  const y0 = world.py[h];
  for (let t = 1.2; t < def.beamRange; t += 0.6) {
    const x = x0 + ux * t;
    const y = y0 + uy * t;
    if (world.solidAt(x, y)) break;
    crowdDamageAround(world, x, y, 0.75, Math.max(1, Math.round(def.beamDpsCrowd * DT)));
    const dx = world.px[p] - x;
    const dy = world.py[p] - y;
    // the beam ticks THROUGH the iframe cadence: standing in it costs one hit
    // per iframe window, which is exactly the survivable-but-serious §6.2 asks for
    if (dx * dx + dy * dy < 0.9) hurtPlayer(world, p, h, Math.round(def.beamDpsPlayer * 0.28));
  }
}

// ---------------------------------------------------------------- WARDEN

// ⚑ "Throws barriers up around YOU, boxing you in with the horde. Break the
// barrier from inside, or grab a hollow and throw it through." The box is four
// real barriers in the cost grid — the flow field notices, the crowd pours
// through the gap you make.
function wardenUpdate(world, p, h) {
  const def = ELITES.warden;
  const st = world.state[h];

  if (st === ST.WINDUP) {
    world.vx[h] = 0; world.vy[h] = 0;
    if (--world.stT[h] > 0) return;
    castBox(world, p, def);
    world.state[h] = ST.RECOVER;
    world.stT[h] = secToTicks(def.recoverSec);
    world.emit(EV.BOX, world.px[p], world.py[p], 0, def.boxDist, h);
    return;
  }
  if (st === ST.RECOVER) {
    world.vx[h] = 0; world.vy[h] = 0;
    if (--world.stT[h] <= 0) world.state[h] = ST.SEEK;
    return;
  }

  if (world.cd[h] > 0) world.cd[h]--;
  // it KITES: holds the band, drifts sideways, never lets you corner it easily
  orbit(world, p, h, def.holdAt, def.speed);
  const dx = world.px[p] - world.px[h];
  const dy = world.py[p] - world.py[h];
  if (world.cd[h] === 0 && dx * dx + dy * dy < 20 * 20 && !world.pAirborne[p]) {
    world.cd[h] = secToTicks(def.boxEvery);
    world.state[h] = ST.WINDUP;
    world.stT[h] = secToTicks(def.windupSec);
  }
  swat(world, p, h, def);
}

const BOX_DX = new Float32Array([1, -1, 0, 0]);
const BOX_DY = new Float32Array([0, 0, 1, -1]);

function castBox(world, p, def) {
  for (let k = 0; k < 4; k++) {
    const x = world.px[p] + BOX_DX[k] * def.boxDist;
    const y = world.py[p] + BOX_DY[k] * def.boxDist;
    if (world.solidAt(x, y)) continue;
    const bid = world.spawn(TYPE.BARRIER, x, y);
    if (bid < 0) continue;
    world.arch[bid] = 1;                             // 1 = an ELITE barrier: breakable
    world.hp[bid] = def.barrierHp;
    world.state[bid] = ST.IDLE;
    world.tier[bid] = TIER.A;
    world.stT[bid] = secToTicks(def.barrierSec);
    stampEliteBarrier(world, x, y, 3, true);
    world.emit(EV.BARRIER, x, y, 0, 3, bid);
  }
}

// Elite barriers expire by timer or by damage. Player-warden barriers have
// their own lifecycle in hero.js; these are the HOSTILE ones.
// ⚠️ Called from step(), NOT from eliteUpdate: kill the warden and its walls
// must still crumble on schedule. Tied to the elite's update, a box cast the
// tick before the warden died stood forever.
export function eliteBarriersUpdate(world) {
  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i] || world.type[i] !== TYPE.BARRIER || world.arch[i] !== 1) continue;
    if (world.stT[i] > 0 && world.hp[i] > 0) { world.stT[i]--; continue; }
    stampEliteBarrier(world, world.px[i], world.py[i], 3, false);
    world.emit(EV.KILL, world.px[i], world.py[i], 0, 0, i);
    world.kill(i);
  }
}

// ---------------------------------------------------------------- STALKER

// ⚑ "Invisible, hunts you across the mission, appears only to strike. The horde
// parts around it — read the crowd, not the enemy." Hidden = LOITER/SEEK; the
// renderer draws nothing. The parting is REAL sim displacement, so the tell is
// honest and costs the stalker its own cover.
function stalkerUpdate(world, p, h) {
  const def = ELITES.stalker;
  const st = world.state[h];

  // the crowd shies away from where it actually is, hidden or not
  partCrowd(world, h, def.partRadius);

  if (st === ST.WINDUP) {
    world.vx[h] = 0; world.vy[h] = 0;
    world.facing[h] = atan2Brad(world.py[p] - world.py[h], world.px[p] - world.px[h]);
    if (--world.stT[h] > 0) return;
    const dx = world.px[p] - world.px[h];
    const dy = world.py[p] - world.py[h];
    const reach = def.reach * SIM.BW + WORLD.AGENT_R + WORLD.PLAYER_R;
    if (dx * dx + dy * dy < reach * reach) hurtPlayer(world, p, h, def.strikeDmg);
    world.state[h] = ST.RECOVER;                     // visible, and paying for it
    world.stT[h] = secToTicks(def.recoverSec);
    return;
  }
  if (st === ST.RECOVER) {
    world.vx[h] = 0; world.vy[h] = 0;
    if (--world.stT[h] <= 0) world.state[h] = ST.LOITER;
    return;
  }

  if (st === ST.SEEK) {
    // committed: glide to the strike point behind the player
    const ang = (world.facing[p] + 32768) & 0xffff;
    const tx = world.px[p] + cos(ang) * 1.6;
    const ty = world.py[p] + sin(ang) * 1.6;
    const d = walkTo(world, h, tx, ty, def.speed);
    if (d < 0.8) {
      world.state[h] = ST.WINDUP;
      world.stT[h] = secToTicks(def.windupSec);
      world.emit(EV.SPEAK, world.px[h], world.py[h], ELITE.STALKER, 3, h);
    }
    return;
  }

  // hidden orbit
  if (world.cd[h] > 0) world.cd[h]--;
  orbit(world, p, h, def.orbit, def.speed * 0.7);
  if (world.cd[h] === 0) {
    world.cd[h] = secToTicks(def.strikeEvery);
    world.state[h] = ST.SEEK;
  }
}

function partCrowd(world, h, radius) {
  const r2 = radius * radius;
  const x = world.px[h];
  const y = world.py[h];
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
        if (!world.alive[j] || world.type[j] !== TYPE.HOLLOW) continue;
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const push = 0.08 * (1 - d / radius);
        world.px[j] += (dx / d) * push;
        world.py[j] += (dy / d) * push;
      }
    }
  }
}

// ---------------------------------------------------------------- shared

function orbit(world, p, h, band, speed) {
  const dx = world.px[h] - world.px[p];
  const dy = world.py[h] - world.py[p];
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  let mx, my;
  if (d > band + 1.5) { mx = -dx / d; my = -dy / d; }
  else if (d < band - 1.5) { mx = dx / d; my = dy / d; }
  else {
    const s = (world.huntId & 1) ? 1 : -1;
    mx = (-dy / d) * s;
    my = (dx / d) * s;
  }
  world.vx[h] = mx * speed;
  world.vy[h] = my * speed;
  world.facing[h] = atan2Brad(world.py[p] - world.py[h], world.px[p] - world.px[h]);
}

function crowdDamageAround(world, x, y, r, dmg) {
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
        if (world.type[j] === TYPE.TURNED) continue;   // its own kind is spared
        if (world.state[j] === ST.GRABBED) continue;
        const dx = world.px[j] - x;
        const dy = world.py[j] - y;
        if (dx * dx + dy * dy > r2) continue;
        damage(world, j, dmg, x, y, 'heavy', 'crowdChip', false, -1);
      }
    }
  }
}

// Which elite haunts which district: stable, so the same block always grieves
// the same hero. Falls back to a seeded roll for arenas without a district.
export function eliteForDistrict(world) {
  if (world.districtIx >= 0) return world.districtIx % 5;
  return (rngNext(world.simRng) * 5) | 0;
}

export function placeElite(world, p) {
  const kind = (world.eliteForce >= 0) ? world.eliteForce : eliteForDistrict(world);
  if (!findOpenNear(world, world.px[p], world.py[p], 20, 34)) return -1;
  return spawnElite(world, p, kind, world.openX, world.openY);
}

export { bradDelta };
