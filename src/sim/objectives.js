// The six mission types.
//
// ⚑ §7.4. Three to six minutes each, eight to twelve a run. The purge shipped in
// M2; these are the other five, and the point of having six is that each one
// exercises a system the others do not:
//
//   PURGE       destroy the relay-husk        — the only PERMANENT cut to the clock
//   EXTRACTION  walk civilians to the shelter — escort. They are slow and they die
//   HOLD        defend the shelter, 3 waves   — a density spike with no exit
//   SUPPLY      take caches on a timer        — no rescues. Pure greed.
//   HUNT        put down a turned hero        — one enemy that is not a hollow
//   SIGNAL      recover Vane's data           — the spine; skipping costs the ending
//
// ⚠️ HUNT's target is a PLACEHOLDER TURNED HERO: an upscaled body with a name and
// real HP that ignores the token pools entirely. M5 builds the actual roster of
// five with bespoke kill conditions. It is here because a mission type that does
// not exist cannot be tuned, and the SHAPE of the fight is testable without the
// content.
//
// ⚠️ Everything in here obeys the sim rules: no Math.random, no trig, no object or
// array literals inside a function. Placement uses findOpenNear (LUT + simRng).

import {
  TYPE, ST, TIER, EV, WORLD, SIM, CORRUPTION, MISSION, secToTicks,
} from './tuning.js';
import { findOpenNear } from './arena.js';
import { atan2Brad } from './lut.js';
import { seedCrowd } from './spawn.js';
import { buildStaticField, staticSample } from './flow.js';
import { KIT_RULES, rollKit } from './kits.js';
import { wakeAround } from './run.js';
import { placeElite, ELITES, ELITE_ORDER } from './elites.js';

export const OBJ = {
  PURGE: 0, EXTRACTION: 1, HOLD: 2, SUPPLY: 3, HUNT: 4, SIGNAL: 5,
};
export const OBJ_ORDER = ['purge', 'extraction', 'hold', 'supply', 'hunt', 'signal'];

// ⚑ Tuned to Appendix A's clock, not to feel — nobody has played these yet, and
// the README says so. Numbers here are first drafts with a reason attached.
export const OBJ_TUNING = {
  // civilians: 6 × ~25s of walking ≈ the 3-6 minute budget
  extraction: { civilians: 6, speed: 2.0, hp: 40, followR: 5.0, shelterR: 3.2,
    hurtEvery: 10, hurtMax: 3, minR: 10, maxR: 30 },
  // 3 waves × 22s ≈ a 71-second mission.
  //
  // ⚠️ THE SHELTER DAMAGE RULE WAS WRONG TWICE, and the second version was worse
  // than it looked. It applied `min(besiegers, hurtMax)` damage per window with
  // hurtMax 3 — a FLAT CAP, which the siege saturates instantly. Measured mean
  // besiegers over a whole mission: 18 with the hero body-blocking the door, 119
  // with the hero walked away. A 6.6x difference in pressure, and the cap threw
  // all of it away: defending was worth 42 hp across the entire mission, and an
  // abandoned door still finished the night at 29% health.
  //
  // So damage is PER hurtPer BESIEGERS, and the cap only exists to stop a freak
  // pile-up one-shotting it.
  //
  // ⚠️⚠️ AND THEN IT WAS TUNED AGAINST THE WRONG BOARD, TWICE.
  //   1. The first sweep ran at `population: 0` — only the three scripted waves.
  //      It produced hp 600 / per 6, which looked perfect and failed at wave 1
  //      the first time a human loaded the page, because main.js seeds 260
  //      hollows and leaves the director on: four times the crowd it ever saw.
  //   2. The RE-sweep was also wrong, because the `world.phase` collision (see
  //      spawn.js) was silently ending every mission at 50s instead of 71s. Its
  //      numbers described a mission two thirds the real length.
  // Measured a third time, live population, correct clock, five seeds: defended
  // finishes at 21-30% health, abandoned is gone in 38-50s against a 71-second
  // mission. TUNE AN OBJECTIVE AT THE POPULATION AND THE DURATION IT SHIPS AT.
  hold: { waves: 3, waveGap: 22, waveSize: 34, firstWave: 5, shelterHp: 1000,
    shelterR: 3.6, hurtEvery: 15, hurtPer: 12, hurtMax: 30, minR: 5, maxR: 10 },
  supply: { caches: 5, seconds: 100, radius: 1.8, salvage: 14, minR: 14, maxR: 38 },
  signal: { caches: 3, seconds: 120, radius: 1.8, salvage: 8, minR: 16, maxR: 40 },
  // ⚑ §2.3: they are not evil, they are ILL, and they keep their minds. No elite
  // ever gets a villain speech. The fight is a tragedy with a health bar.
  hunt: { hp: 900, speed: 3.2, damage: 14, reach: 2.2, swingEvery: 2.4,
    minR: 20, maxR: 34 },
};

const CIV_RELIEF = CORRUPTION.RESCUE_PER_10 / 10;   // −0.5 corruption per civilian

// ---------------------------------------------------------------- setup

export function setupObjective(world, p, kind) {
  world.objKind = kind;
  world.objDone = 0;
  world.objTotal = 0;
  world.objTimer = 0;
  world.objFail = 0;
  world.shelterId = -1;
  world.huntId = -1;
  world.cacheN = 0;
  world.civN = 0;
  world.holdWave = 0;
  world.siegeId = -1;
  world.siegeR = 0;

  switch (kind) {
    case OBJ.EXTRACTION: setupExtraction(world, p); break;
    case OBJ.HOLD: setupHold(world, p); break;
    case OBJ.SUPPLY: setupCaches(world, p, OBJ_TUNING.supply); break;
    case OBJ.SIGNAL: setupCaches(world, p, OBJ_TUNING.signal); break;
    case OBJ.HUNT: setupHunt(world, p); break;
    default: break;                      // PURGE places its relay in run.js
  }
}

// A fixture: static, in the spatial hash so bodies collide with it, immovable in
// separation (see FIXTURE in separation.js), and never steered.
function fixture(world, type, x, y, hp) {
  const id = world.spawn(type, x, y);
  if (id < 0) return -1;
  world.hp[id] = hp;
  world.state[id] = ST.IDLE;
  world.tier[id] = TIER.A;
  world.gait[id] = 1;
  return id;
}

// ⚑ EXTRACTION. "They're slow, they panic, they die. Pays corruption relief."
// §4.3: being an actual hero is the cure, and this is the mission that says so.
function setupExtraction(world, p) {
  const T = OBJ_TUNING.extraction;
  if (findOpenNear(world, world.px[p], world.py[p], 18, 28)) {
    world.shelterId = fixture(world, TYPE.SHELTER, world.openX, world.openY, 9999);
    buildStaticField(world, world.openX, world.openY);
  }
  world.objTotal = T.civilians;
  for (let i = 0; i < T.civilians; i++) {
    if (!findOpenNear(world, world.px[p], world.py[p], T.minR, T.maxR)) continue;
    const id = fixture(world, TYPE.CIVILIAN, world.openX, world.openY, T.hp);
    if (id < 0) continue;
    world.civN++;
  }
}

// ⚑ HOLD. A density spike with no exit: the shelter is close, so you cannot
// kite away from it, and the waves land on IT rather than on you.
function setupHold(world, p) {
  const T = OBJ_TUNING.hold;
  if (findOpenNear(world, world.px[p], world.py[p], T.minR, T.maxR)) {
    world.shelterId = fixture(world, TYPE.SHELTER, world.openX, world.openY, T.shelterHp);
    world.siegeId = world.shelterId;
    world.siegeR = T.shelterR;
  }
  world.objTotal = T.waves;
  world.objTimer = secToTicks(T.firstWave);
}

// ⚑ SUPPLY / SIGNAL. No rescues, no relay — a timer and your own greed.
// Field-kit crates, on EVERY mission regardless of objective. They reuse
// TYPE.CACHE with arch = 1 rather than taking a new entity type: a field kit IS
// a supply crate, it draws with the same sprite, and the objective's own cache
// scan filters on arch === 0 so the two can never be confused.
// Is this crate a field kit (true) or the objective's own cache (false)?
// ⚠️ Every scan over TYPE.CACHE must go through one of these two. The type is
// shared so the sprite and the prop layer are shared; the MEANING is not.
export function isKit(world, i) { return world.arch[i] === 1; }
export function isObjectiveCache(world, i) { return world.arch[i] === 0; }

export function setupKits(world, p) {
  // THE BANK's DEEPER POCKETS adds crates; it never makes them richer.
  const n = Math.min(world.kitIds.length, KIT_RULES.perMission + (world.kitsBonus | 0));
  world.kitN = 0;
  for (let i = 0; i < n; i++) {
    if (!findOpenNear(world, world.px[p], world.py[p], KIT_RULES.minR, KIT_RULES.maxR)) continue;
    const id = fixture(world, TYPE.CACHE, world.openX, world.openY, 1);
    if (id < 0) continue;
    world.arch[id] = 1;
    world.kitIds[world.kitN++] = id;
  }
}

// Walk onto one and the choice opens. Checked for every living hero, so it
// works in co-op and on any objective.
export function kitUpdate(world) {
  if (world.kitOpen || world.kitGrace > 0 || world.kitN === 0) return;
  const r = KIT_RULES.pickupR + WORLD.PLAYER_R;
  const r2 = r * r;
  // ⚠️ Walks world.kitIds, NOT the entity list. This runs every tick and the
  // first version scanned all ~2000 slots to find three crates — the p99 budget
  // test noticed immediately.
  for (let k = 0; k < world.kitN; k++) {
    const i = world.kitIds[k];
    if (!world.alive[i] || world.type[i] !== TYPE.CACHE || world.arch[i] !== 1) {
      world.kitIds[k] = world.kitIds[--world.kitN];   // recycled out from under us
      k--;
      continue;
    }
    for (let p = 0; p < world.playerCount; p++) {
      if (world.hp[p] <= 0) continue;
      const dx = world.px[i] - world.px[p];
      const dy = world.py[i] - world.py[p];
      if (dx * dx + dy * dy > r2) continue;
      world.emit(EV.CACHE_TAKEN, world.px[i], world.py[i], 0, 2, i);
      world.kill(i);
      world.kitIds[k] = world.kitIds[--world.kitN];
      wakeAround(world, world.px[i], world.py[i], KIT_RULES.wake);
      rollKit(world, p);
      return;
    }
  }
}

function setupCaches(world, p, T) {
  world.objTotal = T.caches;
  world.objTimer = secToTicks(T.seconds);
  for (let i = 0; i < T.caches; i++) {
    if (!findOpenNear(world, world.px[p], world.py[p], T.minR, T.maxR)) continue;
    if (fixture(world, TYPE.CACHE, world.openX, world.openY, 1) < 0) continue;
    world.cacheN++;
  }
}

// ⚑ M5c: the hunt target is one of the five TURNED now — the placeholder
// upscaled hollow is gone. Which one is stable per district: their district,
// their rules, the same block always grieving the same hero.
function setupHunt(world, p) {
  placeElite(world, p);
}

// ---------------------------------------------------------------- update

// Returns true when the objective is complete. Sets world.objFail on a loss the
// run survives (a timer running out is not a death).
export function objectiveUpdate(world, p) {
  switch (world.objKind) {
    case OBJ.EXTRACTION: return extractionUpdate(world, p);
    case OBJ.HOLD: return holdUpdate(world);
    case OBJ.SUPPLY:
    case OBJ.SIGNAL: return cacheUpdate(world, p);
    case OBJ.HUNT: return huntUpdate(world);
    default: return false;
  }
}

// Civilians stand still until you reach them, then walk for the shelter on their
// own. ⚠️ They deliberately do NOT need shepherding step by step — the mission is
// hard because the crowd is between them and the door, not because they are a
// babysitting chore. Once collected they keep going and can be lost.
function extractionUpdate(world, p) {
  const T = OBJ_TUNING.extraction;
  const sh = world.shelterId;
  const sx = sh >= 0 ? world.px[sh] : world.px[p];
  const sy = sh >= 0 ? world.py[sh] : world.py[p];
  const followR2 = T.followR * T.followR;
  const shelterR2 = T.shelterR * T.shelterR;
  const hurting = (world.tick % T.hurtEvery) === 0;

  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i] || world.type[i] !== TYPE.CIVILIAN) continue;

    const dsx = sx - world.px[i];
    const dsy = sy - world.py[i];
    if (dsx * dsx + dsy * dsy < shelterR2) {
      world.emit(EV.RESCUED, world.px[i], world.py[i], 0, 1, i);
      world.kill(i);
      world.objDone++;
      world.civSaved++;
      // ⚑ §4.3 RESCUE_PER_10 — being a hero is the cure, paid on delivery.
      world.pCorruption[p] += CIV_RELIEF;
      if (world.pCorruption[p] < 0) world.pCorruption[p] = 0;
      continue;
    }

    if (hurting) {
      let n = countHollowsNear(world, world.px[i], world.py[i], 1.4);
      if (n > T.hurtMax) n = T.hurtMax;
      if (n > 0) {
        world.hp[i] -= n;
        world.hitT[i] = 3;
        if (world.hp[i] <= 0) {
          world.emit(EV.CIV_DOWN, world.px[i], world.py[i], 0, 1, i);
          world.kill(i);
          continue;
        }
      }
    }

    const dpx = world.px[p] - world.px[i];
    const dpy = world.py[p] - world.py[i];
    if (dpx * dpx + dpy * dpy < followR2) world.civLed[i] = 1;
    if (!world.civLed[i]) { world.vx[i] = 0; world.vy[i] = 0; continue; }

    // ⚠️ They route on the STATIC FLOW FIELD, not a steering heuristic. See the
    // note over buildStaticField in flow.js for the three hacks that came first.
    const l = Math.sqrt(dsx * dsx + dsy * dsy) || 1;
    let ux = dsx / l;
    let uy = dsy / l;
    if (staticSample(world, world.px[i], world.py[i]) &&
        (world.sampleX !== 0 || world.sampleY !== 0)) {
      ux = world.sampleX; uy = world.sampleY;
    }
    world.vx[i] = ux * T.speed;
    world.vy[i] = uy * T.speed;
    world.facing[i] = atan2Brad(uy, ux);
  }

  // Every civilian accounted for: some saved, some not. The mission ends either
  // way — you do not get to farm a corpse.
  return world.objDone >= world.objTotal || livingCivilians(world) === 0;
}

function livingCivilians(world) {
  let n = 0;
  for (let i = 0; i < world.hi; i++) {
    if (world.alive[i] && world.type[i] === TYPE.CIVILIAN) n++;
  }
  return n;
}

function holdUpdate(world) {
  const T = OBJ_TUNING.hold;
  const sh = world.shelterId;
  if (sh < 0 || !world.alive[sh]) { world.objFail = 1; return false; }

  // the crowd chews on the shelter, so ignoring the door is not a strategy
  if ((world.tick % T.hurtEvery) === 0) {
    let n = (countHollowsNear(world, world.px[sh], world.py[sh], T.shelterR + 0.8) / T.hurtPer) | 0;
    if (n > T.hurtMax) n = T.hurtMax;
    if (n > 0) {
      world.hp[sh] -= n;
      world.hitT[sh] = 3;
      world.emit(EV.SHELTER_HIT, world.px[sh], world.py[sh], 0, n, sh);
      if (world.hp[sh] <= 0) { world.kill(sh); world.objFail = 1; return false; }
    }
  }

  if (world.objTimer > 0) { world.objTimer--; return false; }
  world.objTimer = secToTicks(T.waveGap);

  if (world.holdWave < T.waves) {
    world.holdWave++;
    world.objDone = world.holdWave;
    seedCrowd(world, T.waveSize, world.px[sh], world.py[sh], 14, 26);
    world.emit(EV.WAVE, world.px[sh], world.py[sh], 0, world.holdWave, sh);
    wakeAround(world, world.px[sh], world.py[sh], 40);
    return false;
  }
  return true;                      // survived the gap after the last wave
}

function cacheUpdate(world, p) {
  const T = world.objKind === OBJ.SIGNAL ? OBJ_TUNING.signal : OBJ_TUNING.supply;
  if (world.objTimer > 0) world.objTimer--;
  else { world.objFail = 1; return false; }

  const r = T.radius + WORLD.PLAYER_R;
  const r2 = r * r;
  for (let i = 0; i < world.hi; i++) {
    // arch === 1 is a FIELD KIT, not this objective's cache. Without this
    // filter a supply run would complete itself by walking over the upgrades.
    if (!world.alive[i] || world.type[i] !== TYPE.CACHE || world.arch[i] !== 0) continue;
    const dx = world.px[i] - world.px[p];
    const dy = world.py[i] - world.py[p];
    if (dx * dx + dy * dy > r2) continue;
    world.emit(EV.CACHE_TAKEN, world.px[i], world.py[i], 0, 1, i);
    world.kill(i);
    world.objDone++;
    world.pSalvage[p] += T.salvage;
    // ⚑ "pure greed" — and greed is loud. Every cache pulls a patch of the room.
    wakeAround(world, world.px[i], world.py[i], 24);
  }
  return world.objDone >= world.objTotal;
}

function huntUpdate(world) {
  const h = world.huntId;
  if (h < 0) return false;
  if (world.alive[h]) return false;
  world.huntId = -1;
  world.objDone = 1;
  return true;
}

// ---------------------------------------------------------------- shared

// ⚠️ Civilians have NO flow field — only the player gets one, and a second BFS for
// six escorts would be absurd. But a straight line at the shelter walks them into
// the first building and they stand there forever: measured on seed 29, one
// civilian never arrived and the mission "completed" at 236s with 5/6 saved
// because the last one was welded to a wall.
//
// So: greedy tangent probe. Try the direct heading, then ±22.5°, ±45°, ±67.5°,
// ±90°, and take the first one with clear ground a body-length ahead. Left before
// right so it is deterministic. Six agents, nine probes — free, and it gets a
// civilian around any convex obstacle without a path.
// Hash walk with no callback — this runs per civilian per tenth of a second and a
// closure per call would be an allocation in the tick path.
function countHollowsNear(world, x, y, r) {
  const r2 = r * r;
  const N = world.hashW;
  let cx = (x / WORLD.HASH_CELL) | 0;
  let cy = (y / WORLD.HASH_CELL) | 0;
  if (cx < 0) cx = 0; else if (cx >= N) cx = N - 1;
  if (cy < 0) cy = 0; else if (cy >= N) cy = N - 1;
  const span = Math.ceil(r / WORLD.HASH_CELL) + 1;
  let n = 0;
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
        if (dx * dx + dy * dy <= r2) n++;
      }
    }
  }
  return n;
}

// ---------------------------------------------------------------- readouts

export function objectiveLabel(world) {
  const done = world.objDone;
  const total = world.objTotal;
  switch (world.objKind) {
    case OBJ.EXTRACTION: return `WALK THEM HOME  ·  ${done}/${total}`;
    case OBJ.HOLD: return `HOLD THE SHELTER  ·  WAVE ${Math.min(total, done + 1)}/${total}`;
    case OBJ.SUPPLY: return `STRIP THE CACHES  ·  ${done}/${total}  ·  ${objectiveSeconds(world)}s`;
    case OBJ.SIGNAL: return `RECOVER THE DATA  ·  ${done}/${total}  ·  ${objectiveSeconds(world)}s`;
    case OBJ.HUNT: return huntLabel(world);
    default: return 'PURGE THE RELAY';
  }
}

function huntLabel(world) {
  const h = world.huntId;
  if (h < 0) return 'PUT IT DOWN';
  return `PUT ${ELITES[ELITE_ORDER[world.arch[h]]].name} DOWN`;
}

export function objectiveSeconds(world) {
  return Math.ceil(world.objTimer / SIM.TICK_HZ);
}

// 0..1 for the HUD bar. HUNT reads the target's health; PURGE reads the relay's.
export function objectiveProgress(world) {
  if (world.objKind === OBJ.HUNT) {
    const h = world.huntId;
    if (h < 0 || !world.alive[h]) return 1;
    return 1 - world.hp[h] / ELITES[ELITE_ORDER[world.arch[h]]].hp;
  }
  if (world.objKind === OBJ.PURGE) {
    const r = world.relayId;
    if (r < 0) return 1;
    return 1 - world.hp[r] / (world.relayMaxHp || MISSION.RELAY_HP);
  }
  if (world.objTotal <= 0) return 0;
  return world.objDone / world.objTotal;
}
