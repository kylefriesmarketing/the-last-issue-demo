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
  //
  // ⚑ CO-OP: every client has its own screen, so every client's camera follows
  // its OWN seat. There is deliberately no shared frame that tries to hold four
  // heroes at once — a zoom-to-fit camera in a 100-unit arena either pins the
  // party together (removing the reason to split up) or zooms out until the
  // hollows are three pixels wide. The teammate arrows do the job instead.
  update(world, dt, aimX, aimY, seat) {
    const me = seat || 0;
    const px = world.px[me];
    const py = world.py[me];

    // crowd centroid, tier A only — the ones on screen are the ones that matter.
    // In co-op it is narrowed further to the hollows that are coming for ME:
    // a teammate's brawl 40 units away is tier A too, and averaging it in drags
    // the frame off the fight the player is actually in.
    const multi = world.playerCount > 1;
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < world.hi; i++) {
      if (!world.alive[i] || world.type[i] !== TYPE.HOLLOW) continue;
      if (world.tier[i] !== 0) continue;
      if (multi && world.target[i] !== me) continue;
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
