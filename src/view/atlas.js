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
