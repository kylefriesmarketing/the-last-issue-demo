// The end-of-run comic cover.
//
// ⚑ §8.6: auto-generated, zero clicks, 1080×1920. Precedent is Wildermyth's comic
// panels and Balatro's end screen, which gets relentlessly screenshotted WITHOUT a
// share button. What actually gets shared is a FACE AND A NAME, not a stat table —
// so: one hero, one name, one superlative, and something ironic. The failure is
// more shareable than the win.
//
// The Wrapped principle is that the shared object is about the sharer, so the
// brand rides along and the user pays the distribution cost.

import { RESULT } from '../sim/run.js';
import { GRADE_NAME, SLOT_NAME } from '../sim/cards.js';
import { ART } from '../view/art.js';

export const COVER_W = 1080;
export const COVER_H = 1920;

const PALETTE = {
  paper: '#efe4cd',
  ink: '#14121a',
  blood: '#c8392b',
  gold: '#f0b429',
  cold: '#4a6fa5',
};

// One superlative, picked by which number is most extreme. Never a table.
function superlative(r, build) {
  if (r.result === RESULT.TURNED) {
    return `TURNED AT MINUTE ${Math.max(1, Math.round(r.durationSec / 60))}`;
  }
  if (r.bowled >= 12) return `${r.bowled} FELLED BY THROWN BODIES`;
  if (r.thrown >= 8) return `THREW ${r.thrown} PEOPLE`;
  if (r.corruption >= 75) return `${r.corruption}% HOLLOW AND STILL STANDING`;
  if (r.damageTaken === 0) return 'NOT A SCRATCH';
  if (r.kills >= 400) return `${r.kills} HOLLOWS PUT DOWN`;
  const fusion = build.find((b) => b.fusion);
  if (fusion) return `${fusion.name} — AND IT WORKED`;
  if (r.hp <= 10 && r.result === RESULT.DAWN) return `SURVIVED ON ${r.hp} HEALTH`;
  return `${r.kills} HOLLOWS PUT DOWN`;
}

function headline(r) {
  if (r.result === RESULT.DAWN) return 'DAWN OVER CAPE FALL';
  if (r.result === RESULT.TURNED) return 'THE LAST ISSUE';
  return 'FOUND AT FOUNDRY ROW';
}

function tagline(r) {
  if (r.result === RESULT.DAWN) return 'The relays are dark. For tonight.';
  if (r.result === RESULT.TURNED) return 'He was right about you.';
  return 'The city did not notice.';
}

function wrap(g, text, x, y, maxW, lh) {
  const words = text.split(' ');
  let line = '';
  let yy = y;
  for (let i = 0; i < words.length; i++) {
    const t = line ? `${line} ${words[i]}` : words[i];
    if (g.measureText(t).width > maxW && line) {
      g.fillText(line, x, yy);
      yy += lh;
      line = words[i];
    } else line = t;
  }
  if (line) g.fillText(line, x, yy);
  return yy + lh;
}

// Returns a canvas. main.js decides whether to show it or download it.
export function drawCover(report, build, heroName, issueNumber) {
  const c = document.createElement('canvas');
  c.width = COVER_W;
  c.height = COVER_H;
  const g = c.getContext('2d');
  const turned = report.result === RESULT.TURNED;

  // --- paper ---
  g.fillStyle = PALETTE.paper;
  g.fillRect(0, 0, COVER_W, COVER_H);

  // ⚑ The painted plate. It was generated with a deliberately EMPTY middle —
  // detail pushed to the edges and the bottom third — because the hero, the name
  // and the superlative all land in that void and they are drawn from the
  // player's own run. Art that competes with them would make the cover worse.
  // ⚑ Two plates now, picked by the run's own SEED — so a given run always
  // produces the same cover (you can re-share it and get the same image) while
  // the shelf of them stops being the same street every time.
  const plate = ART.covers.length
    ? ART.covers[Math.abs(report.seed | 0) % ART.covers.length]
    : null;
  if (plate) {
    g.globalAlpha = 0.92;
    g.drawImage(plate, 0, 0, COVER_W, COVER_H);
    g.globalAlpha = 1;
    // sink the plate so the ink on top still reads as ink
    g.fillStyle = turned ? 'rgba(26,12,14,0.42)' : 'rgba(12,14,22,0.34)';
    g.fillRect(0, 0, COVER_W, COVER_H);
  }
  // aged newsprint speckle — cheap, and it stops the flat fill reading as a bug
  g.fillStyle = 'rgba(20,18,26,0.05)';
  for (let i = 0; i < 2600; i++) {
    g.fillRect((Math.random() * COVER_W) | 0, (Math.random() * COVER_H) | 0, 2, 2);
  }
  // ⚑ the halftone press grain goes on LAST, in printCover below — a print
  // artefact sits on top of the ink, not under it.

  const accent = turned ? PALETTE.blood : PALETTE.gold;

  // --- masthead ---
  g.fillStyle = PALETTE.ink;
  g.fillRect(0, 0, COVER_W, 250);
  g.fillStyle = accent;
  g.fillRect(0, 250, COVER_W, 14);

  g.fillStyle = PALETTE.paper;
  g.font = '900 118px Impact, "Arial Black", sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText('THE LAST', 54, 130);
  g.fillStyle = accent;
  g.fillText('ISSUE', 54, 232);

  // price corner — the detail that makes it read as a comic rather than a card
  g.strokeStyle = PALETTE.paper;
  g.lineWidth = 5;
  g.strokeRect(COVER_W - 224, 40, 170, 170);
  g.fillStyle = PALETTE.paper;
  g.textAlign = 'center';
  g.font = '900 34px Impact, "Arial Black", sans-serif';
  g.fillText(`No.${issueNumber}`, COVER_W - 139, 96);
  g.font = '900 52px Impact, "Arial Black", sans-serif';
  g.fillText('$0.99', COVER_W - 139, 156);
  g.font = '600 22px Georgia, serif';
  g.fillText('CAPE FALL', COVER_W - 139, 192);

  // --- the hero ---
  //
  // ⚠️ First pass drew the in-game blob at four times the size and it read as a
  // snowman. What sells a comic cover is the SILHOUETTE — broad shoulders, narrow
  // waist, a cape, and one fist up. Placeholder art still has to be the right
  // SHAPE, because §8.6's whole argument is that what gets shared is a face and a
  // name. M3's paper-doll replaces the rendering; it should not have to replace
  // the pose.
  const cx = COVER_W / 2;
  const cy = 830;
  g.save();
  g.translate(cx, cy);

  // a burst behind them, kept clear of the name below
  g.fillStyle = turned ? 'rgba(200,57,43,0.15)' : 'rgba(240,180,41,0.20)';
  g.beginPath();
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 - Math.PI / 2;
    const r = (i % 2 === 0 ? 430 : 320) * (1 - 0.22 * Math.max(0, Math.sin(a)));
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.closePath();
  g.fill();

  const bodyCol = turned ? '#5d5266' : '#241f2c';
  const capeCol = turned ? '#3b3040' : '#171320';

  // cape, thrown wide — the single cheapest heroic cue there is
  g.fillStyle = capeCol;
  g.beginPath();
  g.moveTo(-70, -150);
  g.quadraticCurveTo(-330, -40, -246, 320);
  g.quadraticCurveTo(-120, 210, 0, 250);
  g.quadraticCurveTo(120, 210, 246, 320);
  g.quadraticCurveTo(330, -40, 70, -150);
  g.closePath();
  g.fill();

  g.fillStyle = bodyCol;
  // legs, planted apart
  g.lineCap = 'round';
  g.strokeStyle = bodyCol;
  g.lineWidth = 68;
  g.beginPath(); g.moveTo(-46, 120); g.lineTo(-104, 300); g.stroke();
  g.beginPath(); g.moveTo(46, 120); g.lineTo(104, 300); g.stroke();

  // torso: broad at the shoulders, tapered to the waist
  g.beginPath();
  g.moveTo(-132, -110);
  g.quadraticCurveTo(-150, 10, -66, 132);
  g.lineTo(66, 132);
  g.quadraticCurveTo(150, 10, 132, -110);
  g.quadraticCurveTo(0, -158, -132, -110);
  g.closePath();
  g.fill();

  // arms: one fist up, one out. Turned heroes drop them both.
  g.lineWidth = 54;
  if (turned) {
    g.beginPath(); g.moveTo(-120, -80); g.lineTo(-224, 150); g.stroke();
    g.beginPath(); g.moveTo(120, -80); g.lineTo(232, 176); g.stroke();
  } else {
    g.beginPath(); g.moveTo(-120, -80); g.lineTo(-206, -286); g.stroke();
    g.beginPath(); g.moveTo(120, -80); g.lineTo(238, 40); g.stroke();
    g.beginPath(); g.ellipse(-212, -300, 44, 44, 0, 0, Math.PI * 2); g.fill();  // the fist
  }

  // head + mask. The lights go out when you turn.
  g.beginPath(); g.ellipse(0, -212, 86, 92, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = turned ? '#c8392b' : accent;
  g.beginPath(); g.ellipse(-34, -222, 24, 13, -0.22, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(34, -222, 24, 13, 0.22, 0, Math.PI * 2); g.fill();

  // a chest emblem, because every one of these has one
  g.fillStyle = turned ? 'rgba(200,57,43,0.55)' : accent;
  g.beginPath();
  g.moveTo(0, -78); g.lineTo(42, -20); g.lineTo(0, 46); g.lineTo(-42, -20);
  g.closePath();
  g.fill();

  // corruption veins, drawn only as far as the meter actually got
  if (report.corruption > 20) {
    g.strokeStyle = `rgba(200,57,43,${Math.min(0.8, report.corruption / 120)})`;
    g.lineWidth = 6;
    const veins = Math.round(report.corruption / 12);
    for (let i = 0; i < veins; i++) {
      const a = (i / veins) * Math.PI * 2;
      g.beginPath();
      g.moveTo(Math.cos(a) * 30, -212 + Math.sin(a) * 30);
      g.quadraticCurveTo(Math.cos(a) * 90, -120, Math.cos(a) * 110, 60 + Math.sin(a) * 60);
      g.stroke();
    }
  }
  g.restore();

  // --- the name ---
  g.textAlign = 'center';
  g.fillStyle = PALETTE.ink;
  g.font = '900 96px Impact, "Arial Black", sans-serif';
  g.save();
  g.translate(cx, 1330);
  g.rotate(-0.022);
  g.lineWidth = 16;
  g.lineJoin = 'round';
  g.strokeStyle = PALETTE.paper;
  g.strokeText(heroName.toUpperCase(), 0, 0);
  g.fillText(heroName.toUpperCase(), 0, 0);
  g.restore();

  // --- headline + superlative ---
  g.fillStyle = accent;
  g.fillRect(70, 1380, COVER_W - 140, 8);
  g.fillStyle = PALETTE.ink;
  g.font = '900 60px Impact, "Arial Black", sans-serif';
  g.fillText(headline(report), cx, 1462);
  g.font = 'italic 600 36px Georgia, serif';
  g.fillStyle = '#4a4450';
  wrap(g, superlative(report, build), cx, 1524, COVER_W - 180, 46);

  // --- the build, as a strip of slot boxes ---
  const bx = 70;
  const by = 1600;
  const bw = (COVER_W - 140) / 5;
  for (let s = 0; s < 5; s++) {
    const held = build.find((b) => b.slot === s);
    g.strokeStyle = 'rgba(20,18,26,0.35)';
    g.lineWidth = 3;
    g.strokeRect(bx + s * bw + 6, by, bw - 12, 150);
    g.textAlign = 'center';
    g.font = '700 17px ui-monospace, monospace';
    g.fillStyle = '#7b7484';
    g.fillText(SLOT_NAME[s], bx + s * bw + bw / 2, by + 28);
    if (!held) continue;
    g.fillStyle = held.grade === 2 ? PALETTE.blood : held.grade === 1 ? '#3f7d4f' : PALETTE.ink;
    g.font = '900 19px Impact, "Arial Black", sans-serif';
    wrap(g, held.name, bx + s * bw + bw / 2, by + 66, bw - 26, 24);
    g.font = '700 15px ui-monospace, monospace';
    g.fillStyle = '#7b7484';
    g.fillText(`${GRADE_NAME[held.grade]} ${'I'.repeat(held.rank)}`, bx + s * bw + bw / 2, by + 132);
  }

  // --- footer: the tagline and the hook ---
  g.fillStyle = PALETTE.ink;
  g.fillRect(0, COVER_H - 132, COVER_W, 132);
  g.fillStyle = PALETTE.paper;
  g.font = 'italic 600 32px Georgia, serif';
  g.textAlign = 'left';
  g.fillText(tagline(report), 54, COVER_H - 78);
  g.fillStyle = accent;
  g.font = '900 26px Impact, "Arial Black", sans-serif';
  // ⚑ §8.6's hook. It only appears when there IS a next issue to hook — an OPEN
  // file. Promising a return that cannot happen is how a cover stops being trusted.
  // ⚠️ Only a TURNED hero is filed OPEN (§8.3), so only a TURNED hero can be
  // promised a return. A cover that promises one after an ordinary death is
  // writing a cheque the Registry will not honour, and the hook stops meaning
  // anything the second time a player notices.
  const hook = report.result === RESULT.TURNED
    ? `NEXT ISSUE: ${fallenName(heroName)} RETURNS`
    : report.result === RESULT.DAWN
      ? 'NEXT ISSUE: CAPE FALL HOLDS'
      : 'NEXT ISSUE: SOMEBODY ELSE';
  g.fillText(hook, 54, COVER_H - 34);

  g.textAlign = 'right';
  g.fillStyle = '#8d8698';
  g.font = '600 20px ui-monospace, monospace';
  g.fillText(`SEED ${report.seed}`, COVER_W - 54, COVER_H - 34);

  // ⚑ THE PRESS GRAIN GOES ON LAST. It is a printing artefact — halftone rosette,
  // paper fibre, uneven ink density — so it belongs ON TOP of the ink, over the
  // masthead and the name and everything else. Multiplied, and quietly: the job
  // is to stop the flat canvas fills reading as vector art, not to be noticed.
  if (ART.grain) {
    g.globalCompositeOperation = 'multiply';
    g.globalAlpha = 0.30;
    // drawn twice at different scales so the 1024px source does not show its own
    // repeat rhythm when stretched over a 1080x1920 page
    g.drawImage(ART.grain, 0, 0, COVER_W, COVER_H * 0.55);
    g.drawImage(ART.grain, 0, COVER_H * 0.45, COVER_W, COVER_H * 0.55);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  return c;
}

// ⚑ §8.3: "keep one recognisable morpheme, always." The name derives from the
// hero's, and is never re-rolled — recognition is the entire emotional payload.
export function fallenName(heroName) {
  const words = heroName.replace(/^The\s+/i, '').split(/\s+/);
  const core = (words[0] || heroName).toUpperCase();
  return `${core}-NULL`;
}
