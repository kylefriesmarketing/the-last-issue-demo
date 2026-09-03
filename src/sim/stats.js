// The stat block — the layer that makes a card change the game without any
// card-specific code in the hot path.
//
// In M1 every number BRICK used was a frozen constant read straight from
// tuning.js. That is fine for one hardcoded hero and impossible for a mutation
// economy. So: a Float32Array of derived stats per player, recomputed ONLY when
// the build changes (card taken, rank up, stigma fired), and read by index in the
// tick. Zero allocation, one array lookup per use, and a card is pure data.
//
// Behaviours that are on/off rather than scalar live in a Uint32 flag word, so
// checking one costs a mask test.

import { STAT, STAT_BASE, FLAG, CHASSIS, ORIGIN_ORDER, ORIGIN_KIT } from './tuning.js';
import { ALL } from './cards.js';
import { ATTR, ATTRIBUTES, TRAITS, TRAIT_SLOTS } from './attributes.js';
import { MAX_PLAYERS } from './world.js';
import { applyKits } from './kits.js';

export const STAT_COUNT = STAT.COUNT;

export function statsInit(world) {
  world.pStat = new Float32Array(MAX_PLAYERS * STAT_COUNT);
  world.pFlags = new Uint32Array(MAX_PLAYERS);
  // slot → card index (-1 empty), and its rank
  world.pSlotCard = new Int16Array(MAX_PLAYERS * 5);
  world.pSlotRank = new Uint8Array(MAX_PLAYERS * 5);
  world.pSlotCard.fill(-1);
  world.pCorruption = new Float32Array(MAX_PLAYERS);
  world.pStigma = new Uint8Array(MAX_PLAYERS);       // count of stigmas fired: 0-3
  world.pChassis = new Uint8Array(MAX_PLAYERS);      // index into CHASSIS_ORDER
  world.pMaxHp = new Int16Array(MAX_PLAYERS);
  world.pSalvage = new Int32Array(MAX_PLAYERS);
}

export function stat(world, p, s) {
  return world.pStat[p * STAT_COUNT + s];
}

export function hasFlag(world, p, f) {
  return (world.pFlags[p] & f) !== 0;
}

// Kept in lockstep with KITS in chassis.js — the index stored in pChassis is
// what the save file and the Registry will both persist.
export const CHASSIS_ORDER = ['brick', 'bolt', 'beam', 'warden', 'stalker', 'titan'];

// Fold the whole build down into the stat block. Called on every build change and
// never in a tick — if this ever shows up in a profile, something is calling it
// from the wrong place.
// The one place a [stat, op, valuePerRank] list is applied. Cards, attributes and
// traits all use it, which is why a trait costs data and not code.
function applyMods(world, base, mods, rank) {
  for (let m = 0; m < mods.length; m++) {
    const mod = mods[m];
    const idx = base + mod[0];
    if (mod[1] === 'mul') {
      let v = world.pStat[idx];
      for (let r = 0; r < rank; r++) v *= mod[2];
      world.pStat[idx] = v;
    } else {
      world.pStat[idx] += mod[2] * rank;
    }
  }
}

export function recomputeStats(world, p) {
  const base = p * STAT_COUNT;
  for (let i = 0; i < STAT_COUNT; i++) world.pStat[base + i] = STAT_BASE[i];
  let flags = 0;
  world.pIronWill[p] = 0;
  world.pOpportunist[p] = 0;
  world.pAdrenal[p] = 0;
  world.pPack[p] = 0;
  world.pKineticSink[p] = 0;

  // 1. cards, in slot order so the fold is deterministic
  for (let s = 0; s < 5; s++) {
    const ci = world.pSlotCard[p * 5 + s];
    if (ci < 0) continue;
    const card = ALL[ci];
    const rank = world.pSlotRank[p * 5 + s];
    if (card.flags) flags |= card.flags;
    // compounding per rank: rank 2 of a ×1.25 is ×1.5625, not ×1.5. That is what
    // makes ranking a clean card feel worth the slot.
    if (card.mods) applyMods(world, base, card.mods, rank);
  }

  // 2. attributes and traits — the creator's own contribution to the block.
  // Folded here rather than baked into the chassis so REROLL is instant: change a
  // pick, recompute, done.
  for (let a = 0; a < ATTR.COUNT; a++) {
    const rank = world.pAttr[p * ATTR.COUNT + a];
    if (!rank) continue;
    applyMods(world, base, ATTRIBUTES[a].mods, rank);
  }
  for (let t = 0; t < TRAIT_SLOTS; t++) {
    const ti = world.pTrait[p * TRAIT_SLOTS + t];
    if (ti < 0) continue;
    const tr = TRAITS[ti];
    if (tr.flags) flags |= tr.flags;
    if (tr.mods) applyMods(world, base, tr.mods, 1);
    // traits whose behaviour is a branch in the sim rather than a number
    if (tr.ironWill) world.pIronWill[p] = 1;
    if (tr.opportunist) world.pOpportunist[p] = tr.opportunist;
    if (tr.adrenal) world.pAdrenal[p] = 1;
    if (tr.pack) world.pPack[p] = tr.pack;
    if (tr.kineticSink) world.pKineticSink[p] = 1;
  }

  // 3. stigmas (§4.3) — never a pure penalty, never a pure bonus
  const st = world.pStigma[p];
  if (st >= 1) {                      // SCENT
    flags |= FLAG.SCENT;
    world.pStat[base + STAT.DAMAGE_MUL] *= 1.15;
  }
  if (st >= 2) {                      // HUNGER
    flags |= FLAG.HUNGER;
    world.pStat[base + STAT.HEAL_PER_KILL] += 2;
    world.pStat[base + STAT.ITEM_HEAL_MUL] *= 0.5;
  }
  if (st >= 3) {                      // CHORUS
    flags |= FLAG.CHORUS;
    world.pStat[base + STAT.ELITE_RATE_MUL] *= 1.20;
    world.pStat[base + STAT.DROP_MUL] *= 2;
  }

  // 4. the chassis itself
  const kit = CHASSIS[CHASSIS_ORDER[world.pChassis[p]]];
  if (kit.speedDamage) flags |= FLAG.SPEED_DAMAGE;

  // ⚑ §3.4 RIG: does not mutate, +20% base stats. A higher floor and a lower
  // ceiling, and the origin the tutorial should default to.
  const org = ORIGIN_ORDER[world.pOrigin[p]];
  const okit = ORIGIN_KIT[org];
  if (okit && okit.statMul) {
    world.pStat[base + STAT.DAMAGE_MUL] *= okit.statMul;
    world.pStat[base + STAT.MOVE_SPEED_MUL] *= 1 + (okit.statMul - 1) * 0.5;
    world.pStat[base + STAT.MAX_HP] += 24;
  }

  // 5. FIELD KITS, last, so a kit multiplies the finished number rather than
  // being diluted by everything applied after it.
  applyKits(world, p, base, applyMods);

  // 6. THE BANK's A BETTER CLASS OF LUCK. Folded here rather than written into
  // pStat at world build, because this function rebuilds the block from scratch
  // every time anything changes and would erase it.
  world.pStat[base + STAT.FORTUNE] += world.bankFortune | 0;

  world.pFlags[p] = flags;

  // 5. max HP is derived, and the current HP has to follow it or a BODY card that
  //    halves your health leaves you at more HP than you can hold.
  // ⚠️ MAX_HP is additive and MAX_HP_MUL is multiplicative, on purpose: a 'mul'
  // folded onto an additive base of 0 is 0, which silently deletes the hero.
  let maxHp = (kit.hp + world.pStat[base + STAT.MAX_HP]) * world.pStat[base + STAT.MAX_HP_MUL];
  maxHp = Math.round(maxHp);
  if (maxHp < 1) maxHp = 1;
  const prev = world.pMaxHp[p] || kit.hp;
  world.pMaxHp[p] = maxHp;
  if (world.hp[p] > maxHp) world.hp[p] = maxHp;
  // gaining max HP grants the difference, so DENSE feels like a heal
  if (maxHp > prev && world.hp[p] > 0) {
    world.hp[p] = Math.min(maxHp, world.hp[p] + (maxHp - prev));
  }
}
