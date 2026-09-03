// Boot, the loop, input, and the debug overlay.
//
// ⚑ Fiedler: clamp the frame time or the sim spirals. Cap the steps or a stalled
// tab comes back and runs four thousand ticks in one frame.
//
// The p99 readout on the overlay is not decoration. A V8 major GC is 30-50ms —
// three dropped frames — and the game will AVERAGE 60fps while feeling broken.
// Mean frame time cannot see that. p99 can.

import { SIM, DT, ENCOUNTER } from './sim/tuning.js';
import { createGame, applyInput } from './sim/game.js';
import { step } from './sim/step.js';
import { arenaStart, startY } from './sim/arena.js';
import { seedCrowd, seedCrowdMixed } from './sim/spawn.js';
import { swingingCount } from './sim/tokens.js';
import { PA } from './sim/world.js';
import { Renderer } from './view/render.js';
import { Camera } from './view/camera.js';
import { loadArt } from './view/art.js';
import { Juice, pumpEvents } from './view/juice.js';
import { Sfx } from './audio/sfx.js';
import { Music } from './audio/music.js';
import { PHASE, runReport } from './sim/run.js';
import { takeCard, buildSummary, addCorruption, rollOffer } from './sim/mutations.js';
import { FIELD_KITS, KIT_COUNT, takeKit } from './sim/kits.js';
import {
  hostRoom, joinRoom, packInput, unpackInput, MAX_SEATS, COOP_HALF_DIAG,
} from './net/net.js';
import { stateHash } from './sim/statehash.js';
import { ALL, GRADE_NAME, SLOT_NAME, FUSION_START } from './sim/cards.js';
import { stat } from './sim/stats.js';
import { STAT, MISSION, TYPE } from './sim/tuning.js';
import { OBJ, objectiveLabel, objectiveProgress } from './sim/objectives.js';
import { MapUI } from './meta/mapui.js';
import { takeCarry, applyCarry } from './meta/carry.js';
import { drawCover } from './meta/cover.js';
import { heroNameFor, earnedEpithet } from './meta/namegen.js';
import { CreatorUI } from './meta/creatorui.js';
import { applyHero } from './meta/creator.js';
import { recomputeStats } from './sim/stats.js';
import { applyOriginStart } from './sim/origins.js';
import { PALETTES } from './meta/creator.js';
import { KITS } from './sim/chassis.js';
import { UPGRADES, loadBank, rankOf, nextCost, buy, bankRun, bankPerks } from './meta/bank.js';
import { SIGNATURE, SIGNATURE_ORDER } from './sim/tuning.js';
import { sigCooldownTicks } from './sim/signatures.js';
import { logRun, pickWinRates } from './meta/instrument.js';
import { ELITE_LINES, ELITE_SPEAKER } from './meta/elitelines.js';

const canvas = document.getElementById('stage');
const hudEl = document.getElementById('hud');
const perfEl = document.getElementById('perf');
const titleEl = document.getElementById('title');
const hpEl = document.getElementById('hpfill');
const kitEl = document.getElementById('kit');
const partyEl = document.getElementById('party');
// ⚠️ #fieldkit, NOT #kit — the chassis-kit HUD panel already owns that id, and
// getElementById handed this the panel until the class string gave it away.
const kitEl2 = document.getElementById('fieldkit');
const kitCardsEl = document.getElementById('kitcards');
const kitHeldEl = document.getElementById('kitheld');
const coopBtn = document.getElementById('coopbtn');
const skipEl = document.getElementById('skip');

// ⚑ CO-OP. Which seat this browser is driving. Solo is always 0, and every
// read of "the player" in this file goes through it — a stray world.px[0] in the
// view layer is how a guest ends up watching the host's hero with their own HUD.
let mySeat = 0;
function setSeat(p) { mySeat = p; renderer.seat = p; }

// ⚑ CO-OP state. `net` is null for every solo run and every existing code path
// checks it, so the single-player game is exactly the game it was.
let net = null;              // { L, room, role, seats, deal }
const netQ = [];               // commands the UI raised this frame
let netOver = false;
const netScratch = { mx: 0, my: 0, ax: 0, ay: 0, attack: 0, grab: 0, charge: 0, held: 0, sig: 0 };
const SEAT_COLOR = ['#7fe2ff', '#ff8fd0', '#9dff8f', '#ffd27f'];

const renderer = new Renderer();
const cam = new Camera();
const sfx = new Sfx();
const music = new Music();
let juice = null;
let world = null;
let paused = false;

// ⚑ The map owns "where next"; main.js owns "what happens there". The Roost
// reaches back into the run through explicit hooks so meta/ never imports sim/.
const mapUI = new MapUI((i, missionKey, mapKey) => onDistrict(i, missionKey, mapKey));
mapUI.setHooks({
  hp: () => (carry ? carry.hp : (world ? world.hp[mySeat] : 0)),
  maxHp: () => (carry ? carry.maxHp : (world ? world.pMaxHp[mySeat] : 0)),
  corruption: () => (carry ? carry.corruption : 0),
  salvage: () => (carry ? carry.salvage : (world ? world.pSalvage[mySeat] : 0)),
  spend: (n) => { if (carry) carry.salvage -= n; },
  heal: (n) => { if (carry) carry.hp = Math.min(carry.maxHp, carry.hp + n); },
  cleanse: (n) => { if (carry) carry.corruption = Math.max(0, carry.corruption - n); },
  sharpen: () => { sharpened = true; },
});

// ---- input ---------------------------------------------------------------

const keys = Object.create(null);
let mouseX = 0, mouseY = 0;
const press = { attack: 0, grab: 0, charge: 0, signature: 0 };

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys[e.code] = 1;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') press.grab = 1;
  if (e.code === 'Space') { press.charge = 1; e.preventDefault(); }
  if (e.code === 'KeyE' || e.code === 'KeyQ') press.signature = 1;
  if (e.code === 'KeyP') paused = !paused;
  if (e.code === 'KeyM') {
    musicMuted = !musicMuted;
    music.setMuted(musicMuted);
    try { localStorage.setItem('tli.music', musicMuted ? '0' : '1'); } catch { /* private mode */ }
  }
  if (e.code === 'KeyR') restart(world.mapKey, world.objKind);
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
let musicMuted = (() => {
  try { return localStorage.getItem('tli.music') === '0'; } catch { return false; }
})();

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
    ax = mouseX - w * 0.5 - (world.px[mySeat] - cam.x) * cam.zoom;
    ay = mouseY - h * 0.5 - (world.py[mySeat] - cam.y) * cam.zoom;
    const al = Math.hypot(ax, ay);
    if (al > 4) { ax /= al; ay /= al; } else { ax = 0; ay = 0; }
  }

  // ⚑ CO-OP: in a networked run the loop does NOT apply this directly — it hands
  // the frame to the lockstep, which applies the host's echo. readInput() returns
  // it so both paths can share one reader.
  const held = (attackDownAt > 0 || keys.KeyE) ? 1 : 0;
  const sig = press.signature ? 1 : 0;
  const frameIn = {
    mx, my, ax, ay,
    attack: press.attack ? 1 : 0,
    grab: press.grab ? 1 : 0,
    charge: press.charge ? 1 : 0,
    held,
    sig,
  };
  if (!net) applyInput(world, mySeat, frameIn);
  press.attack = 0; press.grab = 0; press.charge = 0; press.signature = 0;
  return { ax, ay, frameIn };
}

// ⚑ FIELD KITS. The crate opens a two-card choice and the LOOP stops stepping
// while it is up — the sim itself never halts (see step.js), so a headless run
// or a replay cannot deadlock on an unanswered pick.
function showKit() {
  overlayShown = true;
  kitCardsEl.textContent = '';
  const held = world.pKit;
  const base = world.kitFor * KIT_COUNT;
  const pair = [world.kitA, world.kitB];
  for (let n = 0; n < 2; n++) {
    const k = FIELD_KITS[pair[n]];
    const el = document.createElement('div');
    el.className = 'kcard';
    const ix = -54 * (k.icon % 8);
    const iy = -54 * Math.floor(k.icon / 8);
    const have = held[base + pair[n]];
    el.innerHTML =
      `<div class="kico" style="background-position:${ix}px ${iy}px"></div>` +
      `<div class="kname">${k.name}</div>` +
      `<div class="ktext">${k.text}</div>` +
      (have ? `<div class="khave">ALREADY HOLDING ${have} — THIS ONE STACKS</div>` : '') +
      `<div class="kkey">[${n + 1}]</div>`;
    el.addEventListener('click', () => chooseKit(n));
    kitCardsEl.appendChild(el);
  }
  kitEl2.classList.add('on');
}

function chooseKit(which) {
  if (!world.kitOpen) return;
  if (net) {
    // co-op: the pick is a COMMAND, applied from the host's echo like every
    // other input, so all four clients take it on the same tick.
    if (world.kitFor !== mySeat) return;
    netQ.push(['g', which]);
    return;
  }
  applyKit(mySeat, which);
}

// The ONE place a kit reaches the sim. Both the solo click and the networked
// echo land here, so a rule added to one path cannot be missing from the other.
function applyKit(seat, which) {
  if (!world.kitOpen || world.kitFor !== seat) return;
  takeKit(world, seat, which, recomputeStats);
  world.kitGrace = 18;              // do not re-trip the crate you are standing on
  kitEl2.classList.remove('on');
  overlayShown = false;
  updateKitHeld();
}

// A quiet list of what you are carrying this mission. It is bottom-left and
// small on purpose: it is a reminder, not a HUD panel.
function updateKitHeld() {
  if (!world) return;
  let h = '';
  const base = mySeat * KIT_COUNT;
  for (let i = 0; i < KIT_COUNT; i++) {
    const n = world.pKit[base + i];
    if (n) h += `<div class="kh">${FIELD_KITS[i].name}${n > 1 ? ` ×${n}` : ''}</div>`;
  }
  kitHeldEl.innerHTML = h;
  kitHeldEl.classList.toggle('on', h.length > 0);
}

// ---- setup ---------------------------------------------------------------

function setPopulation(n) {
  if (!world) return;
  world.directorForce = n;
  if (world.count < n) seedCrowd(world, n - world.count, world.px[mySeat], world.py[mySeat], 14, 34);
}

let currentHero = null;
let carry = null;              // the run, minus where it is standing (meta/carry.js)
let atDistrict = -1;
let sharpened = false;

function newWorld(mapKey, objective) {
  const w = createGame({
    seed: (Math.random() * 1e9) | 0,
    difficulty: 'normal',
    chassis: currentHero ? KITS[currentHero.chassis].key : 'brick',
    map: mapKey || 'plaza',
    objective: objective === undefined ? 'purge' : objective,
    district: atDistrict,
  });
  if (currentHero) {
    applyHero(w, 0, currentHero, recomputeStats, applyOriginStart);
    renderer.setHeroLook(currentHero.look, PALETTES[currentHero.look.palette],
      KITS[currentHero.chassis].silhouette);
  }
  // ⚠️ ORDER MATTERS. applyHero writes the creator's picks; applyCarry then
  // overwrites them with what the run has become. The other way round and every
  // card you took is wiped the moment you cross the map.
  applyCarry(w, 0, carry, recomputeStats);
  // ⚑ THE BANK's perks, handed to the sim as plain numbers — sim/ never imports
  // meta/. Charges are per RUN, so they are only granted on a fresh one.
  const perks = bankPerks(bank);
  w.kitsBonus = perks.kits;
  w.cleanFirst = perks.cleanFirst ? 1 : 0;
  if (!carry) {
    w.pRerolls[0] = perks.rerolls;
    w.pBanishes[0] = perks.banishes;
  } else {
    w.pRerolls[0] = carry.rerolls | 0;
    w.pBanishes[0] = carry.banishes | 0;
  }
  w.bankFortune = perks.fortune;
  recomputeStats(w, 0);
  const s = arenaStart(w, w.mapKey);
  // a starting crowd, so the first thing you see is a horde rather than an
  // empty plaza filling up over twenty seconds — rolled with the MISSION's
  // composition, so a night-4 board opens with its specials already in it
  seedCrowdMixed(w, 260, s, startY, 11, 34);
  w.copyStateToPrev();
  return w;
}

function restart(mapKey, objective) {
  hideOverlays();
  coopBtn.classList.remove('on');
  bankBtn.classList.remove('on');
  world = newWorld(mapKey, objective);
  renderer.paintArena(world);
  cam.init = false;
  acc = 0;
  hpEl.style.width = `${(world.hp[mySeat] / world.pMaxHp[mySeat]) * 100}%`;
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.resize(w, h);
  // ⚠️ NOT in co-op. viewHalfDiag drives the LOD tiering, which is sim state —
  // letting the window decide it means two players at different resolutions run
  // different simulations. See COOP_HALF_DIAG in net.js.
  if (world && !net) world.viewHalfDiag = Math.hypot(w, h) * 0.5 / cam.zoom;
}
addEventListener('resize', resize);

// ---- the loop ------------------------------------------------------------

let acc = 0;
let prev = 0;
let sloMoT = 0;
let sloMoScale = 1;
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
  if (net) { advanceNet(frameTime, t, draw); return; }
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
  // ⚠️ kitOpen halts the LOOP, never the sim. step.js deliberately keeps running
  // so a headless run cannot deadlock on a choice nobody is there to answer.
  const halted = world.phase !== PHASE.MISSION || world.kitOpen;
  if (world.kitOpen && !overlayShown) showKit();
  else if (halted && !overlayShown) showOverlayFor(world.phase);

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

    cam.update(world, frameTime, aim.ax, aim.ay, mySeat);
    const moved = Math.hypot(cam.x - lastCamX, cam.y - lastCamY);
    if (moved > worstCam) worstCam = moved;
    lastCamX = cam.x; lastCamY = cam.y;

    juice.update(frameTime, world.globalFreeze > 0);
    sfx.setListener(cam.x, cam.y);
    sfx.flush();
    // after flush: busy() reports what actually PLAYED this frame
    music.update(world.dirPhase, sfx.busy());

    // The sim may have ended the run or cleared the relay DURING those steps.
    // Checking only at the top of the frame shows the offer a frame late, which
    // is invisible in play and wrong under the harness — the run-end capture read
    // an un-drawn canvas.
    if (world.kitOpen && !overlayShown) showKit();
    else if (world.phase !== PHASE.MISSION && !overlayShown) showOverlayFor(world.phase);
  }

  lastAlpha = paused ? 1 : Math.min(1, acc / DT);
  if (draw !== false) renderer.frame(world, lastAlpha, cam, juice);

  frameSamples[frameI++ % frameSamples.length] = performance.now() - t0;
  hudT += frameTime;
  if (hudT > 0.2) { hudT = 0; updateHud(); }
}

// ⚑ CO-OP frame. The difference from the solo path is only WHERE input comes
// from: the sim is not allowed to advance until the host's canonical set for
// this tick has arrived, so every machine executes the same inputs at the same
// tick. A stall here is honest — it means somebody's packet is late, and running
// ahead would be a desync rather than a smoother frame.
function advanceNet(frameTime, t, draw) {
  const t0 = performance.now();
  acc += frameTime;
  const aim = readInput();
  const f = aim.frameIn;

  let steps = 0;
  while (acc >= DT && steps < SIM.MAX_STEPS) {
    if (!net.L.canStep()) { net.stalls++; break; }
    net.L.queue(['i', packInput(f)]);
    // ⚠️ the one-shot bits fire ONCE. readInput runs per FRAME; a frame that
    // runs two ticks would otherwise queue the same click twice and swing twice.
    f.attack = 0; f.grab = 0; f.charge = 0; f.sig = 0;
    for (const c of netQ) net.L.queue(c);
    netQ.length = 0;
    net.L.flush();
    net.L.execTick(netSink);
    acc -= DT;
    steps++;
  }
  if (steps === SIM.MAX_STEPS) acc = 0;

  if (world.kitOpen && !overlayShown) showKit();
  else if (world.phase !== PHASE.MISSION && !overlayShown && !netOver) showOverlayFor(world.phase);

  cam.update(world, frameTime, aim.ax, aim.ay, mySeat);
  juice.update(frameTime, world.globalFreeze > 0);
  sfx.setListener(cam.x, cam.y);
  sfx.flush();
  music.update(world.dirPhase, sfx.busy());

  lastAlpha = Math.min(1, acc / DT);
  if (draw !== false) renderer.frame(world, lastAlpha, cam, juice);
  frameSamples[frameI++ % frameSamples.length] = performance.now() - t0;
  hudT += frameTime;
  if (hudT > 0.2) { hudT = 0; updateHud(); updateParty(); }
}

// The adapter between the lockstep and this game. `world` is read live, not
// captured, because a mission change REPLACES it mid-tick.
const netSink = {
  apply(seat, cmd) {
    if (cmd[0] === 'i') { unpackInput(cmd[1], netScratch); applyInput(world, seat, netScratch); }
    else if (cmd[0] === 'c') netTakeCard(seat, cmd[1], cmd[2]);
    else if (cmd[0] === 'g') applyKit(seat, cmd[1]);
  },
  step() {
    if (world.kitOpen) return;        // the room waits while somebody chooses
    // ⚠️ The world FREEZES during an offer instead of the loop stopping. Every
    // client sees the phase flip on the same tick (it is sim state), so they all
    // freeze together and the wire keeps carrying card picks. Stopping the loop
    // instead would stop the wire, and the room would deadlock on the first card.
    if (world.phase !== PHASE.MISSION) return;
    world.copyStateToPrev();
    step(world);
    pumpEvents(world, juice, sfx, performance.now() / 1000, stampCorpse);
    world.evReset();
  },
  hash() { return stateHash(world); },
};

// A card taken in co-op. Only the seat whose turn it is may pick, and the check
// runs on EVERY client, not just the picker's — a hacked or lagged client that
// sends out of turn is ignored identically everywhere, so it cannot desync.
function netTakeCard(seat, cardIndex, offerSlot) {
  if (world.phase !== PHASE.OFFER) return;
  if (seat !== world.offerSeat) return;
  if (cardIndex >= 0) takeCard(world, seat, cardIndex, offerSlot);
  let next = -1;
  for (let q = world.offerSeat + 1; q < world.playerCount; q++) if (world.hp[q] > 0) { next = q; break; }
  if (next < 0) { coopNextMission(); return; }
  world.offerSeat = next;
  rollOffer(world, next, stat(world, next, STAT.FORTUNE));
  overlayShown = false;                      // re-render the offer for the new seat
}

// ⚑ CO-OP has no city map in v1 and that is a deliberate cut, not an oversight:
// the map screen is a per-player meta layer (infection clock, the Roost, carry)
// and syncing four of those is a bigger job than the mode is worth before anyone
// has played it. The night is instead a fixed run of districts dealt from the
// host's seed, so every client derives the same next mission with no traffic.
const COOP_MAPS = ['plaza', 'yards', 'spine', 'market', 'towers', 'plaza'];
const COOP_OBJS = ['purge', 'rescue', 'hold', 'purge', 'sweep', 'purge'];

function coopWorld(mission, carries) {
  const i = (mission - 1) % COOP_MAPS.length;
  const w = createGame({
    seed: (net.deal.seed + mission * 7919) | 0,
    difficulty: 'normal',
    players: net.seats,
    map: COOP_MAPS[i],
    objective: COOP_OBJS[i],
    district: i,
  });
  w.mission = mission;
  for (let q = 0; q < net.seats; q++) {
    const hero = net.deal.builds[q];
    if (hero) applyHero(w, q, hero, recomputeStats, applyOriginStart);
    if (carries && carries[q]) applyCarry(w, q, carries[q], recomputeStats);
  }
  const me = net.deal.builds[mySeat];
  if (me) renderer.setHeroLook(me.look, PALETTES[me.look.palette], KITS[me.chassis].silhouette);
  w.viewHalfDiag = COOP_HALF_DIAG;
  const st = arenaStart(w, w.mapKey);
  seedCrowdMixed(w, 260, st, startY, 11, 34);
  w.copyStateToPrev();
  return w;
}

function coopNextMission() {
  const m = world.mission + 1;
  if (m > MISSION.BEFORE_FINALE) { netOver = true; showRunEnd(); return; }
  const carries = [];
  for (let q = 0; q < world.playerCount; q++) {
    const c = takeCarry(world, q);
    c.mission = m;
    carries.push(c);
  }
  world = coopWorld(m, carries);
  renderer.paintArena(world);
  cam.init = false;
  hideOverlays();
}

// The party strip: four names, four healths, and who is on the floor.
function updateParty() {
  if (!net) { partyEl.classList.remove('on'); return; }
  partyEl.classList.add('on');
  let h = '';
  for (let q = 0; q < world.playerCount; q++) {
    const down = world.hp[q] <= 0;
    const pctHp = Math.round(100 * Math.max(0, world.hp[q]) / Math.max(1, world.pMaxHp[q]));
    const col = q === mySeat ? '#ffcf5c' : SEAT_COLOR[q & 3];
    h += `<div class="p${down ? ' down' : ''}"><span class="swatch" style="background:${col}"></span>` +
      `${net.names[q] || ('SEAT ' + (q + 1))}${q === mySeat ? ' (YOU)' : ''} ${down ? 'DOWN' : pctHp + '%'}</div>`;
  }
  partyEl.innerHTML = h;
}

function frame(nowMs) {
  requestAnimationFrame(frame);
  const t = nowMs / 1000;
  // ⚠️ The map and the Roost are SCREENS, not overlays over a live fight. Without
  // this the crowd keeps swinging behind them and you come back to a corpse.
  const onMap = mapEl.classList.contains('on') || roostEl.classList.contains('on');
  let ft = onMap ? 0 : Math.min(t - prev, SIM.FRAME_CLAMP);   // ⚑ spiral-of-death guard
  if (sloMoT > 0) { sloMoT -= ft; ft *= sloMoScale; }         // elite-death slow-mo
  advance(ft, t, true);
  prev = t;
}

const mapEl = document.getElementById('map');
const roostEl = document.getElementById('roost');

function stampCorpse(x, y, ang) {
  renderer.stampCorpse(x, y, ang);
}

// ---- the offer, and the cover -------------------------------------------

const offerEl = document.getElementById('offer');
const cardsEl = document.getElementById('cards');
const pityEl = document.getElementById('pity');
const offerH2 = document.querySelector('#offer h2');

// What the room says when you leave without the thing you came for. §2.3's rule
// holds even here: nobody is scolded, because nobody in Cape Fall is a villain.
const FAIL_LINE = {
  1: 'YOU COULD NOT GET THEM ALL OUT',
  2: 'THE SHELTER IS GONE',
  3: 'THE CLOCK BEAT YOU TO IT',
  4: 'IT IS STILL OUT THERE',
  5: "VANE'S DATA IS STILL DOWN THERE",
};
const runendEl = document.getElementById('runend');
const coverEl = document.getElementById('covershot');
const objEl = document.getElementById('obj');
const objFill = document.getElementById('objfill');
const corrFill = document.getElementById('corrfill');
const corrLabel = document.getElementById('corrlabel');
let overlayShown = false;

// ⚠️ THE STUCK-ON-DEATH LOOP LIVED HERE. `overlayShown` used to be set by this
// function only — i.e. by whoever the FRAME LOOP happened to route through. Every
// other caller (choose() showing the run-end at the last mission, "NEW HERO"
// reopening the creator) left it false, so on the very next frame the loop saw
// `phase !== MISSION && !overlayShown` and re-opened the same screen. The cover
// redrew every frame and TAKE NOTHING did nothing you could see.
// Each screen now claims the flag itself, so it cannot depend on the route in.
function showOverlayFor(phase) {
  if (phase === PHASE.OFFER) showOffer();
  else if (phase === PHASE.OVER) showRunEnd();
  else overlayShown = true;
}

function hideOverlays() {
  overlayShown = false;
  offerEl.classList.remove('on');
  runendEl.classList.remove('on');
}

function showOffer() {
  overlayShown = true;
  cardsEl.textContent = '';
  // ⚑ CO-OP: the cards on screen are the CHOOSER's, not mine — everybody is
  // looking at the same three cards, and only one person can click them.
  const who = net ? world.offerSeat : mySeat;
  const mine = !net || who === mySeat;
  cardsEl.style.pointerEvents = mine ? '' : 'none';
  cardsEl.style.opacity = mine ? '' : '0.55';
  skipEl.style.visibility = mine ? '' : 'hidden';
  const held = buildSummary(world, who);
  // ⚑ §4.2: show the pity state. Visible pity is input randomness (informative);
  // hidden pity is output randomness (corrosive).
  // ⚠️ The bare number is not enough. The offset starts at −5% against a 3% base,
  // so the first offers genuinely read "HOLLOWED CHANCE 0.0%" — which looks like a
  // dead mechanic rather than one that is winding up. Show the offset too, so the
  // player can see it climbing and knows why.
  const pct = Math.max(0, (0.03 + world.pity) * 100);
  const off = world.pity * 100;
  // ⚠️ This header said "MISSION n CLEARED" unconditionally, which was true for
  // all of M2 and M3 — the only way out of a purge was to destroy the relay. M4
  // added five objectives you can FAIL and still walk away from, and the first
  // live HOLD lost its shelter and was congratulated for it.
  pityEl.textContent =
    (world.objFail ? `${FAIL_LINE[world.objKind] || 'MISSION LOST'}` : `MISSION ${world.mission} CLEARED`) +
    `  ·  HOLLOWED CHANCE ${pct.toFixed(1)}%  ` +
    `(PITY ${off >= 0 ? '+' : '−'}${Math.abs(off).toFixed(0)}%, +1% PER CLEAN)  ·  ` +
    `SALVAGE ${world.pSalvage[mySeat]}`;
  offerH2.textContent = net && world.offerSeat !== mySeat
    ? `${(net.names[world.offerSeat] || 'A TEAMMATE').toUpperCase()} IS CHOOSING`
    : (world.objFail ? 'YOU STILL LEARNED SOMETHING' : 'THE HOLLOWING TEACHES');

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

    // the atlas is 8 across; every card id maps to its own cell
    const ix = -52 * (ci % 8);
    const iy = -52 * Math.floor(ci / 8);
    el.innerHTML =
      `<div class="cico" style="background-position:${ix}px ${iy}px"></div>` +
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

// A card taken (or refused) ends the district. ⚠️ M2/M3 went straight into the
// next mission in the same world; M4 goes back to the MAP, because choosing where
// to go next is the decision the whole city layer exists to offer.
function choose(cardIndex, offerSlot) {
  if (net) {
    // ⚠️ do NOT act locally and then tell everyone. The pick is a COMMAND: it
    // takes effect on this client only when it comes back through the host, at
    // the same tick as on every other client.
    if (world.offerSeat !== mySeat) return;
    netQ.push(['c', cardIndex, offerSlot]);
    return;
  }
  if (cardIndex >= 0) {
    takeCard(world, 0, cardIndex, offerSlot);
    if (sharpened) {
      // the Roost's SHARPEN: one extra rank on the next card you take
      const slot = ALL[cardIndex].slot;
      const si = SLOT_INDEX[slot];
      if (si !== undefined && world.pSlotCard[si] === cardIndex) {
        world.pSlotRank[si] = Math.min(3, world.pSlotRank[si] + 1);
        recomputeStats(world, 0);
      }
      sharpened = false;
    }
  }
  hideOverlays();

  const won = !world.objFail;
  const purged = world.objKind === OBJ.PURGE && won;
  const saved = world.civSaved - (carry ? carry.civSaved : 0);
  carry = takeCarry(world, 0);
  // ⚠️ M2/M3 incremented the mission counter inside nextMission(), which M4 no
  // longer calls — the run went back to the map instead. Without this the counter
  // sticks at 1 forever, BEFORE_FINALE is never reached, and the run has no end.
  carry.mission = world.mission + 1;

  // ⚑ §7.6: after MISSIONS_BEFORE_FINALE the Spire opens. Until the finale exists
  // (M6) the run still ends on the mission count, so the cover still gets drawn.
  if (world.mission >= MISSION.BEFORE_FINALE) { showRunEnd(); return; }

  const events = mapUI.resolve(atDistrict, won, saved, purged);
  showMap(events);
}

// The map is a screen, and while it is up the dead/finished world must not be
// allowed to re-open its own overlay behind it.
function showMap(events) {
  overlayShown = true;
  mapUI.show(events);
  if (!net) coopBtn.classList.add('on');
  if (!net) bankBtn.classList.add('on');
}

// slot name → index into pSlotCard/pSlotRank, matching CARDS.SLOTS order.
const SLOT_INDEX = { STRIKE: 0, MOVE: 1, SIGNATURE: 2, AURA: 3, BODY: 4 };

document.getElementById('skip').addEventListener('click', () => choose(-1, -1));
document.getElementById('kitskip').addEventListener('click', () => chooseKit(-1));

function showRunEnd() {
  overlayShown = true;
  const report = runReport(world, mySeat);
  // ⚑ BANKED ON EVERY RUN, WON OR LOST. §7.6 wants a loss to cost 8-12 minutes;
  // a loss that also pays NOTHING costs the player their willingness to start
  // again. A loss banks 60%, so the walk back is never worth nothing.
  const won = report.result === 1;              // RESULT.DAWN
  const banked = bankRun(bank, report.salvage, won);
  const bankLine = document.getElementById('bankline');
  if (bankLine) {
    bankLine.textContent = banked > 0
      ? `+${banked} SALVAGE BANKED  ·  ${bank.salvage} WAITING AT THE BANK`
      : `${bank.salvage} SALVAGE WAITING AT THE BANK`;
  }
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

document.getElementById('again').addEventListener('click', () => {
  hideOverlays();
  mapUI.hide();
  carry = null;
  openCreator();
});
document.getElementById('savecover').addEventListener('click', () => {
  const a = document.createElement('a');
  a.download = `the-last-issue-${world.seed}.png`;
  a.href = coverEl.toDataURL('image/png');
  a.click();
});

// Distance to the thing the mission is actually about. ⚠️ Not decoration —
// an objective you cannot find is an objective the player walks past, and M2/M3
// shipped with the relay drawn nowhere at all.
function objectiveGuide(world) {
  let target = -1;
  if (world.objKind === OBJ.PURGE) target = world.relayId;
  else if (world.objKind === OBJ.HUNT) target = world.huntId;
  else if (world.shelterId >= 0) target = world.shelterId;
  // ⚠️ the objective arrow points at the MISSION's cache. A field kit is the
  // same TYPE and would hijack the marker away from what you were sent to do.
  else target = nearestOfType(world, TYPE.CACHE, (i) => world.arch[i] === 0);
  if (target < 0 || !world.alive[target]) return '';
  const d = Math.hypot(world.px[target] - world.px[mySeat], world.py[target] - world.py[mySeat]);
  return `  ·  ${d.toFixed(0)}m`;
}

function nearestOfType(world, type, filter) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i] || world.type[i] !== type) continue;
    if (filter && !filter(i)) continue;
    const d = (world.px[i] - world.px[mySeat]) ** 2 + (world.py[i] - world.py[mySeat]) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function pct(p) {
  const a = Float64Array.from(frameSamples).filter((v) => v > 0).sort((x, y) => x - y);
  if (!a.length) return 0;
  return a[Math.min(a.length - 1, Math.round((a.length - 1) * p))];
}

function updateHud() {
  const sw = swingingCount(world);
  const hp = Math.max(0, world.hp[mySeat]);
  hpEl.style.width = `${(hp / Math.max(1, world.pMaxHp[mySeat])) * 100}%`;

  // corruption is ALWAYS visible — it is the risk economy, the difficulty dial
  // and the theme in one bar (§4.3), and hiding it would make every warped card
  // a blind purchase.
  const corr = world.pCorruption[mySeat];
  corrFill.style.width = `${corr}%`;
  const stigmaName = ['', 'SCENT', 'HUNGER', 'CHORUS'][world.pStigma[mySeat]];
  corrLabel.textContent = `CORRUPTION ${Math.round(corr)}` +
    (stigmaName ? `  ·  ${stigmaName}` : '');

  // the two buttons that matter, and whether they are ready
  const K = KITS[world.pChassis[mySeat]];
  const sig = SIGNATURE[SIGNATURE_ORDER[world.pSig[mySeat]]];
  const sigPct = world.pSigCd[mySeat] === 0 ? 100
    : Math.round(100 * (1 - world.pSigCd[mySeat] / Math.max(1, sigCooldownTicks(world, mySeat))));
  const charges = world.pAbilityCharges[mySeat];
  kitEl.innerHTML =
    `<span class="k">SPACE</span> ${K.ability.name} ` +
    `<span class="${charges > 0 ? 'k' : 'dim'}">${'●'.repeat(charges)}${'○'.repeat(K.ability.charges - charges)}</span>` +
    `   <span class="k">E</span> ${sig.name} ` +
    (world.pSigCd[mySeat] === 0 ? '<span class="k">READY</span>' : `<span class="dim">${sigPct}%</span>`);

  // ⚑ The objective chip reads the OBJECTIVE, not the relay. Six mission types
  // now, and a HUD that only knows how to say "purge the relay" is a HUD that
  // lies on five of them.
  // ⚠️ Read it out loud before shipping a HUD string. The first version put the
  // mission counter AFTER the objective and produced
  // "HOLD THE SHELTER · WAVE 1/3 · 1/5 · 5m" — three fractions in a row, two of
  // them counting different things.
  objFill.style.width = `${objectiveProgress(world) * 100}%`;
  objEl.firstChild.textContent =
    `MISSION ${world.mission}/${MISSION.BEFORE_FINALE}` +
    `  —  ${objectiveLabel(world)}${objectiveGuide(world)}`;

  let held = world.pHeld[mySeat] >= 0 ? 'CARRYING' : '';
  if (world.pAction[mySeat] === PA.DEAD) held = 'DOWN';

  hudEl.innerHTML =
    `<span class="k">hollows</span>  ${String(world.count).padStart(4)}   ` +
    `A ${world.tierA} / B ${world.tierB} / C ${world.tierC}\n` +
    `<span class="k">swinging</span> ${String(sw).padStart(4)}   ` +
    `grid ${world.gridUsed}/${world.gridCap}  atk ${world.atkUsed}/${world.atkCap}\n` +
    `<span class="k">kills</span>    ${String(world.pKills[mySeat]).padStart(4)}   ` +
    `thrown ${world.pThrows[mySeat]}  bowled ${world.pBowled[mySeat]}\n` +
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
  // ⚠️ BEFORE the first paintArena. The ground textures are drawn into a canvas
  // that is uploaded once per district; an image that arrives late would leave
  // the whole match on the placeholder checkerboard with nothing to repaint it.
  await loadArt();
  renderer.applyPropArt();
  juice = new Juice(renderer.stage, renderer.worldLayer);

  // ⚑ §6.2: the turned TALK. The sim emits (kind, line); the words live here.
  const speechEl = document.getElementById('speech');
  const speechWho = document.getElementById('speechwho');
  const speechLine = document.getElementById('speechline');
  let speechTimer = 0;
  const speechPic = document.getElementById('speechpic');
  juice.onSpeak = (kind, line) => {
    const rows = ELITE_LINES[kind];
    if (!rows || !rows[line]) return;
    // 5 busts in a 310px strip; -62px per cell
    speechPic.style.backgroundPosition = `${-62 * (kind % 5)}px 0`;
    speechWho.textContent = ELITE_SPEAKER[kind];
    speechLine.textContent = rows[line].replace('{NAME}',
      currentHero ? currentHero.name : 'stranger');
    speechEl.classList.add('on');
    clearTimeout(speechTimer);
    speechTimer = setTimeout(() => speechEl.classList.remove('on'), 4200);
  };
  // ⚑ the bible's eliteDeath slow-mo: 0.25s at 0.35x. View-side — it scales the
  // WALL-CLOCK feed into the accumulator, so the sim runs the same ticks in the
  // same order, just spread over more real time. Headless runs never see it.
  juice.onSlowMo = (sec, scale) => { sloMoT = sec; sloMoScale = scale; };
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

// ---- THE BANK ------------------------------------------------------------
//
// ⚑ §9.1: ~70% unlocks, ~30% offer quality, ~0% raw stats. See meta/bank.js for
// why, and for the one rule that matters most — NOTHING IS GATED AWAY. Every
// chassis, origin, signature and weapon that works today works on a fresh save.
const bank = loadBank();
const bankEl = document.getElementById('bank');
const bankBtn = document.getElementById('bankbtn');
const bankGrid = document.getElementById('bankgrid');

function renderBank() {
  document.getElementById('bankbar').textContent = `${bank.salvage} SALVAGE`;
  document.getElementById('bankstats').textContent =
    `${bank.runs} NIGHT${bank.runs === 1 ? '' : 'S'} WALKED  ·  ${bank.lifetime} EARNED IN ALL  ·  BEST HAUL ${bank.best}`;
  bankGrid.textContent = '';
  for (const u of UPGRADES) {
    const r = rankOf(bank, u.key);
    const cost = nextCost(bank, u.key);
    const can = cost >= 0 && bank.salvage >= cost;
    const el = document.createElement('div');
    el.className = `bcard${cost < 0 ? ' maxed' : ''}${can ? ' can' : ''}`;
    let pips = '';
    for (let i = 0; i < u.max; i++) pips += i < r ? '&#9679; ' : '&#9675; ';
    el.innerHTML =
      `<div class="bname">${u.name}</div>` +
      `<div class="bpips">${pips}</div>` +
      `<div class="btext">${u.text}</div>` +
      `<div class="bnote">${u.note}</div>` +
      `<div class="bcost ${cost < 0 ? '' : can ? 'yes' : 'no'}">` +
      `${cost < 0 ? 'FULLY WORKED' : `${cost} SALVAGE`}</div>`;
    if (can) el.addEventListener('click', () => { if (buy(bank, u.key)) renderBank(); });
    bankGrid.appendChild(el);
  }
}

function openBank() { renderBank(); bankEl.classList.add('on'); }
bankBtn.addEventListener('click', openBank);
document.getElementById('bankout').addEventListener('click', () => bankEl.classList.remove('on'));

titleEl.addEventListener('click', () => {
  titleEl.style.display = 'none';
  sfx.start();
  // ⚠️ shares the Sfx context and routes into its master compressor, so the
  // score is inside the same limiter as everything else and cannot outrun it.
  music.attach(sfx.ac, sfx.master);
  music.setMuted(musicMuted);
  openCreator();
}, { once: true });

// ⚑ Invariant #1: the creator is the business, so it is the first thing you see
// after the title — not a menu option you might miss.
function openCreator() {
  overlayShown = true;
  if (!creator) creator = new CreatorUI(onDeploy);
  creator.show();
}

// A new hero means a new night: fresh city, fresh carry.
function onDeploy(hero) {
  currentHero = hero;
  carry = null;
  sharpened = false;
  mapUI.newCity((Math.random() * 1e9) | 0);
  showMap(null);
}

// The map screen picked a district. Build that district's arena and objective.
function onDistrict(index, missionKey, mapKey) {
  atDistrict = index;
  restart(mapKey, missionKey);
}

// ---- CO-OP: the lobby -----------------------------------------------------
//
// PeerJS is a page global loaded from lib/, and it is only ever TOUCHED here —
// net.js takes the constructor as an argument so the whole lockstep engine stays
// headless and testable. If the script did not load, the button says so instead
// of throwing into the console.

const lobbyEl = document.getElementById('lobby');
const lbPick = document.getElementById('lb-pick');
const lbRoom = document.getElementById('lb-room');
const lbCodeOut = document.getElementById('lb-codeout');
const lbRoster = document.getElementById('lb-roster');
const lbMsg = document.getElementById('lb-msg');
let room = null;

function lobbySay(t) { lbMsg.textContent = t; }

function renderRoster() {
  if (!room) return;
  const names = room.role === 'host' ? room.names : [];
  let h = '';
  for (let i = 0; i < MAX_SEATS; i++) {
    const filled = room.role === 'host'
      ? (i === 0 || room.conns.has(i))
      : (i === 0 || i === room.seat);
    const label = room.role === 'host'
      ? (names[i] || (filled ? 'A HERO' : 'OPEN'))
      : (i === room.seat ? (currentHero ? currentHero.name : 'YOU') : (i === 0 ? 'THE HOST' : 'OPEN'));
    h += `<div class="seat${filled ? ' in' : ''}">` +
      `<span class="dot" style="background:${filled ? SEAT_COLOR[i] : '#39404f'}"></span>` +
      `SEAT ${i + 1} — ${String(label).toUpperCase()}</div>`;
  }
  lbRoster.innerHTML = h;
}

function onRoomEvent(ev) {
  if (ev.t === 'join' || ev.t === 'leave' || ev.t === 'roster') renderRoster();
  else if (ev.t === 'hostgone') lobbySay('THE HOST LEFT');
  else if (ev.t === 'desync') lobbySay(`DESYNC AT TICK ${ev.tick}`);
}

coopBtn.addEventListener('click', () => {
  lobbyEl.classList.add('on');
  lbPick.style.display = '';
  lbRoom.style.display = 'none';
  lobbySay(window.Peer ? '' : 'PEERJS DID NOT LOAD — RELOAD THE PAGE');
});

document.getElementById('lb-back').addEventListener('click', () => {
  if (room && !net) { room.close(); room = null; }
  lobbyEl.classList.remove('on');
});

document.getElementById('lb-host').addEventListener('click', async () => {
  if (!window.Peer) { lobbySay('PEERJS DID NOT LOAD'); return; }
  if (!currentHero) { lobbySay('BUILD A HERO FIRST'); return; }
  lobbySay('OPENING A ROOM…');
  try {
    room = await hostRoom(window.Peer, { seats: MAX_SEATS, build: currentHero }, onRoomEvent);
  } catch {
    lobbySay('COULD NOT REACH THE SIGNALLING SERVER');
    return;
  }
  lbPick.style.display = 'none';
  lbRoom.style.display = '';
  lbCodeOut.textContent = room.code;
  lobbySay('');
  renderRoster();
});

document.getElementById('lb-join').addEventListener('click', async () => {
  if (!window.Peer) { lobbySay('PEERJS DID NOT LOAD'); return; }
  if (!currentHero) { lobbySay('BUILD A HERO FIRST'); return; }
  const code = document.getElementById('lb-code').value.trim().toUpperCase();
  if (code.length !== 4) { lobbySay('FOUR CHARACTERS'); return; }
  lobbySay('KNOCKING…');
  try {
    const r = await joinRoom(window.Peer, code, { build: currentHero, name: currentHero.name }, onRoomEvent);
    room = r.room;
    lobbySay('');
    beginCoop(r.room, r.deal, r.room.seat);
  } catch (e) {
    lobbySay(String((e && e.message) || 'COULD NOT JOIN').toUpperCase());
  }
});

document.getElementById('lb-start').addEventListener('click', () => {
  if (!room || room.role !== 'host') return;
  if (room.conns.size === 0) { lobbySay('NOBODY HAS JOINED YET'); return; }
  const deal = room.start({ seed: (Math.random() * 1e9) | 0 });
  beginCoop(room, deal, 0);
});

// Hand the whole game over to the lockstep. Everything after this point is
// driven by the wire — including, deliberately, this client's own input.
function beginCoop(r, deal, seat) {
  lobbyEl.classList.remove('on');
  coopBtn.classList.remove('on');
  mapUI.hide();
  hideOverlays();
  netOver = false;
  net = {
    L: r.L, room: r, role: r.role, seats: deal.seats, deal, stalls: 0,
    names: deal.builds.map((b, i) => (b && b.name) || `SEAT ${i + 1}`),
  };
  setSeat(seat);
  carry = null;
  acc = 0;
  world = coopWorld(1, null);
  renderer.paintArena(world);
  cam.init = false;
  resize();
  updateParty();
}

boot();
