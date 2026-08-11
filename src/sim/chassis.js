// Chassis kits.
//
// M1 hardcoded BRICK into hero.js. That was correct for one hero and fatal for
// six, so the action machine now reads a kit and BRICK is just the first row.
//
// ⚠️ BOLT is here in M2 rather than M3 on purpose. The stat block is the biggest
// architectural bet in the project and building five more chassis on top of an
// abstraction that was only ever tested against one is how you find out it was
// wrong at the worst possible moment. BOLT is maximally unlike a brick — half the
// health, dashes instead of a charge, damage that scales with speed, and NO GRAB —
// so if the abstraction holds for both, it will hold.
//
// The missing grab matters: the core toy belongs to BRICK. §3.3 gives `grab:true`
// to the brick alone, and a chassis that cannot pick a body up has to be fun some
// other way. That is the test.

import { CHASSIS, BRICK } from './tuning.js';

export const ABILITY = { CHARGE: 0, DASH: 1 };

export const KITS = [
  {
    key: 'brick',
    name: 'BRICK',
    hp: CHASSIS.brick.hp,
    speed: CHASSIS.brick.speed,
    arc: CHASSIS.brick.arc,
    reach: CHASSIS.brick.reach,
    grab: true,
    carrySpeedMul: BRICK.CARRY_SPEED_MUL,
    combo: BRICK.COMBO,
    ability: {
      kind: ABILITY.CHARGE,
      speed: CHASSIS.brick.charge,
      time: BRICK.CHARGE_TIME,
      cd: BRICK.CHARGE_CD,
      damage: BRICK.CHARGE_DAMAGE,
      charges: 1,
      iframes: false,
      steer: 900,
    },
  },
  {
    key: 'bolt',
    name: 'BOLT',
    hp: CHASSIS.bolt.hp,
    speed: CHASSIS.bolt.speed,
    arc: 90,
    reach: 1.7,
    grab: false,
    carrySpeedMul: 1,
    // Faster, weaker, and the finisher is a spin rather than a haymaker. Three
    // taps of BOLT is roughly two of BRICK's damage in two-thirds of the time,
    // which is the whole trade.
    combo: [
      { dmg: 8, windupF60: 3, activeF60: 3, recoverF60: 6, kb: 'jab', arcMul: 1.00, reachMul: 1.00, hitstop: 'lightJab' },
      { dmg: 8, windupF60: 3, activeF60: 3, recoverF60: 6, kb: 'jab', arcMul: 1.00, reachMul: 1.05, hitstop: 'lightJab' },
      { dmg: 15, windupF60: 5, activeF60: 4, recoverF60: 13, kb: 'finisher', arcMul: 2.6, reachMul: 1.15, hitstop: 'medium' },
    ],
    ability: {
      kind: ABILITY.DASH,
      speed: CHASSIS.bolt.dash.dist / 0.13,     // cover the distance in 130ms
      time: 0.13,
      cd: CHASSIS.bolt.dash.cd,
      damage: 0,                                 // the dash is mobility; MOMENTUM is the damage
      charges: CHASSIS.bolt.dash.n,
      iframes: true,
      steer: 0,                                  // committed once you leave
    },
  },
];

export function kitOf(world, p) {
  return KITS[world.pChassis[p]] || KITS[0];
}
