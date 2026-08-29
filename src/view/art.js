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

export const ART = {
  ground: null,      // outdoor: cracked asphalt and plaza paving
  floor: null,       // indoor: scuffed institutional tile
  grain: null,       // newsprint + halftone, multiplied over the cover
  cover: null,       // the comic-cover background plate
  ready: false,
};

// Outdoor maps get asphalt, indoor maps get tile. §2.1 says Cape Fall is always
// in the last hour of golden light, and both textures were generated flat-lit
// with no baked shadow direction precisely so the renderer can tint them.
export const GROUND_FOR = {
  plaza: 'ground', yards: 'ground', rows: 'ground',
  halls: 'floor', tunnels: 'floor', spire: 'floor',
};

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
  const [ground, floor, grain, cover] = await Promise.all([
    one(`${BASE}asphalt.jpg`),
    one(`${BASE}floor.jpg`),
    one(`${BASE}grain.jpg`),
    one(`${BASE}cover.jpg`),
  ]);
  ART.ground = ground;
  ART.floor = floor;
  ART.grain = grain;
  ART.cover = cover;
  ART.ready = true;
  return ART;
}
