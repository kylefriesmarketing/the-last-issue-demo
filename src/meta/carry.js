// Carrying a run across a district boundary.
//
// ⚠️ M2 and M3 never needed this. `nextMission` kept the SAME world and just put
// a new relay in it, so the build persisted because nothing was ever thrown away.
// M4 breaks that: nine districts share six ARENA LAYOUTS, and an arena is baked
// into the world's cost grid at construction. Crossing the map means a new World.
//
// So this is the explicit list of what a hero IS, separate from where they are
// standing. It is deliberately a hand-written list rather than a clone of the
// world: the whole point of the struct-of-arrays design is that entity state is
// disposable and RUN state is not, and writing the boundary down forces every new
// piece of persistent state to be a decision rather than an accident.
//
// ⚠️ If you add a field that must survive a district change, add it HERE. The
// symptom of forgetting is subtle and nasty — a build that silently resets one
// stat on the third mission, which reads as a balance problem, not a bug.

export function takeCarry(world, p) {
  const c = {
    // identity
    chassis: world.pChassis[p],
    origin: world.pOrigin[p],
    signature: world.pSig[p],
    weapon: world.pWeapon[p],
    // the build
    slotCard: Array.from(world.pSlotCard.subarray(p * 5, p * 5 + 5)),
    slotRank: Array.from(world.pSlotRank.subarray(p * 5, p * 5 + 5)),
    attr: Array.from(world.pAttr.subarray(p * 5, p * 5 + 5)),
    trait: Array.from(world.pTrait.subarray(p * 2, p * 2 + 2)),
    // condition
    hp: world.hp[p],
    maxHp: world.pMaxHp[p],
    corruption: world.pCorruption[p],
    stigma: world.pStigma[p],
    salvage: world.pSalvage[p],
    // the economy's memory
    pity: world.pity,
    offersMade: world.offersMade,
    mission: world.mission,
    // the record the cover is drawn from
    kills: world.pKills[p],
    damageDealt: world.pDamageDealt[p],
    damageTaken: world.pDamageTaken[p],
    throws: world.pThrows[p],
    bowled: world.pBowled[p],
    civSaved: world.civSaved,
    missionsFailed: world.missionsFailed,
    elapsedTicks: world.tick - world.runStartTick,
  };
  return c;
}

// Apply a carry to a freshly created world. `recompute` is stats.recomputeStats,
// passed in so this file never imports the sim — the meta layer stays a leaf.
export function applyCarry(world, p, c, recompute) {
  if (!c) return;
  world.pChassis[p] = c.chassis;
  world.pOrigin[p] = c.origin;
  world.pSig[p] = c.signature;
  world.pWeapon[p] = c.weapon | 0;
  for (let k = 0; k < 5; k++) {
    world.pSlotCard[p * 5 + k] = c.slotCard[k];
    world.pSlotRank[p * 5 + k] = c.slotRank[k];
    world.pAttr[p * 5 + k] = c.attr[k];
  }
  world.pTrait[p * 2] = c.trait[0];
  world.pTrait[p * 2 + 1] = c.trait[1];

  world.pCorruption[p] = c.corruption;
  world.pStigma[p] = c.stigma;
  world.pSalvage[p] = c.salvage;
  world.pity = c.pity;
  world.offersMade = c.offersMade;
  world.mission = c.mission;

  world.pKills[p] = c.kills;
  world.pDamageDealt[p] = c.damageDealt;
  world.pDamageTaken[p] = c.damageTaken;
  world.pThrows[p] = c.throws;
  world.pBowled[p] = c.bowled;
  world.civSaved = c.civSaved;
  world.missionsFailed = c.missionsFailed;

  // ⚠️ recompute BEFORE restoring hp. The stat block owns pMaxHp, and applying a
  // build without recomputing leaves maxHp at the chassis default — so a hero who
  // took two +HP cards arrives at the next district capped back down to 140 and
  // silently loses the difference.
  recompute(world, p);
  world.hp[p] = Math.max(1, Math.min(world.pMaxHp[p], c.hp));

  // Elapsed time is a run-length stat on the cover, and each district is a fresh
  // world whose tick starts at zero. Backdate the start so the total keeps adding
  // up instead of restarting every time you cross the map.
  world.runStartTick = -c.elapsedTicks;
}
