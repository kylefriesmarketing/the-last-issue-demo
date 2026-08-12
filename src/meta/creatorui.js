// The creator screen. DOM, because it is a menu and a menu is not a game loop.
//
// ⚑ §3.2's flow, in order: identity before appearance. And the REROLL button is
// the primary interface — the screen opens on a COMPLETE hero and every row is a
// refinement, not a blank to fill in.

import {
  rerollHero, blankHero, rollName, heroSentence, pointsLeft, applyHero,
  PALETTES, HEADS, TORSOS, LEGS, CAPES, ACCESSORIES,
  KITS, WEAPONS, ORIGIN_ORDER, ORIGIN_KIT, SIGNATURE, SIGNATURE_ORDER,
  ATTRIBUTES, TRAITS, ATTR, ATTR_POINTS, ATTR_MAX, TRAIT_SLOTS,
} from './creator.js';
import { drawPortrait } from '../view/paperdoll.js';

export class CreatorUI {
  constructor(onDeploy) {
    this.hero = rerollHero(blankHero(), (Math.random() * 1e9) | 0);
    this.onDeploy = onDeploy;
    this.el = document.getElementById('creator');
    this.bar = document.getElementById('cbar');
    this.cols = document.getElementById('ccols');
    this.doll = document.getElementById('cdoll');
    this.nameEl = document.getElementById('cname');
    this.sentence = document.getElementById('csentence');

    document.getElementById('reroll').addEventListener('click', () => this.reroll());
    document.getElementById('deploy').addEventListener('click', () => this.deploy());
    document.getElementById('cnameroll').addEventListener('click', () => {
      this.hero.name = rollName(this.hero, (Math.random() * 1e9) | 0);
      this.render();
    });
    document.getElementById('clocklook').addEventListener('click', (e) => {
      this.hero.locks.look = !this.hero.locks.look;
      e.target.classList.toggle('on', this.hero.locks.look);
    });
    this.nameEl.addEventListener('input', () => { this.hero.name = this.nameEl.value; });

    this.keys = (e) => {
      if (!this.el.classList.contains('on')) return;
      if (e.target === this.nameEl) { if (e.code === 'Enter') this.deploy(); return; }
      if (e.code === 'KeyR') { e.preventDefault(); this.reroll(); }
      if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); this.deploy(); }
    };
    addEventListener('keydown', this.keys);
  }

  show() {
    this.el.classList.add('on');
    this.bar.style.display = 'flex';
    this.render();
  }

  hide() {
    this.el.classList.remove('on');
    this.bar.style.display = 'none';
  }

  reroll() {
    rerollHero(this.hero, (Math.random() * 1e9) | 0);
    this.render();
  }

  deploy() {
    if (!this.hero.name.trim()) this.hero.name = rollName(this.hero, (Math.random() * 1e9) | 0);
    this.hide();
    this.onDeploy(this.hero);
  }

  // ---- rendering -------------------------------------------------------

  render() {
    const h = this.hero;
    this.sentence.textContent = heroSentence(h);
    if (this.nameEl.value !== h.name) this.nameEl.value = h.name;
    this.renderDoll();
    this.cols.textContent = '';
    this.cols.appendChild(this.rowChassis());
    this.cols.appendChild(this.rowWeapon());
    this.cols.appendChild(this.rowOrigin());
    this.cols.appendChild(this.rowSignature());
    this.cols.appendChild(this.rowAttrs());
    this.cols.appendChild(this.rowTraits());
    this.cols.appendChild(this.rowLook());
    document.getElementById('clocklook').classList.toggle('on', h.locks.look);
  }

  renderDoll() {
    const g = this.doll.getContext('2d');
    g.clearRect(0, 0, this.doll.width, this.doll.height);
    const pal = PALETTES[this.hero.look.palette];
    // a faint disc so the figure sits on something
    g.fillStyle = 'rgba(0,0,0,0.30)';
    g.beginPath();
    g.ellipse(this.doll.width / 2, this.doll.height * 0.86, 130, 22, 0, 0, Math.PI * 2);
    g.fill();
    drawPortrait(g, this.hero.look, pal, this.doll.width, this.doll.height);
  }

  row(title, lockKey) {
    const d = document.createElement('div');
    d.className = 'crow';
    const h3 = document.createElement('h3');
    h3.textContent = title;
    if (lockKey) {
      const b = document.createElement('button');
      b.className = 'lock' + (this.hero.locks[lockKey] ? ' on' : '');
      b.textContent = this.hero.locks[lockKey] ? 'LOCKED' : 'LOCK';
      b.addEventListener('click', () => {
        this.hero.locks[lockKey] = !this.hero.locks[lockKey];
        this.render();
      });
      h3.appendChild(b);
    }
    d.appendChild(h3);
    return d;
  }

  opts(parent, items, isSel, onPick) {
    const wrap = document.createElement('div');
    wrap.className = 'opts';
    items.forEach((label, i) => {
      const b = document.createElement('button');
      b.className = 'opt' + (isSel(i) ? ' sel' : '');
      b.textContent = label;
      b.addEventListener('click', () => { onPick(i); this.render(); });
      wrap.appendChild(b);
    });
    parent.appendChild(wrap);
    return wrap;
  }

  desc(parent, html) {
    const d = document.createElement('div');
    d.className = 'desc';
    d.innerHTML = html;
    parent.appendChild(d);
  }

  rowChassis() {
    const d = this.row('CHASSIS — HOW YOU MOVE', 'chassis');
    this.opts(d, KITS.map((k) => k.name), (i) => i === this.hero.chassis,
      (i) => { this.hero.chassis = i; });
    const k = KITS[this.hero.chassis];
    this.desc(d, `${k.blurb}<br><b>${k.horde}</b> &nbsp;·&nbsp; ${k.hp} HP &nbsp;·&nbsp; ` +
      `${k.ability.name}${k.grab ? ' &nbsp;·&nbsp; can grab and throw' : ' &nbsp;·&nbsp; <i>cannot grab</i>'}`);
    return d;
  }

  rowWeapon() {
    const d = this.row('WEAPON — WHAT THE LEFT BUTTON DOES', 'weapon');
    this.opts(d, WEAPONS.map((w) => w.name), (i) => i === this.hero.weapon,
      (i) => { this.hero.weapon = i; });
    const w = WEAPONS[this.hero.weapon];
    this.desc(d, `<b>${w.family}</b> &nbsp;·&nbsp; ${w.blurb}<br>` +
      `<span style="opacity:.72"><i>${w.answer}</i></span>`);
    return d;
  }

  rowOrigin() {
    const d = this.row('ORIGIN — WHERE THE POWER CAME FROM', 'origin');
    this.opts(d, ORIGIN_ORDER.map((o) => ORIGIN_KIT[o].label), (i) => i === this.hero.origin,
      (i) => { this.hero.origin = i; });
    const o = ORIGIN_KIT[ORIGIN_ORDER[this.hero.origin]];
    this.desc(d, `<i>${o.blurb}</i><br><b>${originWrinkle(o)}</b>` +
      `<br><span style="opacity:.6">If you fall, you come back as ${o.fallen}.</span>`);
    return d;
  }

  rowSignature() {
    const d = this.row('SIGNATURE — THE ONE BIG BUTTON', 'signature');
    this.opts(d, SIGNATURE_ORDER.map((s) => SIGNATURE[s].name), (i) => i === this.hero.signature,
      (i) => { this.hero.signature = i; });
    const s = SIGNATURE[SIGNATURE_ORDER[this.hero.signature]];
    this.desc(d, `<b>${s.shape}</b> &nbsp;·&nbsp; ${s.cd}s cooldown`);
    return d;
  }

  rowAttrs() {
    const left = pointsLeft(this.hero);
    const d = this.row('ATTRIBUTES', 'attrs');
    const pts = document.createElement('span');
    pts.id = 'cpoints';
    pts.textContent = `${left} / ${ATTR_POINTS} POINTS LEFT`;
    d.querySelector('h3').insertBefore(pts, d.querySelector('.lock'));

    for (let a = 0; a < ATTR.COUNT; a++) {
      const row = document.createElement('div');
      row.className = 'attr';
      const nm = document.createElement('div');
      nm.className = 'an';
      nm.textContent = ATTRIBUTES[a].key;
      row.appendChild(nm);

      const pips = document.createElement('div');
      pips.className = 'pips';
      for (let r = 0; r < ATTR_MAX; r++) {
        const pip = document.createElement('div');
        pip.className = 'pip' + (this.hero.attrs[a] > r ? ' on' : '');
        pip.addEventListener('click', () => {
          const want = r + 1;
          // clicking the rank you already have removes it — no separate minus button
          const next = this.hero.attrs[a] === want ? want - 1 : want;
          const delta = next - this.hero.attrs[a];
          if (delta > 0 && delta > pointsLeft(this.hero)) return;
          this.hero.attrs[a] = next;
          this.render();
        });
        pips.appendChild(pip);
      }
      row.appendChild(pips);

      const t = document.createElement('div');
      t.className = 'at';
      t.textContent = ATTRIBUTES[a].text;
      row.appendChild(t);
      d.appendChild(row);
    }
    this.desc(d, '<span style="opacity:.6">Every rank changes something you can see on ' +
      'screen — not a hidden percentage. Click a filled pip to take the point back.</span>');
    return d;
  }

  rowTraits() {
    const d = this.row(`TRAITS — PICK ${TRAIT_SLOTS}`, 'traits');
    const wrap = document.createElement('div');
    wrap.className = 'opts';
    TRAITS.forEach((tr, i) => {
      const sel = this.hero.traits.indexOf(i) >= 0;
      const b = document.createElement('div');
      b.className = 'trait' + (sel ? ' sel' : '');
      b.innerHTML = `<div class="tn">${tr.name}</div><div class="tt">${tr.text}</div>`;
      b.addEventListener('click', () => {
        const at = this.hero.traits.indexOf(i);
        if (at >= 0) this.hero.traits[at] = -1;
        else {
          const free = this.hero.traits.indexOf(-1);
          // full: replace the first slot, so a click always does something
          this.hero.traits[free >= 0 ? free : 0] = i;
        }
        this.render();
      });
      wrap.appendChild(b);
    });
    d.appendChild(wrap);
    return d;
  }

  rowLook() {
    const d = this.row('COSTUME', 'look');
    const L = this.hero.look;
    const cyc = (key, n) => {
      const b = document.createElement('button');
      b.className = 'opt';
      b.textContent = `${key.toUpperCase()} ${L[key] + 1}/${n}`;
      b.addEventListener('click', () => { L[key] = (L[key] + 1) % n; this.render(); });
      return b;
    };
    const wrap = document.createElement('div');
    wrap.className = 'opts';
    wrap.appendChild(cyc('head', HEADS));
    wrap.appendChild(cyc('torso', TORSOS));
    wrap.appendChild(cyc('legs', LEGS));
    wrap.appendChild(cyc('cape', CAPES));
    wrap.appendChild(cyc('acc', ACCESSORIES));
    d.appendChild(wrap);

    const pw = document.createElement('div');
    pw.className = 'opts';
    pw.style.marginTop = '8px';
    PALETTES.forEach((pal, i) => {
      const b = document.createElement('button');
      b.className = 'opt' + (i === L.palette ? ' sel' : '');
      b.style.background = `linear-gradient(90deg, #${pal.a.toString(16).padStart(6, '0')} 50%, #${pal.b.toString(16).padStart(6, '0')} 50%)`;
      b.style.width = '46px';
      b.style.height = '26px';
      b.title = pal.name;
      b.textContent = '';
      b.addEventListener('click', () => { L.palette = i; this.render(); });
      pw.appendChild(b);
    });
    d.appendChild(pw);
    this.desc(d, '<span style="opacity:.6">Your two colours also tint the signature. ' +
      'At four hundred enemies that is the only part of a costume anyone can see.</span>');
    return d;
  }
}

function originWrinkle(o) {
  if (o.perOffer) return `${o.perOffer} cards an offer, and corruption hits ${Math.round((o.corruptionMul - 1) * 100)}% harder.`;
  if (o.guaranteedClean) return 'One guaranteed CLEAN card in every offer.';
  if (o.tierBonus) return 'Every mutation arrives one tier higher than it should.';
  if (o.mutates === false) return 'You do not mutate at all. +20% to everything instead.';
  if (o.corruptionPerMin) return `+${o.corruptionPerMin} corruption a minute, forever. You start with a free HOLLOWED card.`;
  if (o.startCorruption) return `Start at ${o.startCorruption} corruption, immune to the first two Stigmas, and hollows lose interest in you below 15% health.`;
  return '';
}

export { applyHero };
