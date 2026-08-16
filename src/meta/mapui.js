// The map screen and the Roost — the two places the run is a DECISION rather
// than a fight.
//
// ⚑ CUT 1 (§1.3): "open city" means a strategic map screen, not a walkable open
// world. FTL's sector map, Into the Breach's island grid, XCOM's geoscape. So
// this is SVG and DOM: it costs nothing in the frame budget, it can be read at a
// glance, and it can carry more text than a 3D city ever would.
//
// ⚑ §7.2 is the whole reason the screen exists, and it is a design constraint on
// the UI, not just the model: the spread must be LEGIBLE BEFORE IT HAPPENS.
// Darkest Dungeon fails because nothing gets worse if you wait; XCOM's Avatar bar
// works because it is a bar you can see and shrink. So every node shows what it
// will become, the edges that are broadcasting are drawn hot, and the clock says
// out loud what changed last turn.

import {
  DISTRICTS, MISSIONS, cityInit, decayOf, advanceClock, districtLost,
  districtsHeld, longNight, spireOpen, tickSlowOf, summary, CITY,
} from './city.js';

const SAVE_KEY = 'tli.city.v1';

// ⚑ §7.3: losing a district is a PURCHASE, not a fail state. The Roost is where
// you spend what you took off the city — and every option here has a price paid
// in something else you wanted.
export const ROOST = [
  { key: 'patch', name: 'PATCH UP', cost: 30,
    text: 'Field dressing and a hard sit-down. Restore half your missing health.' },
  { key: 'scrub', name: 'SCRUB DOWN', cost: 45,
    text: 'Cold water and a wire brush. Sheds 12 corruption. It hurts more than it sounds.' },
  { key: 'listen', name: 'LISTEN IN', cost: 20,
    text: "Vane's frequency, if she is still on it. Slows the spread one full step this turn." },
  { key: 'sharpen', name: 'SHARPEN', cost: 55,
    text: 'Work the salvage into your kit. +1 to the next card offer you take.' },
];

export class MapUI {
  // onDeploy(districtIndex, missionKey, mapKey) starts the mission.
  constructor(onDeploy) {
    this.el = document.getElementById('map');
    this.svg = document.getElementById('mapsvg');
    this.side = document.getElementById('mapside');
    this.clockEl = document.getElementById('mapclock');
    this.lightsEl = document.getElementById('maplights');
    this.logEl = document.getElementById('maplog');
    this.roostEl = document.getElementById('roost');
    this.rgrid = document.getElementById('rgrid');
    this.rbar = document.getElementById('roostbar');
    this.onDeploy = onDeploy;
    this.sel = -1;
    this.s = null;
    this.hooks = null;          // { hp, maxHp, corruption, salvage } accessors
    this.roostUsed = {};

    document.getElementById('mapgo')?.addEventListener('click', () => this.deploy());
    document.getElementById('maproost').addEventListener('click', () => this.showRoost());
    document.getElementById('roostout').addEventListener('click', () => {
      this.roostEl.classList.remove('on');
    });
  }

  // hooks let the Roost read and write the RUN's state without this file
  // importing the sim — the map screen must stay a pure meta layer.
  setHooks(hooks) { this.hooks = hooks; }

  newCity(seed) {
    this.s = cityInit(seed);
    this.roostUsed = {};
    this.sel = this.s.at;
    this.save();
  }

  load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      const o = JSON.parse(raw);
      if (!o || !Array.isArray(o.infection) || o.infection.length !== DISTRICTS.length) return false;
      this.s = o;
      this.sel = o.at;
      return true;
    } catch { return false; }
  }

  save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.s)); } catch { /* private mode */ }
  }

  show(events) {
    if (!this.s) this.newCity((Math.random() * 1e9) | 0);
    if (events && events.length) {
      this.logEl.innerHTML = events
        .map((e) => (e.indexOf('LOST') >= 0 ? `<span class="bad">${e}</span>` : e))
        .join('<br>');
    } else if (events) {
      this.logEl.textContent = 'The night holds. For now.';
    }
    this.render();
    this.el.classList.add('on');
  }

  hide() {
    this.el.classList.remove('on');
    this.roostEl.classList.remove('on');
  }

  // ---- the board ---------------------------------------------------------

  render() {
    const s = this.s;
    const held = districtsHeld(s);
    const slow = Math.round(tickSlowOf(s) * 100);

    this.clockEl.textContent =
      `NIGHT ${s.turn}  ·  ${held}/${DISTRICTS.length} DISTRICTS HOLDING  ·  ` +
      `${s.civiliansSaved} CIVILIANS OUT  ·  SPREAD ${slow ? `−${slow}%` : 'UNCHECKED'}` +
      (spireOpen(s) ? '  ·  THE SPIRE IS OPEN' : '');

    // ⚑ §7.3: at zero Lights the run does not end, it becomes the Long Night.
    this.lightsEl.textContent = longNight(s)
      ? 'THE LONG NIGHT'
      : '●'.repeat(Math.max(0, s.lights)) + '○'.repeat(Math.max(0, CITY.LIGHTS_START - s.lights));

    let svg = '';
    // edges first, so nodes sit on top. A hot edge is one where infection is
    // actually travelling — that is the "legible before it happens" rule.
    for (let i = 0; i < DISTRICTS.length; i++) {
      for (const j of DISTRICTS[i].adj) {
        if (j < i) continue;
        const broadcasting = (s.infection[i] >= 3 && s.relaysDown.indexOf(i) < 0) ||
                             (s.infection[j] >= 3 && s.relaysDown.indexOf(j) < 0);
        svg += `<line class="medge${broadcasting ? ' hot' : ''}" ` +
          `x1="${DISTRICTS[i].x * 100}" y1="${DISTRICTS[i].y * 100}" ` +
          `x2="${DISTRICTS[j].x * 100}" y2="${DISTRICTS[j].y * 100}"/>`;
      }
    }
    for (let i = 0; i < DISTRICTS.length; i++) {
      const d = DISTRICTS[i];
      const lost = districtLost(s, i);
      const cx = d.x * 100, cy = d.y * 100;
      const cls = `mnode${lost ? ' lost' : ''}${i === s.at ? ' here' : ''}`;
      const fill = NODE_FILL[Math.min(NODE_FILL.length - 1, s.infection[i])];
      const purged = s.relaysDown.indexOf(i) >= 0;
      // ⚠️ Every number here is in USER UNITS (the viewBox is 100 wide), not
      // pixels. Strokes of 1 and 2.5 were tuned by eye against a LETTERBOXED
      // element and came out 5-14px thick once the box was squared up. The label
      // uses the SHORT name — "MERIDIAN GENERAL" spanned a third of the board.
      svg += `<g class="${cls}" data-i="${i}">` +
        `<circle class="hit" cx="${cx}" cy="${cy}" r="4.6" fill="${fill}" stroke="#5b6478" stroke-width="0.6"/>` +
        (purged ? `<circle cx="${cx}" cy="${cy}" r="1.8" fill="#8fd6a0"/>` : '') +
        (i === s.at ? `<circle cx="${cx}" cy="${cy}" r="6.6" fill="none" stroke="#ffcf5c" stroke-width="0.5" opacity="0.75"/>` : '') +
        `<text x="${cx}" y="${cy + 8.2}" text-anchor="middle">${d.short || d.name}</text>` +
        '</g>';
    }
    this.svg.innerHTML = svg;
    for (const g of this.svg.querySelectorAll('.mnode')) {
      g.addEventListener('click', () => {
        const i = +g.dataset.i;
        if (districtLost(this.s, i)) return;
        this.sel = i;
        this.renderSide();
      });
    }
    this.renderSide();
  }

  renderSide() {
    const s = this.s;
    const i = this.sel >= 0 ? this.sel : s.at;
    const d = DISTRICTS[i];
    const decay = decayOf(s.infection[i]);
    const m = MISSIONS[s.mission[i]];
    const lost = districtLost(s, i);
    const purged = s.relaysDown.indexOf(i) >= 0;

    this.side.innerHTML =
      `<h3>${d.name}</h3>` +
      `<div class="sub">${d.sub}</div>` +
      `<div class="state" style="color:${STATE_COLOUR[decay.label]}">${decay.label}` +
      `${purged ? '  ·  RELAY DOWN' : ''}</div>` +
      `<div class="line">${decay.line}</div>` +
      (lost ? '' :
        '<div class="mission">' +
        `<div class="mname">${m.name}</div>` +
        `<div class="mobj">${m.objective}</div>` +
        `<div class="mpress">${m.pressure}</div>` +
        '</div>' +
        `<button id="mapgo">${i === s.at ? 'HOLD THIS BLOCK' : 'MOVE OUT'}</button>`);

    const go = document.getElementById('mapgo');
    if (go) go.addEventListener('click', () => this.deploy());
  }

  deploy() {
    const i = this.sel;
    if (i < 0 || districtLost(this.s, i)) return;
    this.s.at = i;
    this.s.visited[i] = true;
    this.save();
    this.hide();
    this.onDeploy(i, MISSIONS[this.s.mission[i]].key, DISTRICTS[i].map);
  }

  // Called when a mission resolves. Returns the clock's events so show() can
  // print them — the spread has to be said out loud or it is not legible.
  resolve(playedIndex, won, civiliansSaved, purgedRelay) {
    const s = this.s;
    s.civiliansSaved += civiliansSaved || 0;
    if (won && purgedRelay && s.relaysDown.indexOf(playedIndex) < 0) {
      s.relaysDown.push(playedIndex);
    }
    if (won) s.infection[playedIndex] = Math.max(0, s.infection[playedIndex] - 1);
    else s.infection[playedIndex] = Math.min(CITY.INFECTION_MAX, s.infection[playedIndex] + 1);
    const events = advanceClock(s, playedIndex);
    // a new night: the Roost's once-per-night options come back
    this.roostUsed = {};
    if (won && purgedRelay) {
      events.unshift(`${DISTRICTS[playedIndex].name}: the relay is down. It will not spread again.`);
    }
    this.save();
    return events;
  }

  summary() { return summary(this.s); }

  // ---- the Roost ---------------------------------------------------------

  showRoost() {
    const h = this.hooks;
    const salvage = h ? h.salvage() : 0;
    this.rbar.textContent =
      `SALVAGE ${salvage}  ·  HEALTH ${h ? `${h.hp()}/${h.maxHp()}` : '—'}  ·  ` +
      `CORRUPTION ${h ? Math.round(h.corruption()) : 0}`;

    this.rgrid.textContent = '';
    for (const opt of ROOST) {
      const spent = !!this.roostUsed[opt.key] || salvage < opt.cost;
      const el = document.createElement('div');
      el.className = `rcard${spent ? ' spent' : ''}`;
      el.innerHTML =
        `<div class="rname">${opt.name}</div>` +
        `<div class="rcost">${this.roostUsed[opt.key] ? 'ALREADY DONE TONIGHT' : `${opt.cost} SALVAGE`}</div>` +
        `<div class="rtext">${opt.text}</div>`;
      if (!spent) el.addEventListener('click', () => this.takeRoost(opt));
      this.rgrid.appendChild(el);
    }
    this.roostEl.classList.add('on');
  }

  takeRoost(opt) {
    const h = this.hooks;
    if (!h || h.salvage() < opt.cost) return;
    h.spend(opt.cost);
    this.roostUsed[opt.key] = true;

    if (opt.key === 'patch') h.heal(Math.round((h.maxHp() - h.hp()) * 0.5));
    else if (opt.key === 'scrub') h.cleanse(12);
    else if (opt.key === 'listen') this.s.civiliansSaved += 10;   // one clock step, per §7.2 rule 4
    else if (opt.key === 'sharpen') h.sharpen();

    this.save();
    this.showRoost();
    this.render();
  }
}

// Infection 0-5. Deliberately a ramp from the game's warm key light into the
// Hollowing's cold violet — the map should read as the light going out.
const NODE_FILL = ['#e0c98a', '#c8ab72', '#a8845f', '#7d5d5e', '#5a4266', '#2e2440'];

const STATE_COLOUR = {
  HOLDING: '#8fd6a0',
  FRAYING: '#ffcf5c',
  HOLLOWING: '#ff9a6a',
  LOST: '#ff5545',
};
