// Assembly. The only place that knows how to stand a world up.
//
// Nothing in here touches the DOM, a renderer or audio — that is what makes
// runSim() possible, and runSim() is what makes a 500-run balance battery a for
// loop instead of a week.

import { ST, TIER, SIM, ORIGIN_ORDER, SIGNATURE_ORDER } from './tuning.js';
import { World, INP, PA, MAX_PLAYERS } from './world.js';
import { buildArena, arenaStart, startY } from './arena.js';
import { flowInit } from './flow.js';
import { setDifficulty } from './tokens.js';
import { statsInit, recomputeStats, CHASSIS_ORDER } from './stats.js';
import { mutationsInit } from './mutations.js';
import { runInit, startMission } from './run.js';
import { OBJ, OBJ_ORDER } from './objectives.js';
import { kitOf } from './chassis.js';
import { shellsInit, WEAPON_KEYS } from './weapons.js';
import { applyOriginStart } from './origins.js';

// What each chassis walks in with if nobody picks. Chosen so the six defaults
// span all four families rather than clustering on melee — a player who never
// touches the weapon row still sees the variety exists.
// ⚠️ These are not arbitrary. A chassis whose identity is a MELEE rule must not
// default to a gun: STALKER's ×4-from-behind only exists inside swing(), so the
// first version of this list handed it a sidearm and quietly deleted the whole
// chassis. Its own test caught it — backstab 20 vs frontal 20.
const NO_BUILD = Object.freeze({});   // setup-time only; the lint rule bans literals in the tick
const DEFAULT_WEAPON = ['fists', 'blade', 'lance', 'scatter', 'blade', 'lobber'];

export function createGame(opts) {
  const seed = (opts && opts.seed !== undefined) ? opts.seed : 1;
  const world = new World(seed);
  world.mapKey = (opts && opts.map) || 'plaza';
  if (opts && opts.district !== undefined) world.districtIx = opts.district;
  if (opts && opts.elite !== undefined) world.eliteForce = opts.elite;
  buildArena(world, world.mapKey);
  flowInit(world);
  setDifficulty(world, (opts && opts.difficulty) || 'normal');

  if (opts && opts.viewHalfDiag) world.viewHalfDiag = opts.viewHalfDiag;
  if (opts && opts.population !== undefined) world.directorForce = opts.population;

  shellsInit(world);
  statsInit(world);
  mutationsInit(world);
  runInit(world);

  const s = arenaStart(world, world.mapKey);
  const players = (opts && opts.players) || 1;
  world.playerCount = players > MAX_PLAYERS ? MAX_PLAYERS : players;
  // ⚑ CO-OP: opts.builds is a per-seat array of the SAME shape as the flat opts.
  // Falling back to the flat fields keeps every existing call site — and all 148
  // tests — reading exactly as before.
  const builds = (opts && opts.builds) || null;
  for (let p = 0; p < world.playerCount; p++) {
    const b = (builds && builds[p]) || opts || NO_BUILD;
    const chassisName = b.chassis || (opts && opts.chassis) || 'brick';
    const ci = CHASSIS_ORDER.indexOf(chassisName);
    world.pChassis[p] = ci < 0 ? 0 : ci;
    const oi = ORIGIN_ORDER.indexOf(b.origin || (opts && opts.origin) || 'bloomborn');
    world.pOrigin[p] = oi < 0 ? 0 : oi;
    const si = SIGNATURE_ORDER.indexOf(b.signature || (opts && opts.signature) || 'arc');
    world.pSig[p] = si < 0 ? 0 : si;
    const wi = WEAPON_KEYS.indexOf(b.weapon || (opts && opts.weapon) || DEFAULT_WEAPON[ci < 0 ? 0 : ci]);
    world.pWeapon[p] = wi < 0 ? 0 : wi;
    const id = world.spawnPlayer(p, s + p * SIM.BW * 2, startY);
    recomputeStats(world, p);
    world.hp[id] = world.pMaxHp[p];
    world.state[id] = ST.IDLE;
    world.tier[id] = TIER.A;
    world.gait[id] = 1;
    world.facing[id] = 0;
    world.pAction[p] = PA.FREE;
    world.pHeld[p] = -1;
    world.pAbilityCharges[p] = kitOf(world, p).ability.charges;
    applyOriginStart(world, p);
    recomputeStats(world, p);
    world.hp[id] = world.pMaxHp[p];
  }
  if (!(opts && opts.noRelay)) {
    const oi = opts && opts.objective !== undefined
      ? (typeof opts.objective === 'string' ? OBJ_ORDER.indexOf(opts.objective) : opts.objective)
      : OBJ.PURGE;
    startMission(world, 0, oi < 0 ? OBJ.PURGE : oi);
  }
  return world;
}

// Write one player's intent for the coming tick. The renderer calls this; so does
// a scripted test. It is the ONLY way anything outside the sim moves the hero.
// ⚑ CO-OP. The ONE place a whole frame of intent reaches the sim. The local
// loop and the lockstep both call it, so a field added to the frame cannot be
// applied on one path and silently dropped on the other.
export function applyInput(world, p, f) {
  setInput(world, p, f.mx, f.my, f.ax, f.ay, f.attack, f.grab, f.charge);
  const o = p * INP.STRIDE;
  world.input[o + INP.ATTACK_HELD] = f.held;
  if (f.sig) world.input[o + INP.SIGNATURE] = 1;
}

export function setInput(world, p, moveX, moveY, aimX, aimY, attack, grab, charge) {
  const o = p * INP.STRIDE;
  world.input[o + INP.MOVE_X] = moveX;
  world.input[o + INP.MOVE_Y] = moveY;
  world.input[o + INP.AIM_X] = aimX;
  world.input[o + INP.AIM_Y] = aimY;
  if (attack) world.input[o + INP.ATTACK] = 1;
  if (grab) world.input[o + INP.GRAB] = 1;
  if (charge) world.input[o + INP.CHARGE] = 1;
}
