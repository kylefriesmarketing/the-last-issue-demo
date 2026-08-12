// ORIGINS — the cheapest and best trick in the creator.
//
// ⚑ §3.4: "near-worthless mechanically, enormous fictionally, one click, answers
// the question every superhero story opens with." Each does three jobs — a light
// wrinkle, a name and palette bias, and it decides what you BECOME when you fall.
// That third job is free content: 6 origins × the corruption system = 6 distinct
// returning-enemy archetypes for zero extra design (§8.3).
//
// The wrinkles deliberately touch the OFFER ECONOMY rather than the stat block,
// because that is where they change how a run feels without competing with
// attributes and traits for the same numbers. RIG is the exception and is
// supposed to be: it opts out of the economy entirely.

import { ORIGIN_ORDER, ORIGIN_KIT, CORRUPTION } from './tuning.js';

export function originOf(world, p) {
  return ORIGIN_KIT[ORIGIN_ORDER[world.pOrigin[p]]] || ORIGIN_KIT.bloomborn;
}

export function originKey(world, p) {
  return ORIGIN_ORDER[world.pOrigin[p]] || 'bloomborn';
}

// How many cards this hero is offered. ⚑ Bloom-born gets four.
export function offerCount(world, p, base) {
  const o = originOf(world, p);
  return o.perOffer ? o.perOffer : base;
}

// ⚑ RIG "does not mutate. Installs modules found in the city instead." The
// modules are M4 content; what M3 ships is the half that matters — RIG never sees
// an offer, never takes corruption, and starts 20% stronger. Higher floor, lower
// ceiling, and the origin the tutorial should default to.
export function mutates(world, p) {
  return originOf(world, p).mutates !== false;
}

// ⚑ Bloom-born ×1.25, and the CLEAN HANDS trait cuts it. Corruption is the risk
// economy, so the thing that scales it is an origin-level decision, not a card.
export function corruptionScale(world, p) {
  const o = originOf(world, p);
  return o.corruptionMul ? o.corruptionMul : 1;
}

// ⚑ Survivor is "immune to the first two Stigmas". Returns how many tiers are
// simply skipped.
export function stigmaImmunity(world, p) {
  const o = originOf(world, p);
  return o.stigmaImmune ? o.stigmaImmune : 0;
}

// ⚑ Survivor again: "hollows ignore you below 15% HP". The one origin wrinkle
// that changes the CROWD rather than the economy, and it is the most dramatic —
// at death's door the room loses interest in you.
export function ignoredNow(world, p) {
  const o = originOf(world, p);
  if (!o.ignoredBelow) return false;
  const max = world.pMaxHp[p] || 1;
  return world.hp[p] > 0 && world.hp[p] / max <= o.ignoredBelow;
}

// Applied once, at creation.
export function applyOriginStart(world, p) {
  const o = originOf(world, p);
  if (o.startCorruption) world.pCorruption[p] = o.startCorruption;
  world.pRelicAccum = world.pRelicAccum || 0;
}

// ⚑ Relic: +2 corruption a minute, passively. The only source of corruption that
// is not a choice, which is exactly why it is an origin and not a card.
export function originTick(world, p, addCorruption) {
  const o = originOf(world, p);
  if (!o.corruptionPerMin) return;
  world.relicAccum += o.corruptionPerMin / (60 * 30);
  if (world.relicAccum >= 1) {
    const whole = Math.floor(world.relicAccum);
    world.relicAccum -= whole;
    addCorruption(world, p, whole);
  }
}

export { CORRUPTION };
