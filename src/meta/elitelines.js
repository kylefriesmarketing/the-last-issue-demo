// What the turned say. View-side text — the sim only ever emits (kind, line).
//
// ⚑ §6.2: each elite "talks: pleads, bargains, apologizes, says your hero's
// name, keeps killing you." And §2.3's hard rule holds — they are not evil,
// they are ILL, and they keep their minds. Nobody monologues. Nobody gloats.
// The horror is that the person is still in there, watching their own hands.
//
// Line slots: 0 = they see you · 1 = at half health · 2 = at the end of it
// · 3 = mid-mechanic (the wall, the vent, the strike) · 4 = down.
// {NAME} is replaced with the player's hero name by the speech renderer.

export const ELITE_LINES = [
  [ // CINDERWALL — the turned brick. He was the one who held the line.
    "Get out of the district. Please. I can't stop throwing things.",
    "That's it — hit me. Harder than that. I used to be the wall, I can take it.",
    "Almost. Almost. Whoever you are — {NAME}? — finish the job.",
    "MOVE—",
    "…thank you. Tell them the wall held as long as it could.",
  ],
  [ // AFTERIMAGE — the turned speedster. She can't stop running.
    "I can't slow down. I haven't slowed down in nine days. RUN.",
    "Every time I stop for a second I'm still moving. Make it stop.",
    "One more wall. One more wall and I think I can rest.",
    "—wall—",
    "…oh. Stillness. I'd forgotten what it was.",
  ],
  [ // DAWNSIGHT — the turned blaster. He won't open his eyes.
    "DON'T LOOK AT ME. It comes out whether I'm angry or not.",
    "I'm aiming at nothing. I promise you I am aiming at NOTHING.",
    "My eyes are closed, {NAME}. They've been closed the whole time.",
    "—it's coming out again—",
    "…dark at last. Leave the lights off.",
  ],
  [ // HOUSEKEEPER — the turned warden. She's still trying to keep people safe.
    "Stay inside the walls. The walls are SAFE. I make good walls.",
    "Why do you keep breaking them? I built those FOR you.",
    "One more room. Let me build you one more room and then I'll stop.",
    "There. Safe now. Safe.",
    "…no more rooms. Somebody… open a window.",
  ],
  [ // QUIETUS — the turned stalker. He is trying not to be found.
    "Don't look for me. When people find me, I hurt them. It's better if—",
    "You keep FINDING me. Why do you keep finding me?",
    "I'm so tired of being behind you, {NAME}.",
    "—I'm sorry—",
    "…found. Finally. Somebody found me.",
  ],
];

export const ELITE_SPEAKER = [
  'CINDERWALL', 'AFTERIMAGE', 'DAWNSIGHT', 'HOUSEKEEPER', 'QUIETUS',
];
