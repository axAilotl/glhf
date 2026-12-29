import { sound as emit } from "./mixer.js";
import { drivingSound } from "./drive-sounds.js";
import { areaSounds, effectSounds } from "./gear-sounds.js";
import { onScreen } from "./match-pace.js";
import { matchOutcome } from "./match-outcome.js";
import { matchGear } from "./match-effects.js";
import { scored } from "./frame-facts.js";
import { isRumble } from "./modes/scenarios.js";

export const footstep = (bot, t = 0, sound = emit) =>
  drivingSound(bot, t, sound);

// Fire once per real transition. Redraws, camera changes, scrubbing, and
// polling the same revision never manufacture extra footsteps or scores.
// `tempo` is how fast the picture moves, so a blow in slow motion still lands
// with its sound.
export function matchEffects(before, after, t = 0, tempo = 1, slow) {
  const e = after?.lastEvent;
  if (!before || !e) return;
  const sound = (type, hz, end, seconds, volume, delay = 0) =>
    emit(
      type,
      hz,
      end,
      seconds,
      volume,
      t + onScreen((delay - t) * 1000, slow) / 1000 / tempo,
    );
  const a = before.seats.find((x) => x.id === e.seat);
  const chord = (notes, d = 0) =>
    notes.forEach((n, i) =>
      sound("triangle", n, n, 0.36, 0.14, t + d + i * 0.079),
    );
  const hit = (d = 0) => {
    sound("noise", 2300, 100, 0.32, 0.57, t + d);
    sound("sine", 160, 38, 0.36, 0.45, t + d);
    sound("triangle", 590, 110, 0.21, 0.18, t + d + 0.048);
  };
  if (e.from) {
    if (e.action !== "ride") footstep(a?.bot, t, sound);
    if (e.sprint) sound("noise", 1300, 4800, 0.23, 0.13, t);
    if (e.action === "climb")
      chord(e.to?.[2] ? [440, 660, 880] : [880, 660, 440]);
    if (e.stop === "damage" && !e.shieldHits) hit(0.14);
    if (e.stop === "pickup") chord([659, 988], 0.1);
  } else if (e.timeout) {
    sound("sawtooth", 265, 92, 0.45, 0.07, t);
    sound("noise", 1800, 250, 0.23, 0.18, t + 0.17);
  } else if (e.action === "wait") {
    sound("noise", 3300, 480, 0.11, 0.17, t);
    sound("sine", 270, 120, 0.16, 0.13, t + 0.04);
  } else if (e.action === "drop") {
    chord([988, 659]);
  } else if (
    ["dispatch", "help", "accept", "restart", "follow", "stay"].includes(
      e.action,
    )
  )
    chord([440, 554, 659]);
  else if (e.action === "swap") {
    sound("noise", 3800, 380, 0.28, 0.34, t);
    sound("noise", 900, 2600, 0.13, 0.23, t + 0.09);
  }
  // A missed revision has no single cause. Let the state speak for itself.
  if (before.seq + 1 === after.seq)
    effectSounds(matchGear(before, after), sound, t);
  if (
    after.patrolReport &&
    (before.round !== after.round || after.phase === "ended")
  )
    hit(0.18);
  if (isRumble(after.mode)) areaSounds(before, after, sound, t);
  if (e.disabled?.length) sound("sawtooth", 350, 44, 0.53, 0.072, t + 0.17);
  if (after.phase === "ended" && before.phase !== "ended") {
    const { outcome } = matchOutcome(after);
    chord(
      outcome === "no-contest" || outcome === "draw"
        ? [440, 494, 440]
        : outcome === "defeat" || after.winner === "loss"
          ? [440, 349, 294, 220]
          : [294, 370, 440, 587, 740, 880],
      0.18,
    );
  } else if (scored(before, after) || after.aboard !== before.aboard)
    chord([587, 740, 880], 0.13);
  else if (
    after.activeSeat &&
    after.activeSeat !== before.activeSeat &&
    after.activeSeat === after.selfSeat
  )
    chord([440, 587], 0.1);
}
