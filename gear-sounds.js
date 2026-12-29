// One synthesised recipe per effect, shared by solo, live matches and replays.
// `play` has the mixer's signature: type, from Hz, to Hz, seconds, volume,
// delay. Landing sounds wait for the picture using the same clock.
import { landsAt } from "./effect-timing.js";
import { closing, stageOf } from "./modes/rumble.js";

const notes = (
  play,
  pitch,
  { type = "triangle", gap = 0.07, long = 0.2, volume = 0.1, t = 0 } = {},
) => pitch.forEach((hz, i) => play(type, hz, hz, long, volume, t + i * gap));
const squelch = (play, t, volume = 0.16) => {
  play("sine", 420, 90, 0.16, volume, t);
  play("noise", 900, 210, 0.2, volume * 1.5, t);
  play("sine", 160, 310, 0.11, volume * 0.6, t + 0.09);
};
const thump = (play, t, volume = 0.4) => {
  play("sine", 150, 38, 0.26, volume, t);
  play("noise", 880, 95, 0.2, volume, t);
};

export const recipes = {
  // A foam dart: a toy pop, then a soft tap.
  Glock(play, { hit }) {
    play("noise", 3400, 700, 0.07, 0.4);
    play("triangle", 980, 240, 0.09, 0.2);
    play("sine", 520, 190, 0.08, 0.16, hit);
  },
  // A small two-stroke motor, revving up and biting.
  Chainsword(play, { hit }) {
    for (let i = 0; i < 6; i++)
      play("sawtooth", 115 + i * 25, 59, 0.13, 0.09, i * 0.047);
    play("noise", 3600, 1500, 0.2, 0.24, hit);
  },
  // Out, knock, and back to the hand.
  Boomer(play, { hit }) {
    play("triangle", 450, 1200, 0.26, 0.1);
    for (let i = 0; i < 6; i++) play("noise", 1500, 700, 0.05, 0.1, i * 0.09);
    play("triangle", 660, 220, 0.12, 0.18, hit);
    play("triangle", 1200, 420, 0.28, 0.09, hit + 0.03);
  },
  // Bloop, wobble, splat.
  Slime(play, { hit }) {
    play("sine", 130, 520, 0.13, 0.22);
    for (let i = 0; i < 3; i++)
      play("sine", 240 + i * 60, 380 + i * 60, 0.07, 0.07, 0.1 + i * 0.06);
    squelch(play, hit, 0.24);
  },
  Bass(play) {
    for (let i = 0; i < 3; i++) {
      play("sine", 155, 37, 0.3, 0.3, i * 0.125);
      play("triangle", 78, 40, 0.2, 0.1, i * 0.125);
    }
  },
  // A hum that charges, then a hard metal slam.
  Powerfist(play, { hit }) {
    play("sawtooth", 70, 260, 0.18, 0.09);
    play("sine", 900, 1500, 0.16, 0.05);
    thump(play, hit, 0.42);
    play("square", 340, 120, 0.12, 0.08, hit);
  },
  // Wound-up spring, then a comic boing.
  Boinger(play, { hit }) {
    play("triangle", 110, 900, 0.17, 0.2);
    play("sine", 310, 120, 0.11, 0.3, hit);
    for (let i = 0; i < 4; i++)
      play(
        "triangle",
        520 - i * 70,
        300 - i * 40,
        0.08,
        0.1 - i * 0.02,
        hit + 0.06 + i * 0.07,
      );
  },
  // Squeeze the bottle, then sizzle along the line.
  Flamer(play, { hit }) {
    play("noise", 420, 1600, 0.26, 0.28);
    play("triangle", 107, 235, 0.24, 0.12);
    play("noise", 5200, 3600, 0.42, 0.14, hit);
  },
  // Thunk out of the tube. The alarm ticks where it lands.
  Mortar(play, { hit }) {
    play("sine", 210, 70, 0.14, 0.34);
    play("triangle", 520, 1040, 0.3, 0.05, 0.06);
    for (const d of [0, 0.1]) play("sine", 1250, 1100, 0.05, 0.11, hit + d);
  },
  Arc(play, { arcs = [] }) {
    for (let i = 0; i < Math.min(6, arcs.length || 1); i++) {
      play("sawtooth", 160 + 57 * i, 1250, 0.08, 0.06, 0.05 * i);
      play("noise", 3800, 440, 0.09, 0.24, 0.05 * i);
    }
  },
  Gauss(play, { hit }) {
    play("sine", 140, 1900, 0.2, 0.12);
    play("noise", 5200, 300, 0.3, 0.5, hit);
  },
  // A short hiss off the rail and the bang at its end.
  Treadfefer(play, { hit }) {
    play("noise", 2600, 900, hit, 0.3);
    play("triangle", 240, 520, hit, 0.12);
    play("noise", 1400, 90, 0.42, 0.56, hit);
    play("sine", 180, 42, 0.4, 0.45, hit);
  },
  // Two pumps and a wet slap on the floor.
  "Grease Gun"(play, { hit }) {
    for (const t of [0, 0.12]) play("noise", 700, 1300, 0.08, 0.18, t);
    squelch(play, hit, 0.2);
  },
  // Ten pops, far too fast.
  Glizzy(play) {
    for (let i = 0; i < 10; i++) {
      play("noise", 3400 - i * 90, 700, 0.045, 0.24, i * 0.032);
      play("triangle", 980, 260, 0.045, 0.1, i * 0.032);
    }
  },
  // Two slides crossing in the middle.
  Transpose(play) {
    play("sine", 330, 880, 0.3, 0.15);
    play("sine", 880, 330, 0.3, 0.12);
    play("triangle", 660, 660, 0.12, 0.08, 0.32);
  },
  // A phrase and its quieter echo.
  Double(play) {
    notes(play, [523, 784], { volume: 0.13, long: 0.14 });
    notes(play, [523, 784], { volume: 0.06, long: 0.14, t: 0.2 });
  },
  // Hydraulics. Lifting whines up and setting down eases off.
  Forklift(play, { hit, drop }) {
    play("sawtooth", drop ? 250 : 80, drop ? 80 : 250, 0.34, 0.05);
    play("sine", 785, 785, 0.08, 0.06, hit);
    if (drop) thump(play, hit, 0.2);
  },
  Magnet(play, { hit }) {
    for (let i = 0; i < 4; i++)
      play("sine", 150, 210 + i * 45, 0.12, 0.14, i * 0.09);
    play("triangle", 1180, 590, 0.09, 0.2, hit);
  },
  Portal(play, { hit }) {
    play("sine", 275, 990, 0.24, 0.15);
    play("noise", 500, 2600, 0.24, 0.1);
    play("sine", 990, 330, 0.24, 0.15, hit);
  },
  Jetpack(play, { hit, leap }) {
    // Six legs let go like springs, and land one pair after another.
    if (leap) {
      play("triangle", 130, 620, 0.2, 0.18);
      play("noise", 900, 2800, 0.16, 0.16);
      for (const d of [0, 0.045, 0.09])
        play("noise", 1900, 420, 0.06, 0.22, hit + d);
      thump(play, hit, 0.16);
      return;
    }
    play("noise", 230, 2600, 0.5, 0.32);
    play("sawtooth", 75, 220, 0.46, 0.04);
    thump(play, hit, 0.2);
  },
  // Cable out, clank, reel in.
  Grapple(play, { hit }) {
    play("triangle", 220, 1100, 0.12, 0.1);
    play("triangle", 1900, 1500, 0.07, 0.12, 0.12);
    for (let i = 0; i < 5; i++)
      play("noise", 4200, 2600, 0.03, 0.14, 0.2 + i * 0.055);
    play("sine", 170, 70, 0.1, 0.2, hit);
  },
  Bubble(play) {
    play("sine", 260, 1150, 0.22, 0.18);
    play("sine", 1400, 1750, 0.1, 0.06, 0.2);
    play("sine", 1750, 2100, 0.1, 0.04, 0.28);
  },
  // Tape off the roll, a slap, and a tap to make sure.
  Hotfix(play, { hit }) {
    play("noise", 1600, 4600, 0.3, 0.2);
    play("sawtooth", 130, 260, 0.28, 0.035);
    play("noise", 1300, 320, 0.08, 0.36, hit);
    play("sine", 260, 130, 0.09, 0.2, hit);
    play("triangle", 880, 880, 0.07, 0.07, hit + 0.12);
  },
  // A lid snapping open, a soft landing and two warm notes.
  "Health Pack"(play, { hit }) {
    play("noise", 2600, 900, 0.06, 0.24);
    play("sine", 190, 110, 0.1, 0.24, hit);
    notes(play, [587, 880], { volume: 0.11, long: 0.24, t: hit + 0.05 });
  },
  // A small turret spinning up and locking.
  "Point Defense"(play, { hit }) {
    play("sawtooth", 90, 420, hit, 0.05);
    for (const d of [0, 0.09]) play("square", 1560, 1560, 0.05, 0.05, hit + d);
  },
  // A capacitor whine that lets go.
  "Hyper Capacitor"(play, { hit }) {
    play("sine", 300, 2100, hit, 0.12);
    play("noise", 5200, 1200, 0.16, 0.26, hit);
    play("sawtooth", 880, 220, 0.18, 0.05, hit);
  },
  // Many tiny hands at work, then a round going home.
  Nanoassembler(play, { hit }) {
    for (let i = 0; i < 9; i++)
      play("triangle", 1500 + (i % 4) * 260, 1200, 0.03, 0.07, i * 0.045);
    play("noise", 2200, 500, 0.07, 0.34, hit);
    play("triangle", 300, 150, 0.09, 0.18, hit + 0.02);
  },
  // Reboot chime.
  special(play) {
    notes(play, [392, 523, 659, 1047], { gap: 0.1, long: 0.26, volume: 0.12 });
  },
  trample(play, { hit }) {
    play("sine", 95, 190, 0.2, 0.16);
    thump(play, hit, 0.55);
  },
  shove(play, { hit }) {
    play("noise", 700, 2600, 0.1, 0.22);
    play("sine", 210, 70, 0.14, 0.34, hit);
    play("noise", 1500, 500, 0.16, 0.16, hit + 0.04);
  },
  throw(play, { hit }) {
    play("sine", 286, 820, 0.14, 0.13);
    play("noise", 580, 3800, 0.24, 0.24);
    thump(play, hit, 0.32);
  },
  // "Huh?"
  ask(play) {
    play("triangle", 330, 300, 0.1, 0.14);
    play("triangle", 360, 620, 0.2, 0.14, 0.13);
  },
  // Cardboard flaps.
  box(play, { hit }) {
    play("noise", 3800, 500, 0.16, 0.28);
    play("noise", 1100, 260, 0.16, 0.34, hit);
    play("noise", 900, 2400, 0.1, 0.16, hit + 0.1);
  },
  handoff(play, { hit }) {
    play("noise", 900, 2400, 0.18, 0.14);
    notes(play, [659, 988], { t: hit - 0.04, volume: 0.13 });
  },
  impact(play, { tiles }) {
    if (tiles) play("noise", 420, 60, 0.6, 0.4, 0.08);
    for (const d of [0, 0.06]) play("square", 1180, 1180, 0.05, 0.045, d);
    play("noise", 1400, 90, 0.42, 0.58, 0.04);
    play("sine", 180, 42, 0.4, 0.45, 0.04);
  },
  // Dry planks. Breaking open adds loose splinters.
  crate(play, { broke }) {
    play("noise", 1900, 420, 0.09, 0.42);
    play("triangle", 290, 120, 0.09, 0.24);
    if (broke)
      for (let i = 0; i < 4; i++)
        play("triangle", 520 - i * 80, 190, 0.05, 0.12, 0.06 + i * 0.045);
  },
  burn(play) {
    play("noise", 5200, 2800, 0.3, 0.18);
    play("triangle", 620, 240, 0.12, 0.1);
  },
  // Feet going out from under somebody.
  slip(play) {
    play("sine", 380, 1150, 0.18, 0.13);
    play("noise", 900, 240, 0.16, 0.14, 0.08);
  },
  fall(play, { hit }) {
    play("triangle", 510, 65, 0.3, 0.12);
    thump(play, hit, 0.3);
  },
  // A belt motor taking the weight, then rollers.
  ride(play) {
    play("sawtooth", 62, 96, 0.42, 0.07);
    for (let i = 0; i < 4; i++)
      play("noise", 1500, 700, 0.05, 0.09, 0.04 + i * 0.1);
  },
  // Loose bricks shifting underfoot.
  rubble(play) {
    for (let i = 0; i < 3; i++)
      play("noise", 1250 - i * 230, 260, 0.09, 0.2, i * 0.07);
    play("triangle", 210, 90, 0.1, 0.12, 0.05);
  },
  // A long drip and a few bubbles letting go.
  dissolve(play) {
    play("sine", 320, 85, 0.3, 0.1);
    for (let i = 0; i < 4; i++)
      play("sine", 380 + i * 150, 760 + i * 190, 0.06, 0.08, 0.06 + i * 0.08);
  },
  // A finger on a wine glass.
  block(play) {
    play("sine", 1320, 1180, 0.18, 0.16);
    play("noise", 5200, 3000, 0.04, 0.16);
  },
  // Something shot out of the air.
  intercept(play) {
    play("square", 2400, 700, 0.05, 0.07);
    play("noise", 4600, 900, 0.14, 0.24, 0.03);
  },
  pop(play) {
    play("sine", 900, 1900, 0.05, 0.12);
    play("noise", 4200, 2400, 0.05, 0.14, 0.03);
  },
  // Three rising notes over a soft hum.
  heal(play) {
    play("sine", 262, 392, 0.7, 0.07);
    notes(play, [523, 659, 784, 1047], { gap: 0.12, long: 0.34, volume: 0.1 });
  },
  back(play) {
    notes(play, [392, 587, 784], { gap: 0.08, long: 0.3, volume: 0.1 });
  },
  // A bell, the body coming down, and the parts after it.
  ko(play) {
    play("triangle", 1480, 1470, 0.5, 0.16);
    play("sine", 740, 735, 0.6, 0.12);
    thump(play, 0.02, 0.5);
    thump(play, 0.59, 0.5);
    for (let i = 0; i < 4; i++)
      play("triangle", 900 - i * 140, 240, 0.06, 0.1, 0.66 + i * 0.07);
  },
  // A short alarm, a drop, and steel doors meeting over it.
  closed(play, { hit }) {
    for (const d of [0, 0.16]) play("square", 620, 520, 0.12, 0.07, d);
    play("sine", 420, 48, hit, 0.2, 0.12);
    thump(play, hit, 0.5);
    play("triangle", 300, 90, 0.3, 0.2, hit);
    play("noise", 3200, 900, 0.1, 0.24, hit);
  },
  // An air horn over a rising chord.
  deliver(play) {
    for (const hz of [349, 440, 523]) play("sawtooth", hz, hz, 0.42, 0.045);
    notes(play, [523, 659, 784, 1047], { gap: 0.09, long: 0.4, t: 0.3 });
  },
  score(play) {
    notes(play, [784, 1175], { gap: 0.09, long: 0.24, volume: 0.11 });
  },
  fizzle(play) {
    play("square", 880, 110, 0.18, 0.03);
    play("noise", 5000, 900, 0.16, 0.1);
  },
};

// Pickups, bumps and celebrations already have their own chords and knocks.
export function effectSounds(effects, play, t = 0) {
  const played = new Set();
  for (const effect of effects) {
    const recipe = recipes[effect.kind];
    // Four branches burning at once still make one sizzle.
    const key = effect.kind + (effect.broke ?? "");
    if (!recipe || played.has(key)) continue;
    played.add(key);
    recipe(
      (type, hz, end, seconds, volume, delay = 0) =>
        play(type, hz, end, seconds, volume, t + effect.wait / 1000 + delay),
      { ...effect, hit: landsAt(effect.kind) / 1000 },
    );
  }
}

// The area of a rumble: an alarm when the next one is announced, and doors when
// the round begins that it counts from.
export function areaSounds(before, after, play, t = 0) {
  const next = closing(after);
  if (next && next.name !== closing(before)?.name)
    for (const d of [0.3, 0.72]) {
      play("sawtooth", 392, 622, 0.2, 0.06, t + d);
      play("sawtooth", 622, 392, 0.2, 0.06, t + d + 0.2);
    }
  const stage = (s) => stageOf(s.board, s.round);
  if (stage(after) <= stage(before)) return;
  play("noise", 700, 120, 0.5, 0.4, t + 0.35);
  play("sine", 130, 34, 0.5, 0.4, t + 0.4);
  play("square", 220, 220, 0.3, 0.05, t + 0.4);
}
