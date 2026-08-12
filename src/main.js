// Boot, the loop, input, and the debug overlay.
//
// ⚑ Fiedler: clamp the frame time or the sim spirals. Cap the steps or a stalled
// tab comes back and runs four thousand ticks in one frame.
//
// The p99 readout on the overlay is not decoration. A V8 major GC is 30-50ms —
// three dropped frames — and the game will AVERAGE 60fps while feeling broken.
// Mean frame time cannot see that. p99 can.

import { SIM, DT, ENCOUNTER } from './sim/tuning.js';
import { createGame, setInput } from './sim/game.js';
import { step } from './sim/step.js';
import { arenaStart } from './sim/arena.js';
import { seedCrowd } from './sim/spawn.js';
import { swingingCount } from './sim/tokens.js';
import { PA } from './sim/world.js';
import { Renderer } from './view/render.js';
import { Camera } from './view/camera.js';
import { Juice, pumpEvents } from './view/juice.js';
import { Sfx } from './audio/sfx.js';
import { PHASE, nextMission, runReport } from './sim/run.js';
import { takeCard, buildSummary, addCorruption } from './sim/mutations.js';
import { ALL, GRADE_NAME, SLOT_NAME, FUSION_START } from './sim/cards.js';
import { stat } from './sim/stats.js';
import { STAT, MISSION } from './sim/tuning.js';
import { drawCover } from './meta/cover.js';
import { heroNameFor, earnedEpithet } from './meta/namegen.js';
import { CreatorUI } from './meta/creatorui.js';
import { applyHero } from './meta/creator.js';
import { recomputeStats } from './sim/stats.js';
import { applyOriginStart } from './sim/origins.js';
import { PALETTES } from './meta/creator.js';
import { KITS } from './sim/chassis.js';
import { SIGNATURE, SIGNATURE_ORDER } from './sim/tuning.js';
import { sigCooldownTicks } from './sim/signatures.js';
import { logRun, pickWinRates } from './meta/instrument.js';

const canvas = document.getElementById('stage');
const hudEl = document.getElementById('hud');
const perfEl = document.getElementById('perf');
const titleEl = document.getElementById('title');
const hpEl = document.getElementById('hpfill');
const kitEl = document.getElementById('kit');

const renderer = new Renderer();
const cam = new Camera();
const sfx = new Sfx();
let juice = null;
let world = null;
let paused = false;

// ---- input ---------------------------------------------------------------

const keys = Object.create(null);
let mouseX = 0, mouseY = 0;
const press = { attack: 0, grab: 0, charge: 0, signature: 0 };
const INP_STRIDE = 9;

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys[e.code] = 1;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') press.grab = 1;
  if (e.code === 'Space') { press.charge = 1; e.preventDefault(); }
  if (e.code === 'KeyE' || e.code === 'KeyQ') press.signature = 1;
  if (e.code === 'KeyP') paused = !paused;
  if (e.code === 'KeyR') restart();
  if (e.code === 'KeyF') { debugRings = !debugRings; renderer.rings.visible = debugRings; }
  if (e.code === 'Digit1') setPopulation(100);
  if (e.code === 'Digit2') setPopulation(ENCOUNTER.TARGET_ALIVE);
  if (e.code === 'Digit3') setPopulation(900);
});
addEventListener('keyup', (e) => { keys[e.code] = 0; });
// One button, resolved by how you press it. The punch fires on PRESS — nothing is
// deferred to release, because the input-lag budget is 100ms and a tap/hold
// discriminator that waits for mouseup spends 150 of it. If the button is still
// down at HOLD_GRAB_MS the grab follows on top, which reads as "punch, then pick
// it up" and is the loop we actually want the player to find.
const HOLD_GRAB_MS = 150;
let attackDownAt = -1;
let grabFiredThisHold = false;

addEventListener('mousemove', (e) => { mouseX = e.clientX; mouseY = e.clientY; });
addEventListener('mousedown', (e) => {
  if (e.button === 0) { press.attack = 1; attackDownAt = performance.now(); grabFiredThisHold = false; }
  if (e.button === 2) press.signature = 1;
});
addEventListener('mouseup', (e) => { if (e.button === 0) attackDownAt = -1; });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('blur', () => { for (const k in keys) keys[k] = 0; });

let debugRings = false;

// Headless driving: a tool pane suspends requestAnimationFrame, so verification
// needs a way in that is not the real-time loop. It goes through the SAME
// advance() the loop uses — one code path, so a system added to the frame can
// never be missing from the harness.
const override = { active: false, mx: 0, my: 0, ax: 1, ay: 0 };

function readInput() {
  let mx = 0, my = 0, ax = 0, ay = 0;

  if (attackDownAt > 0 && !grabFiredThisHold && performance.now() - attackDownAt >= HOLD_GRAB_MS) {
    grabFiredThisHold = true;
    press.grab = 1;
  }

  if (override.active) {
    mx = override.mx; my = override.my; ax = override.ax; ay = override.ay;
  } else {
    if (keys.KeyW || keys.ArrowUp) my -= 1;
    if (keys.KeyS || keys.ArrowDown) my += 1;
    if (keys.KeyA || keys.ArrowLeft) mx -= 1;
    if (keys.KeyD || keys.ArrowRight) mx += 1;
    const l = Math.hypot(mx, my);
    if (l > 0) { mx /= l; my /= l; }

    // aim: from the player's screen position toward the cursor
    const w = renderer.app.renderer.width;
    const h = renderer.app.renderer.height;
    ax = mouseX - w * 0.5 - (world.px[0] - cam.x) * cam.zoom;
    ay = mouseY - h * 0.5 - (world.py[0] - cam.y) * cam.zoom;
    const al = Math.hypot(ax, ay);
    if (al > 4) { ax /= al; ay /= al; } else { ax = 0; ay = 0; }
  }

  setInput(world, 0, mx, my, ax, ay, press.attack, press.grab, press.charge);
  const o = INP_STRIDE * 0;
  world.input[o + 7] = (attackDownAt > 0 || keys.KeyE) ? 1 : 0;   // ATTACK_HELD — BEAM
  if (press.signature) world.input[o + 8] = 1;                    // SIGNATURE
  press.attack = 0; press.grab = 0; press.charge = 0; press.signature = 0;
  return { ax, ay };
}

// ---- setup ---------------------------------------------------------------

function setPopulation(n) {
  if (!world) return;
  world.directorForce = n;
  if (world.count < n) seedCrowd(world, n - world.count, world.px[0], world.py[0], 14, 34);
}

let currentHero = null;

function newWorld() {
  const w = createGame({
    seed: (Math.random() * 1e9) | 0,
    difficulty: 'normal',
    chassis: currentHero ? KITS[currentHero.chassis].key : 'brick',
  });
  if (currentHero) {
    applyHero(w, 0, currentHero, recomputeStats, applyOriginStart);
    renderer.setHeroLook(currentHero.look, PALETTES[currentHero.look.palette],
      KITS[currentHero.chassis].silhouette);
  }
  const s = arenaStart();
  // a starting crowd, so the first thing you see is a horde rather than an
  // empty plaza filling up over twenty seconds
  seedCrowd(w, 260, s, s, 11, 34);
  w.copyStateToPrev();
  return w;
}

function restart() {
  hideOverlays();
  world = newWorld();
  renderer.paintArena(world);
  cam.init = false;
  acc = 0;
  hpEl.style.width = '100%';
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.resize(w, h);
  if (world) world.viewHalfDiag = Math.hypot(w, h) * 0.5 / cam.zoom;
}
addEventListener('resize', resize);

// ---- the loop ------------------------------------------------------------

let acc = 0;
let prev = 0;
const frameSamples = new Float64Array(240);
let frameI = 0;
let worstCam = 0;
let lastCamX = 0, lastCamY = 0;
let hudT = 0;
let lastAlpha = 0;
let renderHoldFrames = 0;
let lastRenderHold = -99;

// ONE frame. Called by requestAnimationFrame in play, and by __tli.run() when a
// tool pane has suspended rAF. Deliberately the only place the frame is defined:
// a system added here cannot be missing from the harness.
function advance(frameTime, t, draw) {
  const t0 = performance.now();

  // Sub-tick hit-stop. 30Hz cannot express a 33ms freeze, so the RENDER scope
  // holds the interpolation for a frame or two instead of touching the sim.
  // Rate-limited: without the gap, a stream of chip hits would stall the sim and
  // then catch up in bursts, which is worse than no hold at all.
  if (!paused && world.renderHold > 0 && renderHoldFrames < 2 && t - lastRenderHold > 0.066) {
    world.renderHold--;
    renderHoldFrames++;
    acc += frameTime;
    if (draw !== false) renderer.frame(world, lastAlpha, cam, juice);
    frameSamples[frameI++ % frameSamples.length] = performance.now() - t0;
    return;
  }
  if (renderHoldFrames > 0) { renderHoldFrames = 0; lastRenderHold = t; world.renderHold = 0; }

  // The offer and the run-end card own the screen: the sim holds while they are
  // up, but the frame keeps rendering so the arena stays behind them.
  const halted = world.phase !== PHASE.MISSION;
  if (halted && !overlayShown) showOverlayFor(world.phase);

  if (!paused && !halted) {
    acc += frameTime;
    const aim = readInput();
    let steps = 0;
    while (acc >= DT && steps < SIM.MAX_STEPS) {
      world.copyStateToPrev();
      step(world);
      acc -= DT;
      steps++;
      // drain the sim's events after EVERY step, or a frame that ran three ticks
      // silently loses two ticks' worth of hits
      pumpEvents(world, juice, sfx, t, stampCorpse);
      world.evReset();
    }
    if (steps === SIM.MAX_STEPS) acc = 0;                   // we are behind; do not bank it

    cam.update(world, frameTime, aim.ax, aim.ay);
    const moved = Math.hypot(cam.x - lastCamX, cam.y - lastCamY);
    if (moved > worstCam) worstCam = moved;
    lastCamX = cam.x; lastCamY = cam.y;

    juice.update(frameTime, world.globalFreeze > 0);
    sfx.setListener(cam.x, cam.y);
    sfx.flush();

    // The sim may have ended the run or cleared the relay DURING those steps.
    // Checking only at the top of the frame shows the offer a frame late, which
    // is invisible in play and wrong under the harness — the run-end capture read
    // an un-drawn canvas.
    if (world.phase !== PHASE.MISSION && !overlayShown) showOverlayFor(world.phase);
  }

  lastAlpha = paused ? 1 : Math.min(1, acc / DT);
  if (draw !== false) renderer.frame(world, lastAlpha, cam, juice);

  frameSamples[frameI++ % frameSamples.length] = performance.now() - t0;
  hudT += frameTime;
  if (hudT > 0.2) { hudT = 0; updateHud(); }
}

function frame(nowMs) {
  requestAnimationFrame(frame);
  const t = nowMs / 1000;
  advance(Math.min(t - prev, SIM.FRAME_CLAMP), t, true);    // ⚑ spiral-of-death guard
  prev = t;
}

function stampCorpse(x, y, ang) {
  renderer.stampCorpse(x, y, ang);
}

// ---- the offer, and the cover -------------------------------------------

const offerEl = document.getElementById('offer');
const cardsEl = document.getElementById('cards');
const pityEl = document.getElementById('pity');
const runendEl = document.getElementById('runend');
const coverEl = document.getElementById('covershot');
const objEl = document.getElementById('obj');
const objFill = document.getElementById('objfill');
const corrFill = document.getElementById('corrfill');
const corrLabel = document.getElementById('corrlabel');
let overlayShown = false;

function showOverlayFor(phase) {
  overlayShown = true;
  if (phase === PHASE.OFFER) showOffer();
  else if (phase === PHASE.OVER) showRunEnd();
}

function hideOverlays() {
  overlayShown = false;
  offerEl.classList.remove('on');
  runendEl.classList.remove('on');
}

function showOffer() {
  cardsEl.textContent = '';
  const held = buildSummary(world, 0);
  // ⚑ §4.2: show the pity state. Visible pity is input randomness (informative);
  // hidden pity is output randomness (corrosive).
  // ⚠️ The bare number is not enough. The offset starts at −5% against a 3% base,
  // so the first offers genuinely read "HOLLOWED CHANCE 0.0%" — which looks like a
  // dead mechanic rather than one that is winding up. Show the offset too, so the
  // player can see it climbing and knows why.
  const pct = Math.max(0, (0.03 + world.pity) * 100);
  const off = world.pity * 100;
  pityEl.textContent =
    `MISSION ${world.mission} CLEARED  ·  HOLLOWED CHANCE ${pct.toFixed(1)}%  ` +
    `(PITY ${off >= 0 ? '+' : '−'}${Math.abs(off).toFixed(0)}%, +1% PER CLEAN)  ·  ` +
    `SALVAGE ${world.pSalvage[0]}`;

  for (let k = 0; k < world.offerN; k++) {
    const ci = world.offerIds[k];
    const c = ALL[ci];
    const isFusion = ci >= FUSION_START;
    const cost = world.offerCost[k];
    const cur = held.find((b) => b.slot === c.slot);

    const el = document.createElement('div');
    el.className = `card ${['clean', 'warped', 'hollowed'][c.grade]}${isFusion ? ' fusion' : ''}`;

    // ⚑ §4.1: "taking a new one for an occupied slot REPLACES it, with a confirm
    // showing exactly what you lose. That replacement moment is where build
    // decisions actually live." So the card always says what it costs you.
    let foot = '';
    if (cur && cur.id === c.id) foot += `<div>RANK ${cur.rank} → ${cur.rank + 1}</div>`;
    else if (cur) foot += `<div class="replace">REPLACES ${cur.name}</div>`;
    if (cost > 0) foot += `<div class="cost">+${cost} CORRUPTION</div>`;
    if (!foot) foot = '<div style="opacity:.5">NO COST</div>';

    el.innerHTML =
      `<div class="slot">${SLOT_NAME[c.slot]}${isFusion ? ' · FUSION' : ''}</div>` +
      `<div class="name">${c.name}</div>` +
      `<div class="grade">${GRADE_NAME[c.grade]}</div>` +
      `<div class="text">${c.text}</div>` +
      `<div class="foot">${foot}</div>`;
    el.addEventListener('click', () => choose(ci, k));
    cardsEl.appendChild(el);
  }
  offerEl.classList.add('on');
}

function choose(cardIndex, offerSlot) {
  if (cardIndex >= 0) takeCard(world, 0, cardIndex, offerSlot);
  hideOverlays();
  nextMission(world, 0);
  acc = 0;
}

document.getElementById('skip').addEventListener('click', () => choose(-1, -1));

function showRunEnd() {
  const report = runReport(world, 0);
  const build = buildSummary(world, 0);
  const name = currentHero ? currentHero.name : heroNameFor(world.seed);
  const epithet = earnedEpithet(report);
  const runs = logRun(world, 0, report, build);
  const c = drawCover(report, build, epithet ? `${name}, ${epithet}` : name, runs);
  coverEl.width = c.width;
  coverEl.height = c.height;
  coverEl.getContext('2d').drawImage(c, 0, 0);
  runendEl.classList.add('on');
}

document.getElementById('again').addEventListener('click', () => { hideOverlays(); openCreator(); });
document.getElementById('savecover').addEventListener('click', () => {
  const a = document.createElement('a');
  a.download = `the-last-issue-${world.seed}.png`;
  a.href = coverEl.toDataURL('image/png');
  a.click();
});

function pct(p) {
  const a = Float64Array.from(frameSamples).filter((v) => v > 0).sort((x, y) => x - y);
  if (!a.length) return 0;
  return a[Math.min(a.length - 1, Math.round((a.length - 1) * p))];
}

function updateHud() {
  const sw = swingingCount(world);
  const hp = Math.max(0, world.hp[0]);
  hpEl.style.width = `${(hp / Math.max(1, world.pMaxHp[0])) * 100}%`;

  // corruption is ALWAYS visible — it is the risk economy, the difficulty dial
  // and the theme in one bar (§4.3), and hiding it would make every warped card
  // a blind purchase.
  const corr = world.pCorruption[0];
  corrFill.style.width = `${corr}%`;
  const stigmaName = ['', 'SCENT', 'HUNGER', 'CHORUS'][world.pStigma[0]];
  corrLabel.textContent = `CORRUPTION ${Math.round(corr)}` +
    (stigmaName ? `  ·  ${stigmaName}` : '');

  // the two buttons that matter, and whether they are ready
  const K = KITS[world.pChassis[0]];
  const sig = SIGNATURE[SIGNATURE_ORDER[world.pSig[0]]];
  const sigPct = world.pSigCd[0] === 0 ? 100
    : Math.round(100 * (1 - world.pSigCd[0] / Math.max(1, sigCooldownTicks(world, 0))));
  const charges = world.pAbilityCharges[0];
  kitEl.innerHTML =
    `<span class="k">SPACE</span> ${K.ability.name} ` +
    `<span class="${charges > 0 ? 'k' : 'dim'}">${'●'.repeat(charges)}${'○'.repeat(K.ability.charges - charges)}</span>` +
    `   <span class="k">E</span> ${sig.name} ` +
    (world.pSigCd[0] === 0 ? '<span class="k">READY</span>' : `<span class="dim">${sigPct}%</span>`);

  const r = world.relayId;
  if (r >= 0 && world.alive[r]) {
    const f = Math.max(0, world.hp[r]) / Math.max(1, world.relayMaxHp);
    objFill.style.width = `${f * 100}%`;
    const d = Math.hypot(world.px[r] - world.px[0], world.py[r] - world.py[0]);
    objEl.firstChild.textContent =
      `PURGE THE RELAY  ·  ${world.mission}/${MISSION.BEFORE_FINALE}  ·  ${d.toFixed(0)}m`;
  } else {
    objFill.style.width = '0%';
    objEl.firstChild.textContent = 'RELAY DOWN';
  }

  let held = world.pHeld[0] >= 0 ? 'CARRYING' : '';
  if (world.pAction[0] === PA.DEAD) held = 'DOWN';

  hudEl.innerHTML =
    `<span class="k">hollows</span>  ${String(world.count).padStart(4)}   ` +
    `A ${world.tierA} / B ${world.tierB} / C ${world.tierC}\n` +
    `<span class="k">swinging</span> ${String(sw).padStart(4)}   ` +
    `grid ${world.gridUsed}/${world.gridCap}  atk ${world.atkUsed}/${world.atkCap}\n` +
    `<span class="k">kills</span>    ${String(world.pKills[0]).padStart(4)}   ` +
    `thrown ${world.pThrows[0]}  bowled ${world.pBowled[0]}\n` +
    `<span class="k">hp</span>       ${String(hp).padStart(4)}   ${held}`;

  const p50 = pct(0.5);
  const p99 = pct(0.99);
  const dc = renderer.drawCalls;
  const bad = (v, lim) => (v > lim ? 'bad' : '');
  perfEl.innerHTML =
    `<span class="k">frame p50</span> ${p50.toFixed(2)}ms\n` +
    `<span class="k">frame p99</span> <span class="${bad(p99, 16.67)}">${p99.toFixed(2)}ms</span>` +
    `  <span class="dim">tripwire 16.67</span>\n` +
    `<span class="k">draw calls</span> <span class="${bad(dc, 25)}">${dc}</span>` +
    `  <span class="dim">tripwire 25</span>\n` +
    `<span class="k">cam worst</span> ${worstCam.toFixed(3)} u/frame\n` +
    `<span class="k">trauma</span>    ${juice.trauma.toFixed(2)}  ` +
    `shake ${(juice.trauma ** 3).toFixed(3)}\n` +
    `<span class="k">flow</span>      ${world.flowRebuilds} rebuilds  ` +
    `${world.flowBuilding ? 'building' : 'idle'}\n` +
    `<span class="dim">particles ${juice.partN}  words ${juice.wordN}  ` +
    `evdrop ${world.evDropped}</span>`;
}

// ---- go ------------------------------------------------------------------

async function boot() {
  await renderer.init(canvas);
  juice = new Juice(renderer.stage, renderer.worldLayer);
  world = newWorld();
  resize();
  renderer.paintArena(world);
  prev = performance.now() / 1000;
  requestAnimationFrame(frame);

  // debug handles, for the console and for the capture tooling
  window.__tli = {
    world: () => world,
    renderer, cam, juice, sfx,
    setPopulation,
    restart,
    pause: (v) => { paused = v === undefined ? !paused : v; },
    p99: () => pct(0.99),
    p50: () => pct(0.5),
    drawCalls: () => renderer.drawCalls,
    swinging: () => swingingCount(world),

    // ---- headless driving (a tool pane suspends rAF) ----
    run: (frames, dt, draw) => {
      const d = dt || 1 / 60;
      let simT = prev;
      for (let i = 0; i < frames; i++) { simT += d; advance(d, simT, draw !== false); }
      prev = simT;
      return world.tick;
    },
    hold: (mx, my, ax, ay) => {
      override.active = true;
      override.mx = mx; override.my = my;
      override.ax = ax === undefined ? override.ax : ax;
      override.ay = ay === undefined ? override.ay : ay;
    },
    release: () => { override.active = false; },
    tap: (what) => { press[what] = 1; },
    resetPerf: () => { frameSamples.fill(0); frameI = 0; worstCam = 0; },

    // ---- M2 ----
    phase: () => world.phase,
    offer: () => { const a = []; for (let k = 0; k < world.offerN; k++) a.push(ALL[world.offerIds[k]].name); return a; },
    take: (k) => choose(world.offerIds[k], k),
    skip: () => choose(-1, -1),
    build: () => buildSummary(world, 0),
    stat: (s) => stat(world, 0, s),
    corrupt: (n) => addCorruption(world, 0, n),
    killRelay: () => { if (world.relayId >= 0) world.hp[world.relayId] = -1; },
    report: () => runReport(world, 0),
    rates: () => pickWinRates(),
    STAT,
    // Screenshots of a WebGL page time out in tool panes, so the page
    // photographs itself: render() then toDataURL() in the SAME synchronous
    // task, because the drawing buffer is only cleared on composite.
    shoot: async (name) => {
      renderer.frame(world, 1, cam, juice);
      const url = canvas.toDataURL('image/png');
      const port = window.__tliShotPort || 8401;
      await fetch(`http://localhost:${port}/shot?name=${encodeURIComponent(name)}`, {
        method: 'POST', body: url,
      });
      return url.length;
    },
  };
}

let creator = null;

titleEl.addEventListener('click', () => {
  titleEl.style.display = 'none';
  sfx.start();
  openCreator();
}, { once: true });

// ⚑ Invariant #1: the creator is the business, so it is the first thing you see
// after the title — not a menu option you might miss.
function openCreator() {
  if (!creator) creator = new CreatorUI(onDeploy);
  creator.show();
}

function onDeploy(hero) {
  currentHero = hero;
  restart();
}

boot();
