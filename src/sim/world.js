// The world: struct-of-arrays over typed arrays, free-list id recycling,
// zero allocation after construction.
//
// Every per-entity field is a typed array indexed by entity id. Nothing in here
// is an object, a Map, or a class instance per entity — those are what make a
// V8 major GC (30-50ms, three dropped frames) inevitable at 2000 agents.
//
// Ids 0..MAX_PLAYERS-1 are permanently reserved for players. That costs nothing
// today and is most of what "architect for co-op" means: the flow-field set, the
// input block and the per-player action state are already arrays.

import { SIM, WORLD, TYPE, TIER, ST, EV_CAP, EV_STRIDE, HZ } from './tuning.js';
import { rngCreate } from './rng.js';

export const MAX_AGENTS = SIM.MAX_AGENTS;
export const MAX_PLAYERS = 4;

// Per-player input block, written by main.js (or by a test script), read by the sim.
export const INP = {
  MOVE_X: 0, MOVE_Y: 1,     // stick, already normalised to [-1,1]
  AIM_X: 2, AIM_Y: 3,       // aim direction (mouse/right stick); zero = use move
  ATTACK: 4,                // edge-triggered: set to 1 on press, sim consumes it
  GRAB: 5,
  CHARGE: 6,                // traversal ability
  ATTACK_HELD: 7,           // level-triggered — BEAM fires while it is down
  SIGNATURE: 8,             // the one big button
  STRIDE: 9,
};

// Player action states (distinct from entity ST, which the crowd shares).
export const PA = {
  FREE: 0, WINDUP: 1, ACTIVE: 2, RECOVER: 3,
  GRAB_WINDUP: 4, CARRY: 5, THROW_WINDUP: 6, THROW_RECOVER: 7,
  CHARGE: 8, HURT: 9, DEAD: 10,
  // M3 chassis
  BEAM: 11,        // held, rooted while firing
  LEAP: 12,        // airborne, over the crowd
  SIG: 13,         // signature cast
};

export class World {
  constructor(seed) {
    // ---------- entity SoA ----------
    this.px = new Float32Array(MAX_AGENTS);
    this.py = new Float32Array(MAX_AGENTS);
    this.vx = new Float32Array(MAX_AGENTS);
    this.vy = new Float32Array(MAX_AGENTS);
    this.hp = new Int16Array(MAX_AGENTS);

    this.state = new Uint8Array(MAX_AGENTS);
    this.tier = new Uint8Array(MAX_AGENTS);
    this.type = new Uint8Array(MAX_AGENTS);
    this.alive = new Uint8Array(MAX_AGENTS);
    this.freezeTicks = new Uint8Array(MAX_AGENTS);

    // combat / motion detail
    this.facing = new Uint16Array(MAX_AGENTS);      // brads
    this.stT = new Uint16Array(MAX_AGENTS);         // ticks left in the current state
    this.hitstun = new Uint8Array(MAX_AGENTS);
    this.kbx = new Float32Array(MAX_AGENTS);        // knockback velocity, decays separately
    this.kby = new Float32Array(MAX_AGENTS);
    this.dmgAcc = new Int16Array(MAX_AGENTS);       // accumulated damage → knockback growth
    this.cd = new Uint16Array(MAX_AGENTS);          // attack cooldown, ticks
    this.gridTok = new Uint8Array(MAX_AGENTS);      // grid-pool weight currently held
    this.atkTok = new Uint8Array(MAX_AGENTS);       // attack-pool weight currently held
    this.tokHold = new Uint8Array(MAX_AGENTS);      // power-play: ticks left holding after interrupt
    this.holder = new Int32Array(MAX_AGENTS);       // who is carrying me, -1 = nobody
    this.throwHits = new Uint8Array(MAX_AGENTS);    // victims this throw has bowled through
    this.thrownBy = new Int8Array(MAX_AGENTS);      // which player threw me, -1 = nobody
    this.gait = new Float32Array(MAX_AGENTS);       // per-agent speed bias, 0.94-1.06
    this.wobble = new Uint16Array(MAX_AGENTS);      // per-agent heading-noise phase
    this.gen = new Uint16Array(MAX_AGENTS);         // generation, for stale-handle detection
    this.hitT = new Uint8Array(MAX_AGENTS);         // ticks since last hit — view reads for flash
    this.awake = new Uint8Array(MAX_AGENTS);        // has noticed you (see AGGRO / Stigma SCENT)
    this.bound = new Uint8Array(MAX_AGENTS);        // ticks held in place — CRYO / BRAMBLE
    this.boundKind = new Uint8Array(MAX_AGENTS);    // 1 frozen (shatters), 2 rooted
    this.arcMark = new Int32Array(MAX_AGENTS);      // tick this agent was last chained to
    this.civLed = new Uint8Array(MAX_AGENTS);       // a civilian you have collected keeps going
    this.arch = new Uint8Array(MAX_AGENTS);         // fodder archetype, see ARCH in tuning
    this.target = new Uint8Array(MAX_AGENTS);       // ⚑ CO-OP: which hero this one is coming for
    this.clingAng = new Uint16Array(MAX_AGENTS);    // where on the hero a clinger hangs, brads
    this.civSteer = new Uint16Array(MAX_AGENTS);    // committed deflection heading, brads
    this.civHold = new Uint8Array(MAX_AGENTS);      // 1 while wall-following
    this.civLeave = new Float32Array(MAX_AGENTS);   // distance to the goal when hugging began

    // Previous tick's transform, for the renderer to interpolate against. The sim
    // never reads these; they exist so 30Hz looks like 60.
    this.ppx = new Float32Array(MAX_AGENTS);
    this.ppy = new Float32Array(MAX_AGENTS);
    this.pfacing = new Uint16Array(MAX_AGENTS);

    // ---------- free list ----------
    this.freeIds = new Int32Array(MAX_AGENTS);
    this.freeTop = 0;
    this.hi = MAX_PLAYERS;                          // high-water mark for iteration
    this.count = 0;                                 // live non-player agents
    for (let i = MAX_AGENTS - 1; i >= MAX_PLAYERS; i--) this.freeIds[this.freeTop++] = i;

    // ---------- players ----------
    this.playerCount = 1;
    this.input = new Float32Array(MAX_PLAYERS * INP.STRIDE);
    this.pAction = new Uint8Array(MAX_PLAYERS);
    this.pActionT = new Uint16Array(MAX_PLAYERS);   // ticks left in the action phase
    this.pCombo = new Uint8Array(MAX_PLAYERS);      // index into BRICK.COMBO
    this.pComboT = new Uint16Array(MAX_PLAYERS);    // combo continuation window
    this.pHeld = new Int32Array(MAX_PLAYERS);       // entity being carried, -1 = none
    this.pChargeCd = new Uint16Array(MAX_PLAYERS);
    this.pIframe = new Uint8Array(MAX_PLAYERS);
    this.pRevive = new Uint16Array(MAX_PLAYERS);    // co-op: ticks of pickup done
    this.offerSeat = 0;                             // co-op: who is choosing a card
    // FIELD KITS. Mission-scoped, so none of this enters carry or the cover.
    this.pKit = new Uint8Array(MAX_PLAYERS * 16);   // stacks held, by kit index
    this.pKitsTaken = new Int32Array(MAX_PLAYERS);
    this.kitOpen = 0;                               // a choice is up: the sim HOLDS
    this.kitFor = -1;                               // whose choice it is
    this.kitA = 0;
    this.kitB = 1;
    this.kitGrace = 0;
    this.kitIds = new Int16Array(8);   // ⚠️ the crates, so the tick never scans
    this.kitN = 0;
    // THE BANK's perks, written by main.js at world build. The sim never reads
    // meta/ — it is handed the numbers.
    this.pRerolls = new Uint8Array(MAX_PLAYERS);
    this.pBanishes = new Uint8Array(MAX_PLAYERS);
    this.kitsBonus = 0;
    this.cleanFirst = 0;
    this.bankFortune = 0;           // ⚠️ an INPUT to recomputeStats, never a poke
    this.pHurtCd = new Uint8Array(MAX_PLAYERS);
    this.pBufAttack = new Uint8Array(MAX_PLAYERS);  // input buffer: ticks of validity left
    this.pBufGrab = new Uint8Array(MAX_PLAYERS);
    this.pBufCharge = new Uint8Array(MAX_PLAYERS);
    this.pHitId = new Int32Array(MAX_PLAYERS);      // swing bookkeeping: last target hit
    this.pKills = new Int32Array(MAX_PLAYERS);
    this.pDamageDealt = new Int32Array(MAX_PLAYERS);
    this.pDamageTaken = new Int32Array(MAX_PLAYERS);
    this.pThrows = new Int32Array(MAX_PLAYERS);
    this.pBowled = new Int32Array(MAX_PLAYERS);     // victims hit by thrown bodies
    this.pAbilityCharges = new Uint8Array(MAX_PLAYERS);
    this.trailT = new Uint8Array(MAX_PLAYERS);      // ticks of burning trail left behind
    this.pSig = new Uint8Array(MAX_PLAYERS);        // index into SIGNATURE_ORDER
    this.pSigCd = new Uint16Array(MAX_PLAYERS);
    this.pSigT = new Uint16Array(MAX_PLAYERS);      // ticks left in an active cast
    this.pSigX = new Float32Array(MAX_PLAYERS);     // where it was aimed
    this.pSigY = new Float32Array(MAX_PLAYERS);
    this.pOrigin = new Uint8Array(MAX_PLAYERS);     // index into ORIGIN_ORDER
    this.pKinetic = new Float32Array(MAX_PLAYERS);  // stored damage, for KINETIC later
    this.pAirborne = new Uint8Array(MAX_PLAYERS);   // LEAP / HOVER: over the crowd, untouchable
    this.pLeapX = new Float32Array(MAX_PLAYERS);    // where the leap started, for slam scaling
    this.pLeapY = new Float32Array(MAX_PLAYERS);
    this.pBeamT = new Uint16Array(MAX_PLAYERS);     // ticks the beam has been held
    this.pWeapon = new Uint8Array(MAX_PLAYERS);     // index into WEAPONS — the left mouse button
    this.pAttr = new Uint8Array(MAX_PLAYERS * 5);   // attribute ranks, see attributes.js
    this.pTrait = new Int16Array(MAX_PLAYERS * 2);  // chosen traits, -1 empty
    this.pIronWill = new Uint8Array(MAX_PLAYERS);
    this.pOpportunist = new Float32Array(MAX_PLAYERS);
    this.pAdrenal = new Uint8Array(MAX_PLAYERS);
    this.pPack = new Float32Array(MAX_PLAYERS);
    this.pKineticSink = new Uint8Array(MAX_PLAYERS);
    this.pPins = new Uint8Array(MAX_PLAYERS);       // clingers currently attached
    this.pShake = new Uint8Array(MAX_PLAYERS);      // attack presses toward the shake-off
    this.relicAccum = 0;
    this.pBarriers = new Int32Array(MAX_PLAYERS * 4);  // WARDEN: entity ids, -1 empty
    for (let i = 0; i < MAX_PLAYERS; i++) this.pHeld[i] = -1;
    this.pBarriers.fill(-1);
    this.pTrait.fill(-1);
    for (let i = 0; i < MAX_AGENTS; i++) { this.holder[i] = -1; this.thrownBy[i] = -1; }

    // ---------- arena ----------
    const cells = SIM.ARENA_CELLS * SIM.ARENA_CELLS;
    this.cells = SIM.ARENA_CELLS;
    this.cost = new Uint8Array(cells);              // 1 = open, WALL_COST = solid
    this.dist = new Uint16Array(cells);             // flow field: cost-to-goal
    this.flowX = new Float32Array(cells);
    this.flowY = new Float32Array(cells);
    this.bfsQueue = new Int32Array(cells);
    this.bfsHead = 0;
    this.bfsTail = 0;
    this.flowGoal = -1;                             // cell index the current field aims at
    this.flowPending = -1;                          // goal of the field being built
    this.flowRebuilds = 0;

    // ---------- spatial hash (counting sort, rebuilt every tick) ----------
    this.hashW = Math.ceil(WORLD.SIZE / WORLD.HASH_CELL) + 1;
    const hc = this.hashW * this.hashW;
    this.hashCells = hc;
    this.cellStart = new Int32Array(hc + 1);
    this.cellFill = new Int32Array(hc + 1);
    this.cellItems = new Int32Array(MAX_AGENTS);
    this.agentCell = new Int32Array(MAX_AGENTS);
    this.scratchA = new Int32Array(MAX_AGENTS);     // separation: per-cell selection
    this.scratchB = new Float32Array(MAX_AGENTS);

    // ---------- scratch / out-params ----------
    // The sim returns values through these instead of allocating result objects.
    // Ugly, and the reason the tick allocates nothing.
    this.candId = new Int32Array(64);
    this.candScore = new Float32Array(64);
    this.sampleX = 0; this.sampleY = 0;      // flowSample out
    this.saX = 0; this.saY = 0;              // strikeAssist out
    this.openX = 0; this.openY = 0;          // nearestOpen out
    this.renderHold = 0;                     // sub-tick hit-stop, drained by the renderer
    this.liveHashed = 0;
    this.hashOverfull = 0;
    this.sepPairs = 0;

    // ---------- ground hazards (PYRE fire, GRAVITY wells) ----------
    this.hzKind = new Uint8Array(HZ.CAP);
    this.hzX = new Float32Array(HZ.CAP);
    this.hzY = new Float32Array(HZ.CAP);
    this.hzR = new Float32Array(HZ.CAP);
    this.hzTtl = new Uint16Array(HZ.CAP);
    this.hzDps = new Float32Array(HZ.CAP);
    this.hzOwner = new Int8Array(HZ.CAP);
    this.hzAge = new Uint16Array(HZ.CAP);

    // ---------- token pools ----------
    this.gridCap = 16;
    this.atkCap = 10;
    // ⚑ CO-OP: the pools are PER HERO. Sharing one 16/10 budget across four
    // heroes would give each of them a quarter of a fight — the anti-mush
    // system would read as an empty room. Every hero gets the full ring.
    this.gridUsed = 0;                              // player 0's, kept for the HUD
    this.atkUsed = 0;
    this.gridUsedP = new Int32Array(MAX_PLAYERS);
    this.atkUsedP = new Int32Array(MAX_PLAYERS);
    this.globalAtkCd = 0;                           // ticks until any enemy may start a swing
    this.archCd = new Uint8Array(32);               // per-(archetype, attack variant) stagger
    // ⚠️⚠️ CO-OP. These two clocks are the anti-sync system, and they were GLOBAL.
    // With two heroes on the board that meant one shared swing budget for the
    // whole room: hero 0's crowd (lower entity ids, so asked first) took every
    // window and hero 1 stood in a ring of 16 hollows that never once attacked.
    // Measured before the fix — hero 1's grid pool pinned at 16/16 with 0
    // swingers for 260 of 300 ticks. Per hero, solo is bit-identical (index 0).
    this.globalAtkCdP = new Uint16Array(MAX_PLAYERS);
    this.archCdP = new Uint8Array(MAX_PLAYERS * 32);
    this.rescoreT = 0;

    // ---------- hit-stop ----------
    this.globalFreeze = 0;                          // ticks the whole sim is frozen
    this.lastGlobalFreezeTick = -9999;   // the tick the last global freeze ENDED
    this.lastRenderHoldTick = -9999;

    // ---------- director ----------
    this.spawnAccum = 0;
    this.wave = 0;
    this.phase = 0;                                 // run phase: MISSION / OFFER / OVER
    this.dirPhase = 0;                              // the DIRECTOR's escalation stage — different thing
    this.directorForce = -1;                        // ≥0 pins the population (tests, demos)

    // ---------- M4: the objective ----------
    this.objKind = 0;
    this.objDone = 0;
    this.objTotal = 0;
    this.objTimer = 0;
    this.objFail = 0;
    this.shelterId = -1;
    this.huntId = -1;
    this.cacheN = 0;
    this.civN = 0;
    this.civSaved = 0;
    this.holdWave = 0;
    this.turnedSwing = 0;
    this.siegeId = -1;                              // a prop the crowd attacks instead of you
    this.siegeR = 0;
    this.mapKey = 'plaza';
    this.districtIx = -1;                           // which district this arena is (elite pick)
    this.eliteForce = -1;                           // pin the hunt's elite (tests)

    // ---------- M5c: the one live elite's scratch state ----------
    // Scalars, not arrays: exactly one turned hero exists per hunt.
    this.elWreckLive = 0;
    this.elWreckX = 0; this.elWreckY = 0;
    this.elWreckVX = 0; this.elWreckVY = 0;
    this.elWreckT = 0;
    this.elDirX = 0; this.elDirY = 0;               // the speedster's locked heading
    this.elAux = 0;                                 // the blaster's sweep offset
    this.elSwatT = 0;                               // shared close-range swat timer
    this.elSpoke = 0;                               // speech thresholds already fired
    this.openX = 0;                                 // findOpenNear publishes here
    this.openY = 0;

    // ---------- LOD ----------
    // Half the screen diagonal in world units. The renderer sets this from the
    // real viewport; headless uses a fixed default so tiering is deterministic.
    this.viewHalfDiag = 33;
    this.tierA = 0; this.tierB = 0; this.tierC = 0;

    // ---------- clocks ----------
    this.tick = 0;
    this.time = 0;

    // ---------- rng ----------
    this.simRng = rngCreate(seed >>> 0);
    this.seed = seed >>> 0;

    // ---------- sim → view event ring ----------
    // Write-only from the sim's point of view: dropping events on overflow cannot
    // affect simulation state, so it is not a determinism hazard.
    this.ev = new Float32Array(EV_CAP * EV_STRIDE);
    this.evCount = 0;
    this.evDropped = 0;

    // ---------- profiling (view/test only; never read by sim logic) ----------
    this.prof = new Float64Array(8);
  }

  // ---------- lifecycle ----------

  spawn(type, x, y) {
    if (this.freeTop === 0) return -1;
    return this.initEntity(this.freeIds[--this.freeTop], type, x, y);
  }

  // Players own reserved ids 0..MAX_PLAYERS-1, which are never in the free list.
  // ⚠️ Going through spawn() instead hands the player id 4 while every system
  // still reads id 0 — a hero at the origin, inside a wall, invisible in every
  // metric. Cost an hour the first time.
  spawnPlayer(p, x, y) {
    return this.initEntity(p, TYPE.PLAYER, x, y);
  }

  initEntity(id, type, x, y) {
    this.px[id] = x; this.py[id] = y;
    this.vx[id] = 0; this.vy[id] = 0;
    this.kbx[id] = 0; this.kby[id] = 0;
    this.type[id] = type;
    this.alive[id] = 1;
    this.state[id] = ST.SEEK;
    this.tier[id] = TIER.C;
    this.freezeTicks[id] = 0;
    this.hitstun[id] = 0;
    this.stT[id] = 0;
    this.cd[id] = 0;
    this.dmgAcc[id] = 0;
    this.gridTok[id] = 0;
    this.atkTok[id] = 0;
    this.tokHold[id] = 0;
    this.holder[id] = -1;
    this.throwHits[id] = 0;
    this.hitT[id] = 0;
    this.awake[id] = 0;
    this.bound[id] = 0;
    this.boundKind[id] = 0;
    this.civLed[id] = 0;
    this.arch[id] = 0;
    this.clingAng[id] = 0;
    this.civSteer[id] = 0;
    this.civHold[id] = 0;
    this.civLeave[id] = 0;
    if (id >= this.hi) this.hi = id + 1;
    if (type !== TYPE.PLAYER) this.count++;
    return id;
  }

  kill(id) {
    if (!this.alive[id]) return;
    this.alive[id] = 0;
    this.state[id] = ST.DEAD;
    this.tier[id] = TIER.DEAD;
    this.gen[id] = (this.gen[id] + 1) & 0xffff;
    if (this.type[id] !== TYPE.PLAYER) this.count--;
    this.type[id] = TYPE.NONE;
    this.freeIds[this.freeTop++] = id;
  }

  // Snapshot the transform for interpolation. Three typed-array copies; the
  // renderer lerps prev→curr by the accumulator remainder.
  copyStateToPrev() {
    this.ppx.set(this.px);
    this.ppy.set(this.py);
    this.pfacing.set(this.facing);
  }

  // ---------- events ----------

  emit(type, x, y, dirBrad, mag, subject) {
    if (this.evCount >= EV_CAP) { this.evDropped++; return; }
    const o = this.evCount * EV_STRIDE;
    this.ev[o] = type;
    this.ev[o + 1] = x;
    this.ev[o + 2] = y;
    this.ev[o + 3] = dirBrad;
    this.ev[o + 4] = mag;
    this.ev[o + 5] = subject;
    this.evCount++;
  }

  evReset() {
    this.evCount = 0;
    this.evDropped = 0;
  }

  // ---------- arena helpers ----------

  cellOf(x, y) {
    let cx = (x / WORLD.CELL) | 0;
    let cy = (y / WORLD.CELL) | 0;
    if (cx < 0) cx = 0; else if (cx >= this.cells) cx = this.cells - 1;
    if (cy < 0) cy = 0; else if (cy >= this.cells) cy = this.cells - 1;
    return cy * this.cells + cx;
  }

  solidAt(x, y) {
    if (x < 0 || y < 0 || x >= WORLD.SIZE || y >= WORLD.SIZE) return true;
    return this.cost[this.cellOf(x, y)] === WORLD.WALL_COST;
  }
}
