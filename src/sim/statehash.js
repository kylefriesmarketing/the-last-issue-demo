// FNV-1a over the entity arrays and the RNG cursor.
//
// This is the whole determinism guarantee made checkable. Two runs of the same
// seed must produce identical hashes at ticks 100/500/1000; a replay that
// diverges bisects by hashing every tick until the first mismatch.
//
// Floats are hashed through their bit pattern, not their decimal form — an
// exact-equality check on positions, not an approximate one.

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

function mix(h, v) {
  h ^= v & 0xff;          h = Math.imul(h, FNV_PRIME);
  h ^= (v >>> 8) & 0xff;  h = Math.imul(h, FNV_PRIME);
  h ^= (v >>> 16) & 0xff; h = Math.imul(h, FNV_PRIME);
  h ^= (v >>> 24) & 0xff; h = Math.imul(h, FNV_PRIME);
  return h >>> 0;
}

function mixF(h, v) {
  f32[0] = v;
  return mix(h, u32[0]);
}

export function stateHash(world) {
  let h = FNV_OFFSET;
  h = mix(h, world.tick);
  h = mix(h, world.count);
  h = mix(h, world.hi);
  h = mix(h, world.globalFreeze);
  for (let q = 0; q < world.playerCount; q++) {
    h = mix(h, world.gridUsedP[q]);
    h = mix(h, world.atkUsedP[q]);
    h = mix(h, world.globalAtkCdP[q]);
  }
  h = mix(h, world.flowGoal + 1);
  h = mixF(h, world.elWreckX); h = mixF(h, world.elWreckY);
  h = mixF(h, world.elDirX); h = mixF(h, world.elDirY);
  h = mixF(h, world.elAux);
  h = mix(h, world.elWreckLive | (world.elSpoke << 1) | (world.elSwatT << 8));

  for (let i = 0; i < world.hi; i++) {
    if (!world.alive[i]) { h = mix(h, 0x5eed); continue; }
    h = mixF(h, world.px[i]);
    h = mixF(h, world.py[i]);
    h = mixF(h, world.vx[i]);
    h = mixF(h, world.vy[i]);
    h = mixF(h, world.kbx[i]);
    h = mixF(h, world.kby[i]);
    h = mix(h, world.hp[i] & 0xffff);
    h = mix(h, world.state[i] | (world.type[i] << 8) | (world.tier[i] << 16) | (world.alive[i] << 24));
    h = mix(h, world.facing[i] | (world.stT[i] << 16));
    h = mix(h, world.freezeTicks[i] | (world.hitstun[i] << 8) | (world.cd[i] << 16));
    h = mix(h, world.gridTok[i] | (world.atkTok[i] << 8) | (world.tokHold[i] << 16));
    h = mix(h, world.holder[i] + 1);
    h = mix(h, world.arch[i] | (world.clingAng[i] << 8));
    h = mix(h, world.target[i]);          // co-op: whose fight this is
  }

  for (let p = 0; p < world.playerCount; p++) {
    h = mix(h, world.pAction[p] | (world.pCombo[p] << 8) | (world.pActionT[p] << 16));
    h = mix(h, world.pPins[p] | (world.pShake[p] << 8) | (world.pWeapon[p] << 16));
    h = mix(h, world.pHeld[p] + 1);
    h = mix(h, world.pKills[p]);
    h = mix(h, world.pDamageDealt[p]);
    h = mix(h, world.pRevive[p]);
    h = mix(h, world.pKitsTaken[p]);
    for (let k = 0; k < 16; k++) h = mix(h, world.pKit[p * 16 + k]);
  }

  h = mix(h, world.offerSeat | (world.phase << 8) | (world.mission << 16));
  h = mix(h, world.kitOpen | ((world.kitFor + 1) << 4) | (world.kitA << 8) | (world.kitB << 16));

  // RNG cursor: two runs that produce the same positions by consuming a different
  // number of random draws are NOT the same run, and will diverge later.
  h = mix(h, world.simRng[0]);
  h = mix(h, world.simRng[1]);
  return h >>> 0;
}
