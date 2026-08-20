// The score. Synthesised, like everything else — no files, no loading.
//
// ⚠️ THIS EXISTS BECAUSE OF A PLAYTEST, and the report was "the background music
// is awful" when the game HAD NO MUSIC. What Kyle was hearing was the `hit`
// sound: a square wave with ±2.5 semitones of RANDOM pitch, firing about eight
// times a second in a fight. Eight randomly-pitched tones a second is not a
// sound effect, it is an atonal melody — the game had accidentally composed
// something, and it was bad. So: the hit stopped being a note (see sfx.js), and
// the background got something deliberate to be.
//
// ⚑ §2.1/§10.1 set the brief: Cape Fall is always in the last hour of golden
// light, and §2.7 says bright, sincerely, FIRST. So this is not horror drone. It
// is a warm, slow, sad four-chord loop — the sound of a city that is still worth
// saving at eight in the evening. i–VI–III–VII in D minor: the oldest
// heroic-melancholy progression there is, because it is the right one.
//
// Three rules keep it from becoming the thing it replaced:
//   1. A FIXED KEY. Every pitch comes from one scale. No random detune anywhere.
//   2. It sits UNDER. Heavy lowpass, low gain, and it DUCKS when the room is
//      loud — music you notice during a fight is music competing with the fight.
//   3. It follows the DIRECTOR, not the clock. The L4D intensity phase already
//      says whether this is a peak or a valley; the arrangement just reads it.

import { MUSIC } from '../sim/tuning.js';

// D minor, four bars of eight seconds. Root semitone offsets from D2 (73.42Hz),
// then the chord tones stacked above. i – VI – III – VII.
const D2 = 73.416;
const CHORDS = [
  { root: 0,  tones: [0, 3, 7, 12] },     // Dm
  { root: -4, tones: [0, 4, 7, 12] },     // Bb
  { root: 3,  tones: [0, 4, 7, 12] },     // F
  { root: -2, tones: [0, 4, 7, 12] },     // C
];
const semi = (n) => D2 * Math.pow(2, n / 12);

export class Music {
  constructor() {
    this.ac = null;
    this.bus = null;         // everything routes here so one gain ducks the lot
    this.enabled = false;
    this.muted = false;
    this.nextNoteAt = 0;     // ac time of the next scheduled chord
    this.bar = 0;
    this.intensity = 0;      // 0..1, smoothed from the director phase
    this.duck = 1;
  }

  // Shares the AudioContext with Sfx — two contexts is two output devices and
  // Chrome will not thank you for it.
  attach(ac, destination) {
    if (!ac || this.ac) return;
    this.ac = ac;
    const bus = ac.createGain();
    bus.gain.value = 0;
    // ⚠️ the lowpass is the whole reason this can play under 500 hollows without
    // being noise. Music above ~1.2kHz fights the hit transients directly.
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = MUSIC.CUTOFF_HZ;
    lp.Q.value = 0.4;
    bus.connect(lp).connect(destination);
    this.bus = bus;
    this.enabled = true;
    this.nextNoteAt = ac.currentTime + 0.1;
  }

  setMuted(m) {
    this.muted = m;
    if (this.bus) this.bus.gain.setTargetAtTime(m ? 0 : this.target(), this.ac.currentTime, 0.3);
  }

  target() {
    return this.muted ? 0 : MUSIC.GAIN * this.duck;
  }

  // Called once a frame. `phase` is the director's 0-5 escalation stage; `loud`
  // is how much combat noise is happening right now (0..1).
  update(phase, loud) {
    if (!this.enabled) return;
    const ac = this.ac;

    // peaks are 1/3/5 in the L4D arc; valleys are 0/2/4
    const want = (phase === 1 || phase === 3 || phase === 5) ? 1 : 0.25;
    this.intensity += (want - this.intensity) * 0.02;

    // ⚑ duck under the fight. Not a sidechain compressor — WebAudio has no clean
    // one — just the bus gain following how busy the room is, which is the same
    // thing where it matters.
    const wantDuck = 1 - Math.min(0.65, loud * MUSIC.DUCK_STRENGTH);
    this.duck += (wantDuck - this.duck) * 0.08;
    this.bus.gain.setTargetAtTime(this.target(), ac.currentTime, 0.15);

    // schedule ahead — a bar at a time, never per frame
    while (this.nextNoteAt < ac.currentTime + MUSIC.LOOKAHEAD) {
      this.scheduleBar(this.nextNoteAt, CHORDS[this.bar % CHORDS.length]);
      this.nextNoteAt += MUSIC.BAR_SEC;
      this.bar++;
    }
  }

  scheduleBar(t, chord) {
    const len = MUSIC.BAR_SEC;

    // 1. the pad — always. Three voices, tuned, gently detuned for width. This
    //    is the whole score at rest, and it should be almost subliminal.
    for (let i = 0; i < 3; i++) {
      const f = semi(chord.root + chord.tones[i] + 12);
      this.voice(t, len * 1.05, f, 'triangle', 0.16, 0.6);
      this.voice(t, len * 1.05, f * 1.004, 'sine', 0.10, 0.6);   // detune = width
    }

    // 2. the root, two octaves down. Weight, not melody.
    this.voice(t, len * 1.05, semi(chord.root) * 0.5, 'sine', 0.5, 1.2);

    // 3. a heartbeat, only when the director says this is a peak. Quarter notes
    //    on the root — the pulse arrives when the room does.
    if (this.intensity > 0.55) {
      const beats = 4;
      for (let b = 0; b < beats; b++) {
        const bt = t + (b / beats) * len;
        this.voice(bt, 0.55, semi(chord.root), 'sine', 0.34 * this.intensity, 0.01, 0.5);
      }
    }

    // 4. one held fifth up high in the valleys — the "somebody is still out
    //    there" note. Sparse on purpose: every other bar.
    if (this.intensity < 0.5 && (this.bar & 1) === 0) {
      this.voice(t + 0.6, len * 0.8, semi(chord.root + 7 + 24), 'sine', 0.07, 2.2);
    }
  }

  voice(t, dur, freq, type, peak, attack, decayTo) {
    const o = this.ac.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ac.createGain();
    const a = Math.min(attack, dur * 0.45);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    if (decayTo !== undefined) {
      g.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * decayTo), t + dur * 0.5);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
}
