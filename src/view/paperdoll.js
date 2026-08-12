// The paper doll.
//
// ⚑ §3.6, Rogue Legacy's body-part decomposition: head / torso / legs / cape /
// accessory as independent layer groups, plus SELECTIVE REGION TINTING rather
// than a whole-sprite palette swap — a whole-sprite swap reads as "same guy,
// different colour", region tinting reads as different equipment.
//
//   8 heads × 8 torsos × 6 legs × 6 capes × 6 accessories × 8 palettes
//   = 110,592 visually distinct heroes from one parameterised drawing routine.
//
// Two views, because the game needs one and the player needs the other:
//   drawPortrait  front-facing. The creator preview, and the end-of-run cover.
//   drawTopDown   what you actually play as, composited ONCE at deploy into a
//                 single texture — no per-frame layering cost at 60fps.
//
// ⚑ And the lever that actually survives the legibility rule is neither of these:
// it is VFX AS COSTUME. The palette drives the signature's particle tint, so the
// screen at 400 enemies is in your colours. §3.8 ranks cosmetics dead last of the
// seven attachment levers; this file is deliberately cheap for that reason.

const TAU = Math.PI * 2;

function shade(hex, k) {
  const r = Math.min(255, Math.max(0, ((hex >> 16) & 255) * k)) | 0;
  const g = Math.min(255, Math.max(0, ((hex >> 8) & 255) * k)) | 0;
  const b = Math.min(255, Math.max(0, (hex & 255) * k)) | 0;
  return `rgb(${r},${g},${b})`;
}
const css = (hex) => shade(hex, 1);

// ---------------------------------------------------------------- portrait

export function drawPortrait(g, look, pal, w, h, opts) {
  const o = opts || {};
  const cx = w / 2;
  const cy = h * 0.58;
  const s = h / 700;                       // nominal 700-tall drawing space
  const ink = o.ink || '#1a1620';
  const A = css(pal.a);
  const B = css(pal.b);
  const corrupted = o.corruption || 0;

  g.save();
  g.translate(cx, cy);
  g.scale(s, s);

  // ---- cape (behind everything), darkest so the body sits in front of it ----
  if (look.cape > 0) drawCape(g, look.cape, shade(pal.b, 0.52), ink);

  // ---- legs ----
  g.strokeStyle = shade(pal.b, 0.78);
  g.lineCap = 'round';
  g.lineWidth = 62;
  const stance = 34 + look.legs * 7;
  g.lineWidth = 54;
  g.beginPath(); g.moveTo(-38, 96); g.lineTo(-stance, 262); g.stroke();
  g.beginPath(); g.moveTo(38, 96); g.lineTo(stance, 262); g.stroke();
  if (look.legs % 2 === 1) {                     // boots: a second region, tinted
    g.strokeStyle = A;
    g.lineWidth = 58;
    g.beginPath(); g.moveTo(-stance + 3, 218); g.lineTo(-stance, 262); g.stroke();
    g.beginPath(); g.moveTo(stance - 3, 218); g.lineTo(stance, 262); g.stroke();
  }

  // ---- torso ----
  drawTorso(g, look.torso, A, B, ink, pal);

  // ---- accessory (over torso, under head) ----
  if (look.acc > 0) drawAccessory(g, look.acc, A, B);

  // ---- head ----
  drawHead(g, look.head, A, B, ink, corrupted);

  // ---- corruption veins: the hero at minute 28 is not the hero at minute 0 ----
  if (corrupted > 20) {
    g.strokeStyle = `rgba(200,57,43,${Math.min(0.85, corrupted / 120)})`;
    g.lineWidth = 6;
    const veins = Math.round(corrupted / 14);
    for (let i = 0; i < veins; i++) {
      const a = (i / Math.max(1, veins)) * TAU;
      g.beginPath();
      g.moveTo(Math.cos(a) * 26, -186 + Math.sin(a) * 26);
      g.quadraticCurveTo(Math.cos(a) * 80, -110, Math.cos(a) * 104, 40 + Math.sin(a) * 50);
      g.stroke();
    }
  }
  g.restore();
}

function drawTorso(g, v, A, B, ink, pal) {
  g.fillStyle = B;
  g.beginPath();
  const shoulder = 100 + (v % 4) * 10;
  const waist = 54 + ((v >> 2) % 3) * 8;
  g.moveTo(-shoulder, -100);
  g.quadraticCurveTo(-shoulder - 14, 10, -waist, 106);
  g.lineTo(waist, 106);
  g.quadraticCurveTo(shoulder + 14, 10, shoulder, -100);
  g.quadraticCurveTo(0, -146, -shoulder, -100);
  g.closePath();
  g.fill();
  g.strokeStyle = ink;
  g.lineWidth = 5;
  g.stroke();

  // arms — a lighter value of the same hue, so they read against the torso
  g.strokeStyle = shade(pal.b, 1.35);
  g.lineWidth = 50;
  g.lineCap = 'round';
  g.beginPath(); g.moveTo(-shoulder + 12, -74); g.lineTo(-shoulder - 30, 92); g.stroke();
  g.beginPath(); g.moveTo(shoulder - 12, -74); g.lineTo(shoulder + 30, 92); g.stroke();
  // gloves — a separate tinted region, which is what makes this read as kit
  g.strokeStyle = A;
  g.lineWidth = 52;
  g.beginPath(); g.moveTo(-shoulder - 22, 58); g.lineTo(-shoulder - 30, 92); g.stroke();
  g.beginPath(); g.moveTo(shoulder + 22, 58); g.lineTo(shoulder + 30, 92); g.stroke();

  // chest emblem — eight shapes, one per torso index
  g.fillStyle = A;
  g.beginPath();
  switch (v % 8) {
    case 0: g.moveTo(0, -64); g.lineTo(38, -14); g.lineTo(0, 44); g.lineTo(-38, -14); break;
    case 1: g.arc(0, -12, 36, 0, TAU); break;
    case 2: g.moveTo(-40, -50); g.lineTo(40, -50); g.lineTo(0, 44); break;
    case 3: g.rect(-34, -48, 68, 68); break;
    case 4: g.moveTo(-42, -46); g.lineTo(0, -20); g.lineTo(42, -46); g.lineTo(0, 46); break;
    case 5:
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU - Math.PI / 2;
        const r = i % 2 ? 20 : 44;
        const x = Math.cos(a) * r;
        const y = -12 + Math.sin(a) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      break;
    case 6: g.rect(-10, -54, 20, 88); g.rect(-40, -24, 80, 20); break;
    default: g.moveTo(-38, 30); g.quadraticCurveTo(0, -78, 38, 30); g.quadraticCurveTo(0, -6, -38, 30);
  }
  g.closePath();
  g.fill();
  g.strokeStyle = ink;
  g.lineWidth = 4;
  g.stroke();
}

function drawHead(g, v, A, B, ink, corrupted) {
  const y = -178;
  g.fillStyle = B;
  g.beginPath();
  if (v % 3 === 0) g.ellipse(0, y, 70, 76, 0, 0, TAU);
  else if (v % 3 === 1) { g.moveTo(-66, y - 52); g.lineTo(66, y - 52); g.lineTo(54, y + 66); g.lineTo(-54, y + 66); }
  else g.ellipse(0, y, 78, 66, 0, 0, TAU);
  g.closePath();
  g.fill();
  g.strokeStyle = ink;
  g.lineWidth = 5;
  g.stroke();

  // hood or helmet crest — the one distinguishing element per head
  if (v >= 4) {
    g.fillStyle = A;
    g.beginPath();
    g.moveTo(-10, y - 96); g.lineTo(10, y - 96); g.lineTo(6, y - 34); g.lineTo(-6, y - 34);
    g.closePath();
    g.fill();
  }

  // the lights. They go red when you are far gone — one tint parameter, and it is
  // the loudest, cheapest visual storytelling in the game (§4.3).
  const eye = corrupted >= 75 ? '#c8392b' : A;
  g.fillStyle = eye;
  const sep = 30 + (v % 4) * 4;
  const sq = (v % 2) === 0;
  if (sq) {
    g.fillRect(-sep - 20, y - 16, 40, 18);
    g.fillRect(sep - 20, y - 16, 40, 18);
  } else {
    g.beginPath(); g.ellipse(-sep, y - 6, 22, 12, -0.18, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(sep, y - 6, 22, 12, 0.18, 0, TAU); g.fill();
  }
  g.strokeStyle = ink;
  g.lineWidth = 4;
}

function drawCape(g, v, B, ink) {
  g.fillStyle = B;
  g.beginPath();
  const spread = 132 + v * 13;
  const drop = 210 + v * 12;
  g.moveTo(-70, -140);
  g.quadraticCurveTo(-spread - 60, -20, -spread, drop);
  if (v % 2 === 0) {
    g.quadraticCurveTo(-100, drop - 60, 0, drop - 20);
    g.quadraticCurveTo(100, drop - 60, spread, drop);
  } else {
    // ragged hem
    g.lineTo(-spread * 0.5, drop - 54);
    g.lineTo(-spread * 0.2, drop - 6);
    g.lineTo(0, drop - 60);
    g.lineTo(spread * 0.2, drop - 6);
    g.lineTo(spread * 0.5, drop - 54);
    g.lineTo(spread, drop);
  }
  g.quadraticCurveTo(spread + 60, -20, 70, -140);
  g.closePath();
  g.fill();
  g.strokeStyle = ink;
  g.lineWidth = 5;
  g.stroke();
}

function drawAccessory(g, v, A, B) {
  g.save();
  switch (v % 6) {
    case 1:                       // pauldrons
      g.fillStyle = A;
      g.beginPath(); g.ellipse(-124, -96, 46, 32, -0.3, 0, TAU); g.fill();
      g.beginPath(); g.ellipse(124, -96, 46, 32, 0.3, 0, TAU); g.fill();
      break;
    case 2:                       // belt
      g.fillStyle = A;
      g.fillRect(-72, 84, 144, 26);
      g.fillStyle = B;
      g.fillRect(-16, 80, 32, 34);
      break;
    case 3:                       // bandolier
      g.strokeStyle = A;
      g.lineWidth = 22;
      g.beginPath(); g.moveTo(-96, -96); g.lineTo(78, 104); g.stroke();
      break;
    case 4:                       // collar
      g.fillStyle = A;
      g.beginPath();
      g.moveTo(-88, -104); g.lineTo(-40, -128); g.lineTo(0, -100);
      g.lineTo(40, -128); g.lineTo(88, -104); g.lineTo(0, -66);
      g.closePath(); g.fill();
      break;
    case 5:                       // arm bands
      g.strokeStyle = A;
      g.lineWidth = 54;
      g.beginPath(); g.moveTo(-150, 6); g.lineTo(-156, 26); g.stroke();
      g.beginPath(); g.moveTo(150, 6); g.lineTo(156, 26); g.stroke();
      break;
    default: break;
  }
  g.restore();
}

// ---------------------------------------------------------------- top-down
//
// The sprite you actually play as, drawn facing +x to match the game's convention.
// Composited once at deploy into a single texture: a paper doll that re-layers
// every frame would cost five draw calls per hero for a difference nobody can see
// at 22 pixels per world unit.

export function drawTopDown(g, look, pal, size, opts) {
  const o = opts || {};
  const c = size / 2;
  const s = size / 64;
  const A = css(pal.a);
  const B = css(pal.b);
  const corrupted = o.corruption || 0;

  g.save();
  g.translate(c, c);
  g.scale(s, s);

  // dark rim first — at horde scale the outline is what separates you from them
  g.fillStyle = '#000000';
  g.beginPath(); g.ellipse(0, 0, 21, 19, 0, 0, TAU); g.fill();

  // cape, trailing behind (-x)
  if (look.cape > 0) {
    g.fillStyle = shade(pal.b, 0.7);
    g.beginPath();
    g.moveTo(-4, -14);
    g.quadraticCurveTo(-26 - look.cape * 2, -18, -30 - look.cape * 2, 0);
    g.quadraticCurveTo(-26 - look.cape * 2, 18, -4, 14);
    g.closePath();
    g.fill();
  }

  // torso
  g.fillStyle = B;
  g.beginPath(); g.ellipse(0, 0, 19, 17, 0, 0, TAU); g.fill();

  // shoulders — the chassis silhouette element rides here
  if (o.silhouette === 'blocky shoulders') { g.fillStyle = B; g.fillRect(-6, -21, 14, 42); }
  else if (o.silhouette === 'back-mounted plates') {
    g.fillStyle = shade(pal.b, 0.7);
    g.fillRect(-16, -18, 9, 36);
  } else if (o.silhouette === 'oversized fists') {
    g.fillStyle = A;
    g.beginPath(); g.ellipse(12, -16, 9, 9, 0, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(12, 16, 9, 9, 0, 0, TAU); g.fill();
  }

  // arms
  g.strokeStyle = B;
  g.lineWidth = 8;
  g.lineCap = 'round';
  g.beginPath(); g.moveTo(2, -10); g.lineTo(16, -14); g.stroke();
  g.beginPath(); g.moveTo(2, 10); g.lineTo(16, 14); g.stroke();
  g.strokeStyle = A;
  g.lineWidth = 8;
  g.beginPath(); g.moveTo(14, -14); g.lineTo(17, -14); g.stroke();
  g.beginPath(); g.moveTo(14, 14); g.lineTo(17, 14); g.stroke();

  // emblem, visible from above
  g.fillStyle = A;
  g.beginPath();
  g.moveTo(2, -6); g.lineTo(9, 0); g.lineTo(2, 6); g.lineTo(-3, 0);
  g.closePath(); g.fill();

  // head, forward of centre so facing reads instantly
  g.fillStyle = '#000000';
  g.beginPath(); g.ellipse(9, 0, 10.5, 10.5, 0, 0, TAU); g.fill();
  g.fillStyle = corrupted >= 75 ? shade(0xc8392b, 1) : B;
  g.beginPath(); g.ellipse(9, 0, 9, 9, 0, 0, TAU); g.fill();
  g.fillStyle = corrupted >= 75 ? '#ff8a7a' : A;
  g.fillRect(13, -5, 4, 10);

  g.restore();
}

// Build the in-game texture once. Returns a canvas the renderer turns into a
// Pixi texture; called at deploy and whenever a Stigma changes the palette.
export function buildHeroCanvas(look, pal, size, opts) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  drawTopDown(c.getContext('2d'), look, pal, size, opts);
  return c;
}
