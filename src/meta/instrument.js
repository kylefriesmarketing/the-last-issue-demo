// Pick rate and win rate. Separately. From the first playtest.
//
// ⚑ §B.8 / §12: this is how Mega Crit balanced 250+ cards with two people, and
// they grew from 3 graphs to 90+. The bible schedules balance batteries at M8; the
// harness exists now, so the two numbers start accumulating now — retrofitting
// instrumentation later means throwing away every run played before it.
//
//   High pick / low win  = a TRAP. Fix it.
//   Low pick / high win  = a GEM. Surface it.
//   High pick / high win = the DOMINANT strategy. Nerf it.
//
// Their caveat, worth keeping in the file: "Data is evidence, but not a conclusion."

import { ALL } from '../sim/cards.js';
import { RESULT } from '../sim/run.js';

const KEY = 'tli-runs';
const MAX_RUNS = 400;

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function save(runs) {
  try { localStorage.setItem(KEY, JSON.stringify(runs.slice(-MAX_RUNS))); } catch { /* quota */ }
}

// One row per run. Exactly §B.8's list, plus the offered/taken pair the two
// metrics need.
export function logRun(world, p, report, build) {
  const offered = [];
  const taken = [];
  for (let i = 0; i < ALL.length; i++) {
    if (world.cardOffered[i]) offered.push([ALL[i].id, world.cardOffered[i]]);
    if (world.cardTaken[i]) taken.push([ALL[i].id, world.cardTaken[i]]);
  }
  const runs = load();
  runs.push({
    at: Date.now(),
    seed: report.seed,
    chassis: report.chassis,
    result: report.result,
    won: report.result === RESULT.DAWN ? 1 : 0,
    mission: report.mission,
    corruption: report.corruption,
    stigma: report.stigma,
    kills: report.kills,
    thrown: report.thrown,
    bowled: report.bowled,
    durationSec: report.durationSec,
    offers: report.offers,
    build: build.map((b) => `${b.id}:${b.rank}`),
    offered,
    taken,
  });
  save(runs);
  return runs.length;
}

// The report Mega Crit actually looked at.
export function pickWinRates() {
  const runs = load();
  const off = Object.create(null);
  const tak = Object.create(null);
  const inWin = Object.create(null);
  const inRun = Object.create(null);
  let wins = 0;

  for (const r of runs) {
    if (r.won) wins++;
    for (const [id, n] of r.offered || []) off[id] = (off[id] || 0) + n;
    for (const [id, n] of r.taken || []) tak[id] = (tak[id] || 0) + n;
    const held = new Set((r.build || []).map((b) => b.split(':')[0]));
    for (const id of held) {
      inRun[id] = (inRun[id] || 0) + 1;
      if (r.won) inWin[id] = (inWin[id] || 0) + 1;
    }
  }

  const rows = [];
  for (const c of ALL) {
    const o = off[c.id] || 0;
    if (!o) continue;
    const t = tak[c.id] || 0;
    const runsWith = inRun[c.id] || 0;
    rows.push({
      id: c.id,
      name: c.name,
      grade: c.grade,
      offered: o,
      taken: t,
      pickRate: t / o,
      runsWith,
      winRate: runsWith ? (inWin[c.id] || 0) / runsWith : null,
      verdict: verdictFor(t / o, runsWith ? (inWin[c.id] || 0) / runsWith : null, runs.length),
    });
  }
  rows.sort((a, b) => b.pickRate - a.pickRate);
  return { runs: runs.length, wins, winRate: runs.length ? wins / runs.length : 0, cards: rows };
}

function verdictFor(pick, win, sample) {
  if (sample < 20 || win === null) return 'no data';
  if (pick > 0.5 && win < 0.25) return 'TRAP — fix it';
  if (pick < 0.2 && win > 0.5) return 'GEM — surface it';
  if (pick > 0.5 && win > 0.5) return 'DOMINANT — nerf it';
  return 'ok';
}

export function clearRuns() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
