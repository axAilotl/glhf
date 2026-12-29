// How each drive sounds over one tile. `play` has the mixer's signature and `t`
// is when the step begins.
import { chassisOf, isCustom } from "./drives.js";

const motor = (play, t, from, to) => {
  play("triangle", from, to, 0.24, 0.078, t);
  play("noise", 1200, 380, 0.26, 0.14, t);
};
const clatter = (play, t) => {
  for (let i = 0; i < 3; i++)
    play("noise", 2200, 450, 0.055, 0.22, t + i * 0.063);
};
const foot = (play, d) => {
  play("sine", 200, 54, 0.18, 0.2, d);
  play("noise", 1800, 350, 0.13, 0.23, d);
  play("triangle", 680, 130, 0.063, 0.065, d + 0.025);
};
const heavyFoot = (play, d) => {
  play("sine", 108, 34, 0.18, 0.38, d);
  play("noise", 950, 350, 0.13, 0.23, d);
  play("triangle", 380, 130, 0.063, 0.065, d + 0.025);
};
const steps = {
  wheels: (play, t) => motor(play, t, 140, 490),
  treads(play, t) {
    motor(play, t, 75, 165);
    clatter(play, t);
  },
  // Six small wheels on rockers: a thin whine and a knock from each axle.
  rover(play, t) {
    play("triangle", 210, 380, 0.26, 0.06, t);
    for (const d of [0, 0.08, 0.16]) {
      play("noise", 1500, 520, 0.05, 0.15, t + d);
      play("triangle", 330, 190, 0.05, 0.07, t + d);
    }
  },
  // Nothing touches the floor. Thrusters swell, lean in and settle.
  hover(play, t) {
    play("sine", 150, 270, 0.26, 0.1, t);
    play("triangle", 300, 440, 0.22, 0.035, t);
    play("noise", 700, 1900, 0.26, 0.09, t + 0.02);
  },
  biped(play, t) {
    for (const d of [t, t + 0.087]) foot(play, d);
  },
  "heavy-biped"(play, t) {
    for (const d of [t, t + 0.13]) heavyFoot(play, d);
  },
  // Four light feet in a trot.
  quad(play, t) {
    for (const d of [0, 0.05, 0.13, 0.18]) {
      play("sine", 270, 80, 0.1, 0.12, t + d);
      play("noise", 2300, 520, 0.07, 0.15, t + d);
    }
  },
  // Six hard points, quicker than anyone can count.
  spider(play, t) {
    for (let i = 0; i < 6; i++) {
      play("noise", 4200 - (i % 2) * 900, 1500, 0.03, 0.15, t + i * 0.034);
      play("triangle", 1150 + (i % 3) * 170, 620, 0.03, 0.05, t + i * 0.034);
    }
  },
};
const motionOf = {
  Dusty: "wheels",
  Faxwell: "treads",
  Tread: "treads",
  Overhead: "hover",
  Stampede: "heavy-biped",
};
// A bigger frame sounds lower and louder.
const frames = { small: [1.28, 0.85], medium: [1, 1], large: [0.78, 1.15] };

export function drivingSound(bot, t, sound) {
  if (!isCustom(bot)) return steps[motionOf[bot] ?? "biped"](sound, t);
  const { motion, size } = chassisOf(bot);
  const [pitch, loud] = frames[size];
  steps[motion](
    (type, hz, end, seconds, volume, delay) =>
      sound(type, hz * pitch, end * pitch, seconds, volume * loud, delay),
    t,
  );
}
