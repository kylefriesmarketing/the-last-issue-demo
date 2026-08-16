// CAPE FALL — nine districts, an infection clock, and four Lights.
//
// ⚑ CUT 1 (§1.3): "open city" means a STRATEGIC MAP SCREEN, not a walkable open
// world. FTL's sector map, Into the Breach's island grid, XCOM's geoscape. A
// hand-drawn map, nine nodes, a state machine and a clock. Districts are distinct
// arena maps reached from the map.
//
// ⚑ §7.2 IS THE MOST TRANSFERABLE FINDING IN THE STRUCTURAL RESEARCH, and this
// file exists to obey it: "Darkest Dungeon has every ingredient of triage tension
// and produces tedium instead, because NOTHING GETS WORSE IF YOU WAIT." And an
// unstoppable timer reads as arbitrary — XCOM's Avatar Project works because it is
// a bar you SHRINK by destroying the specific facilities that filled it.
//
// So the clock has four rules and every one of them is reducible:
//   1. every mission you complete advances it; every district you skip rots
//   2. infection spreads along the RELAY NETWORK — adjacency is visible, so the
//      spread is legible before it happens
//   3. at infection 3+ a district grows a RELAY-HUSK, and destroying it
//      PERMANENTLY removes that district's contribution to the spread
//   4. succeeding buys time — every 10 civilians extracted slows the global tick,
//      cumulative, capped. Being good at the game IS the clock management.

import { CITY } from '../sim/tuning.js';

// ⚑ §7.1. Nine districts, each a real place with a name that means something in
// dialogue. Adjacency is the relay network: infection travels along these edges.
export const DISTRICTS = [
  { key: 'spine', name: 'THE SPINE', short: 'THE SPINE', sub: 'downtown · the Vanguard Spire',
    x: 0.50, y: 0.26, map: 'plaza', adj: [1, 3, 7] },
  { key: 'harborworks', name: 'HARBORWORKS', short: 'HARBORWORKS', sub: 'the docks, and the fire',
    x: 0.22, y: 0.38, map: 'yards', adj: [0, 2, 6] },
  { key: 'ashgrove', name: 'ASHGROVE', short: 'ASHGROVE', sub: 'suburbs. Nobody left the lights on.',
    x: 0.14, y: 0.66, map: 'rows', adj: [1, 6, 8] },
  { key: 'stacks', name: 'THE STACKS', short: 'THE STACKS', sub: 'the university',
    x: 0.76, y: 0.36, map: 'halls', adj: [0, 4, 7] },
  { key: 'verona', name: 'LITTLE VERONA', short: 'VERONA', sub: 'the market streets',
    x: 0.84, y: 0.62, map: 'rows', adj: [3, 5, 7] },
  { key: 'meridian', name: 'MERIDIAN GENERAL', short: 'MERIDIAN', sub: 'the hospital',
    x: 0.68, y: 0.84, map: 'halls', adj: [4, 8] },
  { key: 'foundry', name: 'FOUNDRY ROW', short: 'FOUNDRY ROW', sub: 'where you started',
    x: 0.34, y: 0.52, map: 'plaza', adj: [1, 2, 7] },
  { key: 'kestrel', name: 'KESTREL HEIGHTS', short: 'KESTREL', sub: 'the money',
    x: 0.56, y: 0.50, map: 'yards', adj: [0, 3, 4, 6] },
  { key: 'undercity', name: 'THE UNDERCITY', short: 'UNDERCITY', sub: 'transit, and everyone who sheltered there',
    x: 0.40, y: 0.82, map: 'tunnels', adj: [2, 5] },
];

// ⚑ §7.1: four visible decay states per district. The map is the save file of the
// meta-narrative — a comic can only SHOW a city falling; a roguelike lets the
// player cause and measure it.
export const DECAY = [
  { at: 0, label: 'HOLDING', line: 'Lights on. Somebody is still answering the phones.' },
  { at: 2, label: 'FRAYING', line: 'The alerts have started repeating themselves.' },
  { at: 4, label: 'HOLLOWING', line: 'The relays are talking to each other now, and nobody is listening.' },
  { at: 5, label: 'LOST', line: 'Cape Fall stops here. It is not coming back tonight.' },
];

export function decayOf(level) {
  let d = DECAY[0];
  for (let i = 0; i < DECAY.length; i++) if (level >= DECAY[i].at) d = DECAY[i];
  return d;
}

export const MISSIONS = [
  { key: 'purge', name: 'PURGE', objective: 'Destroy the relay-husk',
    pressure: 'Permanently cuts this district out of the spread.' },
  { key: 'extraction', name: 'EXTRACTION', objective: 'Walk civilians to the shelter',
    pressure: "They are slow, they panic, and they die. Pays corruption relief." },
  { key: 'hold', name: 'HOLD', objective: 'Defend the shelter through three waves',
    pressure: 'A density spike, and no exit.' },
  { key: 'supply', name: 'SUPPLY', objective: 'Take the caches before the clock runs out',
    pressure: 'No rescues. Pure greed. Highest mutation payout.' },
  { key: 'hunt', name: 'HUNT', objective: 'Put down what this district used to be proud of',
    pressure: 'Their district, their rules.' },
  { key: 'signal', name: 'SIGNAL', objective: "Recover Vane's data",
    pressure: 'Advances the spine. Skipping it costs the true ending.' },
];

export function cityInit(seed) {
  const rnd = mk(seed);
  const s = {
    turn: 1,
    lights: CITY.LIGHTS_START,
    tickSlow: 0,               // ⚑ rule 4: cumulative slow from rescues, capped
    civiliansSaved: 0,
    relaysDown: [],            // districts permanently cut out of the spread
    at: 6,                     // you start in Foundry Row, where M1 happened
    history: [],
    result: null,
  };
  s.infection = [];
  s.visited = [];
  s.mission = [];
  for (let i = 0; i < DISTRICTS.length; i++) {
    // The Spine starts worst — it is where the Vanguard was, so it is where the
    // dependency ran deepest. Everything else opens quiet.
    const base = i === 0 ? 2 : (rnd() < 0.3 ? 1 : 0);
    s.infection.push(base);
    s.visited.push(false);
    s.mission.push(pickMission(rnd, i, base));
  }
  s.infection[6] = 0;
  return s;
}

function mk(seed) {
  let x = (seed >>> 0) || 1;
  return () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// What this district is offering. Infection 3+ always offers a PURGE, because
// that is when the relay-husk exists and the purge is the only permanent fix.
function pickMission(rnd, i, infection) {
  if (infection >= 3) return 0;
  const roll = rnd();
  if (roll < 0.26) return 1;          // extraction
  if (roll < 0.46) return 2;          // hold
  if (roll < 0.66) return 3;          // supply
  if (roll < 0.82) return 4;          // hunt
  if (roll < 0.92) return 5;          // signal
  return 0;                            // purge
}

export function spreadRateOf(s, i) {
  // ⚑ rule 3: a downed relay permanently removes this district's contribution.
  if (s.relaysDown.indexOf(i) >= 0) return 0;
  return s.infection[i] >= 3 ? 2 : (s.infection[i] >= 1 ? 1 : 0);
}

// ⚑ rule 4. Every 10 civilians slows the tick 2%, cumulative, capped at 30%.
export function tickSlowOf(s) {
  const raw = Math.floor(s.civiliansSaved / 10) * CITY.RESCUE_CLOCK_SLOW_PER_10;
  return Math.min(CITY.RESCUE_CLOCK_SLOW_CAP, raw);
}

// One turn of the clock. Called after a mission resolves.
// Returns a list of human-readable things that happened, for the map screen —
// the spread has to be legible, and "legible" means somebody says it out loud.
export function advanceClock(s, playedIndex) {
  const events = [];
  s.turn++;
  const slow = tickSlowOf(s);

  // ⚑ §7.6: past the finale, staying out is supposed to be a RISK. With the
  // network rule alone it is not — a player who purges the worst husk every night
  // holds 9/9 districts and all four Lights indefinitely, measured out to
  // eighteen nights. So the Hollowing finds another way in: from the night the
  // Spire opens, one clean district starts every turn regardless of the network.
  // Deterministic (no rng), announced, and it only bites people who chose to
  // keep going — which is exactly the trade the section asks for.
  if (s.turn > CITY.MISSIONS_BEFORE_FINALE) {
    let pick = -1;
    for (let k = 0; k < DISTRICTS.length; k++) {
      const i = (s.turn * 5 + k) % DISTRICTS.length;
      if (i !== playedIndex && s.infection[i] === 0) { pick = i; break; }
    }
    if (pick >= 0) {
      s.infection[pick] = 1;
      events.push(`${DISTRICTS[pick].name} has gone quiet. It was not on the network.`);
    }
  }

  // ⚑ rule 2: infection spreads along the relay network. Compute pressure from
  // the PREVIOUS state so a chain of adjacent districts cannot cascade in one turn.
  const before = s.infection.slice();
  for (let i = 0; i < DISTRICTS.length; i++) {
    if (s.infection[i] >= CITY.INFECTION_MAX) continue;

    // pressure from neighbours that are already bad and still broadcasting
    let pressure = 0;
    const adj = DISTRICTS[i].adj;
    for (let k = 0; k < adj.length; k++) {
      if (before[adj[k]] >= 3 && s.relaysDown.indexOf(adj[k]) < 0) pressure++;
    }

    // ⚠️⚠️ RULE 1 USED TO BE "every district you did not visit rots one step",
    // read straight off §7.2. It is arithmetically fatal: ROT 1 × INFECTION_MAX 5
    // is exactly MISSIONS_BEFORE_FINALE 5, so EVERY district you cannot reach is
    // LOST precisely at the finale, every run, no matter what you do. Measured in
    // play: 1 of 9 districts holding and the Long Night reached by night 5.
    // A clock you cannot affect is the Darkest Dungeon failure the section is
    // warning about, arrived at from the opposite direction.
    //
    // So rot is a NETWORK rule, which is what rule 2 describes anyway:
    //   · a district already sick gets sicker on its own
    //   · a CLEAN district only starts when a neighbour is broadcasting
    //   · two broadcasting neighbours is a second step
    // Purging a relay now protects everything downstream of it, which is the
    // whole point of the purge being the only permanent fix.
    let rot = 0;
    if (i !== playedIndex) {
      if (s.infection[i] >= 1) rot += CITY.ROT_PER_MISSION_UNVISITED;
      else if (pressure >= 1) rot += CITY.ROT_PER_MISSION_UNVISITED;
    }
    if (pressure >= 2) rot += 1;

    // a downed relay in THIS district means it no longer rots from the network
    if (s.relaysDown.indexOf(i) >= 0) rot = Math.min(rot, i === playedIndex ? 0 : 1);

    // ⚑ rule 4 applied: the slow is a chance to skip a step, so it is felt rather
    // than hidden in a decimal
    if (rot > 0 && slow > 0 && ((s.turn * 7 + i * 13) % 100) < slow * 100) {
      events.push(`${DISTRICTS[i].name} held — the shelters bought it a night.`);
      rot = 0;
    }

    if (rot > 0) {
      const was = s.infection[i];
      s.infection[i] = Math.min(CITY.INFECTION_MAX, s.infection[i] + rot);
      if (s.infection[i] >= 3 && was < 3) {
        s.mission[i] = 0;                    // a relay-husk grows: the purge is on
        events.push(`${DISTRICTS[i].name} has grown a relay-husk.`);
      }
      if (s.infection[i] >= CITY.INFECTION_MAX && was < CITY.INFECTION_MAX) {
        s.lights--;
        events.push(`${DISTRICTS[i].name} IS LOST. One Light goes out.`);
      }
    }
  }
  return events;
}

export function districtLost(s, i) {
  return s.infection[i] >= CITY.INFECTION_MAX;
}

export function districtsHeld(s) {
  let n = 0;
  for (let i = 0; i < s.infection.length; i++) if (!districtLost(s, i)) n++;
  return n;
}

// ⚑ §7.3: "losing a district is not a fail state; it is a PURCHASE." At 0 Lights
// the run does not end — it converts to the Long Night, which is a real (bleak)
// ending with its own cover. Abandoning something must be a legal move with a
// known price.
export function longNight(s) {
  return s.lights <= 0;
}

// ⚑ §7.6: after MISSIONS_BEFORE_FINALE the Spire assault unlocks. Go now at
// current power, or push on for more mutations while the city rots. That is what
// turns run length into a risk/reward choice instead of a fixed cost.
export function spireOpen(s) {
  return s.turn > CITY.MISSIONS_BEFORE_FINALE;
}

export function canTravel(s, from, to) {
  if (from === to) return false;
  if (districtLost(s, to)) return false;
  return true;
}

export function summary(s) {
  return {
    turn: s.turn,
    lights: s.lights,
    held: districtsHeld(s),
    lost: DISTRICTS.length - districtsHeld(s),
    civilians: s.civiliansSaved,
    slow: Math.round(tickSlowOf(s) * 100),
    relaysDown: s.relaysDown.length,
    spireOpen: spireOpen(s),
    longNight: longNight(s),
  };
}

export { CITY };
