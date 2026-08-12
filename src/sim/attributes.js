// ATTRIBUTES and TRAITS — the creator depth beyond the bible's three picks.
//
// ⚠️ SCOPE NOTE, because a future session will otherwise "fix" this back.
// §3 specs exactly three mechanical picks: chassis, origin, signature. Kyle asked
// for attribute points and a pool of abilities on top (2026-08-11), so this file
// exists outside the bible and has to earn its place against the two rules the
// bible is right about:
//
//   RULE A (§3.1) creation is 60-90 seconds, hard ceiling two minutes. So this is
//     five points and two traits — not a skill tree. The REROLL-first flow means
//     a player who never opens it still gets a valid, interesting build.
//   RULE B (§3.1) if a choice does not visibly change the screen at 400 enemies,
//     it is not a creator choice. So every attribute below drives something you
//     can SEE — bodies flying further, the signature coming back sooner — and not
//     one of them is a hidden percentage.
//
// And §4.1's warning is respected: build identity comes from CONSTRAINTS. Five
// points across five attributes is a constraint. Fourteen traits with two slots
// is a constraint. Neither is Risk of Rain 2's unlimited stacking.

import { STAT, FLAG } from './tuning.js';

// ---------------------------------------------------------------- attributes

export const ATTR = { VIGOUR: 0, FORCE: 1, SPEED: 2, FOCUS: 3, FORTUNE: 4, COUNT: 5 };

export const ATTR_POINTS = 5;      // to spend at creation
export const ATTR_MAX = 4;         // per attribute, so nothing can be dumped into one

// Each rank is a real, visible step. Not 3% each.
export const ATTRIBUTES = [
  {
    key: 'VIGOUR', short: 'VIG',
    text: '+22 health and you flinch less.',
    screen: 'you survive being surrounded',
    mods: [[STAT.MAX_HP, 'add', 22], [STAT.DAMAGE_TAKEN_MUL, 'mul', 0.94]],
  },
  {
    key: 'FORCE', short: 'FRC',
    text: '+12% damage, and bodies go further when you hit them.',
    screen: 'the crowd physically moves when you swing',
    mods: [[STAT.DAMAGE_MUL, 'mul', 1.12], [STAT.KNOCKBACK_MUL, 'mul', 1.18],
      [STAT.THROW_SPEED_MUL, 'mul', 1.08]],
  },
  {
    key: 'SPEED', short: 'SPD',
    text: '+7% movement and +8% attack speed.',
    screen: 'you outrun the horde instead of trading with it',
    mods: [[STAT.MOVE_SPEED_MUL, 'mul', 1.07], [STAT.ATTACK_SPEED_MUL, 'mul', 1.08]],
  },
  {
    key: 'FOCUS', short: 'FOC',
    text: '-14% signature and ability cooldown.',
    screen: 'the big button comes back before the fight ends',
    mods: [[STAT.ABILITY_CD_MUL, 'mul', 0.86], [STAT.ABILITY_DAMAGE_MUL, 'mul', 1.06]],
  },
  {
    key: 'FORTUNE', short: 'FTN',
    text: '+1 Fortune. Better offers, and a fourth card sooner.',
    screen: 'a different build reaches you',
    mods: [[STAT.FORTUNE, 'add', 1], [STAT.DROP_MUL, 'mul', 1.08]],
  },
];

// ---------------------------------------------------------------- traits
//
// Two slots. These are the "abilities" half of the ask: small rule-changers you
// choose at creation, as opposed to mutations, which the plague chooses for you.
// Deliberately built on the same [stat, op, value] + FLAG machinery as cards.js,
// so a trait costs data and not code.

export const TRAIT_SLOTS = 2;

export const TRAITS = [
  { id: 'heavy_landing', name: 'HEAVY LANDING',
    text: 'Your traversal ability ends in a shockwave.', flags: FLAG.SHOCKWAVE },
  { id: 'opportunist', name: 'OPPORTUNIST',
    text: '+45% damage to anything held, frozen or rooted.', opportunist: 1.45 },
  { id: 'adrenal', name: 'ADRENAL',
    text: 'Below a third health you move and swing much faster.', adrenal: 1 },
  { id: 'pack_hunter', name: 'PACK HUNTER',
    text: 'You hit harder the more of them are close. Caps at +40%.', pack: 0.04 },
  { id: 'iron_will', name: 'IRON WILL',
    text: 'The first Stigma passes you by.', ironWill: 1 },
  { id: 'scavenger', name: 'SCAVENGER',
    text: '+60% salvage, and cheaper offers.', scavenger: 1,
    mods: [[STAT.DROP_MUL, 'mul', 1.6]] },
  { id: 'long_arms_t', name: 'REACH',
    text: '+22% reach on everything.', mods: [[STAT.REACH_MUL, 'mul', 1.22]] },
  { id: 'brawler', name: 'BRAWLER',
    text: '+35% arc. You clear a wider wedge every swing.',
    mods: [[STAT.ARC_MUL, 'mul', 1.35]] },
  { id: 'ablative', name: 'ABLATIVE',
    text: '-18% damage taken, -8% movement. You are harder to move and to hurt.',
    mods: [[STAT.DAMAGE_TAKEN_MUL, 'mul', 0.82], [STAT.MOVE_SPEED_MUL, 'mul', 0.92]] },
  { id: 'butcher', name: 'BUTCHER',
    text: 'Heal 1 for every kill.', mods: [[STAT.HEAL_PER_KILL, 'add', 1]] },
  { id: 'kinetic_sink', name: 'KINETIC SINK',
    text: 'Damage you take charges your signature.', kineticSink: 1 },
  { id: 'clean_hands', name: 'CLEAN HANDS',
    text: 'Warped and Hollowed cards cost you 25% less corruption.',
    mods: [[STAT.CORRUPTION_MUL, 'mul', 0.75]] },
  { id: 'thrower', name: 'STRONG THROW',
    text: 'Thrown bodies bowl through one more and hit 25% harder.',
    mods: [[STAT.THROW_VICTIMS_ADD, 'add', 1], [STAT.THROW_DAMAGE_MUL, 'mul', 1.25]] },
  { id: 'burning_step', name: 'BURNING STEP',
    text: 'Your traversal ability leaves fire behind you.',
    flags: FLAG.ABILITY_TRAIL, mods: [[STAT.AURA_DPS, 'add', 12]] },
];

export const TRAIT_INDEX = Object.create(null);
for (let i = 0; i < TRAITS.length; i++) TRAIT_INDEX[TRAITS[i].id] = i;

export function traitAt(i) { return TRAITS[i]; }
