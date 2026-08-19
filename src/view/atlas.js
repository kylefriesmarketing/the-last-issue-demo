// Placeholder art, generated at boot into one atlas canvas.
//
// M1 ships with zero authored assets on purpose. If throwing a body into a crowd
// isn't fun with rectangles, nothing downstream saves it — and a real art pass
// would only make it harder to tell whether the FEEL is working or the drawings
// are carrying it.
//
// What the shapes do have to earn: silhouette and state colour. At 500 enemies
// the readable channels are silhouette, outline, and state colour — surface
// detail is wasted budget (§5.7). So the hollow is a hunched blob with a clear
// head and shoulders, and everything else is tint.

import { Texture, Rectangle } from '../../lib/pixi.min.mjs';

export const CELL = 64;          // atlas cell, px
export const ATLAS_W = 1024;

export const F = {};             // name → Texture

let canvas = null;

function ctxFor(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// --- drawing helpers -------------------------------------------------------

function blob(g, cx, cy, r, squash) {
  g.beginPath();
  g.ellipse(cx, cy, r, r * (squash || 1), 0, 0, Math.PI * 2);
  g.fill();
}

// A hollow, seen from above: shoulders, a head, and two arms whose angle is the
// whole animation. Drawn white so the renderer can tint it per state.
function drawHollow(g, x, y, armA, armB, lean) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  g.save();
  g.translate(cx, cy);

  // ⚠️ The rim is not decoration, it is the ONLY thing separating one hollow from
  // the next once 500 of them overlap. First pass used a 1.5px rim, which at play
  // zoom is 1.1 screen pixels, and the captured pile read as a single grey blob.
  // 3.5px here ≈ 2.5 on screen and the crowd resolves into individuals.
  g.fillStyle = '#000000';
  blob(g, lean * 1.2, 1.5, 17.5, 0.86);

  g.fillStyle = '#ffffff';
  blob(g, lean, 0, 14, 0.86);                 // torso

  // arms
  g.strokeStyle = '#ffffff';
  g.lineWidth = 6;
  g.lineCap = 'round';
  for (const a of [armA, armB]) {
    g.beginPath();
    g.moveTo(lean * 0.4, 0);
    g.lineTo(Math.cos(a) * 17 + lean, Math.sin(a) * 17);
    g.stroke();
  }

  // head, forward of centre so facing reads at a glance
  g.fillStyle = '#000000';
  blob(g, 7 + lean, 0, 8.4, 1);
  g.fillStyle = '#ffffff';
  blob(g, 7 + lean, 0, 7, 1);

  g.restore();
}

function drawPlayer(g, x, y, armA, armB, lunge) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  g.save();
  g.translate(cx, cy);
  g.fillStyle = '#000000';
  blob(g, lunge * 1.1, 2, 21, 0.9);
  g.fillStyle = '#ffffff';
  blob(g, lunge, 0, 19, 0.9);                  // a BRICK: wide, heavy, slow

  g.strokeStyle = '#ffffff';
  g.lineWidth = 9;
  g.lineCap = 'round';
  for (const a of [armA, armB]) {
    g.beginPath();
    g.moveTo(lunge * 0.4, 0);
    g.lineTo(Math.cos(a) * 24 + lunge, Math.sin(a) * 24);
    g.stroke();
  }
  g.fillStyle = '#000000';
  blob(g, 10 + lunge, 0, 10.5, 1);
  g.fillStyle = '#ffffff';
  blob(g, 10 + lunge, 0, 9, 1);
  // a chin strap of dark, so the head has a front
  g.fillStyle = '#000000';
  g.fillRect(15 + lunge, -6, 3, 12);
  g.restore();
}

function drawSoft(g, x, y, r, hardness) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(hardness, 'rgba(255,255,255,0.85)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(x, y, CELL, CELL);
}

function drawShard(g, x, y) {
  g.save();
  g.translate(x + CELL / 2, y + CELL / 2);
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(-10, -3); g.lineTo(10, 0); g.lineTo(-10, 3);
  g.closePath();
  g.fill();
  g.restore();
}

// ---- M5 fodder silhouettes --------------------------------------------------
//
// Same 64px cell and the same white-for-tinting rule as the hollow. The bloater
// is drawn FAT within the cell rather than scaled up — the ParticleContainer's
// vertex buffer is static (vertex: false), so per-agent scale cannot change at
// runtime; per-agent DRAWING can.

function drawSprinter(g, x, y, ph) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 2, 10, 1.35);                    // lean torso, stretched
  blob(g, cx, cy - 13, 6.5, 1);                     // small head, thrust forward
  // arms pumping hard — the sprint IS the silhouette
  g.save(); g.translate(cx, cy); g.rotate(ph); g.fillRect(-16, -3, 13, 5); g.restore();
  g.save(); g.translate(cx, cy); g.rotate(-ph); g.fillRect(3, -3, 13, 5); g.restore();
  g.restore();
}

function drawBloater(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 1, 24, 0.94);                    // the sack
  blob(g, cx, cy - 20, 7, 1);                       // a head that looks too small
  g.globalAlpha = 0.4;                              // lumps: it is full of something
  blob(g, cx - 9, cy - 4, 7, 1);
  blob(g, cx + 8, cy + 6, 8, 1);
  blob(g, cx - 4, cy + 10, 6, 1);
  g.restore();
}

function drawClingerFrame(g, x, y, reach) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 4, 9, 1.1);                      // small body
  blob(g, cx, cy - 8, 6.5, 1);
  // the arms ARE the identity: far too long, reaching forward
  g.save(); g.translate(cx, cy - 2); g.rotate(0.5 - reach * 0.35); g.fillRect(0, -2.6, 24 + reach * 4, 5); g.restore();
  g.save(); g.translate(cx, cy - 2); g.rotate(-0.5 + reach * 0.35); g.fillRect(0, -2.6, 24 + reach * 4, 5); g.restore();
  g.restore();
}

function drawChorus(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 6, 11, 1);
  // head thrown BACK, mouth a ring — mid-scream is its resting face
  blob(g, cx, cy - 10, 9, 1);
  g.globalCompositeOperation = 'destination-out';
  g.beginPath(); g.arc(cx, cy - 11, 4, 0, Math.PI * 2); g.fill();
  g.globalCompositeOperation = 'source-over';
  g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.globalAlpha = 0.55;
  g.beginPath(); g.arc(cx, cy - 11, 13, -0.9, 0.9); g.stroke();
  g.beginPath(); g.arc(cx, cy - 11, 17, -0.7, 0.7); g.stroke();
  g.restore();
}

// ---- M5c: the turned ------------------------------------------------------
//
// Each elite is one Sprite, not a particle, so these can be denser drawings —
// but the rule holds: white shapes, tint from the renderer, silhouette first.

function drawEliteBrick(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 2, 22, 0.8);                     // shoulders like a doorway
  g.fillRect(cx - 27, cy - 8, 12, 24);              // arms as pillars
  g.fillRect(cx + 15, cy - 8, 12, 24);
  blob(g, cx, cy - 16, 8, 1);                       // head sunk between them
  g.globalAlpha = 0.45;                             // cracked plates
  g.fillRect(cx - 12, cy - 4, 9, 3);
  g.fillRect(cx + 4, cy + 6, 10, 3);
  g.restore();
}

function drawEliteSpeedster(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx + 6, cy, 11, 0.62);                    // body stretched by speed
  blob(g, cx + 16, cy, 6, 1);                       // head at the very front
  g.globalAlpha = 0.5;                              // the afterimages ARE the body
  blob(g, cx - 4, cy, 10, 0.6);
  g.globalAlpha = 0.28;
  blob(g, cx - 14, cy, 9, 0.58);
  g.globalAlpha = 0.14;
  blob(g, cx - 23, cy, 8, 0.55);
  g.restore();
}

function drawEliteBlaster(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 4, 13, 1);
  blob(g, cx, cy - 12, 10, 1);                      // a head that is mostly lens
  g.globalCompositeOperation = 'destination-out';
  g.beginPath(); g.arc(cx, cy - 12, 5.5, 0, Math.PI * 2); g.fill();
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 0.6;                              // the light leaking out
  g.beginPath(); g.arc(cx, cy - 12, 3, 0, Math.PI * 2); g.fill();
  g.fillRect(cx - 22, cy - 14, 8, 4);               // vents
  g.fillRect(cx + 14, cy - 14, 8, 4);
  g.restore();
}

function drawEliteWarden(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 3, 14, 0.95);
  blob(g, cx, cy - 13, 7.5, 1);
  // slabs on the back — she carries the walls with her
  g.fillRect(cx - 26, cy - 6, 7, 20);
  g.fillRect(cx + 19, cy - 6, 7, 20);
  g.fillRect(cx - 10, cy - 26, 20, 7);
  g.restore();
}

function drawEliteStalker(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 2, 8, 1.5);                      // too thin, too tall
  blob(g, cx, cy - 16, 6, 1);
  // blades where hands should be
  g.save(); g.translate(cx, cy); g.rotate(0.7); g.fillRect(4, -2, 24, 3.5); g.restore();
  g.save(); g.translate(cx, cy); g.rotate(-0.7); g.fillRect(4, -1.5, 24, 3.5); g.restore();
  g.restore();
}

// ---- M4 objective props ---------------------------------------------------
//
// ⚠️ §5.7 again: at this density the readable channels are SILHOUETTE and state
// colour, nothing else. So each of these is one unmistakable outline seen from
// above and drawn white, and the renderer owns the tint. The shapes are chosen to
// be distinguishable at a glance in a crowd of round-shouldered hollows: the
// relay is a spiked star, the shelter a wide arch, the cache a hard-edged box,
// the civilian a small upright figure, the turned hero a big hollow with a cape.

function drawRelay(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  g.beginPath();
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const r = (k & 1) ? 10 : 25;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r * 0.92;
    if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
  g.fill();
  g.globalAlpha = 0.55;
  g.beginPath(); g.arc(cx, cy, 7, 0, Math.PI * 2); g.fill();
  g.restore();
}

function drawShelter(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(cx - 26, cy + 20);
  g.lineTo(cx - 26, cy - 6);
  g.lineTo(cx, cy - 24);
  g.lineTo(cx + 26, cy - 6);
  g.lineTo(cx + 26, cy + 20);
  g.closePath();
  g.fill();
  // the doorway, cut out — a shelter has to read as somewhere you can get INTO
  g.globalCompositeOperation = 'destination-out';
  g.fillRect(cx - 8, cy + 2, 16, 18);
  g.restore();
}

function drawCache(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  g.fillRect(cx - 18, cy - 14, 36, 28);
  g.globalCompositeOperation = 'destination-out';
  g.fillRect(cx - 18, cy - 3, 36, 6);
  g.fillRect(cx - 3, cy - 14, 6, 28);
  g.restore();
}

function drawCivilian(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  blob(g, cx, cy + 4, 10, 1.15);          // body: narrower than a hollow
  blob(g, cx, cy - 11, 7, 1);             // head
  g.fillRect(cx - 13, cy - 2, 5, 12);     // arms held in, not reaching
  g.fillRect(cx + 8, cy - 2, 5, 12);
  g.restore();
}

function drawTurned(g, x, y) {
  const cx = x + CELL / 2, cy = y + CELL / 2;
  g.save();
  g.fillStyle = '#ffffff';
  // the cape: what it used to be, still on its shoulders
  g.beginPath();
  g.moveTo(cx - 24, cy + 22); g.lineTo(cx - 12, cy - 12);
  g.lineTo(cx + 12, cy - 12); g.lineTo(cx + 24, cy + 22);
  g.closePath();
  g.globalAlpha = 0.55; g.fill(); g.globalAlpha = 1;
  blob(g, cx, cy + 1, 16, 1.05);
  blob(g, cx, cy - 17, 10, 1);
  g.fillRect(cx - 25, cy - 8, 9, 22);
  g.fillRect(cx + 16, cy - 8, 9, 22);
  g.restore();
}

// Comic lettering, baked once. Text objects would mint a texture per string and
// blow the draw-call budget the first time forty of them land in one frame.
function drawWord(g, x, y, w, h, word) {
  g.save();
  g.translate(x + w / 2, y + h / 2);
  g.font = '900 40px Impact, "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.rotate(-0.06);
  g.lineWidth = 12;
  g.strokeStyle = '#000000';
  g.strokeText(word, 0, 0);
  g.fillStyle = '#ffffff';
  g.fillText(word, 0, 0);
  g.restore();
}

export const WORDS = ['KRAK', 'WHUMP', 'THUD', 'POW', 'CRUNCH', 'SMASH', 'BAM', 'WHAM'];
const WORD_W = 256;
const WORD_H = 64;

export function buildAtlas() {
  canvas = ctxFor(ATLAS_W, ATLAS_W);
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, ATLAS_W, ATLAS_W);

  const cols = ATLAS_W / CELL;
  const slot = (i) => [(i % cols) * CELL, ((i / cols) | 0) * CELL];
  const rects = {};
  let i = 0;
  const put = (name, drawFn) => {
    const [x, y] = slot(i++);
    drawFn(x, y);
    rects[name] = new Rectangle(x, y, CELL, CELL);
  };

  // hollow walk cycle — arms swinging out of phase, torso leaning into the step
  for (let f = 0; f < 4; f++) {
    const ph = (f / 4) * Math.PI * 2;
    put(`hollow${f}`, (x, y) =>
      drawHollow(g, x, y, -0.75 + Math.sin(ph) * 0.55, 0.75 + Math.sin(ph + Math.PI) * 0.55,
        Math.sin(ph) * 1.2));
  }
  // three swing variants, so the crowd doesn't punch in unison (crowd.swingVariant)
  put('hollowWind0', (x, y) => drawHollow(g, x, y, -1.5, -1.15, -3));
  put('hollowWind1', (x, y) => drawHollow(g, x, y, 1.15, 1.5, -3));
  put('hollowWind2', (x, y) => drawHollow(g, x, y, -1.7, 1.7, -3.5));
  put('hollowHit', (x, y) => drawHollow(g, x, y, -0.1, 0.1, 5.5));      // arms thrown forward
  put('hollowStun', (x, y) => drawHollow(g, x, y, -2.4, 2.4, -2));
  put('corpse', (x, y) => drawHollow(g, x, y, -2.7, 2.7, 0));

  put('player0', (x, y) => drawPlayer(g, x, y, -0.8, 0.8, 0));
  put('player1', (x, y) => drawPlayer(g, x, y, -0.5, 1.1, 1.5));
  put('playerWind', (x, y) => drawPlayer(g, x, y, -1.9, -1.4, -4));
  put('playerSwing', (x, y) => drawPlayer(g, x, y, 0.15, 1.5, 7));
  put('playerCarry', (x, y) => drawPlayer(g, x, y, -0.35, 0.35, 2));

  put('sprinter0', (x, y) => drawSprinter(g, x, y, 0.55));
  put('sprinter1', (x, y) => drawSprinter(g, x, y, -0.55));
  put('bloater', (x, y) => drawBloater(g, x, y));
  put('clinger', (x, y) => drawClingerFrame(g, x, y, 0));
  put('clingerGrip', (x, y) => drawClingerFrame(g, x, y, 1));
  put('chorus', (x, y) => drawChorus(g, x, y));

  put('relay', (x, y) => drawRelay(g, x, y));
  put('shelter', (x, y) => drawShelter(g, x, y));
  put('cache', (x, y) => drawCache(g, x, y));
  put('civilian', (x, y) => drawCivilian(g, x, y));
  put('turned', (x, y) => drawTurned(g, x, y));
  put('eliteBrick', (x, y) => drawEliteBrick(g, x, y));
  put('eliteSpeedster', (x, y) => drawEliteSpeedster(g, x, y));
  put('eliteBlaster', (x, y) => drawEliteBlaster(g, x, y));
  put('eliteWarden', (x, y) => drawEliteWarden(g, x, y));
  put('eliteStalker', (x, y) => drawEliteStalker(g, x, y));

  put('dot', (x, y) => drawSoft(g, x, y, 7, 0.4));
  put('puff', (x, y) => drawSoft(g, x, y, 26, 0.15));
  put('scorch', (x, y) => drawSoft(g, x, y, 30, 0.05));
  put('shard', (x, y) => drawShard(g, x, y));
  put('ring', (x, y) => {
    const cx = x + CELL / 2, cy = y + CELL / 2;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 4;
    g.beginPath(); g.arc(cx, cy, 26, 0, Math.PI * 2); g.stroke();
  });

  // words go on their own rows below the sprite grid
  const wordY = Math.ceil((i * CELL) / ATLAS_W) * CELL + CELL;
  WORDS.forEach((w, k) => {
    const x = (k % 4) * WORD_W;
    const y = wordY + ((k / 4) | 0) * WORD_H;
    drawWord(g, x, y, WORD_W, WORD_H, w);
    rects[`word${k}`] = new Rectangle(x, y, WORD_W, WORD_H);
  });

  const base = Texture.from(canvas).source;
  base.scaleMode = 'linear';
  for (const name in rects) {
    F[name] = new Texture({ source: base, frame: rects[name] });
  }
  F.__atlas = canvas;
  return F;
}

export function atlasCanvas() {
  return canvas;
}
