// The run: missions, the objective, and the two ways it ends.
//
// M2 ships ONE mission type — PURGE, destroy the relay-husk (§7.4). The relay is
// the right first objective because it is the plague's own vector: §2.3's best
// idea is that the Hollowing travels down the dependency, through the systems
// Cape Fall built to summon heroes. Killing a relay is the only thing in the game
// that permanently reduces the spread.
//
// A run ends two ways, and both produce a cover:
//   DAWN    — you cleared MISSION.BEFORE_FINALE relays and walked out
//   TURNED  — corruption hit 100, wherever you were standing
//   DOWN    — the hollows got you
//
// ⚑ §7.6: a loss should cost 8-12 minutes and a win 25-35. Cheap loss, expensive
// win — Slay the Spire's 18-million-run retention shape.

import { MISSION, TYPE, ST, TIER, EV, WORLD, SIM, STAT, COOP, secToTicks, f60ToTicks } from './tuning.js';
import { PA } from './world.js';
import { rngNext } from './rng.js';
import { sin, cos } from './lut.js';
import { bodyFits } from './arena.js';
import { rollOffer } from './mutations.js';
import { stat } from './stats.js';
import { OBJ, setupObjective, objectiveUpdate, setupKits, kitUpdate } from './objectives.js';
import { clearKits } from './kits.js';
import { recomputeStats } from './stats.js';
import { eliteUpdate } from './elites.js';

export const PHASE = { MISSION: 0, OFFER: 1, OVER: 2 };
export const RESULT = { NONE: 0, DAWN: 1, TURNED: 2, DOWN: 3 };

export function runInit(world) {
  world.phase = PHASE.MISSION;
  world.mission = 1;
  world.result = RESULT.NONE;
  world.relayId = -1;
  world.relayMaxHp = 0;
  world.turned = 0;
  world.runStartTick = 0;
  world.missionStartTick = 0;
  world.missionsFailed = 0;
}

// The one entry point for "a mission begins". M2 only ever had PURGE and called
// spawnRelay directly; the six types share this so nothing downstream has to know
// which one is running.
export function startMission(world, p, kind) {
  world.phase = PHASE.MISSION;
  world.missionStartTick = world.tick;
  setupObjective(world, p, kind === undefined ? OBJ.PURGE : kind);
  if (world.objKind === OBJ.PURGE) spawnRelay(world, p);
  // CLEARED AT THE START of a mission, not the end of one. A run that ends
  // mid-mission still has to draw its cover from a live world, and what the
  // hero was holding when they fell is part of that.
  clearKits(world);
  for (let q = 0; q < world.playerCount; q++) recomputeStats(world, q);
  setupKits(world, p);
}

// Place the relay somewhere the player has to walk to. Deterministic scan so two
// runs of the same seed put it in the same place.
export function spawnRelay(world, p) {
  const px = world.px[p];
  const py = world.py[p];
  let bestX = 0, bestY = 0, best = -1;

  for (let attempt = 0; attempt < 220; attempt++) {
    const ang = (rngNext(world.simRng) * 65535) | 0;
    const r = MISSION.RELAY_MIN_DIST + rngNext(world.simRng) * 12;
    const x = px + cos(ang) * r;
    const y = py + sin(ang) * r;
    if (x < 4 || y < 4 || x > WORLD.SIZE - 4 || y > WORLD.SIZE - 4) continue;
    if (!bodyFits(world, x, y)) continue;
    const d = (x - px) * (x - px) + (y - py) * (y - py);
    if (d > best) { best = d; bestX = x; bestY = y; }
    if (best > MISSION.RELAY_MIN_DIST * MISSION.RELAY_MIN_DIST) break;
  }
  if (best < 0) return -1;

  const id = world.spawn(TYPE.RELAY, bestX, bestY);
  if (id < 0) return -1;
  const hp = MISSION.RELAY_HP + (world.mission - 1) * MISSION.RELAY_HP_PER_MISSION;
  world.hp[id] = hp;
  world.relayMaxHp = hp;
  world.relayId = id;
  world.state[id] = ST.IDLE;
  world.tier[id] = TIER.A;
  world.gait[id] = 1;
  world.missionStartTick = world.tick;
  return id;
}

// Called from step(). Watches the objective and the two loss conditions.
export function runUpdate(world, p) {
  if (world.phase !== PHASE.MISSION) return;

  // corruption hit 100 → you turn, wherever you are. No grace, no walk-back.
  if (world.turned) {
    endRun(world, p, RESULT.TURNED);
    return;
  }
  if (world.hp[p] <= 0) {
    // ⚑ CO-OP: step() hands this a LIVING lead whenever one exists, so reaching
    // here with a dead p means the whole team is down. The guard stays anyway —
    // a run that ends because hero 0 fell while three teammates fought on would
    // be the single worst bug in the mode, and it should be impossible twice.
    if (livingHeroes(world) > 0) return;
    endRun(world, p, RESULT.DOWN);
    return;
  }

  // Field kits are objective-agnostic: they are on the board whatever the
  // mission is, so they are checked here rather than inside one objective.
  // ⚠️ No early return: an open choice must never stop the objective from
  // updating, or an unanswered one wedges the run. See step.js.
  kitUpdate(world);

  // the hunt target is the only enemy that steers itself
  if (world.objKind === OBJ.HUNT) eliteUpdate(world, p);

  let done;
  if (world.objKind === OBJ.PURGE) {
    const r = world.relayId;
    if (r < 0) return;
    if (world.alive[r] && world.hp[r] > 0) return;
    world.relayId = -1;
    done = true;
  } else {
    done = objectiveUpdate(world, p);
    // ⚑ A failed objective is not a dead run. The timer ran out, the shelter
    // fell — you walk away with nothing, and the district's clock keeps running.
    // §7.2 is explicit that the city is meant to be losable one block at a time.
    if (!done && world.objFail) { missionOver(world, p, false); return; }
    if (!done) return;
  }
  missionOver(world, p, true);
}

function missionOver(world, p, won) {
  if (won) {
    world.emit(EV.MISSION_DONE, world.px[p], world.py[p], 0, world.mission, p);
    // ⚑ CO-OP: the reward is the TEAM's. Everyone banks salvage, everyone heals,
    // and anyone still down is picked up — clearing the block is the checkpoint,
    // so a wipe-but-for-one still leaves four heroes for the next mission.
    for (let q = 0; q < world.playerCount; q++) {
      world.pSalvage[q] += MISSION.SALVAGE_PER_MISSION;
      if (world.hp[q] <= 0) { standUp(world, q); continue; }
      const heal = Math.round(world.pMaxHp[q] * MISSION.HEAL_ON_CLEAR);
      if (world.hp[q] < world.pMaxHp[q]) {
        world.hp[q] = Math.min(world.pMaxHp[q], world.hp[q] + heal);
        world.emit(EV.HEAL, world.px[q], world.py[q], 0, heal, q);
      }
    }
  } else {
    world.missionsFailed++;
    world.emit(EV.MISSION_FAILED, world.px[p], world.py[p], 0, world.mission, p);
  }

  if (world.mission >= MISSION.BEFORE_FINALE) {
    endRun(world, p, RESULT.DAWN);
    return;
  }

  // ⚑ CO-OP: the party picks in seat order, one screen at a time, everybody
  // watching. Widening the offer arrays to four independent rolls was the other
  // option and it touches the UI, the tests and the save shape for a mode nobody
  // has played yet; taking turns costs two fields and reads as a table moment.
  world.phase = PHASE.OFFER;
  world.offerSeat = p;
  rollOffer(world, p, stat(world, p, STAT.FORTUNE));
}

// The player has taken (or skipped) a card; start the next mission.
export function nextMission(world, p, kind) {
  world.mission++;
  world.offerN = 0;
  startMission(world, p, kind);
}

// ⚑ CO-OP -------------------------------------------------------------------

export function livingHeroes(world) {
  let n = 0;
  for (let q = 0; q < world.playerCount; q++) if (world.hp[q] > 0) n++;
  return n;
}

// Lowest-numbered hero still standing. Everything in the run layer that used to
// mean "the player" — the objective, the spawn ring, the HUD mirror — means this.
export function leadHero(world) {
  for (let q = 0; q < world.playerCount; q++) if (world.hp[q] > 0) return q;
  return 0;
}

function standUp(world, d) {
  const hp = Math.max(1, Math.round(world.pMaxHp[d] * COOP.REVIVE_HP_FRAC));
  world.hp[d] = hp;
  world.pRevive[d] = 0;
  world.pAction[d] = PA.FREE;
  world.pActionT[d] = 0;
  world.pIframe[d] = f60ToTicks(COOP.REVIVE_IFRAME_F60);
  world.emit(EV.REVIVE, world.px[d], world.py[d], 0, hp, d);
}

// Called every tick from step(). A downed hero is picked up by a teammate who
// simply STANDS on them — no button, because the button would be a second thing
// to press while something is eating you.
export function reviveUpdate(world) {
  const n = world.playerCount;
  if (n < 2) return;
  const need = secToTicks(COOP.REVIVE_SEC);
  const r2 = COOP.REVIVE_R * COOP.REVIVE_R;
  for (let d = 0; d < n; d++) {
    if (world.hp[d] > 0) { world.pRevive[d] = 0; continue; }
    let helper = -1;
    for (let q = 0; q < n; q++) {
      if (q === d || world.hp[q] <= 0) continue;
      const dx = world.px[q] - world.px[d];
      const dy = world.py[q] - world.py[d];
      if (dx * dx + dy * dy <= r2) { helper = q; break; }
    }
    // ⚠️ the progress DECAYS rather than resetting: a helper knocked off the
    // body for half a second should not lose ten seconds of work, and a reset
    // makes reviving inside a crowd flatly impossible instead of merely hard.
    if (helper < 0) { if (world.pRevive[d] > 0) world.pRevive[d]--; continue; }
    if (++world.pRevive[d] >= need) standUp(world, d);
  }
}

export function endRun(world, p, result) {
  if (world.phase === PHASE.OVER) return;
  world.phase = PHASE.OVER;
  world.result = result;
}

// The relay is a static, tokenless entity that bleeds infection into the district
// every tick it stands. It does not fight — the hollows around it do that.
export function relayUpdate(world) {
  const r = world.relayId;
  if (r < 0 || !world.alive[r]) return;
  world.vx[r] = 0;
  world.vy[r] = 0;
  // The relay calls for help: it keeps its own patch of the crowd awake, which is
  // why walking up to one is a fight rather than a chore.
  if ((world.tick & 15) === 0) wakeAround(world, world.px[r], world.py[r], 14);
}

// Noise wakes the room. Without SCENT a hollow past AGGRO.RADIUS has not noticed
// you; a kill, a throw, or a relay's signal pulls a patch of them in.
export function wakeAround(world, x, y, radius) {
  const r2 = radius * radius;
  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i] || world.type[i] !== TYPE.HOLLOW || world.awake[i]) continue;
    const dx = world.px[i] - x;
    const dy = world.py[i] - y;
    if (dx * dx + dy * dy <= r2) world.awake[i] = 1;
  }
}

export function runElapsedSec(world) {
  return (world.tick - world.runStartTick) / SIM.TICK_HZ;
}

// Everything the cover and the instrumentation log need.
export function runReport(world, p) {
  /* eslint-disable-next-line no-restricted-syntax -- run-end reporting, never in a tick */
  return {
    result: world.result,
    mission: world.mission,
    seed: world.seed,
    corruption: Math.round(world.pCorruption[p]),
    stigma: world.pStigma[p],
    kills: world.pKills[p],
    thrown: world.pThrows[p],
    bowled: world.pBowled[p],
    damageDealt: world.pDamageDealt[p],
    damageTaken: world.pDamageTaken[p],
    salvage: world.pSalvage[p],
    durationSec: Math.round(runElapsedSec(world)),
    offers: world.offersMade,
    hp: Math.max(0, world.hp[p]),
    maxHp: world.pMaxHp[p],
    chassis: world.pChassis[p],
  };
}
