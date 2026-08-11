// The camera.
//
// ⚠️ NEVER POINT A CAMERA AT A RAW CENTROID. §5.7, and paid for already on the
// Age of Toys trailer: an unfiltered crowd centroid moved 2.98 tiles between two
// adjacent frames, because one toy dying yanks the mean instantly. Fed straight
// to a camera position that is a hard cut in the middle of a shot. Low-passing it
// cut the worst frame by 44×.
//
// So: the camera follows the PLAYER on a short time constant (you are steering
// it, it has to feel attached), and is nudged toward a heavily low-passed crowd
// centroid on a ~1s time constant at low weight. The crowd bias tells you where
// the fight is; the lag stops it twitching.

import { TYPE } from '../sim/tuning.js';

const PLAYER_TAU = 0.16;      // seconds — tight, you are driving this
const CROWD_TAU = 1.0;        // ⚑ §5.7 "first-order lag, ~1s time constant"
const CROWD_WEIGHT = 0.16;    // how far toward the mob the frame drifts
const CROWD_MAX = 5.0;        // world units — never let the bias leave the player behind
const AIM_LEAD = 1.6;

export class Camera {
  constructor() {
    this.x = 0; this.y = 0;
    this.cx = 0; this.cy = 0;       // low-passed crowd centroid
    this.zoom = 22;                 // px per world unit
    this.init = false;
  }

  // dt is real time. Runs every rendered frame, not every sim tick.
  update(world, dt, aimX, aimY) {
    const px = world.px[0];
    const py = world.py[0];

    // crowd centroid, tier A only — the ones on screen are the ones that matter
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < world.hi; i++) {
      if (!world.alive[i] || world.type[i] !== TYPE.HOLLOW) continue;
      if (world.tier[i] !== 0) continue;
      sx += world.px[i]; sy += world.py[i]; n++;
    }
    if (!this.init) {
      this.x = px; this.y = py;
      this.cx = n ? sx / n : px;
      this.cy = n ? sy / n : py;
      this.init = true;
    }
    if (n) {
      const k = 1 - Math.exp(-dt / CROWD_TAU);
      this.cx += ((sx / n) - this.cx) * k;
      this.cy += ((sy / n) - this.cy) * k;
    }

    let bx = (this.cx - px) * CROWD_WEIGHT + aimX * AIM_LEAD;
    let by = (this.cy - py) * CROWD_WEIGHT + aimY * AIM_LEAD;
    const bl = Math.hypot(bx, by);
    if (bl > CROWD_MAX) { bx = bx / bl * CROWD_MAX; by = by / bl * CROWD_MAX; }

    const kp = 1 - Math.exp(-dt / PLAYER_TAU);
    this.x += (px + bx - this.x) * kp;
    this.y += (py + by - this.y) * kp;
  }

  // Worst single-frame movement, in world units. The measurement that caught the
  // trailer bug — keep it on the debug overlay so a regression is visible, not felt.
  measure(prevX, prevY) {
    return Math.hypot(this.x - prevX, this.y - prevY);
  }
}
