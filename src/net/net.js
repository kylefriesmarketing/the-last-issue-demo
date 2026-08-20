// ONLINE CO-OP — deterministic lockstep over a PeerJS star.
//
// Every client runs the whole sim. Only INPUT travels: five small integers per
// seat per tick. Guests send their frame to the host; the host merges every
// seat's frame for tick T in seat order and rebroadcasts the canonical set;
// every client applies that same set at T. Nobody ever applies their own input
// directly — they apply the echo — so all four machines execute an identical
// input list at an identical tick and the sims cannot drift apart.
//
// Why lockstep at all, when rollback is fashionable: this game's tick moves two
// thousand agents through a spatial hash, a flow field and a separation solver.
// Re-simulating eight ticks on every remote input, sixty times a second, is not
// a budget that exists. Lockstep costs latency instead of CPU, and a top-down
// horde game with no blocking and generous hit windows can spend 200ms of input
// delay where a fighting game cannot.
//
// ⚠️ THE TRANSPORT IS INJECTED. PeerJS is a browser global; this module never
// imports it. That is what lets the entire lockstep engine — and netTest() at
// the bottom — run headless in node, which is where determinism is actually
// PROVEN. The live two-tab run is a spot check, not the test.
//
// On float determinism: the bible (§ Tech) said "fixed-point only if we add
// lockstep co-op". Measured instead of assumed — IEEE-754 double +, −, ×, ÷ and
// sqrt are all correctly rounded and therefore bit-identical on every platform
// that implements the standard, and /sim/** is already banned by lint from the
// transcendentals that are NOT (sin/cos/atan2/pow all go through the brad LUT).
// So float64 is safe here and no fixed-point rewrite is needed. See netTest.

import { createGame } from '../sim/game.js';
import { step } from '../sim/step.js';
import { stateHash } from '../sim/statehash.js';
import { applyInput } from '../sim/game.js';
import { seedCrowdMixed } from '../sim/spawn.js';
import { arenaStart, startY } from '../sim/arena.js';
import { LOD } from '../sim/tuning.js';

// 6 ticks at 30Hz = 200ms of slack, and it is 6 rather than 3 because a guest's
// input takes TWO hops (guest → host → everyone) before it can be executed.
export const INPUT_DELAY = 6;
export const HASH_EVERY = 90;              // 3 seconds — the desync audit
export const ROOM_PREFIX = 'tli-';
export const MAX_SEATS = 4;

// ⚠️⚠️ THE FIRST LIVE DESYNC WAS THE WINDOW SIZE, not the wire.
// world.viewHalfDiag is set from the browser viewport, and assignTiers() uses it
// to decide which agents are tier A (full fidelity, separated every tick) versus
// tier C (round-robin at 5Hz). That makes LOD — and therefore the simulation —
// a function of how big your window is. Two tabs at different sizes produced
// different hashes within 30 ticks of the first live two-tab run, while the
// headless harness passed cleanly because both of its worlds used the default.
// In co-op the LOD radius is a CONSTANT dealt with the match. The cost is that a
// 4K player pays for agents slightly off their screen; the alternative is a mode
// that desyncs when somebody resizes.
export const COOP_HALF_DIAG = LOD.COOP_HALF_DIAG;

// ⚠️ Q IS A POWER OF TWO ON PURPOSE. Analog input is quantised to integers for
// the wire, and the receiver divides by Q to get back a float. Dividing by 1024
// is exact in binary floating point, so the host and every guest reconstruct
// literally the same double. Divide by 1000 instead and each client gets its own
// rounding of 0.001 — a divergence that takes ten minutes to show up and looks
// like a physics bug.
export const Q = 1024;

export function packInput(f) {
  return [
    Math.round(f.mx * Q) | 0,
    Math.round(f.my * Q) | 0,
    Math.round(f.ax * Q) | 0,
    Math.round(f.ay * Q) | 0,
    (f.attack ? 1 : 0) | (f.grab ? 2 : 0) | (f.charge ? 4 : 0) |
    (f.held ? 8 : 0) | (f.sig ? 16 : 0),
  ];
}

const SCRATCH = { mx: 0, my: 0, ax: 0, ay: 0, attack: 0, grab: 0, charge: 0, held: 0, sig: 0 };

export function unpackInput(a, out) {
  const o = out || SCRATCH;
  o.mx = a[0] / Q; o.my = a[1] / Q; o.ax = a[2] / Q; o.ay = a[3] / Q;
  const b = a[4] | 0;
  o.attack = b & 1; o.grab = (b >> 1) & 1; o.charge = (b >> 2) & 1;
  o.held = (b >> 3) & 1; o.sig = (b >> 4) & 1;
  return o;
}

// ---------------------------------------------------------------- the core

export function createLockstep({ role, seat, seats }) {
  const L = {
    role, seat, seats,
    tick: 0,                  // next tick to EXECUTE
    inTick: 0,                // next tick to STAMP input for
    localQ: [],               // commands queued since the last flush
    sched: new Map(),         // tick -> canonical [[seat, cmd], ...]
    pending: new Map(),       // host: tick -> Map(seat -> cmds[])
    hashes: new Map(),        // host: tick -> Map(seat -> h)
    left: new Set(),
    inSync: true,
    desyncAt: null,
    stalls: 0,                // ticks we wanted to run and could not
    sendHost: null,           // guest: fn(msg)
    sendGuest: new Map(),     // host: seat -> fn(msg)
    onEvent: null,
  };
  // the first INPUT_DELAY ticks have nobody's input in them by construction
  for (let t = 0; t < INPUT_DELAY; t++) L.sched.set(t, []);

  const liveSeats = () => {
    const s = [];
    for (let i = 0; i < L.seats; i++) if (!L.left.has(i)) s.push(i);
    return s;
  };

  const finalize = (t) => {                    // host only
    const bucket = L.pending.get(t);
    if (!bucket) return false;
    for (const s of liveSeats()) if (!bucket.has(s)) return false;
    const all = [];
    for (const s of liveSeats()) for (const c of bucket.get(s)) all.push([s, c]);
    L.pending.delete(t);
    L.sched.set(t, all);
    const msg = { t: 'tick', tick: t, all };
    for (const fn of L.sendGuest.values()) fn(msg);
    return true;
  };

  const hostTake = (s, t, cmds) => {
    if (t < L.tick) return;                    // too late; that seat dropped it
    if (!L.pending.has(t)) L.pending.set(t, new Map());
    L.pending.get(t).set(s, cmds || []);
    finalize(t);
  };

  L.queue = (cmd) => { L.localQ.push(cmd); };

  // once per tick, BEFORE canStep: stamp this frame's intent for the future
  L.flush = () => {
    const t = L.inTick + INPUT_DELAY;
    const cmds = L.localQ; L.localQ = [];
    L.inTick++;
    if (L.role === 'host') hostTake(L.seat, t, cmds);
    else if (L.sendHost) L.sendHost({ t: 'in', seat: L.seat, tick: t, cmds });
  };

  L.canStep = () => L.sched.has(L.tick);

  // Apply the canonical set for this tick and advance the sim exactly one frame.
  // `sink` is the game adapter: { apply(seat, cmd), step(), hash() }.
  L.execTick = (sink) => {
    const all = L.sched.get(L.tick);
    L.sched.delete(L.tick);
    for (let i = 0; i < all.length; i++) sink.apply(all[i][0], all[i][1]);
    sink.step();
    const t = L.tick; L.tick++;
    if (t > 0 && t % HASH_EVERY === 0) {
      const h = sink.hash();
      if (L.role === 'host') L.takeHash(L.seat, t, h);
      else if (L.sendHost) L.sendHost({ t: 'hash', seat: L.seat, tick: t, h });
    }
    return all;
  };

  L.takeHash = (s, t, h) => {                  // host only
    if (!L.hashes.has(t)) L.hashes.set(t, new Map());
    const m = L.hashes.get(t);
    m.set(s, h);
    if (m.size < liveSeats().length) return;
    const vals = [...m.values()];
    L.hashes.delete(t);
    if (vals.some((v) => v !== vals[0])) {
      L.inSync = false; L.desyncAt = t;
      const msg = { t: 'desync', tick: t };
      for (const fn of L.sendGuest.values()) fn(msg);
      if (L.onEvent) L.onEvent(msg);
    }
  };

  // ⚑ A guest leaving must NEVER stall the room. The host stops requiring that
  // seat and closes every tick that was waiting on it; the hero stays on the
  // board and simply stops receiving input, which reads as a teammate freezing
  // rather than a teammate vanishing mid-swing.
  L.drop = (s) => {
    if (L.left.has(s)) return;
    L.left.add(s);
    for (const t of [...L.pending.keys()].sort((a, b) => a - b)) finalize(t);
    const msg = { t: 'left', seat: s };
    for (const fn of L.sendGuest.values()) fn(msg);
    if (L.onEvent) L.onEvent(msg);
  };

  L.recv = (msg) => {
    if (L.role === 'host') {
      if (msg.t === 'in') hostTake(msg.seat, msg.tick, msg.cmds);
      else if (msg.t === 'hash') L.takeHash(msg.seat, msg.tick, msg.h);
    } else if (msg.t === 'tick') L.sched.set(msg.tick, msg.all);
    else if (msg.t === 'left') { L.left.add(msg.seat); if (L.onEvent) L.onEvent(msg); }
    else if (msg.t === 'desync') { L.inSync = false; L.desyncAt = msg.tick; if (L.onEvent) L.onEvent(msg); }
  };

  return L;
}

// ---------------------------------------------------------------- PeerJS

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no I/O/0/1 — people read these aloud

function makeCode(rand) {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return s;
}

// Host a room. Resolves once the signalling server has given us the id.
// cfg: { seats, seed, map, objective, district, build }
// onEvent: ({t:'code'|'join'|'leave'|'roster'|'start'|'msg', ...})
export function hostRoom(Peer, cfg, onEvent) {
  return new Promise((resolve, reject) => {
    const code = makeCode(Math.random);
    const peer = new Peer(ROOM_PREFIX + code, { debug: 0 });
    const room = {
      code, peer, role: 'host', seat: 0,
      seats: Math.min(MAX_SEATS, cfg.seats || 4),
      conns: new Map(),                 // seat -> DataConnection
      builds: [cfg.build || null, null, null, null],
      names: ['YOU', null, null, null],
      started: false,
      L: null,
      close() { for (const c of this.conns.values()) c.close(); peer.destroy(); },
    };

    peer.on('error', (e) => { if (!room.started) reject(e); else if (onEvent) onEvent({ t: 'err', e }); });
    peer.on('open', () => { if (onEvent) onEvent({ t: 'code', code }); resolve(room); });

    peer.on('connection', (conn) => {
      conn.on('open', () => {
        if (room.started) { conn.send({ t: 'full' }); conn.close(); return; }
        let s = -1;
        for (let i = 1; i < room.seats; i++) if (!room.conns.has(i)) { s = i; break; }
        if (s < 0) { conn.send({ t: 'full' }); conn.close(); return; }
        room.conns.set(s, conn);
        conn.send({ t: 'seat', seat: s, seats: room.seats });
        if (onEvent) onEvent({ t: 'join', seat: s });
      });
      conn.on('data', (msg) => {
        const s = [...room.conns.entries()].find((e) => e[1] === conn);
        if (!s) return;
        if (msg.t === 'hello') {
          room.builds[s[0]] = msg.build;
          room.names[s[0]] = msg.name || `SEAT ${s[0] + 1}`;
          if (onEvent) onEvent({ t: 'roster', builds: room.builds, names: room.names });
        } else if (room.L) room.L.recv(msg);
      });
      conn.on('close', () => {
        const e = [...room.conns.entries()].find((x) => x[1] === conn);
        if (!e) return;
        room.conns.delete(e[0]);
        if (room.L) room.L.drop(e[0]);
        if (onEvent) onEvent({ t: 'leave', seat: e[0] });
      });
    });

    // Lock the roster and deal the match. Empty seats are simply not seated:
    // a room of two plays two-handed rather than dragging two idle bodies round.
    room.start = (matchCfg) => {
      const filled = 1 + room.conns.size;
      room.seats = filled;
      room.started = true;
      const deal = Object.assign({ seats: filled, builds: room.builds.slice(0, filled) }, matchCfg);
      room.L = createLockstep({ role: 'host', seat: 0, seats: filled });
      for (const [s, c] of room.conns) {
        room.L.sendGuest.set(s, (m) => { try { c.send(m); } catch { /* the drop handler owns this */ } });
        c.send({ t: 'start', deal, seat: s });
      }
      if (onEvent) onEvent({ t: 'start', deal });
      return deal;
    };
    return room;
  });
}

// Join a room by code. Resolves when the host deals the match.
export function joinRoom(Peer, code, mine, onEvent) {
  return new Promise((resolve, reject) => {
    const peer = new Peer(null, { debug: 0 });
    let settled = false;
    let seated = false;
    peer.on('error', (e) => { if (!settled) { settled = true; reject(e); } else if (onEvent) onEvent({ t: 'err', e }); });
    peer.on('open', () => {
      const conn = peer.connect(ROOM_PREFIX + code.toUpperCase(), { reliable: true });
      const room = { code, peer, conn, role: 'guest', seat: -1, seats: 0, L: null, close() { conn.close(); peer.destroy(); } };
      conn.on('open', () => conn.send({ t: 'hello', build: mine.build, name: mine.name }));
      conn.on('data', (msg) => {
        if (msg.t === 'seat') {
          room.seat = msg.seat; room.seats = msg.seats;
          // ⚠️ SEATED IS NOT STARTED. The deadline below covers the HANDSHAKE
          // only — the wait for the host to press start is unbounded, because
          // people sit in a lobby talking. The first cut timed out at 15s while
          // the host was still choosing, and the guest was told "no answer from
          // that code" by a room it was already sitting in.
          seated = true;
          if (onEvent) onEvent({ t: 'seat', seat: msg.seat });
        } else if (msg.t === 'full') {
          if (!settled) { settled = true; reject(new Error('that room is full')); }
        } else if (msg.t === 'start') {
          room.seats = msg.deal.seats;
          room.L = createLockstep({ role: 'guest', seat: room.seat, seats: room.seats });
          room.L.sendHost = (m) => { try { conn.send(m); } catch { /* closed */ } };
          settled = true;
          resolve({ room, deal: msg.deal });
        } else if (room.L) room.L.recv(msg);
      });
      conn.on('close', () => { if (onEvent) onEvent({ t: 'hostgone' }); });
      // 15s is generous for a cold signalling server and short enough that a
      // typo in the code fails while the player still remembers typing it.
      setTimeout(() => {
        if (settled || seated) return;
        settled = true;
        reject(new Error('no answer from that code'));
      }, 15000);
    });
  });
}

// ---------------------------------------------------------------- the harness

// N REAL lockstep instances wired to each other with synchronous fake links,
// each driving its own REAL world. This is the authoritative determinism test:
// it exercises the actual flush / merge / broadcast / execTick path rather than
// a simulation of it, and it asserts every client's stateHash matched at every
// audit point. If this passes, a live PeerJS session differs only in latency.
//
// opts: { seats, seed, ticks, map, objective, population, script, dropAt }
//   script: [{ t, seat, ...inputFrame }] — applied on that client only, exactly
//           as a keyboard would, so the wire has to carry it to everyone else.
export function netTest(opts = {}) {
  const seats = opts.seats || 2;
  const seed = opts.seed === undefined ? 7 : opts.seed;
  const ticks = opts.ticks || 600;
  const script = opts.script || [];
  const dropAt = opts.dropAt === undefined ? -1 : opts.dropAt;

  const clients = [];
  for (let s = 0; s < seats; s++) {
    const world = createGame({
      seed,
      players: seats,
      map: opts.map || 'plaza',
      objective: opts.objective || 'purge',
      population: opts.population === undefined ? 0 : opts.population,
      builds: opts.builds || null,
    });
    // per-client view size, so a test can prove the LOD leak stays plugged
    world.viewHalfDiag = opts.viewHalfDiag
      ? (Array.isArray(opts.viewHalfDiag) ? opts.viewHalfDiag[s] : opts.viewHalfDiag)
      : COOP_HALF_DIAG;
    if (opts.seedCrowd) {
      const st = arenaStart(world, world.mapKey);
      seedCrowdMixed(world, opts.seedCrowd, st, startY, 11, 34);
    }
    clients.push({
      seat: s, world,
      L: createLockstep({ role: s === 0 ? 'host' : 'guest', seat: s, seats }),
      hashes: [],
    });
  }
  // fake links: synchronous, lossless, in-order. Latency is not what breaks
  // lockstep — divergent arithmetic is, and that is what this measures.
  const host = clients[0];
  for (let s = 1; s < seats; s++) {
    const g = clients[s];
    g.L.sendHost = (m) => host.L.recv(m);
    host.L.sendGuest.set(s, (m) => g.L.recv(m));
  }

  const frame = { mx: 0, my: 0, ax: 0, ay: 0, attack: 0, grab: 0, charge: 0, held: 0, sig: 0 };
  const apply = (world, seat, cmd) => {
    if (cmd[0] === 'i') {
      unpackInput(cmd[1], frame);
      applyInput(world, seat, frame);
    }
  };

  let dropped = -1;
  for (let t = 0; t < ticks; t++) {
    if (t === dropAt && seats > 1) { dropped = seats - 1; host.L.drop(dropped); }
    for (const c of clients) {
      if (c.seat === dropped) continue;
      let f = null;
      for (const s of script) if (s.t === t && s.seat === c.seat) f = s;
      c.L.queue(['i', packInput(f || frame)]);
      c.L.flush();
    }
    for (const c of clients) {
      if (c.seat === dropped) continue;
      while (c.L.canStep()) {
        c.L.execTick({
          apply: (seat, cmd) => apply(c.world, seat, cmd),
          step: () => { step(c.world); c.world.evReset(); },
          hash: () => { const h = stateHash(c.world); c.hashes.push([c.L.tick, h]); return h; },
        });
      }
    }
  }

  const live = clients.filter((c) => c.seat !== dropped);
  const ref = live[0];
  let matched = 0, mismatch = null;
  for (let i = 0; i < ref.hashes.length; i++) {
    const [tk, h] = ref.hashes[i];
    for (const c of live) {
      const mine = c.hashes[i];
      if (!mine || mine[1] !== h) { if (!mismatch) mismatch = { tick: tk, seat: c.seat }; }
    }
    if (!mismatch) matched++;
  }
  return {
    seats,
    inSync: host.L.inSync && !mismatch,
    desyncAt: host.L.desyncAt,
    mismatch,
    audits: ref.hashes.length,
    matched,
    dropped,
    finalHash: stateHash(ref.world),
    ticks: ref.L.tick,
    kills: ref.world.pKills[0],
  };
}
