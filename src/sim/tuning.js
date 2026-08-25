// ============================================================
// THE LAST ISSUE — tuning.js
// All sim-affecting constants. View-only constants live in view/juice.js.
//
// Everything above the ===== DERIVED ===== line is APPENDIX A VERBATIM.
// Do not edit it to make code compile; edit it to change how the game feels,
// and write down what you measured.
// ============================================================

export const SIM = {
  TICK_HZ:        30,        // fixed sim rate
  RENDER_HZ:      60,        // interpolated
  MAX_STEPS:      5,         // spiral-of-death guard
  FRAME_CLAMP:    0.25,      // ⚑ Fiedler: clamp frameTime or the sim spirals
  MAX_AGENTS:     2048,
  ARENA_CELLS:    128,       // 128x128 flow-field grid
  BW:             0.9,       // body width, world units
};

// ---------- LOD tiers (2000 tracked, ~700 visible) ----------
export const LOD = {
  A_RADIUS:      1.15,       // × screen half-diagonal: full sim
  B_RADIUS:      2.20,       // flow + integrate only, NO separation
  C_HZ:          5,          // far agents: coarse update, round-robin
  // ⚠️⚠️ CO-OP: the LOD radius is normally the player's own screen half-diagonal,
  // which means the SIMULATION depends on the size of your window. Solo that is
  // exactly right — you want fidelity where you are looking. In lockstep it is a
  // desync: the first live two-tab run diverged inside 30 ticks purely because
  // the two browser windows were different sizes. With more than one hero on the
  // board the radius is this constant on every client instead.
  COOP_HALF_DIAG: 33,        // world units — the value a 1080p window produces
};

// ---------- CHASSIS ----------
export const CHASSIS = {
  brick:   { hp:140, speed:3.4, mass:4.0, dash:null,  charge:6.0, arc:120, reach:2.2, grab:true  },
  bolt:    { hp: 80, speed:5.6, mass:1.0, dash:{n:3, dist:4.5, cd:1.6}, speedDamage:true },
  beam:    { hp: 90, speed:4.0, mass:1.2, dash:null,  beamRange:9, beamCone:12, rooted:true },
  warden:  { hp:110, speed:4.2, mass:2.0, dash:{n:1, dist:4.0, cd:1.2}, barriers:3, barrierLife:8 },
  stalker: { hp: 75, speed:4.8, mass:1.0, blink:{dist:5.0, cd:2.2}, backstab:4.0 },
  titan:   { hp:160, speed:3.0, mass:5.0, leap:{dist:8.0, cd:3.0}, slamRadius:4.0 },
};

// ---------- ORIGINS ----------
export const ORIGIN = {
  bloomborn:{ cardsPerOffer:4, corruptionMul:1.25, fallen:'radiant'   },
  labmade:  { guaranteedCleanPerDistrict:1,        fallen:'specimen'  },
  graft:    { randomAssign:true, tierBonus:1,      fallen:'passenger' },
  rig:      { mutates:false, modules:true, statMul:1.20, fallen:'wreck' },
  relic:    { corruptionPerMin:2, freeHollowed:1,  fallen:'reliquary' },
  survivor: { startCorruption:25, stigmaImmune:2,  fallen:'thefirst'  },
};

// ---------- MUTATION ECONOMY ----------
export const CARDS = {
  SLOTS: ['STRIKE','MOVE','SIGNATURE','AURA','BODY'],
  PER_OFFER:        3,
  OFFERS_PER_RUN:  [15, 25],
  // ⚑ Vampire Survivors: chanceFourth = 1 - (1/totalFortune)
  fourthCardChance: (fortune) => 1 - (1 / Math.max(1, fortune)),

  BASE_WEIGHTS:   { clean:0.60, warped:0.37, hollowed:0.03 },
  CORRUPTION:     { clean:0, warped:[8,15], hollowed:[25,35] },

  // ⚑ Slay the Spire pity timer — SHOW THIS IN THE UI
  PITY_START:     -0.05,
  PITY_STEP:      +0.01,    // per common rolled
  PITY_CAP:       +0.40,
  PITY_RESET:     -0.05,    // on any hollowed roll

  FUSIONS: 18,              // combination locks, require 2 specific mutations
};

// ---------- CORRUPTION ----------
export const CORRUPTION = {
  MAX: 100,
  STIGMA_AT: [25, 50, 75],
  GRABBED_BY_TURNED: +3,
  BLOATER_CLOUD_PER_SEC: +1,
  CURE_STATION:  -20,       // destroys the station
  SACRIFICE:     -15,       // burns a mutation rank
  RESCUE_PER_10: -5,        // being a hero is the cure
  STIGMA: {
    25: { name:'SCENT',   trackGlobal:true,  damageMul:1.15 },
    50: { name:'HUNGER',  healPerKill:2,     itemHealMul:0.5 },
    75: { name:'CHORUS',  eliteRateMul:1.20, mutationDropMul:2, vaneSpeaks:true },
  },
};

// ---------- COMBAT: HIT-STOP ----------
// ⚑ Smash Ultimate shape: flat floor + damage term + cap
export const HITSTOP = {
  formula: (dmg) => Math.min(18, Math.max(3, 3 + 0.55 * dmg)),   // in 60fps frames
  toTicks: (f60) => Math.round(f60 / 2),
  // ⚠️⚠️ THIS NUMBER DID NOT DO WHAT ITS OLD COMMENT SAID. It was measured from
  // the START of the previous freeze, and a GLOBAL freeze is 4-8 ticks long, so
  // "one per 250ms" bought a ceiling of five frozen ticks in every eight — a 62%
  // duty cycle. Measured in play: a pistol froze the whole sim on 18% of ticks
  // and the LOBBER on 46%, which is what "whenever you fire it locks the
  // character" is. The gap is now measured from the END of the freeze.
  GLOBAL_GAP_MS: 900,       // quiet time AFTER a global freeze before another may start
  // A RENDER hold costs the renderer up to two frames, and crowdChip is RENDER —
  // the torch requested 201 holds in 600 ticks, one per burning body. Rate-limit
  // the REQUEST, not just the renderer's response to it.
  RENDER_GAP_MS: 250,
  // ⚠️ GLOBAL is for BEATS, not for chip damage. Four of these used to be GLOBAL
  // and all four fire continuously in a horde game — every grenade, every body
  // bouncing off another body, every elite swing, and every one of the five
  // hundred hollows that touches you. Stopping the whole room for those is not
  // impact, it is the game hitching. Two survive: the throw, which is a move you
  // chose to make, and an elite dying, which is what the fight was for.
  BY_EVENT: {            // f60,  scope
    crowdChip:   [ 2, 'RENDER'],   // sub-tick: hold interpolation alpha, don't touch sim
    lightJab:    [ 4, 'LOCAL' ],
    medium:      [ 6, 'LOCAL' ],
    heavy:       [ 9, 'LOCAL' ],   // was GLOBAL — the lobber froze the sim on 46% of ticks
    grabConnect: [ 5, 'LOCAL' ],
    throwImpact: [12, 'GLOBAL'],   // your big deliberate move: keep the punctuation
    bodyToBody:  [ 8, 'LOCAL' ],   // was GLOBAL — two crowd members touching is not a beat
    eliteHit:    [10, 'LOCAL' ],   // was GLOBAL — a duel lands a lot of these
    eliteDeath:  [16, 'GLOBAL'],   // + 0.25s slow-mo @ 0.35x — the beat the fight builds to
    playerHit:   [ 8, 'RENDER'],   // was GLOBAL — see below
  },
  // ⚠️ playerHit is RENDER, not LOCAL. LOCAL would freeze the VICTIM, and in this
  // one case the victim is the player, so a chip hit would take your controls away
  // for four ticks. The hit already reads: screen shake, the flash, the iframe
  // flicker. It does not also need to stop you walking.
  MUL: { crowdVictim:0.5, eliteVictim:1.3, finishingBlow:1.5 },
};

// ⚑ How much of your walking speed you keep DURING an attack. Committing to a
// swing is melee's whole trade and it stays expensive; a gun's whole trade is
// that it happens while you keep moving, and it was paying the melee price.
//
// Measured while holding fire into a live crowd, as a fraction of a free walk:
// fists 25%, lobber 27%, sidearm 45%. A pistol should not cost you half your
// speed for as long as you keep shooting — and because a gun re-enters RECOVER
// every shot, "as long as you keep shooting" was permanent.
export const DRIFT = {
  meleeWindup:   0.38,   // was 0.22 — you lean into the swing, you are not planted
  meleeRecover:  0.70,   // was 0.55
  rangedRecover: 0.92,   // was 0.55 — a gun barely slows you at all
};

// ---------- COMBAT: SCREEN SHAKE (view-only) ----------
// ⚑ Eiserloh trauma model. CUBIC, not quadratic. Perlin, not random.
export const SHAKE = {
  CURVE:        3,          // trauma^3 — crushes the low end so crowd hits never twitch
  DECAY:        1.6,        // per second, LINEAR
  MAX_OFFSET:   14,         // px @1080p
  MAX_ANGLE:    1.2,        // degrees — keep low, roll is the nausea trigger
  FREQ:         22,         // perlin sample rate
  PER_FRAME_ADD_BUDGET: 0.15,   // 🔴 THE critical guard. Sum requests, apply min(sum, 0.15)
  ADD: {
    crowdChip:0.00, light:0.05, medium:0.10, heavy:0.22, crowdKill:0.03,
    grab:0.08, bodyToBody:0.18, eliteHit:0.26, playerHit:0.30,
    throwImpact:0.38, slam:0.55, eliteDeath:0.60, playerDeath:0.85,
  },
  DIRECTIONAL_KICK_PX: [6, 10],
  KICK_EASE_MS: 180,
};

// ---------- COMBAT: KNOCKBACK ----------
// ⚑ Smash two-term: BASE + GROWTH * (accumulatedDamage/100). Crowd = BASE only.
export const KNOCKBACK = {
  jab:      { base: 2.0, growth:0,   hitstun:2  },
  finisher: { base: 5.5, growth:0.4, hitstun:4  },
  heavy:    { base: 8.0, growth:0.8, hitstun:6  },
  launcher: { base: 7.0, growth:0.6, hitstun:8, vertical:6.0 },
  slam:     { base: 4.0, growth:0,   hitstun:7, radial:true },
  throw:    { base:22.0, growth:0,   hitstun:12 },
  WEIGHT:   { crowd:60, crowdHeavy:100, elite:220, boss:400 },
  speedFrom: (kb, weight) => kb * (100 / (weight + 100)),
  DECAY_PER_TICK: 0.102,    // ⚑ Smash 0.051/f60 × 2
  hitstunFrom: (kb) => Math.round(kb * 0.4 / 2),   // KEEP COUPLED or juggles break
  STRIKE_ASSIST_K: 0.45,    // ⚑ GoW: blend launch vector screen-inward so bodies stay in frame
};

// ---------- COMBAT: THROWN BODIES (the core toy) ----------
export const THROW = {
  PROJECTILE_MIN_SPEED: 6.0,     // below this it's a ragdoll prop
  DAMAGE: (speed) => 8 + 0.6 * speed,
  SPEED_LOSS_PER_VICTIM: 0.35,
  MAX_VICTIMS: 4,                // prevents lane-clearing degeneracy
  SELF_DAMAGE_FRACTION: 0.5,
  WALL_BOUNCE: { minSpeed:10, restitution:0.55, trauma:0.20, hitstunBonus:4, damage:6 },
  ANIM_MS: { crowd:350, elite:900 },   // ⚑ GoW scales finisher length by enemy rarity
};

// ---------- COMBAT: ATTACK TOKENS (the anti-mush system) ----------
// ⚑ Beyond the Kung-Fu Circle (two weighted pools) + GoW aggression tokens
export const TOKENS = {
  CAPACITY: { easy:[12,7], normal:[16,10], hard:[22,14], superhero:[28,18] },  // [grid, attack]
  WEIGHT: {                      // [gridWeight, attackWeight] — NEVER change per difficulty
    crowdMelee:[2,2], crowdHeavy:[3,4], ranged:[2,3], elite:[6,6], boss:[10,8],
  },
  RING: { attack:1.6, approach:4.0, loiter:9.0 },   // radii in body widths
  RELEASE_ON_LAUNCH: true,       // continuous rotation, not a static front rank
  POWER_PLAY_HOLD_MS: 500,       // ⚑ interrupted attacker KEEPS tokens — interrupting buys space
  GRAB_RELEASES_TOKEN: true,
  COOLDOWN: { perEnemy:[2.0,3.0], perArchetypeMs:600, globalMs:220 },
  RESCORE_HZ: 2,
};

// ---------- COMBAT: INPUT ----------
export const INPUT = {
  BUFFER_MS: { attack:150, dodge:133, grab:150, throwDir:200 },
  GRAB_COYOTE_MS: 100,
  COMBO_WINDOW_MS: 267,
  DODGE_CANCEL_AT: 0.40,         // fraction of recovery
  MAX_LAG_MS: 100,               // press → visible
  BUFFER_LAST_ONLY: true,        // 🔴 never a queue
  SOFT_LOCK: {
    W_STICK:1.00, W_DIST:0.50, W_SCREEN:0.30, W_PREV:0.25,
    CONE_DEG:60, CONE_NEUTRAL_DEG:110, RANGE_BW:3.5,
    SUCK_SPEED:10.0,
    GRAB_CONE_DEG:40, GRAB_RANGE_BW:2.0,
  },
};

// ---------- TELEGRAPHS ----------
// ⚑ 265ms is the reaction floor for ONE stimulus. Add +200-250ms crowd penalty.
export const TELEGRAPH_F60 = {
  crowdMelee:14, crowdHeavy:26, eliteStandard:32, eliteMustDodge:45, boss:55,
};

// ---------- ENEMIES ----------
export const ENEMY = {
  hollow:      { hp:12, speed:2.6, tokens:'crowdMelee' },
  sprinter:    { hp: 8, speed:5.2, tokens:'crowdMelee' },
  bloater:     { hp:30, speed:1.8, tokens:'crowdHeavy', cloudRadius:3.0, cloudSec:6 },
  clinger:     { hp:16, speed:3.4, tokens:'crowdHeavy', slow:0.5, shakeToBreak:4 },
  chorus:      { hp:20, speed:2.2, tokens:'ranged', summonCount:12, summonCd:9 },
  relayHusk:   { hp:40, speed:0,   tokens:null, spreadPerTick:1 },
};

// ---------- PACING (⚑ Left 4 Dead director) ----------
export const PACING = {
  SUSTAIN_PEAK_SEC: [3, 5],
  RELAX_SEC:        [30, 45],
  SPAWN_BEHIND_FRACTION: 0.75,
  MISSION_ARC_SEC: { build1:50, peak1:15, relax1:30, peak2:20, relax2:40, finalPeak:40 },
};

// ---------- THE CITY ----------
export const CITY = {
  DISTRICTS: 9,
  INFECTION_MAX: 5,
  LIGHTS_START: 4,                  // ⚑ Into the Breach grid power — a currency you SPEND
  ROT_PER_MISSION_UNVISITED: 1,
  RELAY_SPAWNS_AT_INFECTION: 3,
  RESCUE_CLOCK_SLOW_PER_10: 0.02,   // cumulative
  RESCUE_CLOCK_SLOW_CAP: 0.30,
  MISSIONS_BEFORE_FINALE: 5,        // then the player CHOOSES to push or end
  MISSION_SEC: [180, 360],
  RUN_TARGET_MIN: [25, 35],
  LOSS_TARGET_MIN: [8, 12],         // ⚑ StS ratio: cheap loss, expensive win (23min vs 64min)
};

// ---------- THE REGISTRY ----------
export const REGISTRY = {
  RETURN_EVERY_N_RUNS: [3, 5],
  MAX_PER_RUN: 1,
  NERF: { mutationsKept:3, hpScalesToCurrentRun:true, signatureWarped:true },
  DROPS_LOOT: false,                // 🔴 NON-NEGOTIABLE. See §8.4 (the Nioh trap).
  ABSOLVE_COST: ['mutationRank', 'maxHp25pct', 'halfSalvage'],
};

// ---------- META ----------
export const META = {
  MIX: { unlocks:0.70, offerQuality:0.30, rawStats:0.00 },
  ASSIST: { name:'THE EDITOR’S MERCY', base:0.20, perDeath:0.02, cap:0.80 },  // ⚑ Hades God Mode
  INK_MAX: 60,
  INK_GATES: [2, 4, 6, 10, 14, 20, 28, 40],
  LOADOUT_FAMILIES: 3,              // 🔴 the pool-dilution fix — decided up front
};

// ---------- AUDIO ----------
// ---------- MUSIC (view-only; the sim never knows) ----------
export const MUSIC = {
  GAIN: 0.34,          // a bed, not a soundtrack
  CUTOFF_HZ: 1150,     // ⚠️ load-bearing: above ~1.2k it fights the hit transients
  BAR_SEC: 8,          // one chord per bar; 32s round the loop
  LOOKAHEAD: 1.5,      // schedule ahead, never per frame
  DUCK_STRENGTH: 1.1,  // how hard the fight pushes the score down
};

export const AUDIO = {
  MAX_IMPACT_VOICES: 5,
  DEDUPE_MS: 50,                    // 🔴 highest-value single fix
  // ⚠️ ±2.5 SEMITONES OF RANDOM PITCH IS A MELODY. On a pitched square wave
  // firing ~8 times a second, this stopped being variation and became an atonal
  // tune — reported from a playtest as "the background music is awful" about a
  // game with no music in it. Impacts now vary in GAIN and timbre, not pitch;
  // only the unpitched noise layers still use this.
  PITCH_SEMITONES: 0.35,
  GAIN_JITTER: 0.15,
  VARIANTS_PER_CLASS: 4,
  DUCK_DB: -5, DUCK_MS: 200, DUCK_ATTACK_MS: 30,
  SUB_LAYER_EVENTS: ['heavy','throw','eliteDeath','slam'],
  // 🔴 same-frame coalescing: bucket by type, ONE voice, gain = min(1, base*sqrt(count))
  COALESCE: true,
};

// ============================================================
// ===== DERIVED ==============================================
// Below this line: values Appendix A implies but does not state, and the
// M1 encounter-tuning knobs. Nijman's steps 2-4 (enemy HP, how many, rate of
// attack, accuracy) live at the top of ENCOUNTER on purpose — they are the
// first numbers to move when combat feels mushy, and screen shake is #15 of 31.
// ============================================================

// ⚠️ Gas does not shove. The bloater cloud dealt its 1-damage ticks through the
// normal damage() path, and the attached 'jab' knockback — 4 pushes a second,
// always away from the cloud's centre — quietly ejected every hollow before the
// damage mattered. Measured: 0 of 5 victims dead after a full 6-second cloud
// that dealt them 30 points of nominal damage. A kill zone that functions as a
// repellent. hitstun 1 stays: one staggered tick per hit reads as choking.
KNOCKBACK.none = { base: 0, growth: 0, hitstun: 1 };

export const DT = 1 / SIM.TICK_HZ;                       // 0.0333… s per sim tick
export const secToTicks = (s) => Math.round(s * SIM.TICK_HZ);
export const msToTicks  = (ms) => Math.round(ms * SIM.TICK_HZ / 1000);
export const f60ToTicks = (f) => Math.round(f / 2);       // 60fps frames → 30Hz ticks
export const bw = (n) => n * SIM.BW;                      // body widths → world units

// ---------- THE ARENA ----------
// Flow field is ARENA_CELLS² (128²). One flow cell is 0.75 world units, so the
// arena is 96×96 units ≈ 107 body widths across. Big enough that 500 hollows
// converge from off-screen; small enough that they arrive.
export const WORLD = {
  CELL:        0.75,                                     // world units per flow cell
  SIZE:        SIM.ARENA_CELLS * 0.75,                   // 96 world units square
  HASH_CELL:   SIM.BW,                                   // 2 × agent radius — optimal for uniform agents
  AGENT_R:     SIM.BW * 0.5,                             // 0.45
  PLAYER_R:    SIM.BW * 0.62,
  WALL_COST:   255,                                      // impassable marker in the cost grid
};

// ---------- ENCOUNTER (Nijman's order — tune these FIRST) ----------
export const ENCOUNTER = {
  HOLLOW_HP:          12,       // ⚑ Appendix A. Brick's jab kills in one.
  HOLLOW_SPEED:       2.6,      // world units/s — slower than the player's 3.4 by design
  TARGET_ALIVE:       500,      // M1 target population
  SPAWN_PER_SEC:      26,       // refill rate once the population dips
  SPAWN_RING_MIN:     18,       // world units from the player — off-screen
  SPAWN_RING_MAX:     34,
  SPAWN_BEHIND_FRAC:  0.75,     // ⚑ L4D
  HOLLOW_DAMAGE:      4,
  HOLLOW_ACCURACY:    0.72,     // ⚑ Nijman step 4: enemies that miss make the player feel fast
  HOLLOW_ATTACK_RANGE: 1.35,    // body widths — must exceed RING.attack (1.6bw) contact slop
  ATTACK_ACTIVE_F60:  6,        // frames the hollow's swing can connect
  ATTACK_RECOVER_F60: 20,
  CONTACT_PUSH:       6.0,      // hollows shove, they do not clip
};

// ---------- BRICK (the M1 chassis) ----------
export const BRICK = {
  HP:             CHASSIS.brick.hp,
  SPEED:          CHASSIS.brick.speed,
  MASS:           CHASSIS.brick.mass,
  ARC_DEG:        CHASSIS.brick.arc,      // 120
  REACH_BW:       CHASSIS.brick.reach,    // 2.2
  CHARGE_SPEED:   CHASSIS.brick.charge,   // 6.0
  CHARGE_TIME:    0.45,                   // seconds of charge travel
  CHARGE_CD:      2.4,
  CHARGE_DAMAGE:  18,
  // 3-hit combo: two jabs into a finisher. Damage is set so a jab one-shots a
  // hollow (hp 12) — Nijman step 2, and the reason the crowd feels like paper.
  COMBO: [
    { dmg:14, windupF60:5,  activeF60:4, recoverF60:9,  kb:'jab',      arcMul:1.00, reachMul:1.00, hitstop:'lightJab' },
    { dmg:14, windupF60:5,  activeF60:4, recoverF60:10, kb:'jab',      arcMul:1.05, reachMul:1.05, hitstop:'medium'   },
    { dmg:26, windupF60:9,  activeF60:6, recoverF60:20, kb:'finisher', arcMul:1.35, reachMul:1.25, hitstop:'heavy'    },
  ],
  GRAB_WINDUP_F60:  4,
  GRAB_RECOVER_F60: 6,
  CARRY_SPEED_MUL:  0.82,       // ⚑ SoR4: you can WALK while holding. A grab that roots you is a punishment.
  THROW_WINDUP_F60: 4,
  THROW_RECOVER_F60: 8,         // crowd throw ≤ 0.35s total ⚑ GoW finisher pacing
  IFRAME_ON_HIT_F60: 18,        // after taking a hit, so a crowd can't chain-lock you
  HURT_COOLDOWN_F60: 24,
};

// ---------- ENTITY TYPES / STATES (ids, not strings — they live in Uint8Arrays) ----------
export const TYPE = { NONE:0, PLAYER:1, HOLLOW:2, RELAY:3, BARRIER:4,
  CIVILIAN:5, SHELTER:6, CACHE:7, TURNED:8 };
export const TIER = { A:0, B:1, C:2, DEAD:3 };

// ⚠️ Indexed by TYPE, and the reason these exist is a real bug: every hit test in
// M1-M3 was written as `type !== HOLLOW && type !== RELAY`, so the moment M4 added
// a TURNED hero the player's swings passed straight through it — 900 hp, zero
// damage taken, and the fight was unwinnable. Any new hittable type is one entry
// in a table here, not a hunt through nine call sites.
//                                     NONE PLR HOLL RELAY BARR CIV SHEL CACHE TURNED
export const STRIKEABLE = new Uint8Array([0,  0,  1,   1,    0,   0,   0,   0,    1]);
export const BODY       = new Uint8Array([0,  0,  1,   0,    0,   0,   0,   0,    1]);

// ---------- M5c: THE TURNED (§6.2) ----------
// ⚠️ FIRST-DRAFT NUMBERS. The bible specifies the exploits, not the stats — every
// value here was reasoned from the fodder table and the player's damage output,
// and none of it has met a human. The EXPLOITS are the spec; the numbers are mine.
export const ELITE = { BRICK:0, SPEEDSTER:1, BLASTER:2, WARDEN:3, STALKER:4 };
export const ELITE_ORDER = ['brick', 'speedster', 'blaster', 'warden', 'stalker'];
export const ELITE_VULN = 2.0;      // damage multiplier while an elite is in RECOVER
export const ELITES = {
  // "Throws vehicles, immune to knockback. Bait its throw into its own horde."
  brick: { name: 'CINDERWALL', hp: 1500, speed: 2.0, reach: 2.2, swat: 24, swatEvery: 2.4,
    throwEvery: 5.5, throwWindup: 0.9, wreckSpeed: 15, wreckRange: 20, wreckR: 2.6,
    wreckDmg: 32, wreckCrowdDmg: 70, recoverSec: 1.8, firstIn: 2.5 },
  // "Closes any gap instantly. It cannot steer — bait it into a wall."
  speedster: { name: 'AFTERIMAGE', hp: 700, cruise: 4.4, orbit: 9, reach: 1.6, swat: 12,
    swatEvery: 2.0, dashEvery: 3.4, windupSec: 0.55, dashSpeed: 15, dashRange: 17,
    dashDmg: 20, trailDps: 24, trailSec: 1.0, stunSec: 2.4, firstIn: 2.0 },
  // "Uncontrolled sweeping beam. The beam carves its own horde."
  blaster: { name: 'DAWNSIGHT', hp: 950, speed: 2.4, holdAt: 8.5, reach: 1.8, swat: 14,
    swatEvery: 2.2, sweepEvery: 7.0, windupSec: 0.8, sweepSec: 2.6,
    sweepArc: 27307 /* 150° in brads */, beamRange: 12, beamDpsPlayer: 30,
    beamDpsCrowd: 240, ventSec: 2.2, firstIn: 2.5 },
  // "Throws barriers up around YOU. Break them from inside, or throw a hollow through."
  warden: { name: 'HOUSEKEEPER', hp: 850, speed: 3.2, holdAt: 10, reach: 1.8, swat: 14,
    swatEvery: 2.2, boxEvery: 9, windupSec: 0.7, boxDist: 2.3, barrierHp: 50,
    barrierSec: 5, recoverSec: 1.4, firstIn: 3.0 },
  // "Invisible, appears only to strike. The horde parts around it."
  stalker: { name: 'QUIETUS', hp: 650, speed: 5.0, orbit: 8, reach: 1.8,
    strikeEvery: 4.5, windupSec: 0.6, strikeDmg: 24, recoverSec: 1.5,
    partRadius: 3.5, firstIn: 3.0 },
};

// ---------- M5: FODDER ARCHETYPES ----------
// ⚑ §6.1: Smashers by the hundred, and a handful whose JOB is to change what you
// are looking at. Indexed tables, because the hot loops read these per agent per
// tick and an object lookup there is a hidden hash every 30Hz × 2000.
export const ARCH = { HOLLOW:0, SPRINTER:1, BLOATER:2, CLINGER:3, CHORUS:4 };
export const ARCH_ORDER = ['hollow', 'sprinter', 'bloater', 'clinger', 'chorus'];
export const ARCH_HP    = new Int16Array([ENEMY.hollow.hp, ENEMY.sprinter.hp, ENEMY.bloater.hp, ENEMY.clinger.hp, ENEMY.chorus.hp]);
export const ARCH_SPEED = new Float32Array([ENEMY.hollow.speed, ENEMY.sprinter.speed, ENEMY.bloater.speed, ENEMY.clinger.speed, ENEMY.chorus.speed]);
export const ARCH_GRIDW = new Uint8Array([
  TOKENS.WEIGHT.crowdMelee[0], TOKENS.WEIGHT.crowdMelee[0],
  TOKENS.WEIGHT.crowdHeavy[0], TOKENS.WEIGHT.crowdHeavy[0], TOKENS.WEIGHT.ranged[0]]);
export const ARCH_ATKW  = new Uint8Array([
  TOKENS.WEIGHT.crowdMelee[1], TOKENS.WEIGHT.crowdMelee[1],
  TOKENS.WEIGHT.crowdHeavy[1], TOKENS.WEIGHT.crowdHeavy[1], TOKENS.WEIGHT.ranged[1]]);
export const ST = {
  IDLE:0, SEEK:1, LOITER:2, APPROACH:3, WINDUP:4, ACTIVE:5, RECOVER:6,
  HITSTUN:7, GRABBED:8, THROWN:9, TUMBLE:10, DEAD:11,
  CLING:12,        // M5: a clinger attached to the hero — must be shaken
};

// ---------- M2: THE STAT BLOCK ----------
// Every number a mutation can move. The sim reads these instead of the constants
// above, so a card changes behaviour without any card-specific code in the hot
// path. Recomputed only when the build changes — never in a tick.
export const STAT = {
  DAMAGE_MUL: 0, REACH_MUL: 1, ARC_MUL: 2, ATTACK_SPEED_MUL: 3,
  MOVE_SPEED_MUL: 4, MAX_HP: 5, DAMAGE_TAKEN_MUL: 6, KNOCKBACK_MUL: 7,
  THROW_SPEED_MUL: 8, THROW_VICTIMS_ADD: 9, THROW_DAMAGE_MUL: 10,
  GRAB_RANGE_MUL: 11, ABILITY_CD_MUL: 12, ABILITY_DAMAGE_MUL: 13,
  AURA_RADIUS: 14, AURA_DPS: 15, HEAL_PER_KILL: 16, ITEM_HEAL_MUL: 17,
  FORTUNE: 18, CORRUPTION_MUL: 19, ELITE_RATE_MUL: 20, DROP_MUL: 21, MAX_HP_MUL: 22,
  COUNT: 23,
};

// Behaviours a card switches ON. A bitfield, so checking one in the tick is a
// single mask test.
export const FLAG = {
  LAUNCH_ON_FINISH: 1 << 0,
  CHAIN_KILL: 1 << 1,
  THROW_EXPLODES: 1 << 2,
  ABILITY_TRAIL: 1 << 3,
  SPEED_DAMAGE: 1 << 4,
  SCENT: 1 << 5,          // Stigma 25 — hollows track you across the district
  HUNGER: 1 << 6,         // Stigma 50
  CHORUS: 1 << 7,         // Stigma 75
  HP_PER_KILL: 1 << 8,
  AURA_SELF_HARM: 1 << 9,
  SHOCKWAVE: 1 << 10,
};

// Base values for the stat block before any card touches it.
export const STAT_BASE = new Float32Array(STAT.COUNT);
STAT_BASE[STAT.DAMAGE_MUL] = 1;
STAT_BASE[STAT.REACH_MUL] = 1;
STAT_BASE[STAT.ARC_MUL] = 1;
STAT_BASE[STAT.ATTACK_SPEED_MUL] = 1;
STAT_BASE[STAT.MOVE_SPEED_MUL] = 1;
STAT_BASE[STAT.MAX_HP] = 0;              // additive on top of the chassis
STAT_BASE[STAT.DAMAGE_TAKEN_MUL] = 1;
STAT_BASE[STAT.KNOCKBACK_MUL] = 1;
STAT_BASE[STAT.THROW_SPEED_MUL] = 1;
STAT_BASE[STAT.THROW_VICTIMS_ADD] = 0;
STAT_BASE[STAT.THROW_DAMAGE_MUL] = 1;
STAT_BASE[STAT.GRAB_RANGE_MUL] = 1;
STAT_BASE[STAT.ABILITY_CD_MUL] = 1;
STAT_BASE[STAT.ABILITY_DAMAGE_MUL] = 1;
STAT_BASE[STAT.AURA_RADIUS] = 0;
STAT_BASE[STAT.AURA_DPS] = 0;
STAT_BASE[STAT.HEAL_PER_KILL] = 0;
STAT_BASE[STAT.ITEM_HEAL_MUL] = 1;
STAT_BASE[STAT.FORTUNE] = 1;
STAT_BASE[STAT.CORRUPTION_MUL] = 1;
STAT_BASE[STAT.ELITE_RATE_MUL] = 1;
STAT_BASE[STAT.DROP_MUL] = 1;
STAT_BASE[STAT.MAX_HP_MUL] = 1;

// ---------- M2: AGGRO ----------
// Without SCENT, a hollow past this range has not noticed you and stands idle.
// This is what gives Stigma 25 teeth: in M1 every hollow tracked you globally,
// so "hollows track you across the whole district" would have been a no-op.
export const AGGRO = {
  RADIUS: 26,          // world units
  NOISE_RADIUS: 15,    // a kill or a throw wakes this much of the room
  STICKY: true,        // once awake, always awake
};

// ---------- M2: THE MISSION ----------
// ⚠️ MEASURED, THEN RETUNED. First values were RELAY_HP 260 at RELAY_MIN_DIST 26.
// A bot walking straight at the relay and swinging took 27 seconds to arrive and
// 4 to kill it, arriving with 4 health out of 140 — the mission was "walk exactly
// as far as you can survive", and the objective itself was a formality.
//
// The reason it plays that way is worth knowing before touching any of this: the
// attack-token pools cap concurrent attackers at ~3 REGARDLESS of crowd size, so
// incoming damage is near-constant whether 180 hollows are on screen or 500. The
// same bot survived at 500 and died at 180, because the 180 run's relay happened
// to spawn further away. Crowd size is spectacle; TIME UNDER FIRE is difficulty.
//
// So: shorter walk, much tougher relay. The fight happens AT the objective, which
// is also what §7.4 describes — a purge is a density spike, not a commute.
export const MISSION = {
  TYPE: 'purge',                 // the one type M2 ships
  RELAY_HP: 520,
  RELAY_HP_PER_MISSION: 160,
  RELAY_MIN_DIST: 18,            // spawns this far from the player
  BEFORE_FINALE: CITY.MISSIONS_BEFORE_FINALE,
  SALVAGE_PER_MISSION: 20,

  // ⚠️ MEASURED. Without this the run has NO health economy: you start with 140,
  // the crowd deals a flat ~5.6/sec whenever you are in contact, and nothing ever
  // gives health back — so a run is hard-capped at ~25 seconds of contact TOTAL,
  // across all five missions. Healing on a clear makes the MISSION the unit of
  // risk, which is what a mission-based roguelike wants and what §7.5's Roost is
  // for. Not to full: a partial heal keeps attrition across the run real.
  HEAL_ON_CLEAR: 0.55,
};

// ---------- M3: SIGNATURES ----------
// ⚑ §3.5. One button, long cooldown, screen-changing. Signatures are what
// mutations mostly act on, which is why Brick/Bramble and Brick/Gravity play
// nothing alike. Six at first playable, ten by 1.0.
//
// Every one of these has to pass the LEGIBILITY RULE (§3.1 rule B): if the choice
// does not visibly change the screen at 400 enemies, it is not a creator choice.
// So each row names the SHAPE it makes, and the shape is the acceptance test.
export const SIGNATURE = {
  arc:       { name:'ARC',       cd: 9, jumps:8,  damage:26, range:5.2,  shape:'a branching tree of death' },
  cryo:      { name:'CRYO',      cd:11, radius:5, damage:8,  freeze:2.4, shatter:34, shape:'a pause, then a spray' },
  gravity:   { name:'GRAVITY',   cd:13, radius:7, pull:1.05, hold:0.9,  release:16, shape:'the horde becomes one ball' },
  pyre:      { name:'PYRE',      cd:10, radius:2.6, dps:30, life:6, spreads:true, shape:'a wildfire you steer' },
  sonic:     { name:'SONIC',     cd: 8, radius:8, coneDeg:70, damage:14, knock:9, stun:1.2, shape:'clears a wedge' },
  bramble:   { name:'BRAMBLE',   cd:12, radius:5.5, root:3, damage:10,   shape:'freezes the geometry of the fight' },
};
export const SIGNATURE_ORDER = ['arc', 'cryo', 'gravity', 'pyre', 'sonic', 'bramble'];

// ---------- M3: GROUND HAZARDS ----------
// Persistent areas — PYRE's fire, GRAVITY's well. Not entities: they have no
// body, no separation and no tokens, so they live in their own small fixed arrays
// and cost one loop over 48 slots.
export const HZ = { CAP: 48, FIRE: 1, WELL: 2, CLOUD: 3 };

// ---------- M3: ORIGINS ----------
// ⚑ §3.4. "Near-worthless mechanically, enormous fictionally, one click." Each
// does three jobs: a light wrinkle, a name/palette bias, and it decides what you
// become when you fall — 6 origins × the corruption system = 6 returning-enemy
// archetypes for zero extra design.
export const ORIGIN_ORDER = ['bloomborn', 'labmade', 'graft', 'rig', 'relic', 'survivor'];
export const ORIGIN_KIT = {
  bloomborn: { label:'BLOOM-BORN', perOffer:4, corruptionMul:1.25,
    blurb:'It was always in you. Tonight it woke up.', fallen:'THE RADIANT' },
  labmade:   { label:'LAB-MADE', guaranteedClean:1,
    blurb:"Vane's clinic had a file on you.", fallen:'THE SPECIMEN' },
  graft:     { label:'GRAFT', randomAssign:true, tierBonus:1,
    blurb:'Something alien is wearing you.', fallen:'THE PASSENGER' },
  rig:       { label:'RIG', mutates:false, statMul:1.20,
    blurb:'You built it in a garage.', fallen:'THE WRECK' },
  relic:     { label:'RELIC', corruptionPerMin:2, freeHollowed:1,
    blurb:"You picked up something you shouldn't have.", fallen:'THE RELIQUARY' },
  survivor:  { label:'SURVIVOR', startCorruption:25, stigmaImmune:2, ignoredBelow:0.15,
    blurb:"You were exposed and you didn't turn.", fallen:'THE FIRST' },
};

// ---------- SIM→VIEW EVENT CHANNEL ----------
// The sim never calls the renderer. It writes fixed-width records into a
// preallocated ring buffer and the view drains it. One-directional, zero-alloc.
export const EV = {
  HIT:0, KILL:1, GRAB:2, THROW:3, BODY_BODY:4, WALL_BOUNCE:5,
  PLAYER_HIT:6, SWING:7, CHARGE:8, SPAWN:9, PLAYER_DEATH:10,
  // M2
  RELAY_HIT:11, RELAY_DOWN:12, CORRUPTION:13, STIGMA:14, MISSION_DONE:15,
  CARD_TAKEN:16, HEAL:17, AURA_TICK:18, CHAIN:19, SHOCKWAVE:20, TURNED:21,
  // M3
  SIGNATURE:22, FREEZE:23, SHATTER:24, ROOT:25, WELL:26, FIRE:27,
  BEAM:28, BLINK:29, LEAP:30, BARRIER:31, BACKSTAB:32,
  // M4
  RESCUED:33, CACHE_TAKEN:34, WAVE:35, TURNED_SWING:36, CIV_DOWN:37, SHELTER_HIT:38,
  MISSION_FAILED:39,
  // M5 weapons
  SHOT:40, TRACER:41, SHELL:42, BLAST:43, FLAME:44,
  // M5 fodder
  SCREAM:45, CLING:46, SHAKEOFF:47, CLOUD:48,
  // M5c the turned
  SPEAK:49, ELITE_DOWN:50, WRECK:51, SWEEP:52, BOX:53,
  // co-op
  REVIVE:54,
};

// ⚑ CO-OP. A hero at 0 hp is DOWN, not dead — the run only ends when the last
// one falls. Three seconds is long enough that reviving in the open is a real
// decision (you are not swinging, and the horde does not stop) and short enough
// that it is worth trying. 40% is deliberately not a full heal: picking someone
// up twice in a row should be worse than not letting them fall.
export const COOP = {
  REVIVE_R: 2.2,          // world units, roughly a body and a half
  REVIVE_SEC: 3,
  REVIVE_HP_FRAC: 0.4,
  REVIVE_IFRAME_F60: 60,  // one second of grace or they fall again instantly
};
export const EV_CAP = 512;      // records per tick; overflow is dropped, never grown
export const EV_STRIDE = 6;     // type, x, y, dirBrad, magnitude, subject
