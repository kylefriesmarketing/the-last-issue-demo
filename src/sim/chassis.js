// Chassis kits — how you move and how you hit.
//
// M1 hardcoded BRICK into hero.js. That was correct for one hero and fatal for
// six, so the action machine reads a kit and BRICK is just the first row.
//
// ⚑ §3.3 gives each chassis a HORDE SIGNATURE — the shape it carves in 400
// enemies — and that is the acceptance test, not the stat line:
//
//   BRICK    carves a physical channel. Grab and throw is native.
//   BOLT     leaves a line of falling bodies behind you
//   BEAM     cuts a permanent lane; a positioning game
//   WARDEN   builds the funnel. Turns terrain into a weapon.
//   STALKER  deletes elites; helpless if surrounded
//   TITAN    crowd control. Damage scales with fall height.
//
// ⚠️ BOLT shipped in M2 rather than M3 on purpose, to test the abstraction before
// four more were stacked on it. BEAM is the one that actually broke it — a held,
// rooted attack is not a combo, so `basic: 'beam'` exists and hero.js branches on
// it. That branch is the honest cost of the sixth chassis being different enough
// to matter.

import { CHASSIS, BRICK } from './tuning.js';

export const ABILITY = { CHARGE: 0, DASH: 1, BLINK: 2, LEAP: 3, HOVER: 4 };
export const BASIC = { COMBO: 0, BEAM: 1 };

export const KITS = [
  {
    key: 'brick',
    name: 'BRICK',
    blurb: 'Slow, heavy, and the only one who can pick a person up.',
    horde: 'Carves a physical channel.',
    hp: CHASSIS.brick.hp,
    speed: CHASSIS.brick.speed,
    arc: CHASSIS.brick.arc,
    reach: CHASSIS.brick.reach,
    grab: true,
    basic: BASIC.COMBO,
    carrySpeedMul: BRICK.CARRY_SPEED_MUL,
    combo: BRICK.COMBO,
    silhouette: 'blocky shoulders',
    ability: {
      kind: ABILITY.CHARGE, name: 'SHOULDER CHARGE',
      speed: CHASSIS.brick.charge, time: BRICK.CHARGE_TIME, cd: BRICK.CHARGE_CD,
      damage: BRICK.CHARGE_DAMAGE, charges: 1, iframes: false, steer: 900,
    },
  },
  {
    key: 'bolt',
    name: 'BOLT',
    blurb: 'Half the health. You hit for as much as you are moving.',
    horde: 'Leaves a line of falling bodies behind you.',
    hp: CHASSIS.bolt.hp,
    speed: CHASSIS.bolt.speed,
    arc: 90,
    reach: 1.7,
    grab: false,
    basic: BASIC.COMBO,
    carrySpeedMul: 1,
    silhouette: 'trailing streak',
    combo: [
      { dmg: 8, windupF60: 3, activeF60: 3, recoverF60: 6, kb: 'jab', arcMul: 1.00, reachMul: 1.00, hitstop: 'lightJab' },
      { dmg: 8, windupF60: 3, activeF60: 3, recoverF60: 6, kb: 'jab', arcMul: 1.00, reachMul: 1.05, hitstop: 'lightJab' },
      { dmg: 15, windupF60: 5, activeF60: 4, recoverF60: 13, kb: 'finisher', arcMul: 2.6, reachMul: 1.15, hitstop: 'medium' },
    ],
    ability: {
      kind: ABILITY.DASH, name: 'DASH',
      speed: CHASSIS.bolt.dash.dist / 0.13, time: 0.13, cd: CHASSIS.bolt.dash.cd,
      damage: 0, charges: CHASSIS.bolt.dash.n, iframes: true, steer: 0,
    },
  },
  {
    key: 'beam',
    name: 'BEAM',
    blurb: 'A held beam, nine body-widths long. You cannot move while it burns.',
    horde: 'Cuts a permanent lane. A positioning game.',
    hp: CHASSIS.beam.hp,
    speed: CHASSIS.beam.speed,
    arc: CHASSIS.beam.beamCone,
    reach: CHASSIS.beam.beamRange,
    grab: false,
    basic: BASIC.BEAM,
    carrySpeedMul: 1,
    silhouette: 'floating stance',
    // rooted while firing — the whole trade. Damage is per tick, not per swing.
    beam: { dps: 62, tickEvery: 2, rootedSpeedMul: 0.0, windupF60: 6 },
    combo: [{ dmg: 10, windupF60: 6, activeF60: 3, recoverF60: 10, kb: 'jab', arcMul: 1, reachMul: 1, hitstop: 'lightJab' }],
    ability: {
      kind: ABILITY.HOVER, name: 'HOVER-DRIFT',
      // drifts OVER the crowd: no separation, no contact, but no damage either
      speed: 7.0, time: 0.42, cd: 3.2, damage: 0, charges: 1, iframes: true, steer: 2200,
    },
  },
  {
    key: 'warden',
    name: 'WARDEN',
    blurb: 'Three barriers, eight seconds each. Build the room you want to fight in.',
    horde: 'Builds the funnel. Turns terrain into a weapon.',
    hp: CHASSIS.warden.hp,
    speed: CHASSIS.warden.speed,
    arc: 110,
    reach: 1.9,
    grab: true,
    basic: BASIC.COMBO,
    carrySpeedMul: BRICK.CARRY_SPEED_MUL,
    silhouette: 'back-mounted plates',
    barrier: { max: CHASSIS.warden.barriers, life: CHASSIS.warden.barrierLife, cells: 3, dist: 2.6 },
    combo: [
      { dmg: 11, windupF60: 4, activeF60: 3, recoverF60: 8, kb: 'jab', arcMul: 1.00, reachMul: 1.00, hitstop: 'lightJab' },
      { dmg: 11, windupF60: 4, activeF60: 3, recoverF60: 9, kb: 'jab', arcMul: 1.05, reachMul: 1.05, hitstop: 'medium' },
      { dmg: 20, windupF60: 7, activeF60: 5, recoverF60: 16, kb: 'finisher', arcMul: 1.3, reachMul: 1.2, hitstop: 'heavy' },
    ],
    ability: {
      kind: ABILITY.DASH, name: 'DEPLOY BARRIER',
      speed: CHASSIS.warden.dash.dist / 0.14, time: 0.14, cd: CHASSIS.warden.dash.cd,
      damage: 0, charges: 1, iframes: true, steer: 0, dropsBarrier: true,
    },
  },
  {
    key: 'stalker',
    name: 'STALKER',
    blurb: 'Four times damage from behind. Almost nothing from the front.',
    horde: 'Deletes what matters. Helpless if surrounded.',
    hp: CHASSIS.stalker.hp,
    speed: CHASSIS.stalker.speed,
    arc: 60,
    reach: 1.6,
    grab: false,
    basic: BASIC.COMBO,
    carrySpeedMul: 1,
    silhouette: 'long coat',
    backstab: { mul: CHASSIS.stalker.backstab, frontMul: 0.35, coneDeg: 120 },
    combo: [
      { dmg: 9, windupF60: 3, activeF60: 3, recoverF60: 7, kb: 'jab', arcMul: 1.00, reachMul: 1.00, hitstop: 'lightJab' },
      { dmg: 9, windupF60: 3, activeF60: 3, recoverF60: 7, kb: 'jab', arcMul: 1.00, reachMul: 1.05, hitstop: 'lightJab' },
      { dmg: 16, windupF60: 5, activeF60: 4, recoverF60: 14, kb: 'finisher', arcMul: 1.2, reachMul: 1.15, hitstop: 'medium' },
    ],
    ability: {
      kind: ABILITY.BLINK, name: 'BLINK',
      dist: CHASSIS.stalker.blink.dist, time: 0.06, cd: CHASSIS.stalker.blink.cd,
      damage: 0, charges: 2, iframes: true, steer: 0,
    },
  },
  {
    key: 'titan',
    name: 'TITAN',
    blurb: 'Leap, and land on them. The further you fall the harder it lands.',
    horde: 'Crowd control. Damage scales with fall height.',
    hp: CHASSIS.titan.hp,
    speed: CHASSIS.titan.speed,
    arc: 360,
    reach: 2.0,
    grab: true,
    basic: BASIC.COMBO,
    carrySpeedMul: 0.9,
    silhouette: 'oversized fists',
    slam: { radius: CHASSIS.titan.slamRadius, base: 26, perDistance: 3.4 },
    combo: [
      { dmg: 18, windupF60: 8, activeF60: 5, recoverF60: 14, kb: 'heavy', arcMul: 0.5, reachMul: 1.00, hitstop: 'medium' },
      { dmg: 18, windupF60: 8, activeF60: 5, recoverF60: 15, kb: 'heavy', arcMul: 0.55, reachMul: 1.05, hitstop: 'medium' },
      { dmg: 34, windupF60: 12, activeF60: 6, recoverF60: 24, kb: 'launcher', arcMul: 1.0, reachMul: 1.3, hitstop: 'heavy' },
    ],
    ability: {
      kind: ABILITY.LEAP, name: 'LEAP',
      dist: CHASSIS.titan.leap.dist, time: 0.52, cd: CHASSIS.titan.leap.cd,
      damage: 0, charges: 1, iframes: true, steer: 0,
    },
  },
];

export const CHASSIS_KEYS = [];
for (let i = 0; i < KITS.length; i++) CHASSIS_KEYS.push(KITS[i].key);

export function kitOf(world, p) {
  return KITS[world.pChassis[p]] || KITS[0];
}
