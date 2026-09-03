// THE BANK — the salvage that outlives the hero.
//
// Salvage already existed and was already earned (20 a mission, more from
// caches) and already spent, at the Roost. What it did not do was SURVIVE: when
// the run ended, the currency died with the character and there was nothing to
// come back to. That is the half of §9 that was never built.
//
// ⚑ §9.1 IS THE DESIGN AND IT IS NOT NEGOTIABLE: ~70% unlocks, ~30% offer
// quality, ~0% raw stats. The evidence in the bible is specific — Rogue Legacy's
// flat power meta is "the archetypal grind wall", and Vampire Survivors' full
// PowerUp completion is 27,148,513 gold, 91% of it escalating fees. What Hades
// found instead is that the most expensive thing to sell a player is AGENCY OVER
// RANDOMNESS: rerolls are 21,000 of the Mirror's 35,365 Darkness, 59% of the
// entire meta economy. Rerolls never invalidate skill and never trivialise
// content, and they answer the loudest complaint in the genre.
//
// So nothing in here sells damage, health or speed. Every purchase buys either a
// CHOICE you did not have or a REROLL of a choice you did not like.
//
// ⚠️ AND NOTHING IS GATED AWAY. Every chassis, origin, signature and weapon that
// works today still works on a brand-new save. A meta layer that starts by
// TAKING THINGS AWAY to sell them back is the version of this that makes the
// game worse, and it is the easiest one to build by accident.

const KEY = 'tli.bank.v1';

export const UPGRADES = [
  {
    key: 'reroll', name: 'SECOND OPINION', max: 3, cost: [60, 140, 260],
    text: 'Reroll a mutation offer. One charge per run, per rank.',
    note: 'AGENCY, NOT POWER — the most valuable thing a roguelike can sell you.',
  },
  {
    key: 'banish', name: 'STRIKE IT OUT', max: 2, cost: [90, 200],
    text: 'Remove one card from an offer and draw its replacement.',
    note: 'The build you are chasing gets easier to actually reach.',
  },
  {
    key: 'fortune', name: 'A BETTER CLASS OF LUCK', max: 3, cost: [80, 180, 340],
    text: '+1 Fortune. Better grades, and a real chance at a fourth card.',
    note: 'Offer QUALITY. Still random, still a choice, just a kinder deck.',
  },
  {
    key: 'kit', name: 'DEEPER POCKETS', max: 2, cost: [70, 160],
    text: '+1 field kit crate in every block you drop into.',
    note: 'More mid-mission choices, not bigger ones.',
  },
  {
    key: 'clean', name: 'A CLEAN PAGE', max: 1, cost: [150],
    text: 'The first offer of every run is guaranteed free of corruption.',
    note: 'Removes the worst opening in the game, not the hardest one.',
  },
  {
    key: 'roost', name: 'THE LIGHTS STAY ON', max: 1, cost: [120],
    text: 'The Roost restocks once mid-run — every option becomes available again.',
    note: 'One more decision point, at the price of a second walk back.',
  },
];

const BLANK = { salvage: 0, lifetime: 0, runs: 0, best: 0, own: {} };

export function loadBank() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...BLANK, own: {} };
    const s = JSON.parse(raw);
    return {
      salvage: s.salvage | 0,
      lifetime: s.lifetime | 0,
      runs: s.runs | 0,
      best: s.best | 0,
      own: s.own || {},
    };
  } catch { return { ...BLANK, own: {} }; }
}

export function saveBank(b) {
  try { localStorage.setItem(KEY, JSON.stringify(b)); } catch { /* private mode */ }
}

export function rankOf(bank, key) { return bank.own[key] | 0; }

export function nextCost(bank, key) {
  const u = UPGRADES.find((x) => x.key === key);
  const r = rankOf(bank, key);
  if (!u || r >= u.max) return -1;
  return u.cost[r];
}

export function buy(bank, key) {
  const c = nextCost(bank, key);
  if (c < 0 || bank.salvage < c) return false;
  bank.salvage -= c;
  bank.own[key] = rankOf(bank, key) + 1;
  saveBank(bank);
  return true;
}

// ⚑ BANKED ON EVERY RUN, WON OR LOST. §7.6 wants a loss to cost 8-12 minutes;
// a loss that also pays nothing costs the player their willingness to start
// again. Losing banks less, not nothing.
export const BANK_RULES = { winShare: 1.0, lossShare: 0.6 };

export function bankRun(bank, salvage, won) {
  const gain = Math.max(0, Math.round(salvage * (won ? BANK_RULES.winShare : BANK_RULES.lossShare)));
  bank.salvage += gain;
  bank.lifetime += gain;
  bank.runs += 1;
  if (gain > bank.best) bank.best = gain;
  saveBank(bank);
  return gain;
}

// What the run layer needs to know at world-build time. Kept as a plain object
// so sim/ never imports meta/ — main.js reads this and writes the fields.
export function bankPerks(bank) {
  return {
    rerolls: rankOf(bank, 'reroll'),
    banishes: rankOf(bank, 'banish'),
    fortune: rankOf(bank, 'fortune'),
    kits: rankOf(bank, 'kit'),
    cleanFirst: rankOf(bank, 'clean') > 0,
    roostRestock: rankOf(bank, 'roost') > 0,
  };
}
