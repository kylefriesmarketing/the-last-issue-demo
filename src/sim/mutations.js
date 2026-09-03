// The offer economy.
//
// Three cards an offer, a fourth on Fortune, weighted by grade with Slay the
// Spire's pity timer — and the pity state is EXPOSED so the UI can show it.
// ⚑ §4.2: "visible pity is input randomness (informative, safe); hidden pity is
// output randomness (corrosive)." Showing it eliminates "20 runs and I never saw
// a Hollowed" without eliminating the thrill.
//
// Everything here runs between missions, never in a tick, so it may allocate —
// but it draws from `simRng`, because which cards you were offered is part of the
// run and has to replay identically.

import { CARDS as CARD_TUNING, CORRUPTION, EV, STAT } from './tuning.js';
import { ALL, CARDS, FUSIONS, FUSION_START, GRADE, indexOf } from './cards.js';
import { rngNext, rngInt } from './rng.js';
import { recomputeStats, stat } from './stats.js';
import { originOf, offerCount, corruptionScale, stigmaImmunity, mutates } from './origins.js';

export const OFFER_MAX = 4;

export function mutationsInit(world) {
  world.pity = CARD_TUNING.PITY_START;
  world.offerIds = new Int16Array(OFFER_MAX);
  world.offerCost = new Int16Array(OFFER_MAX);
  world.offerN = 0;
  world.offersMade = 0;
  // instrumentation (§B.8) — pick rate and win rate, separately, from the first
  // playtest rather than at M8. Mega Crit balanced 250+ cards on exactly these two.
  world.cardOffered = new Int32Array(ALL.length);
  world.cardTaken = new Int32Array(ALL.length);
}

function heldRank(world, p, cardIndex) {
  const card = ALL[cardIndex];
  if (world.pSlotCard[p * 5 + card.slot] === cardIndex) return world.pSlotRank[p * 5 + card.slot];
  return 0;
}

function holds(world, p, id) {
  const ci = indexOf(id);
  if (ci < 0) return false;
  return world.pSlotCard[p * 5 + ALL[ci].slot] === ci;
}

// A fusion is offerable only when you already hold BOTH prerequisites — a
// combination lock, not a rarity roll (⚑ Hades' Duo boons).
export function fusionAvailable(world, p, fusionIndex) {
  const f = ALL[fusionIndex];
  for (let i = 0; i < f.requires.length; i++) {
    if (!holds(world, p, f.requires[i])) return false;
  }
  return heldRank(world, p, fusionIndex) === 0;
}

function eligible(world, p, cardIndex) {
  const card = ALL[cardIndex];
  if (cardIndex >= FUSION_START) return fusionAvailable(world, p, cardIndex);
  // a card already at max rank in its slot has nothing left to give
  if (heldRank(world, p, cardIndex) >= card.rankMax) return false;
  return true;
}

// ⚑ StS pity, verbatim: −5% start, +1% per common rolled, reset to −5% on a rare,
// cap +40%. Applied to the HOLLOWED chance.
function gradeRoll(world) {
  const w = CARD_TUNING.BASE_WEIGHTS;
  let hollowed = w.hollowed + world.pity;
  if (hollowed < 0) hollowed = 0;
  const warped = w.warped;
  const r = rngNext(world.simRng);
  if (r < hollowed) {
    world.pity = CARD_TUNING.PITY_RESET;
    return GRADE.HOLLOWED;
  }
  if (r < hollowed + warped) return GRADE.WARPED;
  world.pity = Math.min(CARD_TUNING.PITY_CAP, world.pity + CARD_TUNING.PITY_STEP);
  return GRADE.CLEAN;
}

// Build one offer into world.offerIds. Returns the count.
export function rollOffer(world, p, fortune) {
  world.offerN = 0;
  // ⚑ RIG does not mutate. No offer, ever — it trades the whole economy for a
  // higher floor (§3.4), and that has to be visible as an ABSENCE.
  if (!mutates(world, p)) return 0;
  const n = offerCount(world, p, CARD_TUNING.PER_OFFER) +
    (rngNext(world.simRng) < CARD_TUNING.fourthCardChance(fortune) ? 1 : 0);

  // Fusions jump the queue: if one is unlocked, it is always the standout choice
  // on the offer, because that is the moment the build becomes a thing you tell
  // someone about.
  for (let i = FUSION_START; i < ALL.length && world.offerN < 1; i++) {
    if (fusionAvailable(world, p, i)) {
      world.offerCost[world.offerN] = rollCorruptionCost(world, i);
      world.offerIds[world.offerN++] = i;
      world.cardOffered[i]++;
    }
  }

  // ⚑ LAB-MADE: one guaranteed CLEAN card an offer. A quiet, enormous wrinkle —
  // it means you can always decline corruption and still improve.
  const org = originOf(world, p);
  if (org.guaranteedClean && world.offerN < n) {
    const pick = pickOfGrade(world, p, GRADE.CLEAN);
    if (pick >= 0) {
      world.offerCost[world.offerN] = 0;
      world.offerIds[world.offerN++] = pick;
      world.cardOffered[pick]++;
    }
  }

  let guard = 0;
  while (world.offerN < n && guard++ < 400) {
    let grade = gradeRoll(world);
    // ⚑ GRAFT: mutations arrive one tier higher than they should. You do not get
    // to be careful; you get to be stronger.
    if (org.tierBonus && grade < GRADE.HOLLOWED) grade += org.tierBonus;
    const pick = pickOfGrade(world, p, grade);
    if (pick < 0) continue;
    let dup = false;
    for (let k = 0; k < world.offerN; k++) if (world.offerIds[k] === pick) dup = true;
    if (dup) continue;
    world.offerCost[world.offerN] = rollCorruptionCost(world, pick);
    world.offerIds[world.offerN++] = pick;
    world.cardOffered[pick]++;
  }
  world.offersMade++;
  return world.offerN;
}

function pickOfGrade(world, p, grade) {
  // count eligible of this grade, then pick the k-th — one rng draw, no allocation
  let count = 0;
  for (let i = 0; i < CARDS.length; i++) {
    if (CARDS[i].grade === grade && eligible(world, p, i)) count++;
  }
  if (count === 0) {
    // grade exhausted — fall back down the ladder rather than returning nothing
    if (grade === GRADE.HOLLOWED) return pickOfGrade(world, p, GRADE.WARPED);
    if (grade === GRADE.WARPED) return pickOfGrade(world, p, GRADE.CLEAN);
    return -1;
  }
  let k = rngInt(world.simRng, count);
  for (let i = 0; i < CARDS.length; i++) {
    if (CARDS[i].grade !== grade || !eligible(world, p, i)) continue;
    if (k-- === 0) return i;
  }
  return -1;
}

// What taking this card would cost you, so the UI can say it before you commit.
export function replacedBy(world, p, cardIndex) {
  const card = ALL[cardIndex];
  const cur = world.pSlotCard[p * 5 + card.slot];
  if (cur < 0 || cur === cardIndex) return -1;
  return cur;
}

// ⚠️ Rolled ONCE, at offer time, and stored — see offerCost. Calling this from
// the UI to preview a cost would advance simRng and desync every replay.
function rollCorruptionCost(world, cardIndex) {
  const g = ALL[cardIndex].grade;
  if (g === GRADE.CLEAN) return 0;
  const range = g === GRADE.WARPED ? CARD_TUNING.CORRUPTION.warped : CARD_TUNING.CORRUPTION.hollowed;
  return range[0] + Math.round(rngNext(world.simRng) * (range[1] - range[0]));
}

// Cost comes from the offer slot the player clicked, not from a fresh roll.
export function costOfOfferSlot(world, k) { return world.offerCost[k]; }

// ⚑ THE BANK: agency over randomness, per §9.1. A reroll redraws the whole
// offer; a banish removes ONE card and redraws only that slot. Both are charges
// spent per run, both are sim state, and neither adds a single point of damage.
export function rerollOffer(world, p, fortune) {
  if (!world.pRerolls[p]) return false;
  world.pRerolls[p]--;
  rollOffer(world, p, fortune);
  return true;
}

export function banishCard(world, p, slot, fortune) {
  if (!world.pBanishes[p] || slot < 0 || slot >= world.offerN) return false;
  world.pBanishes[p]--;
  // ⚠️ Redraws the WHOLE offer until the banished card is absent, rather than
  // replacing one slot. rollOffer builds an offer as a deduped SET; it is not
  // re-entrant per slot, and faking that would duplicate its pity and grade
  // logic in a second place.
  const banished = world.offerIds[slot];
  for (let guard = 0; guard < 24; guard++) {
    rollOffer(world, p, fortune);
    let clean = true;
    for (let k = 0; k < world.offerN; k++) if (world.offerIds[k] === banished) clean = false;
    if (clean) break;
  }
  return true;
}

export function takeCard(world, p, cardIndex, offerSlot) {
  const card = ALL[cardIndex];
  const slot = p * 5 + card.slot;
  const cur = world.pSlotCard[slot];

  if (cur === cardIndex) {
    world.pSlotRank[slot] = Math.min(card.rankMax, world.pSlotRank[slot] + 1);
  } else {
    world.pSlotCard[slot] = cardIndex;
    world.pSlotRank[slot] = 1;
  }

  const cost = (offerSlot === undefined) ? 0 : world.offerCost[offerSlot];
  world.cardTaken[cardIndex]++;
  world.offerN = 0;
  recomputeStats(world, p);
  if (cost > 0) addCorruption(world, p, cost);
  world.emit(EV.CARD_TAKEN, world.px[p], world.py[p], 0, cardIndex, p);
  return cost;
}

// ---------------------------------------------------------------- corruption
//
// §4.3: a 0-100 meter that is simultaneously the risk economy, the difficulty
// dial, the theme, and the content generator for the Registry. At 100 you turn,
// wherever you are.

export function addCorruption(world, p, amount) {
  if (amount === 0) return;
  // origin and trait scaling apply to GAINS only — shedding corruption is never
  // penalised, because being a hero is supposed to be the cure (§4.3).
  if (amount > 0) {
    amount *= corruptionScale(world, p) * stat(world, p, STAT.CORRUPTION_MUL);
  }
  const before = world.pCorruption[p];
  let v = before + amount;
  if (v < 0) v = 0;
  if (v > CORRUPTION.MAX) v = CORRUPTION.MAX;
  world.pCorruption[p] = v;
  world.emit(EV.CORRUPTION, world.px[p], world.py[p], 0, v - before, p);

  // stigmas fire at 25/50/75 and never un-fire; shedding corruption below a
  // threshold does not take the mark back off you.
  let tier = 0;
  for (let i = 0; i < CORRUPTION.STIGMA_AT.length; i++) {
    if (v >= CORRUPTION.STIGMA_AT[i]) tier = i + 1;
  }
  // ⚑ SURVIVOR is immune to the first two Stigmas, and the IRON WILL trait to the
  // first. An immunity skips the tier outright rather than delaying it.
  const immune = stigmaImmunity(world, p) + (world.pIronWill[p] ? 1 : 0);
  if (tier <= immune) tier = 0;
  if (tier > world.pStigma[p]) {
    world.pStigma[p] = tier;
    recomputeStats(world, p);
    world.emit(EV.STIGMA, world.px[p], world.py[p], 0, tier, p);
  }
  if (v >= CORRUPTION.MAX) {
    world.emit(EV.TURNED, world.px[p], world.py[p], 0, 0, p);
    world.turned = 1;
  }
}

// ⚑ "Being an actual hero is the cure. That is the whole thesis of the game
// expressed as a number." Burning a mutation rank to shed 15 is the version M2
// ships; cure stations and rescues arrive with the city layer.
export function sacrificeRank(world, p) {
  let bestSlot = -1;
  let bestRank = 0;
  for (let s = 0; s < 5; s++) {
    const r = world.pSlotRank[p * 5 + s];
    if (r > bestRank) { bestRank = r; bestSlot = s; }
  }
  if (bestSlot < 0) return false;
  const idx = p * 5 + bestSlot;
  world.pSlotRank[idx]--;
  if (world.pSlotRank[idx] === 0) world.pSlotCard[idx] = -1;
  recomputeStats(world, p);
  addCorruption(world, p, CORRUPTION.SACRIFICE);
  return true;
}

// Build summary, for the run-end cover and the Registry later.
// The two allocations below are the only ones in this file, they run exactly once
// per run, and they are disabled individually so every allocation site in /sim
// stays greppable — which is the point of the rule.
export function buildSummary(world, p) {
  /* eslint-disable-next-line no-restricted-syntax -- run-end reporting, never in a tick */
  const out = [];
  for (let s = 0; s < 5; s++) {
    const ci = world.pSlotCard[p * 5 + s];
    if (ci < 0) continue;
    /* eslint-disable-next-line no-restricted-syntax -- run-end reporting, never in a tick */
    out.push({ slot: s, id: ALL[ci].id, name: ALL[ci].name, rank: world.pSlotRank[p * 5 + s],
      grade: ALL[ci].grade, fusion: ci >= FUSION_START });
  }
  return out;
}

export { ALL, CARDS, FUSIONS, FUSION_START, GRADE };
