// The mutation pool.
//
// ⚑ §4.2's structural point, from Hades: RARITY MUST CHANGE KIND, NOT MAGNITUDE.
// Pure-magnitude mutation is stat soup wearing a costume. So:
//
//   CLEAN    only ever moves numbers. Ranks up. Costs no corruption.
//   WARPED   changes a RULE — sets a flag, adds a behaviour. Costs 8-15.
//   HOLLOWED rewrites the build. Costs 25-35, and there is always a real price.
//
// Five hard slots (§4.1), one mutation each, upgradeable in rank. Taking a card
// for an occupied slot REPLACES what is there. That replacement moment is where
// build decisions actually live, so the UI has to show exactly what is lost.
//
// Module-level data. `mods` entries are [stat, op, valuePerRank] where op is
// 'mul' (multiplicative, compounding per rank) or 'add'.

import { STAT, FLAG } from './tuning.js';

export const SLOT = { STRIKE: 0, MOVE: 1, SIGNATURE: 2, AURA: 3, BODY: 4 };
export const SLOT_NAME = ['STRIKE', 'MOVE', 'SIGNATURE', 'AURA', 'BODY'];
export const GRADE = { CLEAN: 0, WARPED: 1, HOLLOWED: 2 };
export const GRADE_NAME = ['CLEAN', 'WARPED', 'HOLLOWED'];

export const CARDS = [
  // ---------------- STRIKE ----------------
  { id: 'heavy_hands', name: 'HEAVY HANDS', slot: SLOT.STRIKE, grade: GRADE.CLEAN, rankMax: 3,
    text: '+25% strike damage.', mods: [[STAT.DAMAGE_MUL, 'mul', 1.25]] },
  { id: 'long_arms', name: 'LONG ARMS', slot: SLOT.STRIKE, grade: GRADE.CLEAN, rankMax: 3,
    text: '+18% reach.', mods: [[STAT.REACH_MUL, 'mul', 1.18]] },
  { id: 'fast_hands', name: 'FAST HANDS', slot: SLOT.STRIKE, grade: GRADE.CLEAN, rankMax: 3,
    text: '+16% attack speed.', mods: [[STAT.ATTACK_SPEED_MUL, 'mul', 1.16]] },
  { id: 'strong_arm', name: 'STRONG ARM', slot: SLOT.STRIKE, grade: GRADE.CLEAN, rankMax: 3,
    text: '+30% throw speed and damage.',
    mods: [[STAT.THROW_SPEED_MUL, 'mul', 1.3], [STAT.THROW_DAMAGE_MUL, 'mul', 1.3]] },

  { id: 'cleave', name: 'CLEAVE', slot: SLOT.STRIKE, grade: GRADE.WARPED, rankMax: 2,
    text: 'Your arc widens by half and hits everything in it.',
    mods: [[STAT.ARC_MUL, 'mul', 1.5], [STAT.DAMAGE_MUL, 'mul', 0.92]] },
  { id: 'launcher', name: 'LAUNCHER', slot: SLOT.STRIKE, grade: GRADE.WARPED, rankMax: 1,
    text: 'Your third hit launches instead of shoving.', flags: FLAG.LAUNCH_ON_FINISH },
  { id: 'scatter', name: 'SCATTER', slot: SLOT.STRIKE, grade: GRADE.WARPED, rankMax: 2,
    text: 'A thrown body bowls through two more.',
    mods: [[STAT.THROW_VICTIMS_ADD, 'add', 2]] },
  { id: 'shockwave', name: 'SHOCKWAVE', slot: SLOT.STRIKE, grade: GRADE.WARPED, rankMax: 2,
    text: 'Your finisher throws a ring outward.', flags: FLAG.SHOCKWAVE },

  { id: 'chain_kill', name: 'CHAIN KILL', slot: SLOT.STRIKE, grade: GRADE.HOLLOWED, rankMax: 1,
    text: 'Every kill jumps to another hollow. It spreads.', flags: FLAG.CHAIN_KILL },
  { id: 'demolition', name: 'DEMOLITION', slot: SLOT.STRIKE, grade: GRADE.HOLLOWED, rankMax: 1,
    text: 'A thrown body detonates where it lands.', flags: FLAG.THROW_EXPLODES },

  // ---------------- MOVE ----------------
  { id: 'sure_footed', name: 'SURE FOOTED', slot: SLOT.MOVE, grade: GRADE.CLEAN, rankMax: 3,
    text: '+12% movement speed.', mods: [[STAT.MOVE_SPEED_MUL, 'mul', 1.12]] },
  { id: 'quick_recovery', name: 'QUICK RECOVERY', slot: SLOT.MOVE, grade: GRADE.CLEAN, rankMax: 3,
    text: '-22% ability cooldown.', mods: [[STAT.ABILITY_CD_MUL, 'mul', 0.78]] },

  { id: 'trail', name: 'TRAIL', slot: SLOT.MOVE, grade: GRADE.WARPED, rankMax: 2,
    text: 'Your ability leaves a burning trail.',
    flags: FLAG.ABILITY_TRAIL, mods: [[STAT.AURA_DPS, 'add', 9]] },
  { id: 'bulldozer', name: 'BULLDOZER', slot: SLOT.MOVE, grade: GRADE.WARPED, rankMax: 2,
    text: 'Your ability hits harder and shoves further.',
    mods: [[STAT.ABILITY_DAMAGE_MUL, 'mul', 1.5], [STAT.KNOCKBACK_MUL, 'mul', 1.3]] },

  { id: 'runaway', name: 'RUNAWAY', slot: SLOT.MOVE, grade: GRADE.HOLLOWED, rankMax: 1,
    text: 'Everything you do is faster. Everything hurts more.',
    mods: [[STAT.MOVE_SPEED_MUL, 'mul', 1.35], [STAT.ATTACK_SPEED_MUL, 'mul', 1.25],
      [STAT.DAMAGE_TAKEN_MUL, 'mul', 1.6]] },

  // ---------------- SIGNATURE (the chassis ability) ----------------
  { id: 'overcharge', name: 'OVERCHARGE', slot: SLOT.SIGNATURE, grade: GRADE.CLEAN, rankMax: 3,
    text: '+35% ability damage.', mods: [[STAT.ABILITY_DAMAGE_MUL, 'mul', 1.35]] },
  { id: 'flywheel', name: 'FLYWHEEL', slot: SLOT.SIGNATURE, grade: GRADE.CLEAN, rankMax: 3,
    text: '-25% ability cooldown.', mods: [[STAT.ABILITY_CD_MUL, 'mul', 0.75]] },

  { id: 'freight', name: 'FREIGHT', slot: SLOT.SIGNATURE, grade: GRADE.WARPED, rankMax: 2,
    text: 'The charge carries everything with it. Knockback doubles.',
    mods: [[STAT.KNOCKBACK_MUL, 'mul', 2.0], [STAT.ABILITY_DAMAGE_MUL, 'mul', 1.2]] },
  { id: 'afterburn', name: 'AFTERBURN', slot: SLOT.SIGNATURE, grade: GRADE.WARPED, rankMax: 2,
    text: 'Your ability lights the ground behind you.',
    flags: FLAG.ABILITY_TRAIL, mods: [[STAT.AURA_DPS, 'add', 14]] },

  { id: 'reactor', name: 'REACTOR', slot: SLOT.SIGNATURE, grade: GRADE.HOLLOWED, rankMax: 1,
    text: 'The ability is always ready. It burns you to use it.',
    mods: [[STAT.ABILITY_CD_MUL, 'mul', 0.18], [STAT.DAMAGE_TAKEN_MUL, 'mul', 1.35]] },

  // ---------------- AURA ----------------
  { id: 'presence', name: 'PRESENCE', slot: SLOT.AURA, grade: GRADE.CLEAN, rankMax: 3,
    text: '+40% aura radius.', mods: [[STAT.AURA_RADIUS, 'add', 1.1]] },

  { id: 'burn_aura', name: 'PYRE', slot: SLOT.AURA, grade: GRADE.WARPED, rankMax: 3,
    text: 'Hollows near you burn.',
    mods: [[STAT.AURA_DPS, 'add', 16], [STAT.AURA_RADIUS, 'add', 2.7]] },
  { id: 'static', name: 'STATIC', slot: SLOT.AURA, grade: GRADE.WARPED, rankMax: 2,
    text: 'Hollows near you slow to a crawl.',
    mods: [[STAT.AURA_RADIUS, 'add', 3.2], [STAT.AURA_DPS, 'add', 4]] },

  { id: 'plague_heart', name: 'PLAGUE HEART', slot: SLOT.AURA, grade: GRADE.HOLLOWED, rankMax: 1,
    text: 'The field doubles. It does not know you from them.',
    flags: FLAG.AURA_SELF_HARM,
    mods: [[STAT.AURA_DPS, 'mul', 2.2], [STAT.AURA_RADIUS, 'add', 2.0]] },

  // ---------------- BODY ----------------
  { id: 'dense', name: 'DENSE', slot: SLOT.BODY, grade: GRADE.CLEAN, rankMax: 3,
    text: '+30 max health.', mods: [[STAT.MAX_HP, 'add', 30]] },
  { id: 'thick_skin', name: 'THICK SKIN', slot: SLOT.BODY, grade: GRADE.CLEAN, rankMax: 3,
    text: '-16% damage taken.', mods: [[STAT.DAMAGE_TAKEN_MUL, 'mul', 0.84]] },
  { id: 'lucky', name: 'FOUND PENNY', slot: SLOT.BODY, grade: GRADE.CLEAN, rankMax: 3,
    text: '+1 Fortune. Better offers.', mods: [[STAT.FORTUNE, 'add', 1]] },

  { id: 'momentum', name: 'MOMENTUM', slot: SLOT.BODY, grade: GRADE.WARPED, rankMax: 2,
    text: 'You hit for as much as you are moving.', flags: FLAG.SPEED_DAMAGE },
  { id: 'vampire', name: 'RED APPETITE', slot: SLOT.BODY, grade: GRADE.WARPED, rankMax: 3,
    text: 'Heal 2 per kill.', mods: [[STAT.HEAL_PER_KILL, 'add', 2]] },

  { id: 'glass_fists', name: 'GLASS FISTS', slot: SLOT.BODY, grade: GRADE.HOLLOWED, rankMax: 1,
    text: 'Half the health. Double the damage.',
    mods: [[STAT.MAX_HP_MUL, 'mul', 0.5], [STAT.DAMAGE_MUL, 'mul', 2.0]] },
  { id: 'hollow_heart', name: 'HOLLOW HEART', slot: SLOT.BODY, grade: GRADE.HOLLOWED, rankMax: 1,
    text: 'You start almost empty and fill up on what you kill.',
    flags: FLAG.HP_PER_KILL, mods: [[STAT.MAX_HP, 'add', -80]] },
];

// ⚑ §4.2 combination locks, from Hades' Duo boons: offered ONLY when you already
// hold both prerequisites. This is where a build stops being a list and becomes
// a thing you tell someone about.
export const FUSIONS = [
  { id: 'piledriver', name: 'PILEDRIVER', slot: SLOT.STRIKE, grade: GRADE.HOLLOWED, rankMax: 1,
    requires: ['launcher', 'dense'],
    text: 'What goes up comes down on everything around it.',
    flags: FLAG.LAUNCH_ON_FINISH | FLAG.SHOCKWAVE,
    mods: [[STAT.DAMAGE_MUL, 'mul', 1.5], [STAT.KNOCKBACK_MUL, 'mul', 1.6]] },
  { id: 'wildfire', name: 'WILDFIRE', slot: SLOT.AURA, grade: GRADE.HOLLOWED, rankMax: 1,
    requires: ['cleave', 'burn_aura'],
    text: 'The arc carries the fire. The fire carries itself.',
    mods: [[STAT.AURA_DPS, 'mul', 2.4], [STAT.AURA_RADIUS, 'add', 2.4], [STAT.ARC_MUL, 'mul', 1.3]] },
  { id: 'cluster', name: 'CLUSTER MUNITION', slot: SLOT.STRIKE, grade: GRADE.HOLLOWED, rankMax: 1,
    requires: ['scatter', 'demolition'],
    text: 'Every body you throw is a grenade that keeps going.',
    flags: FLAG.THROW_EXPLODES,
    mods: [[STAT.THROW_VICTIMS_ADD, 'add', 4], [STAT.THROW_DAMAGE_MUL, 'mul', 1.6]] },
  { id: 'paper_tiger', name: 'PAPER TIGER', slot: SLOT.BODY, grade: GRADE.HOLLOWED, rankMax: 1,
    requires: ['glass_fists', 'thick_skin'],
    text: 'Still glass. Just harder to break.',
    mods: [[STAT.DAMAGE_MUL, 'mul', 1.35], [STAT.DAMAGE_TAKEN_MUL, 'mul', 0.6]] },
  { id: 'conductor', name: 'CONDUCTOR', slot: SLOT.STRIKE, grade: GRADE.HOLLOWED, rankMax: 1,
    requires: ['chain_kill', 'static'],
    text: 'They are standing too close together and you are the ground.',
    flags: FLAG.CHAIN_KILL,
    mods: [[STAT.AURA_RADIUS, 'add', 2.2], [STAT.DAMAGE_MUL, 'mul', 1.2]] },
  { id: 'comet', name: 'COMET', slot: SLOT.MOVE, grade: GRADE.HOLLOWED, rankMax: 1,
    requires: ['momentum', 'trail'],
    text: 'You are only dangerous while you are moving, and you always are.',
    flags: FLAG.SPEED_DAMAGE | FLAG.ABILITY_TRAIL,
    mods: [[STAT.MOVE_SPEED_MUL, 'mul', 1.25], [STAT.AURA_DPS, 'add', 20], [STAT.ABILITY_CD_MUL, 'mul', 0.6]] },
];

// One flat table. Built with a module-level loop rather than concat/Map so this
// file needs no exemption from the sim lint rules — it is data, and it allocates
// exactly once, at load.
export const ALL = [];
for (let i = 0; i < CARDS.length; i++) ALL.push(CARDS[i]);
for (let i = 0; i < FUSIONS.length; i++) ALL.push(FUSIONS[i]);

const INDEX_OF = Object.create(null);
for (let i = 0; i < ALL.length; i++) INDEX_OF[ALL[i].id] = i;

export const FUSION_START = CARDS.length;

export function cardAt(i) { return ALL[i]; }
export function indexOf(id) { const v = INDEX_OF[id]; return v === undefined ? -1 : v; }
