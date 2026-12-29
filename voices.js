import { chassisOf, isCustom, motions } from "./drives.js";

// A voice for every courier. Small chassis speak high and quick, large ones
// low and slow. Flite shapes pitch and speed separately. `body` resizes the
// throat: the clip plays at that rate, with its pitch and length corrected to
// match. The recordings differ in level and natural speed, so `gain` and
// `pace` only compare within one `voice`.
// Both hosts and the picketers (kal, low) stay recognisable, so a courier
// borrows their recordings only at a very different pitch.
const couriers = {
  // Small
  Dusty: { voice: "slt", pitch: 250, pace: 0.65, body: 1.15, gain: 0.5 },
  Biscuit: { voice: "kal16", pitch: 205, pace: 0.91, body: 1.1, gain: 1.8 },
  // A hovering middle manager, brisk and always between meetings.
  Overhead: { voice: "slt", pitch: 193.5, pace: 0.74, body: 1.05, gain: 0.58 },
  // Medium
  Faxwell: { voice: "kal", pitch: 160, pace: 0.94, body: 1.04, gain: 0.82 },
  Reboot: { voice: "slt", pitch: 150, pace: 0.78, body: 0.95, gain: 0.68 },
  Otto: { voice: "kal16", pitch: 112, pace: 1.1, body: 0.98, gain: 2.35 },
  // Large
  Tread: { voice: "slt", pitch: 88, pace: 0.96, body: 0.84, gain: 0.68 },
  Stampede: { voice: "awb", pitch: 64, pace: 1.28, body: 0.86, gain: 0.97 },
};
// A custom chassis speaks by the size of its frame.
const frames = {
  small: { voice: "kal16", pitch: 262, pace: 0.86, body: 1.16, gain: 1.65 },
  medium: { voice: "slt", pitch: 116, pace: 0.9, body: 0.9, gain: 0.68 },
  large: { voice: "awb", pitch: 84, pace: 1.12, body: 0.9, gain: 0.97 },
};
// Couriers sharing a chassis each get their own slight shift.
const twins = [
  [1, 1],
  [0.93, 1.03],
  [1.07, 0.97],
  [0.9, 0.99],
  [1.1, 1.02],
  [0.965, 1.05],
];

const speakerOf = (bot) => {
  if (isCustom(bot)) return frames[chassisOf(bot).size];
  return Object.hasOwn(couriers, bot) ? couriers[bot] : couriers.Otto;
};
// Frames of one size on different drives count as twins too.
const motionNames = Object.keys(motions);

// `twin` counts the earlier seats on the same chassis.
export function courierVoice(bot, twin = 0) {
  const { voice, pitch, pace, body, gain } = speakerOf(bot);
  if (isCustom(bot)) twin += motionNames.indexOf(chassisOf(bot).motion);
  const [higher, longer] = twins[twin % twins.length];
  return {
    voice,
    pitch: (pitch * higher) / body,
    stretch: pace * longer * body,
    rate: body,
    gain,
  };
}

// Hal is deep and takes his time. His recording ignores `pitch`, so only a
// bigger body lowers it. Pip is quick, more than an octave up, and `swing`
// sends his voice further up and down than any courier's.
export const hostVoices = {
  anchor: { voice: "rms", stretch: 0.82, rate: 0.84, gain: 1.21 },
  color: {
    voice: "awb",
    pitch: 162,
    swing: 46,
    stretch: 0.97,
    rate: 1.16,
    gain: 0.9,
  },
};
