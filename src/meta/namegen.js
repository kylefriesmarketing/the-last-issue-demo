// A placeholder name so the cover has something real on it.
//
// ⚠️ This is NOT §3.7's name generator. That one is M3, needs a weighted grammar,
// curated tables and a trademark blocklist (risk #11), and is part of the creator
// — which is the business. This is forty words in two tables, seeded from the run
// so the same seed names the same hero, and it exists only so the end-of-run cover
// is not testing itself against "HERO".

const FIRST = [
  'Voltaic', 'Paper', 'Iron', 'Quiet', 'Second', 'Hollow', 'Bright', 'Last',
  'Crooked', 'Patient', 'Cinder', 'Marigold', 'Tin', 'Gentle', 'Nine', 'Salt',
  'Copper', 'Slow', 'Kindly', 'Bramble',
];

const SECOND = [
  'Kid', 'Wall', 'Hour', 'Saint', 'Fist', 'Signal', 'Lantern', 'Mercy',
  'Machine', 'Widow', 'Anchor', 'Shepherd', 'Verdict', 'Bell', 'Ledger', 'Tide',
  'Sparrow', 'Furnace', 'Answer', 'Warden',
];

// Deterministic from the seed, so a replay names the same hero.
export function heroNameFor(seed) {
  let h = (seed >>> 0) || 1;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  const a = FIRST[h % FIRST.length];
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39) >>> 0;
  const b = SECOND[h % SECOND.length];
  return `The ${a} ${b}`;
}
