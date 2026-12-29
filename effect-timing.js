// Milliseconds at normal speed: how long each effect lasts and when it lands.
// Pictures, sounds and follow-up effects all read the same clock, so `tempo`
// slows every one of them together. A third number is when the moment has been
// seen: the match goes on from there while the smoke and confetti clear.
const tempo = 1.5;
const clock = {
  Glock: [420, 120],
  Chainsword: [500, 160],
  Boomer: [640, 300],
  Slime: [620, 300],
  Bass: [640, 150],
  Boinger: [520, 190],
  Flamer: [640, 240],
  Mortar: [640, 520],
  Arc: [480, 60],
  Gauss: [560, 200],
  Treadfefer: [760, 260],
  "Grease Gun": [640, 280],
  Glizzy: [560, 160],
  Powerfist: [560, 190],
  Transpose: [460, 230],
  Double: [560, 120],
  Forklift: [440, 360],
  Magnet: [520, 420],
  Portal: [480, 240],
  Jetpack: [900, 760],
  Grapple: [860, 780],
  Bubble: [520, 260],
  Hotfix: [620, 260],
  "Health Pack": [680, 320],
  "Point Defense": [620, 240],
  "Hyper Capacitor": [600, 220],
  Nanoassembler: [760, 420],
  special: [700, 300],
  trample: [640, 300],
  heal: [860, 0],
  shove: [380, 90],
  throw: [520, 416],
  ask: [680, 120],
  box: [460, 230],
  handoff: [440, 380],
  impact: [620, 0],
  crate: [460, 0],
  burn: [480, 0],
  slip: [480, 0],
  bump: [380, 0],
  fall: [520, 350],
  dissolve: [520, 0],
  block: [360, 0],
  intercept: [420, 0],
  pop: [340, 0],
  fizzle: [420, 0],
  back: [600, 0],
  ko: [940, 0, 420],
  closed: [1000, 380, 640],
  deliver: [1200, 0, 560],
  score: [760, 0, 360],
  pickup: [420, 0],
  ride: [320, 0],
  rubble: [400, 0],
  rescue: [480, 0],
  won: [950, 0, 400],
};
// A hover courier crosses each tile of a push at this pace.
export const slideMs = 260;
export const effectKinds = Object.keys(clock);
export const lengthOf = (kind) => clock[kind][0] * tempo;
export const landsAt = (kind) => (clock[kind]?.[1] ?? 0) * tempo;
export const settlesAt = (kind) => (clock[kind][2] ?? clock[kind][0]) * tempo;
// When an effect connects within its step.
export const hitsAt = (effect) => effect.wait + landsAt(effect.kind);
