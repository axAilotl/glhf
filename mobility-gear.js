import {
  box,
  cyl,
  group,
  ink,
  metal,
  rubber,
  cyan,
  white,
  gold,
  orange,
  silver,
} from "./primitives.js";

const cobalt = 0x2868df;
const plum = 0x723bbd;

// Position the thrusters on the back: height, depth and how far apart. A handheld
// throttle replaces the arm item. A custom chassis works out its own.
export const rigs = {
  Dusty: [1.55, -0.69, 0.89],
  Biscuit: [1.84, -0.78, 0.8],
  Tread: [1.71, -0.71, 0.83],
  Overhead: [1.42, -0.74, 0.78],
  Otto: [2.16, -0.62, 0.82],
  Stampede: [2.24, -0.89, 1.04],
  Faxwell: [1.7, -0.65, 0.82],
  Reboot: [2.17, -0.57, 0.84],
};

function jetpack(g, spread) {
  box(g, ink, 0, 0, 0, spread * 2, 0.76, 0.4, 0.12);
  box(g, white, 0, 0.012, 0, spread * 1.65, 0.55, 0.49, 0.08);
  for (let i = -1; i <= 1; i++)
    box(g, cyan, i * 0.132, 0, 0, 0.072, 0.28, 0.51);
  for (const j of [-1, 1]) {
    const motor = group(g, j * spread, 0);
    motor.rotation.z = j * 0.12;
    cyl(motor, ink, 0, 0, 0, 0.29, 1.26);
    cyl(motor, cobalt, 0, 0.1, 0, 0.34, 0.86);
    cyl(motor, silver, 0, 0.54, 0, 0.31, 0.16);
    cyl(motor, ink, 0, 0.63, 0, 0.24, 0.03);
    cyl(motor, cyan, 0, 0.65, 0, 0.16, 0.023);
    cyl(motor, white, 0, 0.31, 0, 0.35, 0.1);
    cyl(motor, ink, 0, -0.31, 0, 0.36, 0.115);
    cyl(motor, cyan, 0, -0.46, 0, 0.299, 0.11);
    cyl(motor, metal, 0, -0.64, 0, 0.36, 0.19);
    cyl(motor, rubber, 0, -0.75, 0, 0.33, 0.035);
    cyl(motor, cyan, 0, -0.79, 0, 0.24, 0.08);
    for (const z of [-1, 1]) {
      box(
        motor,
        orange,
        j * 0.31,
        0.03,
        z * 0.09,
        0.19,
        0.52,
        0.12,
        0.04,
      ).rotation.z = -j * 0.33;
    }
  }
}

export function attachJetpack(root, [height, depth, spread]) {
  const pack = group(root, 0, height, depth);
  pack.userData.gear = true;
  jetpack(pack, spread);
}

export function mobilityGear(g, name) {
  if (name === "Jetpack") {
    const pack = group(g, 0.43, 0);
    pack.rotation.z = -0.38;
    jetpack(pack, 0.59);
  } else if (name === "Throttle") {
    box(g, ink, 0, 0.02, 0, 0.31, 0.47, 0.32, 0.058);
    box(g, cobalt, 0.07, 0.21, 0, 0.51, 0.26, 0.41, 0.06);
    cyl(g, orange, 0.035, 0.373, 0, 0.105, 0.095);
    for (let i = -1; i <= 1; i++)
      box(g, cyan, 0.066 + i * 0.122, 0.2, 0.211, 0.064, 0.116, 0.022);
  } else {
    // Cable reel with a high-visibility three-finger hook.
    box(g, ink, 0.25, -0.04, 0, 0.85, 0.33, 0.36, 0.08);
    for (let i = -2; i <= 2; i++)
      cyl(g, i % 2 ? metal : rubber, 0.09, 0.03, i * 0.08, 0.324, 0.082, "z");
    cyl(g, plum, 0.09, 0.03, 0, 0.4, 0.045, "z");
    for (const j of [-1, 1]) {
      cyl(g, plum, 0.09, 0.03, 0.24 * j, 0.39, 0.085, "z");
      cyl(g, ink, 0.09, 0.03, 0.288 * j, 0.29, 0.027, "z");
      cyl(g, gold, 0.09, 0.03, 0.31 * j, 0.15, 0.05, "z", 6);
      cyl(g, metal, 0.09, 0.03, 0.343 * j, 0.074, 0.039, "z", 8);
    }
    cyl(g, metal, 0.75, 0, 0, 0.097, 0.64, "x");
    cyl(g, plum, 0.56, 0, 0, 0.181, 0.16, "x");
    for (let i = 0; i < 3; i++) {
      const hook = group(g, 1.06, 0, 0);
      hook.rotation.x = (i * 2 * Math.PI) / 3 + 0.18;
      box(hook, gold, -0.06, 0.2, 0, 0.15, 0.51, 0.14, 0.048).rotation.z = 0.35;
      box(hook, gold, -0.26, 0.4, 0, 0.354, 0.15, 0.14, 0.038).rotation.z =
        0.175;
      box(hook, silver, -0.42, 0.32, 0, 0.11, 0.195, 0.14, 0.034).rotation.z =
        -0.41;
    }
    cyl(g, silver, 1.07, 0, 0, 0.14, 0.12, "x");
  }
  return g;
}
