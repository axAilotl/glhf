// A voice for every courier. Small chassis speak high and quick, large ones
// low and slow. Flite shapes pitch and speed separately. `body` resizes the
// throat: the clip plays at that rate, with its pitch and length corrected to
// match. `gain` evens out the recordings behind the voice bank.
const sizes = {
  small: { voice: "slt", pitch: 225, pace: 0.72, body: 1.12, gain: 0.5 },
  medium: { voice: "kal16", pitch: 125, pace: 1, body: 1, gain: 2.3 },
  large: { voice: "slt", pitch: 88, pace: 0.96, body: 0.84, gain: 0.66 },
};
// Both hosts (rms, awb) and the picketers (kal, low) stay recognisable, so a
// courier borrows their recordings only at a very different pitch.
const couriers = {
  Dusty: { ...sizes.small, pitch: 250, pace: 0.68, body: 1.15 },
  Biscuit: { voice: "kal16", pitch: 195, pace: 0.92, body: 1.1, gain: 1.85 },
  Otto: sizes.medium,
  Faxwell: { voice: "kal", pitch: 138, pace: 1.02, body: 1.04, gain: 0.85 },
  Reboot: { voice: "slt", pitch: 152, pace: 0.86, body: 0.95, gain: 0.68 },
  Tread: sizes.large,
  Stampede: { voice: "awb", pitch: 64, pace: 1.28, body: 0.86, gain: 0.95 },
};
// Couriers sharing a chassis each get their own slight shift.
const twins = [
  [1, 1],
  [0.92, 1.04],
  [1.08, 0.97],
  [0.88, 0.98],
  [1.13, 1.03],
  [0.96, 1.07],
];

// `twin` counts the earlier seats on the same chassis. A chassis without an
// entry speaks by its size: small, medium or large.
export function courierVoice(bot, twin = 0, size = "medium") {
  const { voice, pitch, pace, body, gain } = Object.hasOwn(couriers, bot)
    ? couriers[bot]
    : (sizes[size] ?? sizes.medium);
  const [higher, longer] = twins[twin % twins.length];
  return {
    voice,
    pitch: (pitch * higher) / body,
    stretch: pace * longer * body,
    rate: body,
    gain,
  };
}
