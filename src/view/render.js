// The renderer. Reads the sim's typed arrays, lerps prev→curr, writes nothing back.
//
// Layer order and why each layer exists:
//   ground   one Sprite over a RenderTexture. The arena is painted into it once;
//            corpses and scorch are STAMPED into it forever after, so permanence
//            costs one texture write at the moment of death and nothing per frame.
//   hollows  ParticleContainer. ⚑ 1M particles at 60fps measured; ~5× cheaper per
//            sprite than a Sprite. Dynamic: position, rotation, colour, uvs —
//            colour because enemy STATE is the readable channel at horde scale,
//            uvs because a four-frame walk cycle costs one attribute upload.
//   actors   the player, in a normal Container. Always on top of the crowd.
//            Hard rule: the player is never occluded.
//   fx/words juice's pooled sprites, same atlas ⇒ same batch.
//   flash    one full-screen quad.
//
// Draw calls land around six. The tripwire is 25.

import {
  Application, Container, Sprite, ParticleContainer, Particle,
  RenderTexture, Texture, Graphics, Rectangle,
} from '../../lib/pixi.min.mjs';
import { WORLD, SIM, TYPE, ST, TIER, TOKENS, BRICK, ARCH, COOP } from '../sim/tuning.js';
import { swingVariant } from '../sim/crowd.js';
import { PA } from '../sim/world.js';
import { buildAtlas, F } from './atlas.js';
import { ART, WALL_FOR, groundWash, PROP_CELLS, PROP_COLS, PROP_CELL } from './art.js';
import { buildHeroCanvas } from './paperdoll.js';

const GROUND_PX = 2048;
const G_SCALE = GROUND_PX / WORLD.SIZE;          // 21.33 px per world unit
const HOLLOW_SCALE = 1.9 / 64;
const PLAYER_SCALE = 2.7 / 64;
// ⚑ CO-OP seat colours. Gold is the LOCAL hero and is never handed to a
// teammate, so "the gold one is me" holds on every screen in the room.
const SEAT_TINT = [0x7fe2ff, 0xff8fd0, 0x9dff8f, 0xffd27f];
const REVIVE_TICKS = Math.round(COOP.REVIVE_SEC * SIM.TICK_HZ);
const TAU = Math.PI * 2;

// State colours. This is the cheapest and highest-value readability investment in
// the whole system (§5.7): the player cannot track WHO, only how many are lit up.
// Eight shades of the idle tone, indexed by entity id. Five hundred hollows in
// one flat colour read as a single object; a few percent of per-agent variation
// costs nothing (the colour attribute is already dynamic) and the pile resolves
// into a crowd. This is the cheap half of "silhouette over detail".
const IDLE_SHADES = new Uint32Array([
  0x93a7bf, 0x8b9fb7, 0x9cb0c8, 0x869ab2,
  0x99adc5, 0x8fa3bb, 0xa3b7cf, 0x8293ab,
]);

const TINT_BLOATER = 0x9fc287;    // sick green — it is full of the plague
const TINT_CHORUS = 0xd393e8;     // violet: kill on sight, and dressed to say so

const TINT = {
  idle: 0x93a7bf,        // far crowd: cool, quiet, background
  loiter: 0x7c8ea6,      // tier B: dimmer still
  holder: 0xffcf5c,      // has a grid token: in position, about to matter
  windup: 0xff5545,      // ⚑ GoW colour scheme: red = incoming attack
  active: 0xffffff,
  stun: 0x9fb4c9,      // hit-stagger: dimmer than idle, never brighter
  frozen: 0x5fa8cf,    // CRYO — cold, and DARKER than the crowd
  rooted: 0x5f7a49,    // BRAMBLE — the roots, not a highlight
  thrown: 0xffa14a,      // mid-flight: unmistakably not one of the crowd any more
  dead: 0x6a5a62,
};

// Indexed by TYPE. The relay turns slowly on its own axis so it reads as ACTIVE
// machinery — the thing broadcasting the Hollowing — rather than a rock.
const PROP_LOOK = {
  [TYPE.RELAY]:    { tex: 'relay',    scale: 5.6 / 64, tint: 0xc06ad8, spin: 0.004 },
  [TYPE.SHELTER]:  { tex: 'shelter',  scale: 6.4 / 64, tint: 0x8fd6a0, spin: 0 },
  [TYPE.CACHE]:    { tex: 'cache',    scale: 3.0 / 64, tint: 0xffcf5c, spin: 0 },
  [TYPE.CIVILIAN]: { tex: 'civilian', scale: 1.8 / 64, tint: 0xf2e2c0, spin: 0 },
  [TYPE.TURNED]:   { tex: 'turned',   scale: 4.2 / 64, tint: 0xff7a5c, spin: 0 },
};

// The five turned, by elite kind (world.arch on a TYPE.TURNED entity).
const ELITE_LOOK = [
  { tex: 'eliteBrick',     scale: 5.2 / 64, tint: 0xd8a06a },
  { tex: 'eliteSpeedster', scale: 4.4 / 64, tint: 0x8ad8e8 },
  { tex: 'eliteBlaster',   scale: 4.6 / 64, tint: 0xffd98a },
  { tex: 'eliteWarden',    scale: 4.8 / 64, tint: 0xa8c8a0 },
  { tex: 'eliteStalker',   scale: 4.6 / 64, tint: 0xc0aee0 },
];

// ⚠️ Found while wiring the warden: BARRIERS WERE DRAWN NOWHERE. The player
// warden's walls have stamped the cost grid since M3 — hollows pathed around
// them — but no view existed. Invisible walls, shipped for two milestones, and
// nobody noticed because a crowd behaving correctly around them LOOKS like
// magic instead of like a bug. Same class as the invisible relay. Both barrier
// owners draw now: yours gold, the turned warden's sickly green.
PROP_LOOK[TYPE.BARRIER] = { tex: 'slab', scale: 3.4 / 64, tint: 0xd8c07a, spin: 0 };

export class Renderer {
  constructor() {
    this.app = null;
    this.drawCalls = 0;
    this.heroTex = null;
    this.heroCustom = false;
    this.heroPalette = null;
  }

  async init(canvas) {
    this.app = new Application();
    await this.app.init({
      canvas,
      antialias: false,
      background: 0x14171f,
      resolution: 1,
      autoDensity: false,
      preference: 'webgl',
      powerPreference: 'high-performance',
      autoStart: false,               // we drive the loop, not Pixi's ticker
    });
    buildAtlas();

    this.stage = this.app.stage;
    this.worldLayer = new Container();
    this.stage.addChild(this.worldLayer);

    this.groundRT = RenderTexture.create({ width: GROUND_PX, height: GROUND_PX });
    this.groundSprite = new Sprite(this.groundRT);
    this.groundSprite.scale.set(1 / G_SCALE);
    this.worldLayer.addChild(this.groundSprite);

    this.hollows = new ParticleContainer({
      dynamicProperties: { position: true, rotation: true, color: true, uvs: true, vertex: false },
      roundPixels: false,
    });
    this.worldLayer.addChild(this.hollows);

    // ⚠️ M4 props sit BELOW the actors and ABOVE the crowd. Below the actors
    // because the hero is never occluded (§5.7); above the crowd because a
    // shelter you cannot find under forty hollows is not an objective.
    //
    // ⚠️ The relay was INVISIBLE for all of M2 and M3 — the only way to find it
    // was the HUD bar, and nobody noticed because every test drove to it by
    // coordinate. Props are drawn now, all five kinds.
    this.props = new Container();
    this.worldLayer.addChild(this.props);
    this.propPool = [];
    this.propN = 0;

    this.actors = new Container();
    this.worldLayer.addChild(this.actors);

    // ⚠️ "The player is always on top, never occluded" is a HARD RULE (§5.7), and
    // a separate draw layer is only half of it. The first 500-hollow capture had
    // the hero on top and still invisible, because the placeholder art gave him
    // the same pale silhouette as the crowd. Separation at horde scale is
    // COLOUR and CONTRAST, not z-order: a dark contact disc underneath, a warm
    // tint on top, against a cool grey-blue mob.
    this.playerRing = new Sprite(F.puff);
    this.playerRing.anchor.set(0.5);
    this.playerRing.scale.set(PLAYER_SCALE * 2.1);
    this.playerRing.tint = 0x000000;
    this.playerRing.alpha = 0.55;
    this.actors.addChild(this.playerRing);

    this.playerHalo = new Sprite(F.ring);
    this.playerHalo.anchor.set(0.5);
    this.playerHalo.scale.set(PLAYER_SCALE * 1.15);
    this.playerHalo.alpha = 0.9;
    this.actors.addChild(this.playerHalo);

    this.playerSprite = new Sprite(F.player0);
    this.playerSprite.anchor.set(0.5);
    this.playerSprite.scale.set(PLAYER_SCALE);
    this.actors.addChild(this.playerSprite);

    // ⚑ CO-OP. Teammates are built lazily on the first frame that needs them, so
    // a solo run allocates none of this and draws exactly what it drew before.
    this.seat = 0;
    this.mates = [];
    this.mateFx = new Graphics();
    this.actors.addChild(this.mateFx);

    // pooled particles for the crowd, one per possible agent
    this.pool = [];
    for (let i = 0; i < SIM.MAX_AGENTS; i++) {
      const p = new Particle({ texture: F.hollow0 });
      p.anchorX = 0.5;
      p.anchorY = 0.5;
      p.scaleX = HOLLOW_SCALE;
      p.scaleY = HOLLOW_SCALE;
      this.pool.push(p);
    }

    // stamp batch: corpses and scorch, flushed into the ground once per frame
    this.stampBatch = new Container();
    this.stampPool = [];
    this.stampN = 0;

    // Ring debug. The attack/approach/loiter radii are the shape of the whole
    // aggression system and you cannot tune what you cannot see.
    this.rings = new Graphics();
    this.rings.visible = false;
    this.worldLayer.addChild(this.rings);

    this.flash = new Sprite(Texture.WHITE);
    this.flash.alpha = 0;
    this.stage.addChild(this.flash);

    this.walkFrames = [F.hollow0, F.hollow1, F.hollow2, F.hollow3];
    this.windFrames = [F.hollowWind0, F.hollowWind1, F.hollowWind2];
    this.countDrawCalls();
    return this;
  }

  // Draw calls are a CI tripwire (>25 fails the build), so they have to be
  // measured rather than estimated. Pixi does not expose a counter, so we count
  // at the only place that can't lie: the GL context.
  countDrawCalls() {
    const gl = this.app.renderer.gl;
    if (!gl || gl.__tliCounted) return;
    gl.__tliCounted = true;
    this._dc = 0;
    const de = gl.drawElements.bind(gl);
    const da = gl.drawArrays.bind(gl);
    const dei = gl.drawElementsInstanced ? gl.drawElementsInstanced.bind(gl) : null;
    gl.drawElements = (...a) => { this._dc++; return de(...a); };
    gl.drawArrays = (...a) => { this._dc++; return da(...a); };
    if (dei) gl.drawElementsInstanced = (...a) => { this._dc++; return dei(...a); };
  }

  // ⚑ §3.6: the paper doll is composited ONCE into a single texture here. A hero
  // that re-layered five sprites every frame would cost five draw calls for a
  // difference nobody can see at 22 pixels per world unit.
  setHeroLook(look, palette, silhouette) {
    const c = buildHeroCanvas(look, palette, 128, { silhouette });
    if (this.heroTex) this.heroTex.destroy(true);
    this.heroTex = Texture.from(c);
    this.playerSprite.texture = this.heroTex;
    this.heroPalette = palette;
    this.heroCustom = true;
  }

  get view() { return this.app.canvas; }

  resize(w, h) {
    this.app.renderer.resize(w, h);
    this.flash.width = w;
    this.flash.height = h;
  }

  // ---- the arena, painted once ------------------------------------------

  // ⚑ Swap the painted props in over the procedural ones. Called once, after
  // loadArt() and before the first world exists.
  //
  // ⚠️ This SHADOWS entries in F rather than editing atlas.js. The procedural
  // shapes stay exactly where they are and stay the fallback: if props.png
  // fails to load, every prop still draws, because drawProps reads F[name] at
  // draw time and F[name] is only replaced when there is something to replace
  // it with. The 64px procedural cells were also being upscaled ~2x on screen
  // (a relay is 5.6 world units at 22px/unit = ~123px); these cells are 192px.
  applyPropArt() {
    if (!ART.props) return 0;
    const base = Texture.from(ART.props);
    let n = 0;
    for (let i = 0; i < PROP_CELLS.length; i++) {
      const x = (i % PROP_COLS) * PROP_CELL;
      const y = ((i / PROP_COLS) | 0) * PROP_CELL;
      if (y + PROP_CELL > ART.props.height || x + PROP_CELL > ART.props.width) continue;
      F[PROP_CELLS[i]] = new Texture({
        source: base.source,
        frame: new Rectangle(x, y, PROP_CELL, PROP_CELL),
      });
      n++;
    }
    return n;
  }

  paintArena(world) {
    const c = document.createElement('canvas');
    c.width = GROUND_PX; c.height = GROUND_PX;
    const g = c.getContext('2d');
    const N = world.cells;
    const px = GROUND_PX / N;

    // Cape Fall is always in the last hour of golden light (§2.1). Even a
    // placeholder floor can carry the light signature — it costs nothing.
    g.fillStyle = '#3b3630';
    g.fillRect(0, 0, GROUND_PX, GROUND_PX);

    // ⚑ The authored surface, if it loaded. Stretched ONCE across the whole
    // 2048px canvas rather than tiled — the arena is a fixed 2048 square, so
    // there is no repeat and therefore no seam to hide, which is the usual
    // reason a generated texture looks generated.
    const surf = ART.ground[world.mapKey];
    if (surf) {
      g.drawImage(surf, 0, 0, GROUND_PX, GROUND_PX);
      // ⚠️ tint AFTER, not baked into the texture. Both surfaces were generated
      // flat-lit with no shadow direction so this one multiply carries §2.1's
      // golden hour, and a future map can pick its own hour for free.
      g.globalCompositeOperation = 'multiply';
      // ⚠️ 0.62 of (196,150,96) was captured and rejected: the plaza read as Mars.
      // The texture is already warm brown, so a strong warm multiply compounds
      // instead of tinting. A weaker, greyer multiply plus a cool wash reads as
      // dusty late light, which is what §2.1 actually asks for.
      g.fillStyle = 'rgba(178,158,132,0.46)';
      g.fillRect(0, 0, GROUND_PX, GROUND_PX);
      g.globalCompositeOperation = 'source-over';
      // ⚠️ COMPUTED, not chosen — see GROUND_LUMA in art.js. A flat 0.34 left
      // spire twice as bright as tunnels, and the crowd is drawn light grey, so
      // on the bright end the hollows stopped reading against the floor.
      g.fillStyle = `rgba(30,30,42,${groundWash(world.mapKey)})`;
      g.fillRect(0, 0, GROUND_PX, GROUND_PX);
    } else {
      g.fillStyle = '#453f37';
      for (let y = 0; y < GROUND_PX; y += 128) {
        for (let x = 0; x < GROUND_PX; x += 128) {
          if (((x + y) / 128) % 2 === 0) g.fillRect(x, y, 128, 128);
        }
      }
    }

    // walls: merged horizontal runs, so this is a few hundred rects not 16,384
    //
    // ⚠️⚠️ TEXTURE WITH RESTRAINT. The readability contract in a 500-enemy game is
    // that you know INSTANTLY what blocks you, and the flat navy bar did that
    // perfectly — it was the least finished thing on screen and also the most
    // legible. So the rooftop texture is stamped THROUGH the wall mask and then
    // crushed 72% toward near-black: the silhouette and the value separation
    // from the floor are untouched, and the detail only exists inside it. If a
    // future pass makes walls lighter or busier, that is a gameplay regression
    // wearing an art improvement's coat.
    const roof = ART.wall[WALL_FOR[world.mapKey]];
    const wallRuns = (ctx) => {
      for (let cy = 0; cy < N; cy++) {
        let run = -1;
        for (let cx = 0; cx <= N; cx++) {
          const solid = cx < N && world.cost[cy * N + cx] === WORLD.WALL_COST;
          if (solid && run < 0) run = cx;
          else if (!solid && run >= 0) {
            ctx.fillRect(run * px, cy * px, (cx - run) * px, px);
            run = -1;
          }
        }
      }
    };
    if (roof) {
      const wc = document.createElement('canvas');
      wc.width = GROUND_PX; wc.height = GROUND_PX;
      const wg = wc.getContext('2d');
      wg.fillStyle = '#000';
      wallRuns(wg);
      wg.globalCompositeOperation = 'source-in';       // keep only the wall shape
      wg.drawImage(roof, 0, 0, GROUND_PX, GROUND_PX);
      wg.globalCompositeOperation = 'source-atop';     // and darken only that shape
      wg.fillStyle = 'rgba(18,20,30,0.72)';
      wg.fillRect(0, 0, GROUND_PX, GROUND_PX);
      g.drawImage(wc, 0, 0);
    } else {
      g.fillStyle = '#22242c';
      wallRuns(g);
    }
    // a lit top edge on every wall, so buildings read as blocks not holes
    g.fillStyle = '#5a5f70';
    for (let cy = 1; cy < N; cy++) {
      for (let cx = 0; cx < N; cx++) {
        if (world.cost[cy * N + cx] === WORLD.WALL_COST &&
            world.cost[(cy - 1) * N + cx] !== WORLD.WALL_COST) {
          g.fillRect(cx * px, cy * px, px, px * 0.42);
        }
      }
    }

    const tex = Texture.from(c);
    const s = new Sprite(tex);
    this.app.renderer.render({ container: s, target: this.groundRT, clear: true });
    s.destroy();
  }

  // ---- permanence --------------------------------------------------------
  //
  // Corpses and scorch go INTO the floor. They are then free forever: no entity,
  // no update, no draw call. The room remembers, and it costs one blit.

  stamp(tex, x, y, rot, scale, tint, alpha) {
    let s = this.stampPool[this.stampN];
    if (!s) {
      s = new Sprite(tex);
      s.anchor.set(0.5);
      this.stampPool.push(s);
      this.stampBatch.addChild(s);
    }
    s.texture = tex;
    s.visible = true;
    s.position.set(x * G_SCALE, y * G_SCALE);
    s.rotation = rot;
    s.scale.set(scale * G_SCALE);
    s.tint = tint;
    s.alpha = alpha;
    this.stampN++;
  }

  // ⚠️ A corpse stamp must be DARKER than the floor. The first pass used the
  // hollow's own pale tone at 0.85 alpha, and after 350 kills the arena had been
  // repainted light grey — permanence was working perfectly and looked like a
  // rendering bug. Stains darken; they never brighten.
  stampCorpse(x, y, ang) {
    this.stamp(F.scorch, x, y, 0, 0.030, 0x0e0810, 0.26);
    this.stamp(F.corpse, x, y, ang, HOLLOW_SCALE * 1.02, 0x241d28, 0.50);
  }

  flushStamps() {
    if (this.stampN === 0) return;
    this.app.renderer.render({ container: this.stampBatch, target: this.groundRT, clear: false });
    for (let i = 0; i < this.stampN; i++) this.stampPool[i].visible = false;
    this.stampN = 0;
  }

  // ---- objective props ---------------------------------------------------

  // A handful of entities at most — one relay or shelter, up to six civilians,
  // five caches, one turned hero — so plain pooled Sprites rather than the
  // particle path. Hidden rather than destroyed, so a mission change costs
  // nothing and nothing is allocated per frame.
  drawProps(world, alpha) {
    this.propN = 0;
    for (let i = 0; i < world.hi; i++) {
      if (!world.alive[i]) continue;
      const ty = world.type[i];
      const look = PROP_LOOK[ty];
      if (look === undefined) continue;

      let s = this.propPool[this.propN];
      if (!s) {
        s = new Sprite(F.relay);
        s.anchor.set(0.5);
        this.props.addChild(s);
        this.propPool.push(s);
      }
      this.propN++;
      s.visible = true;

      // ⚑ THE TURNED override the generic prop look with their own silhouette,
      // their state colour, and — for QUIETUS — their visibility. Hidden means
      // LOITER/SEEK: alpha 0, and the parting crowd is the only tell, exactly
      // as §6.2 writes it. WINDUP flashes red like every other telegraph.
      let tex = look.tex, scale = look.scale, tint = look.tint, alpha2 = 1;
      // ⚑ A FIELD KIT reads differently from the objective's cache even though
      // they share a type and a sprite: brighter, and it breathes. You should be
      // able to tell "that is an upgrade" from across the arena.
      if (ty === TYPE.CACHE && world.arch[i] === 1) {
        tint = 0xbfffe0;
        scale *= 1.18 + Math.sin(world.tick * 0.09) * 0.07;
      }
      if (world.type[i] === TYPE.TURNED) {
        const el = ELITE_LOOK[world.arch[i]] || ELITE_LOOK[0];
        tex = el.tex; scale = el.scale; tint = el.tint;
        const st = world.state[i];
        if (st === ST.WINDUP) tint = 0xff5545;
        else if (st === ST.RECOVER) tint = 0xfff0c0;          // the punish window
        if (world.arch[i] === 4) {                            // QUIETUS
          alpha2 = (st === ST.WINDUP || st === ST.RECOVER) ? 1
            : (st === ST.ACTIVE ? 0.6 : 0.0);
        }
      } else if (world.type[i] === TYPE.BARRIER && world.arch[i] === 1) {
        tint = 0x8fae87;                                      // hostile barrier
      }
      s.texture = F[tex];
      s.scale.set(scale);
      s.x = world.ppx[i] + (world.px[i] - world.ppx[i]) * alpha;
      s.y = world.ppy[i] + (world.py[i] - world.ppy[i]) * alpha;
      s.rotation = look.spin
        ? (world.tick + alpha) * look.spin
        : world.facing[i] * (TAU / 65536);

      // a struck prop flashes, exactly like a struck body — the feedback rule
      // does not get an exception for scenery
      s.tint = world.hitT[i] > 3 ? 0xffe9c4 : tint;
      s.alpha = alpha2;
    }
    // ⚠️ A shell you cannot see is a mine. The LOBBER's whole read is watching
    // the round travel and deciding whether you are standing too close.
    if (world.shLive) {
      for (let i = 0; i < world.shLive.length; i++) {
        if (!world.shLive[i]) continue;
        let s = this.propPool[this.propN];
        if (!s) {
          s = new Sprite(F.relay);
          s.anchor.set(0.5);
          this.props.addChild(s);
          this.propPool.push(s);
        }
        this.propN++;
        s.visible = true;
        s.texture = F.dot;
        s.scale.set(1.5 / 64);
        s.x = world.shX[i];
        s.y = world.shY[i];
        s.rotation = (world.tick + alpha) * 0.6;
        s.tint = 0xffcf5c;
        s.alpha = 1;
      }
    }
    for (let k = this.propN; k < this.propPool.length; k++) this.propPool[k].visible = false;
  }

  // ---- the frame ---------------------------------------------------------

  // ⚑ CO-OP. The other heroes, their state, and where they are when they are
  // off-screen. Deliberately NOT paperdolled: the costume compositor bakes one
  // canvas per hero and four of them is four texture uploads for figures the
  // player mostly sees as a coloured blob at the edge of the frame. Seat colour
  // + silhouette is what actually has to read at a glance.
  drawMates(world, alpha, cam) {
    const g = this.mateFx;
    g.clear();
    const n = world.playerCount;
    if (n < 2) {
      for (const m of this.mates) { m.body.visible = false; m.ring.visible = false; }
      return;
    }
    const me = this.seat;
    const halfW = this.app.renderer.width * 0.5 / cam.zoom;
    const halfH = this.app.renderer.height * 0.5 / cam.zoom;

    for (let p = 0; p < n; p++) {
      if (p === me) continue;
      let m = this.mates[p];
      if (!m) {
        const ring = new Sprite(F.puff);
        ring.anchor.set(0.5);
        ring.scale.set(PLAYER_SCALE * 2.1);
        ring.tint = 0x000000;
        ring.alpha = 0.5;
        this.actors.addChild(ring);
        const body = new Sprite(F.player0);
        body.anchor.set(0.5);
        body.scale.set(PLAYER_SCALE);
        this.actors.addChild(body);
        m = { body, ring };
        this.mates[p] = m;
      }
      const x = world.ppx[p] + (world.px[p] - world.ppx[p]) * alpha;
      const y = world.ppy[p] + (world.py[p] - world.ppy[p]) * alpha;
      const down = world.hp[p] <= 0;
      const a0 = world.pfacing[p];
      let d = ((world.facing[p] - a0) & 0xffff);
      if (d > 32768) d -= 65536;

      m.body.visible = true;
      m.ring.visible = !down;
      m.body.position.set(x, y);
      m.ring.position.set(x, y);
      m.body.rotation = (a0 + d * alpha) * (TAU / 65536);
      const act = world.pAction[p];
      if (down) m.body.texture = F.playerCarry;
      else if (act === PA.WINDUP || act === PA.THROW_WINDUP || act === PA.GRAB_WINDUP) m.body.texture = F.playerWind;
      else if (act === PA.ACTIVE || act === PA.CHARGE) m.body.texture = F.playerSwing;
      else m.body.texture = (world.tick & 8) ? F.player1 : F.player0;
      const seatTint = SEAT_TINT[p & 3];
      m.body.tint = down ? 0x6a3b3b
        : (world.pIframe[p] > 0 && (world.tick & 1)) ? 0xffffff : seatTint;
      m.body.alpha = down ? 0.75 : 1;

      // a downed teammate is the loudest thing on the board: a pulsing ring, and
      // an arc that fills as somebody picks them up
      if (down) {
        const pulse = 0.5 + 0.5 * Math.sin(world.tick * 0.18);
        g.circle(x, y, 1.1 + pulse * 0.25).stroke({ width: 0.09, color: 0xff5545, alpha: 0.5 + pulse * 0.4 });
        const f = Math.min(1, world.pRevive[p] / Math.max(1, REVIVE_TICKS));
        if (f > 0) {
          g.arc(x, y, 1.45, -Math.PI / 2, -Math.PI / 2 + TAU * f)
            .stroke({ width: 0.16, color: 0x8ce0ff, alpha: 0.95 });
        }
      } else {
        g.circle(x, y, 0.95).stroke({ width: 0.07, color: seatTint, alpha: 0.55 });
        // health pip under the feet — thin, so it never competes with the hero
        const hf = Math.max(0, world.hp[p]) / Math.max(1, world.pMaxHp[p]);
        g.rect(x - 0.7, y + 1.05, 1.4, 0.14).fill({ color: 0x000000, alpha: 0.5 });
        g.rect(x - 0.7, y + 1.05, 1.4 * hf, 0.14).fill({ color: hf > 0.35 ? seatTint : 0xff5545, alpha: 0.95 });
      }

      // ⚠️ off-screen teammates get an EDGE MARKER. Without it a co-op player has
      // no idea a teammate is down two streets away, and the revive window is the
      // one thing in the mode that is time-critical.
      const dx = x - cam.x;
      const dy = y - cam.y;
      if (Math.abs(dx) > halfW - 1.2 || Math.abs(dy) > halfH - 1.2) {
        const cx = Math.max(-halfW + 1.2, Math.min(halfW - 1.2, dx));
        const cy = Math.max(-halfH + 1.2, Math.min(halfH - 1.2, dy));
        const ex = cam.x + cx;
        const ey = cam.y + cy;
        const ang = Math.atan2(dy, dx);
        const col = down ? 0xff5545 : seatTint;
        g.moveTo(ex + Math.cos(ang) * 0.85, ey + Math.sin(ang) * 0.85);
        g.lineTo(ex + Math.cos(ang + 2.5) * 0.6, ey + Math.sin(ang + 2.5) * 0.6);
        g.lineTo(ex + Math.cos(ang - 2.5) * 0.6, ey + Math.sin(ang - 2.5) * 0.6);
        g.fill({ color: col, alpha: down ? 0.95 : 0.7 });
      }
    }
  }

  frame(world, alpha, cam, juice) {
    const kids = this.hollows.particleChildren;
    kids.length = 0;
    const t4 = (world.tick >> 2);

    for (let i = 0; i < world.hi; i++) {
      if (!world.alive[i]) continue;
      if (world.type[i] !== TYPE.HOLLOW) continue;
      if (world.tier[i] === TIER.C) continue;          // off-screen: not drawn at all

      const p = this.pool[i];
      p.x = world.ppx[i] + (world.px[i] - world.ppx[i]) * alpha;
      p.y = world.ppy[i] + (world.py[i] - world.ppy[i]) * alpha;

      // interpolate the short way around the circle, or a toy spins 350° to
      // turn 10° and the whole crowd strobes
      const a0 = world.pfacing[i];
      const a1 = world.facing[i];
      let d = ((a1 - a0) & 0xffff);
      if (d > 32768) d -= 65536;
      p.rotation = (a0 + d * alpha) * (TAU / 65536);

      const st = world.state[i];
      const arch = world.arch[i];
      let tex, tint;
      const isBound = world.bound[i] > 0;
      if (isBound) {
        tex = F.hollowStun;
        tint = world.boundKind[i] === 1 ? TINT.frozen : TINT.rooted;
      } else if (st === ST.CLING) { tex = F.clingerGrip; tint = TINT.windup; }
      else if (st === ST.WINDUP) { tex = this.windFrames[swingVariant(i)]; tint = TINT.windup; }
      else if (st === ST.ACTIVE) { tex = F.hollowHit; tint = TINT.active; }
      else if (st === ST.RECOVER) { tex = F.hollowHit; tint = TINT.windup; }
      else if (st === ST.THROWN || st === ST.TUMBLE) { tex = F.corpse; tint = TINT.thrown; }
      else if (st === ST.GRABBED) { tex = F.hollowStun; tint = TINT.stun; }
      else if (st === ST.HITSTUN) { tex = F.hollowStun; tint = TINT.stun; }
      else if (arch !== ARCH.HOLLOW) {
        // §5.7: the specials read by SILHOUETTE first; the chorus-caller — the
        // kill-on-sight one — gets a colour of its own on top. Sprinters animate
        // at double rate because moving fast IS their identity.
        if (arch === ARCH.SPRINTER) { tex = (((world.tick >> 1) + i) & 1) ? F.sprinter0 : F.sprinter1; tint = IDLE_SHADES[i & 7]; }
        else if (arch === ARCH.BLOATER) { tex = F.bloater; tint = TINT_BLOATER; }
        else if (arch === ARCH.CLINGER) { tex = F.clinger; tint = IDLE_SHADES[i & 7]; }
        else { tex = F.chorus; tint = TINT_CHORUS; }
        if (world.gridTok[i]) tint = TINT.holder;
      }
      else {
        tex = this.walkFrames[(t4 + i) & 3];
        tint = world.gridTok[i] ? TINT.holder
          : (world.tier[i] === TIER.B ? TINT.loiter : IDLE_SHADES[i & 7]);
      }
      // hit flash overrides everything for a couple of ticks
      // a hit flash overrides for individuals only — never for something that is
      // already carrying a field-wide state colour
      if (!isBound && world.hitT[i] > 3) tint = 0xffe9c4;
      p.texture = tex;
      p.tint = tint;
      kids.push(p);
    }
    this.hollows.update();
    this.drawProps(world, alpha);

    // ---- player ----
    const pl = this.playerSprite;
    pl.x = world.ppx[0] + (world.px[0] - world.ppx[0]) * alpha;
    pl.y = world.ppy[0] + (world.py[0] - world.ppy[0]) * alpha;
    const a0 = world.pfacing[0];
    let d = ((world.facing[0] - a0) & 0xffff);
    if (d > 32768) d -= 65536;
    pl.rotation = (a0 + d * alpha) * (TAU / 65536);
    const act = world.pAction[0];
    if (this.heroCustom) {
      // the composited doll already carries the costume; only state tints it
      pl.tint = world.pAction[0] === PA.DEAD ? 0x884444
        : (world.pIframe[0] > 0 && (world.tick & 1)) ? 0xff9a6a : 0xffffff;
      pl.scale.set(PLAYER_SCALE * 64 / 128 * (act === PA.ACTIVE ? 1.06 : 1));
    } else {
      if (act === PA.WINDUP || act === PA.THROW_WINDUP || act === PA.GRAB_WINDUP) pl.texture = F.playerWind;
      else if (act === PA.ACTIVE || act === PA.CHARGE) pl.texture = F.playerSwing;
      else if (world.pHeld[0] >= 0) pl.texture = F.playerCarry;
      else pl.texture = (world.tick & 8) ? F.player1 : F.player0;
      pl.tint = world.pAction[0] === PA.DEAD ? 0x884444
        : (world.pIframe[0] > 0 && (world.tick & 1)) ? 0xff9a6a : 0xffe2a8;
    }
    this.playerRing.position.set(pl.x, pl.y);
    this.playerHalo.position.set(pl.x, pl.y);
    this.playerHalo.tint = this.heroPalette ? this.heroPalette.a : 0xffcf5c;

    this.drawMates(world, alpha, cam);

    if (this.rings.visible) {
      this.rings.clear();
      this.rings.circle(pl.x, pl.y, TOKENS.RING.attack * SIM.BW).stroke({ width: 0.05, color: 0xff5545, alpha: 0.9 });
      this.rings.circle(pl.x, pl.y, TOKENS.RING.approach * SIM.BW).stroke({ width: 0.05, color: 0xffcf5c, alpha: 0.7 });
      this.rings.circle(pl.x, pl.y, TOKENS.RING.loiter * SIM.BW).stroke({ width: 0.05, color: 0x6fd3ff, alpha: 0.5 });
      this.rings.circle(pl.x, pl.y, BRICK.REACH_BW * SIM.BW).stroke({ width: 0.04, color: 0xffffff, alpha: 0.55 });
    }

    // ---- camera ----
    const w = this.app.renderer.width;
    const h = this.app.renderer.height;
    const z = cam.zoom;
    this.worldLayer.scale.set(z);
    this.worldLayer.rotation = juice.rot;
    this.worldLayer.position.set(
      w * 0.5 - cam.x * z + juice.offsetX(),
      h * 0.5 - cam.y * z + juice.offsetY(),
    );

    this.flash.alpha = juice.flash;
    if (juice.flash > 0) {
      this.flash.tint = (Math.round(juice.flashR * 255) << 16) |
        (Math.round(juice.flashG * 255) << 8) | Math.round(juice.flashB * 255);
    }

    this.flushStamps();
    this._dc = 0;
    this.app.render();
    this.drawCalls = this._dc;
  }
}
