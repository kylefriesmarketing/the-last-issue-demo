// The authored art, loaded once at boot.
//
// ⚑ M1 shipped with zero authored assets ON PURPOSE (see atlas.js) — if throwing
// a body into a crowd isn't fun with rectangles, art can't save it. That bet has
// now been settled by playtests, so this is the art pass, and it is deliberately
// aimed at the places the player looks LONGEST rather than at the arena:
//
//   the title           you look at it before you have anything else to look at
//   the run-end cover   the one thing the game asks to be screenshotted
//   the offer cards     you stop the game to read them
//   the ground          it is under every single frame
//   the elite busts     the only enemy the game gives a name to
//
// ⚠️ NOT the hollows. They render at ~1.9 world units with the camera at 22px
// per unit — a 40px sprite, five hundred at once — and the renderer TINTS them
// per token state. §5.7: at that count the readable channels are silhouette,
// outline and state colour. Painted 40px art would read as mush AND would cost
// the tint channel, which is real information. The procedural atlas stays.

const BASE = './assets/';

// ⚑ Every arena gets its OWN surface. Six maps sharing two textures was the first
// cut, and it made the districts read as the same place with the walls moved.
export const MAPS = ['plaza', 'yards', 'rows', 'halls', 'tunnels', 'spire'];

// Outdoor maps are roofed by rooftops, indoor maps by structure. Both wall
// textures are generated MUCH darker than any floor on purpose — see paintArena.
export const WALL_FOR = {
  plaza: 'roof', yards: 'roof', rows: 'roof',
  halls: 'struct', tunnels: 'struct', spire: 'struct',
};

export const ART = {
  ground: {},        // map key -> Image
  wall: {},          // 'roof' | 'struct' -> Image
  grain: null,       // newsprint + halftone, multiplied over the cover last
  covers: [],        // the comic-cover background plates — one is picked per run
  props: null,       // 5x2 atlas: the five props, then the five turned
  ready: false,
};

// ⚑ The props atlas, in order. A 5-wide, 192px-cell sheet; these names shadow
// the procedural frames of the same name in atlas.js.
//
// ⚠️ THE ART IS NEAR-GREYSCALE ON PURPOSE, and this is not a style choice. The
// renderer TINTS every one of these at draw time, and for the five turned the
// tint is the telegraph: red on WINDUP means an attack is coming, cream on
// RECOVER means this is the punish window. That is the single most important
// readability channel in an elite fight. Saturated art would multiply the
// telegraph into mud. Colour comes from code here, exactly as it does for the
// five hundred hollows.
export const PROP_CELLS = [
  'relay', 'shelter', 'cache', 'slab', 'civilian',
  'eliteBrick', 'eliteSpeedster', 'eliteBlaster', 'eliteWarden', 'eliteStalker',
];
export const PROP_COLS = 5;
export const PROP_CELL = 192;

function one(src) {
  return new Promise((resolve) => {
    const img = new Image();
    // ⚠️ resolve on BOTH paths. A missing texture must degrade to the procedural
    // floor, never hang the boot — this is awaited before the first frame.
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function loadArt() {
  // ⚠️ Loaded EAGERLY, all of it, before the first paintArena. Lazy per-district
  // loading would save ~1MB on a first visit and cost a repaint path plus a
  // window where the arena is a checkerboard — and paintArena is not async. The
  // whole set is ~4MB next to pixi's own 800KB; it is one load, once.
  const [grain, cover, cover2, props, roof, struct, ...grounds] = await Promise.all([
    one(`${BASE}grain.jpg`),
    one(`${BASE}cover.jpg`),
    one(`${BASE}cover2.jpg`),
    one(`${BASE}props.png`),
    one(`${BASE}wall-roof.jpg`),
    one(`${BASE}wall-struct.jpg`),
    ...MAPS.map((m) => one(`${BASE}ground-${m}.jpg`)),
  ]);
  ART.grain = grain;
  ART.covers = [cover, cover2].filter(Boolean);
  ART.props = props;
  ART.wall.roof = roof;
  ART.wall.struct = struct;
  MAPS.forEach((m, i) => { ART.ground[m] = grounds[i]; });
  ART.ready = true;
  return ART;
}

// ⚠️⚠️ MEASURED mean luminance of each packed ground, sampled from the shipped
// JPEG (tools: every 16th pixel, Rec.709 weights). The six surfaces came back
// spanning 79 to 163 — a 2x spread — and the crowd is drawn LIGHT GREY, so on
// the bright end the hollows lost their contrast against the floor and the
// board stopped reading at a glance. That is a gameplay problem, not a taste
// one, so the wash is computed from this table rather than eyeballed per map.
//
// Re-measure and update this whenever a ground texture is regenerated.
export const GROUND_LUMA = {
  plaza: 131, yards: 103, rows: 99, halls: 151, tunnels: 79, spire: 163,
};
// The working value every arena is pulled toward. 104 sits just under the
// darkest surface the set produced naturally, so nothing has to be LIGHTENED —
// a wash can only take light away.
export const GROUND_TARGET = 104;

// How hard to wash a given map, as an alpha. The 0.18 floor is the atmospheric
// haze every arena gets regardless; the rest is the correction.
export function groundWash(mapKey) {
  const l = GROUND_LUMA[mapKey] || 110;
  return Math.min(0.62, Math.max(0.18, 1 - GROUND_TARGET / l + 0.18));
}
