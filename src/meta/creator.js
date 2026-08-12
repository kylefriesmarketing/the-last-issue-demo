// THE CREATOR. Invariant #1: this is the business, not a feature.
//
// ⚑ §3.2 steals City of Heroes' ORDERING, not its option count. The sharpest line
// in the CoH retrospectives is that the creator "strategically delays granular
// customization — by establishing narrative and mechanical identity BEFORE
// appearance design, players develop emotional investment", and that without that
// foundation costume customisation becomes "absurdity rather than expression".
//
//   CHASSIS → ORIGIN → SIGNATURE   (the three picks that make a sentence)
//   ATTRIBUTES → TRAITS            (Kyle's addition: points and abilities)
//   COSTUME                        (expressing an idea you already have)
//   NAME                           (generated, one-key reroll, manual override)
//
// ⚑ THE RANDOMIZE BUTTON IS THE PRIMARY INTERFACE, NOT AN ESCAPE HATCH. DCUO's
// missing randomizer was singled out by its harshest teardown. We open on a
// COMPLETE hero — every field filled — with one big REROLL, per-slot locks, and
// small cycle arrows. Manual editing is the exception path. A player who mashes
// REROLL four times and hits DEPLOY has had a good experience.
//
// ⚠️ Rule A: creation is 60-90 seconds, hard ceiling two minutes. The depth below
// (5 attribute points, 2 traits from 14) is opt-in for exactly that reason — the
// rolled build is always legal and always interesting, so the floor stays at
// "press REROLL twice, press DEPLOY".

import { KITS } from '../sim/chassis.js';
import { WEAPONS } from '../sim/weapons.js';
import { ORIGIN_ORDER, ORIGIN_KIT, SIGNATURE, SIGNATURE_ORDER } from '../sim/tuning.js';
import { ATTRIBUTES, ATTR, ATTR_POINTS, ATTR_MAX, TRAITS, TRAIT_SLOTS } from '../sim/attributes.js';
import { heroName, rememberName } from './namegen.js';

// Two-colour palettes. ⚑ §3.6: the palette drives the SIGNATURE VFX tint, so the
// screen at 400 enemies is in your colours — "VFX as costume" is the only
// identity lever that survives the legibility rule.
export const PALETTES = [
  { name: 'CIVIC',    a: 0xffcf5c, b: 0x2b3a55 },
  { name: 'VERMILION', a: 0xff5545, b: 0x2a1a1f },
  { name: 'DEEP',     a: 0x6fd3ff, b: 0x14233a },
  { name: 'BRAMBLE',  a: 0x6fcf87, b: 0x1d2b1f },
  { name: 'ORCHID',   a: 0xc58bff, b: 0x241a33 },
  { name: 'RUST',     a: 0xe08a3c, b: 0x2e2118 },
  { name: 'BONE',     a: 0xefe4cd, b: 0x33313a },
  { name: 'SIGNAL',   a: 0xff9ad5, b: 0x2a1830 },
];

export const HEADS = 8;
export const TORSOS = 8;
export const LEGS = 6;
export const CAPES = 6;
export const ACCESSORIES = 6;

// The slots the player can lock. Locking is what makes REROLL usable as the
// primary interface: keep the one thing you liked, roll everything else.
export const LOCKABLE = ['chassis', 'weapon', 'origin', 'signature', 'attrs', 'traits', 'look', 'name'];

export function blankHero() {
  return {
    chassis: 0, weapon: 0, origin: 0, signature: 0,
    attrs: [0, 0, 0, 0, 0],
    traits: [-1, -1],
    look: { head: 0, torso: 0, legs: 0, cape: 0, acc: 0, palette: 0 },
    name: '',
    locks: { chassis: false, weapon: false, origin: false, signature: false, attrs: false, traits: false, look: false, name: false },
    seed: 1,
  };
}

function rnd(state) {
  state.s = (state.s + 0x6d2b79f5) >>> 0;
  let t = state.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const ri = (st, n) => (rnd(st) * n) | 0;

// Roll every unlocked slot. This is the primary interface, so it must always
// produce something a player would be happy to deploy — no dump stats, no empty
// trait slots, no illegal spreads.
export function rerollHero(hero, seed) {
  const st = { s: (seed >>> 0) || 1 };
  hero.seed = st.s;

  if (!hero.locks.chassis) hero.chassis = ri(st, KITS.length);
  if (!hero.locks.weapon) hero.weapon = ri(st, WEAPONS.length);
  if (!hero.locks.origin) hero.origin = ri(st, ORIGIN_ORDER.length);
  if (!hero.locks.signature) hero.signature = ri(st, SIGNATURE_ORDER.length);

  if (!hero.locks.attrs) {
    // Spread the points rather than spiking one, and never leave a point unspent.
    // A rolled spread should look like a considered build, not a dice throw.
    hero.attrs = [0, 0, 0, 0, 0];
    let left = ATTR_POINTS;
    // bias two attributes that suit the chassis, so the roll has an opinion
    const favour = favouredAttrs(hero.chassis);
    while (left > 0) {
      const useFavour = rnd(st) < 0.55;
      const a = useFavour ? favour[ri(st, favour.length)] : ri(st, ATTR.COUNT);
      if (hero.attrs[a] >= ATTR_MAX) continue;
      hero.attrs[a]++;
      left--;
    }
  }

  if (!hero.locks.traits) {
    hero.traits = [-1, -1];
    for (let i = 0; i < TRAIT_SLOTS; i++) {
      let pick = -1;
      for (let tries = 0; tries < 40; tries++) {
        const c = ri(st, TRAITS.length);
        if (hero.traits.indexOf(c) < 0) { pick = c; break; }
      }
      hero.traits[i] = pick;
    }
  }

  if (!hero.locks.look) {
    hero.look = {
      head: ri(st, HEADS), torso: ri(st, TORSOS), legs: ri(st, LEGS),
      cape: ri(st, CAPES), acc: ri(st, ACCESSORIES), palette: ri(st, PALETTES.length),
    };
  }

  if (!hero.locks.name) hero.name = rollName(hero, st.s);
  return hero;
}

export function rollName(hero, seed) {
  return heroName(seed >>> 0, SIGNATURE_ORDER[hero.signature], ORIGIN_ORDER[hero.origin]);
}

// Which attributes a chassis wants. Not a restriction — just what a rolled build
// leans toward, so BRICK rolls tanky and BOLT rolls fast and the roll reads as
// intentional.
function favouredAttrs(chassisIndex) {
  switch (KITS[chassisIndex].key) {
    case 'brick':   return [ATTR.VIGOUR, ATTR.FORCE];
    case 'bolt':    return [ATTR.SPEED, ATTR.FORCE];
    case 'beam':    return [ATTR.FOCUS, ATTR.FORCE];
    case 'warden':  return [ATTR.VIGOUR, ATTR.FOCUS];
    case 'stalker': return [ATTR.SPEED, ATTR.FORTUNE];
    case 'titan':   return [ATTR.VIGOUR, ATTR.FORCE];
    default:        return [ATTR.VIGOUR, ATTR.FORCE];
  }
}

// ⚑ §3.2: "Three picks should produce a sentence. That sentence IS the hero."
export function heroSentence(hero) {
  const k = KITS[hero.chassis];
  const o = ORIGIN_KIT[ORIGIN_ORDER[hero.origin]];
  const s = SIGNATURE[SIGNATURE_ORDER[hero.signature]];
  const w = WEAPONS[hero.weapon | 0] || WEAPONS[0];
  // ⚠️ The sentence has to carry the weapon or the biggest choice in the creator
  // is invisible in the one line §3.2 says IS the hero.
  return `a ${o.label.toLowerCase()} ${k.name.toLowerCase()} with ${w.name.toLowerCase()} and ${s.name.toLowerCase()}`;
}

export function pointsSpent(hero) {
  let n = 0;
  for (let i = 0; i < hero.attrs.length; i++) n += hero.attrs[i];
  return n;
}

export function pointsLeft(hero) {
  return ATTR_POINTS - pointsSpent(hero);
}

// Push the finished hero into a world. The single seam between the creator and
// the sim — everything the creator decides is applied here and nowhere else.
export function applyHero(world, p, hero, recomputeStats, applyOriginStart) {
  world.pChassis[p] = hero.chassis;
  world.pOrigin[p] = hero.origin;
  world.pSig[p] = hero.signature;
  world.pWeapon[p] = hero.weapon | 0;
  for (let a = 0; a < ATTR.COUNT; a++) world.pAttr[p * ATTR.COUNT + a] = hero.attrs[a];
  for (let t = 0; t < TRAIT_SLOTS; t++) world.pTrait[p * TRAIT_SLOTS + t] = hero.traits[t];
  applyOriginStart(world, p);
  recomputeStats(world, p);
  world.hp[p] = world.pMaxHp[p];
  rememberName(hero.name);
  return world;
}

export { KITS, WEAPONS, ORIGIN_ORDER, ORIGIN_KIT, SIGNATURE, SIGNATURE_ORDER, ATTRIBUTES, TRAITS, ATTR, ATTR_POINTS, ATTR_MAX, TRAIT_SLOTS };
