// Assembly. The only place that knows how to stand a world up.
//
// Nothing in here touches the DOM, a renderer or audio — that is what makes
// runSim() possible, and runSim() is what makes a 500-run balance battery a for
// loop instead of a week.

import { ST, TIER, SIM, ORIGIN_ORDER, SIGNATURE_ORDER } from './tuning.js';
import { World, INP, PA, MAX_PLAYERS } from './world.js';
import { buildArena, arenaStart } from './arena.js';
import { flowInit } from './flow.js';
import { setDifficulty } from './tokens.js';
import { statsInit, recomputeStats, CHASSIS_ORDER } from './stats.js';
import { mutationsInit } from './mutations.js';
import { runInit, spawnRelay } from './run.js';
import { kitOf } from './chassis.js';
import { applyOriginStart } from './origins.js';

export function createGame(opts) {
  const seed = (opts && opts.seed !== undefined) ? opts.seed : 1;
  const world = new World(seed);
  buildArena(world);
  flowInit(world);
  setDifficulty(world, (opts && opts.difficulty) || 'normal');

  if (opts && opts.viewHalfDiag) world.viewHalfDiag = opts.viewHalfDiag;
  if (opts && opts.population !== undefined) world.directorForce = opts.population;

  statsInit(world);
  mutationsInit(world);
  runInit(world);

  const s = arenaStart();
  const players = (opts && opts.players) || 1;
  world.playerCount = players > MAX_PLAYERS ? MAX_PLAYERS : players;
  for (let p = 0; p < world.playerCount; p++) {
    const chassisName = (opts && opts.chassis) || 'brick';
    const ci = CHASSIS_ORDER.indexOf(chassisName);
    world.pChassis[p] = ci < 0 ? 0 : ci;
    const oi = ORIGIN_ORDER.indexOf((opts && opts.origin) || 'bloomborn');
    world.pOrigin[p] = oi < 0 ? 0 : oi;
    const si = SIGNATURE_ORDER.indexOf((opts && opts.signature) || 'arc');
    world.pSig[p] = si < 0 ? 0 : si;
    const id = world.spawnPlayer(p, s + p * SIM.BW * 2, s);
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
  if (!(opts && opts.noRelay)) spawnRelay(world, 0);
  return world;
}

// Write one player's intent for the coming tick. The renderer calls this; so does
// a scripted test. It is the ONLY way anything outside the sim moves the hero.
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
