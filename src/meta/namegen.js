// THE NAME GENERATOR.
//
// ⚑ §3.8 ranks a NAME as the single highest-return attachment lever in the whole
// game — "by a mile", above permanent loss, above scars, above every cosmetic.
// The XCOM analysis is the proof: a player who named 1993 X-COM troops after his
// classmates cared deeply, with zero customisation available.
//
// ⚑ §3.7: superhero names are ENGLISH WORDS IN A GRAMMAR, not invented phonemes.
// So this is a weighted template grammar and never a Markov chain, and it follows
// the four rules that make generated names feel authored:
//
//  1. CORRELATE WITH MECHANICS. Patterns and word tables are weighted by signature
//     and origin. Emily Short's rule: uncorrelated generation is decorative, and
//     players learn to look straight past decoration. A CRYO hero draws from cold
//     words; a RELIC hero draws from old ones.
//  2. CURATE THE SMALL SLOT RUTHLESSLY. The best hand-built generator on the web
//     deliberately SHORTENED its title list to ~20 words that sound good with
//     almost anything, against 100 descriptors. A bad honorific poisons every
//     combination it touches; a bad noun poisons only its own row.
//  3. BLOCKLIST REAL TRADEMARKED NAMES. A legal filter and a quality filter.
//  4. NO REPEATS WITHIN A SAVE FILE. Repetition is what exposes the machine.

import { SIGNATURE_ORDER } from '../sim/tuning.js';

// ---- rule 2: the small slot is TINY and every entry has been chosen to sit
// well in front of almost any noun. Twelve, not fifty.
const HONORIFIC = ['Captain', 'Doctor', 'Miss', 'Madame', 'Baron', 'Sergeant',
  'Father', 'Lady', 'Major', 'Sister', 'Judge', 'Marshal'];

const NOUN = ['Wall', 'Signal', 'Hour', 'Verdict', 'Lantern', 'Anchor', 'Furnace',
  'Ledger', 'Bell', 'Tide', 'Engine', 'Mercy', 'Answer', 'Curtain', 'Compass',
  'Sparrow', 'Harbour', 'Kestrel', 'Meridian', 'Foundry', 'Vigil', 'Lamplight'];

const NOUN_STANDALONE = ['Havok', 'Bishop', 'Tempest', 'Vantage', 'Quarry',
  'Bulwark', 'Reveille', 'Sundown', 'Ransom', 'Fathom', 'Keystone', 'Lockstep'];

const ADJ = ['Incredible', 'Invisible', 'Patient', 'Gentle', 'Crooked', 'Quiet',
  'Relentless', 'Second', 'Unbroken', 'Careful', 'Stubborn', 'Honest'];

const COLOUR = ['Green', 'Scarlet', 'Silver', 'Cobalt', 'Amber', 'Ash', 'Ivory',
  'Copper', 'Indigo', 'Sable'];

const ANIMAL = ['Sparrow', 'Wolf', 'Mantis', 'Heron', 'Adder', 'Magpie', 'Boar',
  'Hornet', 'Falcon', 'Otter', 'Crow', 'Lynx'];

const MYTH = ['Atlas', 'Echo', 'Nemesis', 'Orpheus', 'Cassandra', 'Icarus',
  'Perseus', 'Hecate', 'Janus', 'Vesta'];

const OCCUPATION = ['Custodian', 'Archivist', 'Foreman', 'Nightwatch', 'Almoner',
  'Steeplejack', 'Ferryman', 'Bricklayer', 'Signalman', 'Undertaker'];

const AGENT_SUFFIX = ['man', 'woman', 'ine', 'ix', 'o', 'a', 'ade', 'ard'];

// ---- rule 1: the element table is keyed by SIGNATURE, so the name and the power
// agree. This is the difference between a name and a label.
const ELEMENT_BY_SIG = {
  arc:     ['Volt', 'Static', 'Storm', 'Fulgur', 'Livewire', 'Galvan', 'Arc'],
  cryo:    ['Frost', 'Rime', 'Winter', 'Glacier', 'Hoar', 'Cold', 'Shiver'],
  gravity: ['Weight', 'Pull', 'Fathom', 'Well', 'Anchor', 'Plumb', 'Down'],
  pyre:    ['Cinder', 'Ember', 'Pyre', 'Kindle', 'Scorch', 'Blaze', 'Soot'],
  sonic:   ['Echo', 'Clarion', 'Knell', 'Thunder', 'Peal', 'Boom', 'Hush'],
  bramble: ['Bramble', 'Thorn', 'Root', 'Ivy', 'Bracken', 'Creeper', 'Briar'],
  swarm:   ['Hive', 'Locust', 'Swarm', 'Drone', 'Nettle', 'Chitin'],
  hardlight: ['Prism', 'Facet', 'Pane', 'Lumen', 'Shard', 'Bastion'],
  kinetic: ['Recoil', 'Rebound', 'Impact', 'Backlash', 'Kick'],
  hex:     ['Hex', 'Omen', 'Cipher', 'Curse', 'Sigil', 'Portent'],
};

// ---- rule 1 again: origin bends the adjective pool. A Relic hero should sound
// older than a Lab-made one.
const ADJ_BY_ORIGIN = {
  bloomborn: ['Radiant', 'Waking', 'Sudden', 'Bright'],
  labmade:   ['Clinical', 'Numbered', 'Measured', 'Sterile'],
  graft:     ['Borrowed', 'Grafted', 'Restless', 'Uninvited'],
  rig:       ['Welded', 'Bolted', 'Homemade', 'Serviceable'],
  relic:     ['Ancient', 'Buried', 'Inherited', 'Long-Sleeping'],
  survivor:  ['Unturned', 'Remaining', 'Stubborn', 'Last'],
};

// ⚑ rule 3. Both a legal filter and a quality one — anything a reasonable person
// would recognise as somebody else's character. Checked as substrings against the
// whole assembled name, lowercased.
const BLOCKLIST = [
  'superman', 'batman', 'spiderman', 'spider-man', 'ironman', 'iron man',
  'wolverine', 'hulk', 'thor', 'captain america', 'wonder woman', 'flash',
  'aquaman', 'daredevil', 'deadpool', 'magneto', 'cyclops', 'storm',
  'green lantern', 'black widow', 'hawkeye', 'ant-man', 'doctor strange',
  'professor x', 'mystique', 'venom', 'robin', 'nightwing', 'supergirl',
  'batgirl', 'catwoman', 'joker', 'harley quinn', 'lex luthor', 'thanos',
  'wolverine', 'punisher', 'ghost rider', 'silver surfer', 'black panther',
  'green arrow', 'martian manhunter', 'invincible', 'omni-man', 'homelander',
];

// The twelve canonical patterns from §3.7, with their weights.
const PATTERNS = [
  { w: 0.18, id: 'honorific_noun' },
  { w: 0.16, id: 'standalone' },
  { w: 0.14, id: 'the_adj_noun' },
  { w: 0.12, id: 'colour_noun' },
  { w: 0.10, id: 'element_agent' },
  { w: 0.10, id: 'animal' },
  { w: 0.08, id: 'adj_animal' },
  { w: 0.06, id: 'myth' },
  { w: 0.06, id: 'occupation' },
];

// A small local RNG so name rolling never touches simRng — a reroll in the
// creator must not change the run's seed stream.
function mk(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rnd, arr) => arr[(rnd() * arr.length) | 0];

function elementsFor(sigKey) {
  return ELEMENT_BY_SIG[sigKey] || ELEMENT_BY_SIG.arc;
}

function adjectivesFor(originKey) {
  const bias = ADJ_BY_ORIGIN[originKey] || [];
  return bias.length ? bias.concat(ADJ) : ADJ;
}

function assemble(rnd, sigKey, originKey) {
  let roll = rnd();
  let chosen = PATTERNS[PATTERNS.length - 1];
  for (const pat of PATTERNS) {
    if (roll < pat.w) { chosen = pat; break; }
    roll -= pat.w;
  }
  const EL = elementsFor(sigKey);
  const AD = adjectivesFor(originKey);

  switch (chosen.id) {
    case 'honorific_noun':
      // bias the noun toward the signature half the time, so the name still knows
      // what it can do
      return `${pick(rnd, HONORIFIC)} ${rnd() < 0.5 ? pick(rnd, EL) : pick(rnd, NOUN)}`;
    case 'standalone':
      return rnd() < 0.45 ? pick(rnd, EL) : pick(rnd, NOUN_STANDALONE);
    case 'the_adj_noun':
      return `The ${pick(rnd, AD)} ${rnd() < 0.4 ? pick(rnd, EL) : pick(rnd, NOUN)}`;
    case 'colour_noun':
      return `${pick(rnd, COLOUR)} ${rnd() < 0.4 ? pick(rnd, EL) : pick(rnd, NOUN)}`;
    case 'element_agent':
      return pick(rnd, EL) + pick(rnd, AGENT_SUFFIX);
    case 'animal':
      return rnd() < 0.5 ? pick(rnd, ANIMAL) : `${pick(rnd, ANIMAL)}-${rnd() < 0.5 ? 'Man' : 'Woman'}`;
    case 'adj_animal':
      return `${pick(rnd, AD)} ${pick(rnd, ANIMAL)}`;
    case 'myth':
      return pick(rnd, MYTH);
    default:
      return `The ${pick(rnd, OCCUPATION)}`;
  }
}

function blocked(name) {
  const n = name.toLowerCase();
  for (let i = 0; i < BLOCKLIST.length; i++) if (n.includes(BLOCKLIST[i])) return true;
  return false;
}

// ⚑ rule 4: no repeats within a save file.
const SEEN_KEY = 'tli-names';
function seen() {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch { return new Set(); }
}
export function rememberName(name) {
  try {
    const s = seen();
    s.add(name);
    const arr = Array.from(s).slice(-500);
    localStorage.setItem(SEEN_KEY, JSON.stringify(arr));
  } catch { /* quota */ }
}

// sigKey / originKey are the string keys; seed makes it reproducible for a run.
export function heroName(seed, sigKey, originKey, avoidRepeats) {
  const rnd = mk(seed);
  const used = avoidRepeats === false ? null : seen();
  for (let attempt = 0; attempt < 40; attempt++) {
    const n = assemble(rnd, sigKey, originKey);
    if (blocked(n)) continue;
    if (used && used.has(n)) continue;
    return n;
  }
  // give up on uniqueness rather than on having a name
  for (let attempt = 0; attempt < 40; attempt++) {
    const n = assemble(rnd, sigKey, originKey);
    if (!blocked(n)) return n;
  }
  return 'The Last One';
}

// Back-compat with the M2 cover, which only had a seed.
export function heroNameFor(seed) {
  return heroName(seed, SIGNATURE_ORDER[seed % SIGNATURE_ORDER.length], 'bloomborn', false);
}

// ⚑ §3.7's second half, and the cheapest representation of shared hardship there
// is: XCOM's rookie→nickname pipeline. Generated at creation so the hero has a
// name from minute zero, PLUS an epithet earned mid-run for a specific deed.
export const EPITHETS = [
  { id: 'bridge', text: 'Who Held the Bridge', when: (r) => r.mission >= 4 },
  { id: 'thrower', text: 'Who Threw the First Stone', when: (r) => r.thrown >= 12 },
  { id: 'hundred', text: 'Of the Hundred Hands', when: (r) => r.kills >= 600 },
  { id: 'clean', text: 'Who Stayed Clean', when: (r) => r.mission >= 3 && r.corruption === 0 },
  { id: 'brink', text: 'Who Would Not Fall', when: (r) => r.hp > 0 && r.hp <= 12 },
  { id: 'hollow', text: 'Who Went Willingly', when: (r) => r.corruption >= 90 },
  { id: 'quiet', text: 'The Quiet One', when: (r) => r.kills < 120 && r.mission >= 3 },
];

export function earnedEpithet(report) {
  for (let i = 0; i < EPITHETS.length; i++) {
    try { if (EPITHETS[i].when(report)) return EPITHETS[i].text; } catch { /* skip */ }
  }
  return null;
}
