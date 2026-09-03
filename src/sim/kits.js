// FIELD KITS — the mid-mission upgrade.
//
// The run had exactly one place it got stronger: the offer screen BETWEEN
// missions. Inside a mission your build was frozen, which is the one thing a
// roguelike is not supposed to be — Hades gives you a boon per room, Vampire
// Survivors a pick per level, Risk of Rain an item per chest. The escalation IS
// the fight.
//
// ⚑ DELIBERATELY A DIFFERENT BEAT FROM THE CARD OFFER, or it is the same screen
// twice:
//
//   the offer (between missions)   PERMANENT · 3 cards · costs corruption ·
//                                  slot replacement · considered, slow
//   a field kit (mid-mission)      THIS MISSION ONLY · 2 cards · costs nothing
//                                  but the walk · stacks · read in two seconds
//
// Mission-scoped is also what makes this cheap: nothing enters `carry`, nothing
// enters the save shape, and a kit cannot compound across a whole run into the
// balance problem that permanent mid-mission power would be.
//
// ⚠️ Every kit changes the SHAPE of the carnage (§3's rule), not a hidden
// percentage: things fly further, you cover ground faster, the swing lands
// sooner. A kit whose only expression is a number nobody can see does not
// belong in this list.

import { STAT, secToTicks } from './tuning.js';
import { rngNext } from './rng.js';

export const FIELD_KITS = [
  {
    key: 'adrenaline', name: 'ADRENALINE', icon: 14,
    text: 'You stop feeling the weight of your own legs. Move 25% faster.',
    mods: [[STAT.MOVE_SPEED_MUL, 'mul', 1.25]],
  },
  {
    key: 'trigger', name: 'HAIR TRIGGER', icon: 2,
    text: 'Everything happens a half-beat sooner. Attack 30% faster.',
    mods: [[STAT.ATTACK_SPEED_MUL, 'mul', 1.30]],
  },
  {
    // ⚑ The only kit with a downside, and it is here because a list of pure
    // upgrades is a list with no decisions in it.
    key: 'heavy', name: 'HEAVY ROUNDS', icon: 5,
    text: 'Hits 40% harder and lands 15% slower. Worth it, mostly.',
    mods: [[STAT.DAMAGE_MUL, 'mul', 1.40], [STAT.ATTACK_SPEED_MUL, 'mul', 0.85]],
  },
  {
    key: 'dressing', name: 'FIELD DRESSING', icon: 25,
    text: 'Gauze, tape, and thirty seconds you do not have. Heal half what you are missing.',
    heal: 0.5,
  },
  {
    key: 'wind', name: 'SECOND WIND', icon: 30,
    text: '+30 maximum health, and it arrives full.',
    mods: [[STAT.MAX_HP, 'add', 30]],
    healFlat: 30,
  },
  {
    key: 'shove', name: 'CROWD CONTROL', icon: 7,
    text: 'They go further when you hit them. +60% knockback.',
    mods: [[STAT.KNOCKBACK_MUL, 'mul', 1.60]],
  },
  {
    key: 'reach', name: 'LONG ARMS', icon: 1,
    text: 'A longer swing and a longer barrel. +25% reach.',
    mods: [[STAT.REACH_MUL, 'mul', 1.25]],
  },
  {
    key: 'plate', name: 'PLATE CARRIER', icon: 25,
    text: 'Scavenged ceramic. Take 22% less of everything.',
    mods: [[STAT.DAMAGE_TAKEN_MUL, 'mul', 0.78]],
  },
  {
    key: 'lungs', name: 'STIM SHOT', icon: 22,
    text: 'Faster hands and faster feet, for as long as this lasts.',
    mods: [[STAT.ATTACK_SPEED_MUL, 'mul', 1.15], [STAT.MOVE_SPEED_MUL, 'mul', 1.15]],
  },
  {
    key: 'reap', name: 'FIELD SURGERY', icon: 23,
    text: 'Every kill gives a little back. +2 health per hollow.',
    mods: [[STAT.HEAL_PER_KILL, 'add', 2]],
  },
];

export const KIT_COUNT = FIELD_KITS.length;

export const KIT_RULES = {
  perMission: 3,          // how many crates the arena starts with
  minR: 16, maxR: 40,     // ⚠️ never at your feet: the walk IS the cost
  pickupR: 1.5,
  wake: 22,               // ⚑ "greed is loud" — a kit pulls a patch of the room
  grace: secToTicks(1.2), // ignore the crate you are standing on when it opens
};

// Roll the two options. Uses the SIM rng, at the moment of pickup, so every
// client in a co-op room offers the same two cards.
//
// ⚠️ Never offers a kit you already hold — a second HAIR TRIGGER is a worse
// moment than any other card in the list, because it reads as the game having
// nothing left to give you.
// ⚠️ POOL is module-scoped and reused. This runs mid-mission, and the sim's
// zero-allocation invariant is not negotiable for something on the tick path —
// a `const pool = []` here is one array per pickup, and lint catches it.
const POOL = new Uint8Array(KIT_COUNT);

export function rollKit(world, p) {
  const held = world.pKit;
  const base = p * KIT_COUNT;
  let n = 0;
  for (let i = 0; i < KIT_COUNT; i++) if (!held[base + i]) POOL[n++] = i;
  // everything already taken: allow repeats rather than offering nothing
  if (n < 2) { n = 0; for (let i = 0; i < KIT_COUNT; i++) POOL[n++] = i; }
  const a = (rngNext(world.simRng) * n) | 0;
  let b = (rngNext(world.simRng) * (n - 1)) | 0;
  if (b >= a) b++;
  world.kitA = POOL[a % n];
  world.kitB = POOL[b % n];
  world.kitOpen = 1;
  world.kitFor = p;
}

// Take one. `which` is 0 (A), 1 (B) or -1 (walk away — the crate is still spent,
// because a free re-roll by walking off and back on is not a decision).
export function takeKit(world, p, which, recompute) {
  if (!world.kitOpen || world.kitFor !== p) return false;
  world.kitOpen = 0;
  if (which < 0) return true;
  const idx = which === 0 ? world.kitA : world.kitB;
  const k = FIELD_KITS[idx];
  world.pKit[p * KIT_COUNT + idx]++;
  world.pKitsTaken[p]++;
  if (k.mods) recompute(world, p);          // MAX_HP moves the ceiling, so first
  if (k.heal) {
    const missing = world.pMaxHp[p] - world.hp[p];
    if (missing > 0) world.hp[p] = Math.min(world.pMaxHp[p], world.hp[p] + Math.round(missing * k.heal));
  }
  if (k.healFlat) world.hp[p] = Math.min(world.pMaxHp[p], world.hp[p] + k.healFlat);
  return true;
}

// Fold the held kits into a stat block. Called from recomputeStats, AFTER the
// chassis and origin, so a kit multiplies the finished number.
export function applyKits(world, p, base, apply) {
  const off = p * KIT_COUNT;
  for (let i = 0; i < KIT_COUNT; i++) {
    const n = world.pKit[off + i];
    if (!n || !FIELD_KITS[i].mods) continue;
    apply(world, base, FIELD_KITS[i].mods, n);
  }
}

// ⚠️ Cleared at the START of every mission, not at the end of one — a run that
// ends mid-mission still has to draw a cover from a live world.
// ⚠️ Clears the HELD kits AND sweeps the unclaimed crates off the board. The
// first version only did the former, and starting a mission on an existing world
// (which `nextMission` still does) left the previous block's crates lying there
// — six crates on mission two, nine on mission three. It never showed in play
// because the shipped flow builds a fresh world per district, but the test that
// called startMission twice found it immediately.
export function clearKits(world) {
  for (let k = 0; k < world.kitN; k++) {
    const id = world.kitIds[k];
    if (world.alive[id]) world.kill(id);
  }
  world.kitN = 0;
  world.pKit.fill(0);
  world.kitOpen = 0;
  world.kitFor = -1;
}
