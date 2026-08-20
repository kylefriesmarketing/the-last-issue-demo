// Audio that survives 200 hits a second.
//
// The failure mode is specific and it is the #6 entry on the mush list: twelve
// copies of one sample firing in the same frame don't sound twelve times as big,
// they comb-filter into metallic noise. Three defences, in order of value:
//
//   1. SAME-FRAME COALESCING. Bucket every request by type, play ONE voice, and
//      set its gain to min(1, base × √count). Ten simultaneous hits become one
//      louder hit, which is what ten hits actually sound like.
//   2. 50ms DEDUPE per bucket. ⚑ the highest-value single fix.
//   3. A HARD VOICE CAP with priority stealing, and a master compressor so the
//      whole mix ducks instead of clipping.
//
// Everything is synthesised. No files, no loading, no atlas — and it means the
// M1 build is one HTML page and a folder of JavaScript.

import { AUDIO } from '../sim/tuning.js';

const BUCKETS = ['hit', 'kill', 'swing', 'grab', 'throw', 'body', 'wall', 'playerHit', 'charge'];

export class Sfx {
  constructor() {
    this.ac = null;
    this.enabled = false;
    this.master = null;
    this.voices = 0;
    this.listenerX = 0;
    this.listenerY = 0;
    this.now = 0;

    this.pending = new Float32Array(BUCKETS.length);   // counts this frame
    this.pendX = new Float32Array(BUCKETS.length);
    this.pendY = new Float32Array(BUCKETS.length);
    this.pendMag = new Float32Array(BUCKETS.length);
    this.lastAt = new Float32Array(BUCKETS.length);
    this.volume = 0.7;
    this.playedThisFrame = 0;
    this.loudEnv = 0;
  }

  // Must be called from a user gesture — browsers will not start audio otherwise.
  start() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ac = new AC();
    const comp = this.ac.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 22;
    comp.ratio.value = 8;
    comp.attack.value = 0.003;
    comp.release.value = 0.18;
    const gain = this.ac.createGain();
    gain.gain.value = this.volume;
    comp.connect(gain).connect(this.ac.destination);
    this.master = comp;
    this.enabled = true;
  }

  setListener(x, y) { this.listenerX = x; this.listenerY = y; }

  // --- the API the event pump calls. These only COUNT; nothing plays yet. ---
  bump(b, x, y, mag) {
    const i = BUCKETS.indexOf(b);
    if (i < 0) return;
    this.pending[i]++;
    this.pendX[i] += x;
    this.pendY[i] += y;
    if (mag > this.pendMag[i]) this.pendMag[i] = mag;
  }

  hit(mag, x, y) { this.bump('hit', x, y, mag); }
  kill(x, y) { this.bump('kill', x, y, 1); }
  swing(x, y) { this.bump('swing', x, y, 1); }
  grab(x, y) { this.bump('grab', x, y, 1); }
  throwBody(x, y) { this.bump('throw', x, y, 1); }
  bodyBody(mag, x, y) { this.bump('body', x, y, mag); }
  wall(x, y) { this.bump('wall', x, y, 1); }
  playerHit(x, y) { this.bump('playerHit', x, y, 1); }
  charge(x, y) { this.bump('charge', x, y, 1); }

  // How loud the room is right now, 0..1 — the music ducks against this.
  //
  // ⚠️ An ENVELOPE, not an instant reading. The 50ms dedupe means most frames
  // play nothing at all, so a per-frame count reads 0 two frames out of three
  // even mid-brawl — the duck snapped back between every hit and measured a
  // useless 0.86. Fast attack, slow release, which is what loudness does to
  // ears anyway.
  busy() {
    const instant = Math.min(1, this.playedThisFrame / 2);
    this.loudEnv = instant > this.loudEnv ? instant : this.loudEnv * 0.965;
    return this.loudEnv;
  }

  // --- once per frame: collapse the buckets into at most one voice each ---
  flush() {
    this.playedThisFrame = 0;
    if (!this.enabled) { this.pending.fill(0); this.pendMag.fill(0); this.pendX.fill(0); this.pendY.fill(0); return; }
    const t = this.ac.currentTime;
    for (let i = 0; i < BUCKETS.length; i++) {
      const n = this.pending[i];
      if (n === 0) continue;
      const x = this.pendX[i] / n;
      const y = this.pendY[i] / n;
      const mag = this.pendMag[i];
      this.pending[i] = 0; this.pendX[i] = 0; this.pendY[i] = 0; this.pendMag[i] = 0;

      if (t - this.lastAt[i] < AUDIO.DEDUPE_MS / 1000) continue;
      this.lastAt[i] = t;
      if (this.voices >= 32) continue;

      // ⚑ gain = min(1, base × √count): ten hits are louder, not twelve-times-messier
      const g = Math.min(1, 0.55 * Math.sqrt(n));
      this.playedThisFrame++;
      this.play(BUCKETS[i], g, mag, x, y, t);
    }
  }

  play(kind, gain, mag, x, y, t) {
    const ac = this.ac;
    const dx = x - this.listenerX;
    const dist = Math.hypot(dx, y - this.listenerY);
    if (dist > 46) return;
    const atten = 1 / (1 + dist / 16);
    const pan = Math.max(-0.85, Math.min(0.85, dx / 22));

    const out = ac.createGain();
    const panner = ac.createStereoPanner();
    panner.pan.value = pan;
    out.connect(panner).connect(this.master);

    const jitter = 1 + (Math.random() - 0.5) * AUDIO.GAIN_JITTER;
    const semis = (Math.random() - 0.5) * 2 * AUDIO.PITCH_SEMITONES;
    const bend = Math.pow(2, semis / 12);
    let dur = 0.12;
    const peak = gain * atten * jitter;

    this.voices++;
    const done = () => { this.voices--; };

    switch (kind) {
      case 'hit': {
        // ⚠️ WAS a square wave at 2.6kHz with random pitch. Square + pitch + a
        // 50ms dedupe = eight tuned blips a second, which the ear assembles into
        // a melody whether you wrote one or not. Triangle through a 1.4kHz
        // lowpass keeps the transient and loses the tune; the noise layer under
        // it is what actually reads as "impact" anyway.
        dur = 0.085;
        const o = ac.createOscillator();
        o.type = 'triangle';
        o.frequency.setValueAtTime(300 * bend, t);
        o.frequency.exponentialRampToValueAtTime(88 * bend, t + dur);
        const f = ac.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 1400;
        o.connect(f).connect(out);
        this.env(out, t, peak * 0.9, 0.001, dur);
        o.start(t); o.stop(t + dur + 0.02); o.onended = done;
        this.noise(t, 0.035, peak * 0.5, 1800, panner);
        break;
      }
      case 'body': {
        // the money sound: a body hitting a body. Low, wide, and it should make
        // you want to do it again.
        dur = 0.3;
        const o = ac.createOscillator();
        o.type = 'triangle';
        o.frequency.setValueAtTime(180 * bend, t);
        o.frequency.exponentialRampToValueAtTime(42, t + dur);
        o.connect(out);
        this.env(out, t, Math.min(1, peak * 1.5), 0.002, dur);
        o.start(t); o.stop(t + dur + 0.02); o.onended = done;
        this.noise(t, 0.11, peak * 0.85, 900, panner);
        break;
      }
      case 'throw': {
        dur = 0.26;
        const o = ac.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(90, t);
        o.frequency.exponentialRampToValueAtTime(420 * bend, t + 0.12);
        o.frequency.exponentialRampToValueAtTime(120, t + dur);
        const f = ac.createBiquadFilter();
        f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = 1.4;
        o.connect(f).connect(out);
        this.env(out, t, peak, 0.004, dur);
        o.start(t); o.stop(t + dur + 0.02); o.onended = done;
        break;
      }
      case 'kill': {
        // same reasoning as 'hit': a kill fires several times a second at horde
        // scale, so its pitch must not carry a tune. Dropped an octave-ish so it
        // sits under the music's register instead of on top of it.
        dur = 0.16;
        const o = ac.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(360 * bend, t);
        o.frequency.exponentialRampToValueAtTime(140, t + dur);
        o.connect(out);
        this.env(out, t, peak * 0.55, 0.002, dur);
        o.start(t); o.stop(t + dur + 0.02); o.onended = done;
        this.noise(t, 0.09, peak * 0.4, 3200, panner);
        break;
      }
      case 'swing': {
        this.noise(t, 0.07, peak * 0.28, 5200, panner, 'highpass');
        done();
        break;
      }
      case 'grab': {
        this.noise(t, 0.06, peak * 0.5, 1400, panner);
        done();
        break;
      }
      case 'wall': {
        dur = 0.2;
        const o = ac.createOscillator();
        o.type = 'square';
        o.frequency.setValueAtTime(140 * bend, t);
        o.frequency.exponentialRampToValueAtTime(52, t + dur);
        o.connect(out);
        this.env(out, t, peak, 0.001, dur);
        o.start(t); o.stop(t + dur + 0.02); o.onended = done;
        break;
      }
      case 'playerHit': {
        dur = 0.24;
        const o = ac.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(220, t);
        o.frequency.exponentialRampToValueAtTime(60, t + dur);
        const f = ac.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = 1200;
        o.connect(f).connect(out);
        this.env(out, t, Math.min(1, peak * 1.3), 0.001, dur);
        o.start(t); o.stop(t + dur + 0.02); o.onended = done;
        break;
      }
      case 'charge': {
        dur = 0.34;
        const o = ac.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(70, t);
        o.frequency.linearRampToValueAtTime(190, t + dur);
        const f = ac.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = 900;
        o.connect(f).connect(out);
        this.env(out, t, peak * 0.7, 0.02, dur);
        o.start(t); o.stop(t + dur + 0.02); o.onended = done;
        break;
      }
      default:
        done();
    }
  }

  env(gainNode, t, peak, attack, dur) {
    const g = gainNode.gain;
    g.setValueAtTime(0.0001, t);
    g.linearRampToValueAtTime(peak, t + attack);
    g.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  noise(t, dur, peak, cutoff, dest, filterType) {
    const ac = this.ac;
    const n = Math.floor(ac.sampleRate * dur);
    const buf = ac.createBuffer(1, n, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const f = ac.createBiquadFilter();
    f.type = filterType || 'lowpass';
    f.frequency.value = cutoff;
    const g = ac.createGain();
    this.env(g, t, peak, 0.001, dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t);
    src.stop(t + dur + 0.02);
  }
}
