// All the juice. None of it touches the sim.
//
// Swink's definition of polish is effects that enhance interaction WITHOUT
// altering the underlying simulation. Everything in this file is free to use
// Math.random, Math.sin, wall-clock time and anything else, because none of it
// is ever read back. The one exception in the whole game is hit-stop, and that
// lives in the sim as an integer tick counter, not here.
//
// Three things in here are load-bearing and easy to get wrong:
//
//  1. TRAUMA IS CUBIC, and there is a PER-FRAME ADD BUDGET. Without the budget,
//     forty simultaneous crowd hits pin trauma at 1.0 permanently and the camera
//     never stops. That is the #1 screen-shake bug in horde games.
//  2. THE NOISE CLOCK STOPS DURING HIT-STOP. Perlin rather than random precisely
//     so that a freeze holds the camera still instead of vibrating at full
//     amplitude, which reads as a rendering bug.
//  3. VFX INSTANCE CAPS. Additive transparent effects tuned in isolation stack to
//     an opaque white sheet at forty instances — the diagnosed late-game failure
//     in Risk of Rain 2 and Vampire Survivors.

import { Container, Sprite, Graphics } from '../../lib/pixi.min.mjs';
import { SHAKE, EV } from '../sim/tuning.js';
import { F, WORDS } from './atlas.js';

// ---------------------------------------------------------------- value noise

const PERM = new Float32Array(512);
for (let i = 0; i < 512; i++) PERM[i] = Math.random() * 2 - 1;
const smooth = (t) => t * t * (3 - 2 * t);

function noise1(x, seed) {
  const i = Math.floor(x);
  const f = x - i;
  const a = PERM[(i + seed * 131) & 511];
  const b = PERM[(i + 1 + seed * 131) & 511];
  return a + (b - a) * smooth(f);
}

// ---------------------------------------------------------------- the shake

export class Juice {
  constructor(stage, worldLayer) {
    this.trauma = 0;
    this.pending = 0;              // this frame's requests, clamped on apply
    this.pendingMax = 0;           // …but never below the largest single one
    this.noiseT = 0;               // ⚠️ stops during hit-stop
    this.ox = 0; this.oy = 0; this.rot = 0;
    this.kickX = 0; this.kickY = 0; this.kickT = 0;
    this.flash = 0; this.flashR = 1; this.flashG = 1; this.flashB = 1;

    // user-facing intensity sliders, 0..1 (⚑ Halo Infinite model: available
    // before the game starts, and the game must be fully playable at 0)
    this.shakeScale = 1;
    this.flashScale = 1;
    this.particleScale = 1;

    this.worldLayer = worldLayer;

    this.fxLayer = new Container();
    this.wordLayer = new Container();
    worldLayer.addChild(this.fxLayer);
    worldLayer.addChild(this.wordLayer);

    this.parts = [];
    this.partN = 0;
    this.PART_CAP = 420;           // hard instance cap — see note 3 above
    for (let i = 0; i < this.PART_CAP; i++) {
      const s = new Sprite(F.dot);
      s.anchor.set(0.5);
      s.visible = false;
      s.blendMode = 'normal';
      this.fxLayer.addChild(s);
      this.parts.push({ s, vx: 0, vy: 0, life: 0, max: 1, spin: 0, drag: 0.9, fade: 1, grow: 0 });
    }

    this.words = [];
    this.wordN = 0;
    this.WORD_CAP = 14;            // more than this on screen and none of them read
    for (let i = 0; i < this.WORD_CAP; i++) {
      const s = new Sprite(F.word0);
      s.anchor.set(0.5);
      s.visible = false;
      this.wordLayer.addChild(s);
      this.words.push({ s, life: 0, max: 1, vy: 0, rot: 0 });
    }

    this.stampG = new Graphics();  // reused every stamp, cleared after drawing
    this.lastWordT = -999;
  }

  // ---- trauma -------------------------------------------------------------

  // ⚠️ MEASURED, THEN CHANGED. Appendix A says "sum all trauma requests for the
  // frame, then apply min(sum, 0.15)". Implemented literally, that clamps a
  // SINGLE authored big hit too: a throw impact is 0.38, a slam 0.55, an elite
  // death 0.60, a player death 0.85 — six of the twelve values in the ADD table
  // are above the budget and become unreachable constants. Measured in play: peak
  // trauma 0.167 over 1,200 frames of continuous combat, which cubes to a 0.06
  // PIXEL camera offset. The shake was, in practice, switched off.
  //
  // The guard's stated purpose is "without it, 40 simultaneous crowd hits pin
  // trauma at 1.0" — it exists to stop MANY SMALL events accumulating, not to
  // cap one deliberate beat. So the budget applies to the sum, but never pushes
  // the frame below its single largest request:
  //
  //     add = max(largestSingleRequest, min(sum, 0.15))
  //
  // 40 crowd kills × 0.03 = 1.2 → 0.15, guard intact.
  // one throw impact 0.38     → 0.38, the authored beat survives.
  add(kind) {
    const v = SHAKE.ADD[kind];
    if (v) this.request(v);
  }

  addRaw(v) { this.request(v); }

  request(v) {
    this.pending += v;
    if (v > this.pendingMax) this.pendingMax = v;
  }

  kick(dirX, dirY, px) {
    this.kickX = dirX * px;
    this.kickY = dirY * px;
    this.kickT = 1;
  }

  // frozen = the sim is in a global hit-stop this frame
  update(dt, frozen) {
    // 🔴 THE guard — see the note on request(). Budget the sum, floor at the
    // single largest authored request.
    const add = Math.max(this.pendingMax, Math.min(this.pending, SHAKE.PER_FRAME_ADD_BUDGET));
    this.pending = 0;
    this.pendingMax = 0;
    this.trauma = Math.min(1, this.trauma + add);
    this.trauma = Math.max(0, this.trauma - SHAKE.DECAY * dt);

    // the noise clock stops while the sim is frozen, so a hit-stop reads as a
    // held frame rather than a vibrating one
    if (!frozen) this.noiseT += dt;

    const s = this.trauma * this.trauma * this.trauma * this.shakeScale;
    const t = this.noiseT * SHAKE.FREQ;
    this.ox = SHAKE.MAX_OFFSET * s * noise1(t, 0);
    this.oy = SHAKE.MAX_OFFSET * s * noise1(t, 1);
    this.rot = (SHAKE.MAX_ANGLE * Math.PI / 180) * s * noise1(t, 2);

    if (this.kickT > 0) {
      this.kickT -= dt * 1000 / SHAKE.KICK_EASE_MS;
      if (this.kickT < 0) this.kickT = 0;
    }

    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 5.5);

    this.updateParticles(dt, frozen);
    this.updateWords(dt, frozen);
  }

  offsetX() { const e = this.kickT * this.kickT; return this.ox + this.kickX * e; }
  offsetY() { const e = this.kickT * this.kickT; return this.oy + this.kickY * e; }

  // ---- particles ----------------------------------------------------------

  spawn(tex, x, y, vx, vy, life, scale, tint, alpha, drag, grow) {
    if (this.particleScale <= 0) return;
    if (this.partN >= this.PART_CAP) return;
    const p = this.parts[this.partN++];
    const s = p.s;
    s.texture = tex;
    s.visible = true;
    s.position.set(x, y);
    s.scale.set(scale);
    s.tint = tint;
    s.alpha = alpha;
    s.rotation = Math.random() * 6.283;
    p.vx = vx; p.vy = vy;
    p.life = life; p.max = life;
    p.spin = (Math.random() - 0.5) * 14;
    p.drag = drag;
    p.fade = alpha;
    p.grow = grow || 0;
    p.baseScale = scale;
  }

  updateParticles(dt, frozen) {
    if (frozen) return;            // debris holds during a global freeze too
    let n = 0;
    for (let i = 0; i < this.partN; i++) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) { p.s.visible = false; continue; }
      const s = p.s;
      s.x += p.vx * dt;
      s.y += p.vy * dt;
      p.vx *= p.drag;
      p.vy *= p.drag;
      s.rotation += p.spin * dt;
      const k = p.life / p.max;
      s.alpha = p.fade * k;
      if (p.grow) s.scale.set(p.baseScale * (1 + p.grow * (1 - k)));
      // compact the live set toward the front so the loop stays dense
      if (n !== i) { const t = this.parts[n]; this.parts[n] = p; this.parts[i] = t; }
      n++;
    }
    this.partN = n;
  }

  // ---- onomatopoeia -------------------------------------------------------
  //
  // KRAK, not "14". Damage numbers turn a brawler into a spreadsheet, and at 500
  // enemies they are unreadable anyway. Words are capped and rate-limited: the
  // point is punctuation, not a wall of text.

  word(x, y, index, scale, now) {
    if (this.wordN >= this.WORD_CAP) return;
    if (now - this.lastWordT < 0.055) return;
    this.lastWordT = now;
    const w = this.words[this.wordN++];
    w.s.texture = F[`word${index % WORDS.length}`];
    w.s.visible = true;
    // ⚠️ Offset UP and to one side, never centred on the impact. The first capture
    // of a mid-throw frame had CRUNCH sitting exactly on top of the player and the
    // body he had just thrown — the punctuation covering the sentence.
    const side = (this.wordN & 1) ? 1 : -1;
    w.s.position.set(x + side * (0.9 + Math.random() * 0.6), y - 1.5 - Math.random() * 0.7);
    w.s.scale.set(scale);
    w.s.alpha = 1;
    w.s.rotation = (Math.random() - 0.5) * 0.24;
    w.life = 0.44;
    w.max = 0.44;
    w.vy = -1.7;
    w.base = scale;
  }

  updateWords(dt, frozen) {
    if (frozen) return;
    let n = 0;
    for (let i = 0; i < this.wordN; i++) {
      const w = this.words[i];
      w.life -= dt;
      if (w.life <= 0) { w.s.visible = false; continue; }
      const k = w.life / w.max;
      w.s.y += w.vy * dt;
      w.vy *= 0.90;
      // pop in fast, then shrink away — the first two frames are the whole effect
      const pop = k > 0.82 ? (1 - k) * 5.6 : 1;
      w.s.scale.set(w.base * (0.55 + 0.45 * pop) * (0.75 + 0.25 * k));
      w.s.alpha = k > 0.55 ? 1 : k / 0.55;
      if (n !== i) { const t = this.words[n]; this.words[n] = w; this.words[i] = t; }
      n++;
    }
    this.wordN = n;
  }

  screenFlash(r, g, b, amount) {
    if (amount * this.flashScale <= this.flash) return;
    this.flash = amount * this.flashScale;
    this.flashR = r; this.flashG = g; this.flashB = b;
  }
}

// ---------------------------------------------------------------- event pump
//
// Drains the sim's event ring into juice. This is the ONLY bridge between the
// two, it is one-directional, and it reads a typed array — no objects cross.

const WORD_FOR = { light: 2, medium: 0, heavy: 5, throw: 1, body: 4, wall: 6, player: 7 };

export function pumpEvents(world, juice, sfx, now, stampCorpse) {
  const ev = world.ev;
  for (let i = 0; i < world.evCount; i++) {
    const o = i * 6;
    const type = ev[o];
    const x = ev[o + 1];
    const y = ev[o + 2];
    const dir = ev[o + 3];
    const mag = ev[o + 4];
    const ang = dir * (Math.PI * 2 / 65536);
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);

    switch (type) {
      case EV.HIT: {
        if (mag <= 0) break;                       // a whiff: no juice, on purpose
        juice.add(mag >= 20 ? 'heavy' : mag >= 12 ? 'medium' : 'light');
        for (let k = 0; k < 3; k++) {
          juice.spawn(F.shard, x, y,
            (dx + (Math.random() - 0.5) * 0.9) * (3 + Math.random() * 4),
            (dy + (Math.random() - 0.5) * 0.9) * (3 + Math.random() * 4),
            0.22 + Math.random() * 0.12, 0.035, 0xfff0c0, 1, 0.86, 0);
        }
        if (mag >= 20) juice.word(x, y, WORD_FOR.heavy, 0.013, now);
        else if (Math.random() < 0.35) juice.word(x, y, WORD_FOR.light, 0.0095, now);
        sfx.hit(mag, x, y);
        break;
      }
      case EV.KILL: {
        juice.add('crowdKill');
        for (let k = 0; k < 5; k++) {
          juice.spawn(F.dot, x, y,
            (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9,
            0.3 + Math.random() * 0.25, 0.03, 0xff5a3c, 0.95, 0.9, 0);
        }
        juice.spawn(F.puff, x, y, 0, 0, 0.34, 0.02, 0x2a1a20, 0.5, 0.9, 1.8);
        if (stampCorpse) stampCorpse(x, y, ang);
        sfx.kill(x, y);
        break;
      }
      case EV.SWING:
        if (mag > 0) sfx.swing(x, y);
        break;

      // ---- M5 WEAPONS ----
      // ⚠️ Kyle, playing M4: "all these attacks should look unique." They did not
      // — every weapon produced the same shard burst, because HIT was the only
      // visual and every weapon routed through it. Each family now has its own
      // read at a glance, in the frame the button goes down:
      //   gun       a hard muzzle flash and a straight tracer
      //   scatter   a fan of short tracers and a shove of smoke
      //   torch     a warm cone of embers that keep drifting
      //   lobber    a shell you can watch, then a ring
      //   lance     a continuous line, not a burst

      case EV.SPEAK: {
        // dir carries the elite kind, mag the line index. Words are view state;
        // main.js renders the subtitle bar through this hook.
        if (juice.onSpeak) juice.onSpeak(dir | 0, mag | 0);
        break;
      }
      case EV.ELITE_DOWN: {
        // The biggest beat in the game. eliteDeath hit-stop already fired in the
        // sim; the view adds the flash, the double ring, and asks main.js for a
        // quarter second at 0.35x — the bible's slow-mo, view-side so headless
        // runs never see it.
        juice.add('eliteDeath');
        juice.screenFlash(1, 0.92, 0.75, 0.4);
        juice.spawn(F.ring, x, y, 0, 0, 0.6, 0.035, 0xffffff, 1, 1, 12);
        juice.spawn(F.ring, x, y, 0, 0, 0.9, 0.025, 0xffcf5c, 0.8, 1, 20);
        for (let k = 0; k < 22; k++) {
          const a = Math.random() * 6.283;
          const sp = 5 + Math.random() * 16;
          juice.spawn(F.shard, x, y, Math.cos(a) * sp, Math.sin(a) * sp,
            0.5 + Math.random() * 0.4, 0.038, 0xfff0c0, 1, 0.9, 0);
        }
        if (juice.onSlowMo) juice.onSlowMo(0.25, 0.35);
        sfx.throwBody(x, y);
        break;
      }
      case EV.WRECK: {
        // mag 0 = the windup roar, mag 1 = the launch
        if (mag > 0) {
          juice.add('heavy');
          juice.kick(dx, dy, SHAKE.DIRECTIONAL_KICK_PX[1]);
        }
        sfx.swing(x, y);
        break;
      }
      case EV.SWEEP: {
        // the beam: a line of hot dots from the blaster along the sweep angle,
        // redrawn every tick it burns — cheap, and it reads as a wall of light
        for (let k = 0; k < 8; k++) {
          const t = 1.5 + (k / 8) * mag;
          juice.spawn(F.dot, x + dx * t, y + dy * t, dx * 2, dy * 2,
            0.07, 0.02, 0xffd98a, 0.9, 1, 0);
        }
        break;
      }
      case EV.BOX: {
        juice.add('medium');
        juice.spawn(F.ring, x, y, 0, 0, 0.4, 0.02, 0xa8c8a0, 0.9, 1, mag * 2.4);
        sfx.grab(x, y);
        break;
      }
      case EV.SCREAM: {
        // kill-on-sight priority is earned by being IMPOSSIBLE to miss: two
        // expanding rings, a word, and a real shake even off-centre.
        juice.add('eliteHit');
        juice.spawn(F.ring, x, y, 0, 0, 0.5, 0.03, 0xd393e8, 0.9, 1, 9);
        juice.spawn(F.ring, x, y, 0, 0, 0.7, 0.02, 0xd393e8, 0.7, 1, 14);
        juice.word(x, y, WORD_FOR.heavy, 0.012, now);
        sfx.kill(x, y);
        break;
      }
      case EV.CLING: {
        juice.add('grab');
        juice.spawn(F.ring, x, y, 0, 0, 0.22, 0.018, 0xff5545, 0.85, 1, 1.6);
        sfx.grab(x, y);
        break;
      }
      case EV.SHAKEOFF: {
        juice.add('medium');
        juice.spawn(F.ring, x, y, 0, 0, 0.3, 0.02, 0xffffff, 0.9, 1, 3.4);
        for (let k = 0; k < 8; k++) {
          const a = Math.random() * 6.283;
          juice.spawn(F.shard, x, y, Math.cos(a) * 9, Math.sin(a) * 9,
            0.22, 0.03, 0xfff0c0, 0.9, 0.88, 0);
        }
        sfx.throwBody(x, y);
        break;
      }
      case EV.CLOUD: {
        // mag is the radius; a slow bloom of sick-green puffs that OUTLIVES the
        // burst, because the hazard on the floor outlives it too
        juice.add('medium');
        for (let k = 0; k < 10; k++) {
          const a = Math.random() * 6.283;
          const rr = Math.random() * mag * 0.8;
          juice.spawn(F.puff, x + Math.cos(a) * rr, y + Math.sin(a) * rr,
            Math.cos(a) * 0.8, Math.sin(a) * 0.8,
            1.2 + Math.random() * 0.8, 0.05, 0x86b06a, 0.5, 0.97, 1.6);
        }
        sfx.kill(x, y);
        break;
      }
      case EV.SHOT: {
        // muzzle flash: bright, tiny, one frame's worth of life
        juice.add('light');
        juice.kick(-dx, -dy, SHAKE.DIRECTIONAL_KICK_PX[0]);
        juice.spawn(F.puff, x + dx * 0.7, y + dy * 0.7, 0, 0, 0.07, 0.030, 0xfff3c8, 0.95, 0.9, 1.6);
        for (let k = 0; k < 4; k++) {
          juice.spawn(F.shard, x + dx * 0.8, y + dy * 0.8,
            dx * (7 + Math.random() * 7) + (Math.random() - 0.5) * 5,
            dy * (7 + Math.random() * 7) + (Math.random() - 0.5) * 5,
            0.10, 0.020, 0xffd98a, 0.9, 0.82, 0);
        }
        sfx.swing(x, y);
        break;
      }
      case EV.TRACER: {
        // the round itself: a line of fast dots along the shot, so the eye can
        // see WHERE it went rather than inferring it from what died
        const len = mag;
        const n = Math.min(14, Math.max(3, (len * 1.1) | 0));
        for (let k = 0; k < n; k++) {
          const t = (k / n) * len;
          juice.spawn(F.dot, x + dx * t, y + dy * t, dx * 2.5, dy * 2.5,
            0.055 + k * 0.004, 0.013, 0xffe9a8, 0.75, 1, 0);
        }
        break;
      }
      case EV.FLAME: {
        // a cone of embers. Cheap: four per tick, drifting outward and dying.
        for (let k = 0; k < 4; k++) {
          const spread = (Math.random() - 0.5) * 0.55;
          const ex = dx * Math.cos(spread) - dy * Math.sin(spread);
          const ey = dx * Math.sin(spread) + dy * Math.cos(spread);
          const t = 0.6 + Math.random() * mag * 0.9;
          juice.spawn(F.puff, x + ex * t, y + ey * t,
            ex * 3.4, ey * 3.4, 0.24 + Math.random() * 0.18, 0.020,
            k & 1 ? 0xff9a3c : 0xffd166, 0.55, 0.9, 1.5);
        }
        break;
      }
      case EV.SHELL: {
        juice.add('medium');
        juice.spawn(F.puff, x + dx, y + dy, 0, 0, 0.09, 0.026, 0xffe0a0, 0.8, 0.9, 1.4);
        sfx.swing(x, y);
        break;
      }
      case EV.BLAST: {
        // the payoff. A white core, an expanding ring, and a lot of debris.
        juice.add('heavy');
        juice.screenFlash(1, 0.86, 0.62, 0.26);
        juice.spawn(F.ring, x, y, 0, 0, 0.34, 0.02, 0xffcf5c, 0.95, 1, mag * 2.6);
        juice.spawn(F.puff, x, y, 0, 0, 0.28, 0.05, 0xfff4d6, 0.9, 0.9, 2.2);
        for (let k = 0; k < 16; k++) {
          const a = Math.random() * 6.283;
          const sp = 6 + Math.random() * 14;
          juice.spawn(F.shard, x, y, Math.cos(a) * sp, Math.sin(a) * sp,
            0.30 + Math.random() * 0.2, 0.032, k & 1 ? 0xff7a3c : 0xffd166, 0.95, 0.88, 0);
        }
        sfx.throwBody(x, y);
        break;
      }
      case EV.GRAB:
        juice.add('grab');
        juice.spawn(F.ring, x, y, 0, 0, 0.2, 0.02, 0xffffff, 0.7, 1, 1.2);
        sfx.grab(x, y);
        break;
      case EV.THROW:
        juice.add('throwImpact');
        juice.kick(dx, dy, SHAKE.DIRECTIONAL_KICK_PX[1]);
        juice.screenFlash(1, 0.95, 0.8, 0.20);
        for (let k = 0; k < 10; k++) {
          juice.spawn(F.shard, x, y,
            -dx * (4 + Math.random() * 9) + (Math.random() - 0.5) * 6,
            -dy * (4 + Math.random() * 9) + (Math.random() - 0.5) * 6,
            0.3, 0.04, 0xffffff, 0.9, 0.9, 0);
        }
        sfx.throwBody(x, y);
        break;
      case EV.BODY_BODY:
        juice.add('bodyToBody');
        juice.kick(dx, dy, SHAKE.DIRECTIONAL_KICK_PX[0]);
        juice.word(x, y, WORD_FOR.body, 0.016, now);
        for (let k = 0; k < 7; k++) {
          juice.spawn(F.shard, x, y,
            (Math.random() - 0.5) * 13, (Math.random() - 0.5) * 13,
            0.28, 0.04, 0xffd9a0, 1, 0.88, 0);
        }
        sfx.bodyBody(mag, x, y);
        break;
      case EV.WALL_BOUNCE:
        juice.addRaw(0.20);
        juice.word(x, y, WORD_FOR.wall, 0.014, now);
        juice.spawn(F.puff, x, y, 0, 0, 0.3, 0.02, 0xbfae90, 0.7, 0.9, 1.6);
        sfx.wall(x, y);
        break;
      case EV.PLAYER_HIT:
        juice.add('playerHit');
        juice.screenFlash(1, 0.25, 0.25, 0.34);
        juice.word(x, y, WORD_FOR.player, 0.012, now);
        sfx.playerHit(x, y);
        break;
      case EV.CHARGE:
        juice.addRaw(0.10);
        for (let k = 0; k < 8; k++) {
          juice.spawn(F.puff, x - dx, y - dy, -dx * 3, -dy * 3, 0.3, 0.014, 0xffffff, 0.35, 0.9, 1.4);
        }
        sfx.charge(x, y);
        break;
      case EV.PLAYER_DEATH:
        juice.add('playerDeath');
        juice.screenFlash(1, 0.1, 0.1, 0.8);
        break;
      default:
        break;
    }
  }
}
