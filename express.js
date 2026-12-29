import {
  group,
  box,
  cyl,
  metal,
  ink,
  rubber,
  white,
  cyan,
  orange,
  silver,
} from "./primitives.js";

import { overhead } from "./overhead.js";
import { stampede } from "./stampede.js";

const jade = 0x16ab95,
  petrol = 0x116265,
  navy = 0x203b56,
  sides = [-1, 1];
const wave = (t) => Math.sin(Math.PI * 2 * t);
const peak = (t) => Math.sin(Math.PI * t);

export function wrist(parent, item, tool, x, y, z) {
  const hand = group(parent, x, y, z);
  box(hand, ink, 0, -0.155, 0, 0.36, 0.275, 0.42, 0.07);
  for (let i = -1; i <= 1; i++)
    box(hand, silver, i * 0.112, -0.115, 0.205, 0.093, 0.17, 0.095, 0.026);
  hand.add(item);
  item.position.set(0.02, 0.075, 0);
  item.rotation.y = -0.53;
  item.rotation.z = tool === "Chainsword" ? 1.03 : 0.48;
  item.scale.setScalar(tool === "Chainsword" ? 0.76 : 0.9);
  return hand;
}

// Two tracks. Returns the road wheels, which turn with a step.
export function crawlers(root) {
  const wheels = [];
  for (const j of sides) {
    const track = group(root, 0.598 * j, 0.32);
    box(track, rubber, 0, 0, 0, 0.462, 0.615, 1.805, 0.217);
    for (let i = -4; i <= 4; i++) {
      for (const sign of sides)
        box(track, metal, 0, 0.302 * sign, i * 0.166, 0.473, 0.035, 0.079);
    }
    for (let i = -1; i <= 1; i++) {
      const wheel = group(track, j * 0.226, 0, i * 0.567);
      wheels.push(wheel);
      cyl(wheel, petrol, 0, 0, 0, 0.26, 0.093, "x");
      cyl(wheel, jade, j * 0.047, 0, 0, 0.201, 0.042, "x");
      cyl(wheel, ink, j * 0.07, 0, 0, 0.109, 0.04, "x", 6);
      box(wheel, white, j * 0.09, 0.15, 0, 0.044, 0.066, 0.038);
    }
  }
  return wheels;
}

// A unionized fax machine with a telescoping scan head and two paper paths.
function faxwell(root, item, tool) {
  const wheels = crawlers(root);
  box(root, navy, 0, 0.522, 0, 1.177, 0.451, 1.445, 0.119);
  box(root, jade, 0, 0.701, 0, 1.596, 0.199, 1.518, 0.088);
  const cabinet = group(root, 0, 0.754, -0.051);
  cyl(cabinet, ink, 0, 0, 0, 0.469, 0.174);
  box(cabinet, white, 0, 0.355, 0, 1.088, 0.608, 1.048, 0.117);
  box(cabinet, jade, 0, 0.54, 0, 1.199, 0.33, 1.089, 0.092);
  box(cabinet, petrol, 0, 0.244, 0.484, 0.845, 0.161, 0.195, 0.04);
  const slip = group(cabinet, 0, 0.228, 0.606);
  box(slip, white, 0, 0, 0.233, 0.631, 0.024, 0.499);
  for (let i = 0; i < 4; i++)
    box(
      slip,
      i === 0 ? jade : metal,
      -0.064,
      0.018,
      0.08 + i * 0.081,
      i === 0 ? 0.31 : 0.448,
      0.015,
      0.034,
    );
  slip.rotation.x = 0.3;
  box(cabinet, navy, 0, 0.599, 0.534, 0.89, 0.183, 0.064, 0.028);
  for (let i = 0; i < 4; i++)
    box(
      cabinet,
      [cyan, 0xff6689, orange, white][i],
      -0.31 + i * 0.116,
      0.596,
      0.574,
      0.078,
      0.081,
      0.019,
    );
  box(cabinet, cyan, 0.206, 0.593, 0.574, 0.243, 0.061, 0.025);
  // Spring-loaded document feeder behind the optical turret.
  const tray = group(cabinet, 0, 0.611, -0.421);
  tray.rotation.x = -0.35;
  box(tray, petrol, 0, 0.295, 0, 0.89, 0.639, 0.076, 0.027);
  for (const j of sides)
    box(
      tray,
      white,
      j * 0.038,
      0.545,
      j * 0.04,
      0.751,
      0.597,
      0.035,
    ).rotation.z = j * 0.116;
  for (let i = 0; i < 3; i++)
    box(tray, metal, 0, 0.684 - i * 0.085, 0.064, 0.47, 0.039, 0.008);
  cyl(cabinet, navy, -0.093, 0.837, 0.128, 0.192, 0.35);
  const neck = group(cabinet, -0.093, 1.314, 0.128);
  cyl(neck, silver, 0, -0.327, 0, 0.133, 0.69);
  cyl(neck, orange, 0, -0.204, 0, 0.165, 0.154);
  const head = group(neck, 0, 0.159, 0.038);
  box(head, white, 0, 0, 0, 1.37, 0.716, 0.858, 0.169);
  box(head, jade, 0, 0.287, 0, 1.421, 0.261, 0.87, 0.129);
  box(head, navy, 0, -0.039, 0.358, 1.257, 0.584, 0.29, 0.129);
  cyl(head, petrol, -0.239, -0.025, 0.474, 0.339, 0.2, "z");
  cyl(head, orange, -0.239, -0.025, 0.596, 0.291, 0.062, "z");
  cyl(head, ink, -0.239, -0.025, 0.639, 0.248, 0.063, "z");
  cyl(head, cyan, -0.239, -0.025, 0.689, 0.153, 0.06, "z");
  cyl(head, navy, -0.238, -0.022, 0.718, 0.093, 0.021, "z");
  cyl(head, white, -0.275, 0.032, 0.735, 0.04, 0.01, "z", 12);
  for (let i = 0; i < 3; i++)
    box(
      head,
      cyan,
      0.261 + i * 0.11,
      -0.022,
      0.507,
      0.052,
      0.25 - i * 0.067,
      0.029,
    );
  box(head, navy, -0.014, 0.42, 0, 0.707, 0.025, 0.13, 0.013);
  const receipt = group(head, -0.014, 0.42, 0);
  box(receipt, white, 0, 0.192, 0, 0.53, 0.392, 0.028);
  for (let i = -3; i <= 3; i++)
    box(
      receipt,
      ink,
      i * 0.056,
      0.247,
      0.017,
      i % 2 ? 0.015 : 0.035,
      0.106,
      0.014,
    );
  box(receipt, petrol, 0, 0.095, 0.017, 0.383, 0.038, 0.014);
  function elbow(j) {
    const arm = group(cabinet, j * 0.63, 0.474);
    cyl(arm, ink, 0, 0, 0, 0.205, 0.24, "x");
    box(
      arm,
      metal,
      j * 0.121,
      -0.158,
      0,
      0.429,
      0.179,
      0.218,
      0.059,
    ).rotation.z = -j * 0.775;
    cyl(arm, jade, j * 0.302, -0.314, 0, 0.215, 0.275, "z");
    cyl(arm, ink, j * 0.302, -0.314, 0.14, 0.116, 0.058, "z", 8);
    box(arm, white, j * 0.4, -0.052, 0, 0.221, 0.617, 0.221, 0.073).rotation.z =
      -j * 0.355;
    cyl(arm, navy, j * 0.506, 0.229, 0, 0.167, 0.257, "z");
    return arm;
  }
  const hand = elbow(-1),
    arm = elbow(1);
  for (const j of sides) {
    const finger = group(hand, -0.502 + j * 0.116, 0.314);
    box(
      finger,
      orange,
      j * 0.04,
      0.117,
      0,
      0.097,
      0.32,
      0.163,
      0.034,
    ).rotation.z = -j * 0.401;
    box(
      finger,
      ink,
      j * 0.075,
      0.306,
      0,
      0.098,
      0.182,
      0.165,
      0.034,
    ).rotation.z = j * 0.229;
  }
  wrist(arm, item, tool, 0.511, 0.524, 0.051);
  const scan = (t) => {
    neck.position.y = 1.314 + peak(t) * 0.251;
    head.rotation.y = wave(t) * 0.55;
    hand.rotation.x = peak(t) * 0.72;
  };
  root.userData.stride = (t) => {
    const move = wave(t);
    for (const wheel of wheels) wheel.rotation.x = t * Math.PI * 4;
    head.rotation.z = -0.1 * move;
    cabinet.rotation.y = move * 0.081;
    receipt.rotation.x = -0.23 * move;
    slip.rotation.x = 0.3 + wave(2 * t) * 0.14;
    neck.position.y = 1.314 + Math.abs(move) * 0.146;
  };
  root.userData.special = scan;
  return root;
}

// Two legs with a knee and an ankle, from a hip 1.274 off the floor.
export function runners(root) {
  return sides.map((j) => {
    const leg = group(root, 0.25 * j, 1.274);
    cyl(leg, metal, 0, -0.24, 0, 0.134, 0.546);
    box(leg, silver, 0, -0.272, 0.076, 0.33, 0.502, 0.341, 0.114);
    box(leg, ink, j * 0.139, -0.28, 0.032, 0.083, 0.287, 0.159, 0.041);
    cyl(leg, ink, 0, -0.594, 0, 0.157, 0.395, "x");
    const calf = group(leg, 0, -0.594, 0);
    cyl(calf, cyan, 0, -0.01, 0, 0.086, 0.412, "x");
    cyl(calf, rubber, 0, -0.287, 0, 0.13, 0.561);
    box(calf, silver, 0, -0.235, 0.067, 0.355, 0.438, 0.342, 0.109);
    box(calf, navy, 0, -0.08, 0.227, 0.257, 0.189, 0.091, 0.034);
    box(calf, cyan, 0, -0.073, 0.28, 0.171, 0.042, 0.014);
    const boot = group(calf, 0, -0.558, 0);
    box(boot, ink, 0, 0, 0.096, 0.389, 0.232, 0.598, 0.069);
    box(boot, silver, 0, 0.022, 0.208, 0.393, 0.182, 0.41, 0.052);
    return { leg, calf, boot, j };
  });
}
export function run(legs, move) {
  for (const { leg, calf, boot, j } of legs) {
    const bend = Math.max(0, j * move);
    leg.rotation.x = -j * move * 0.494;
    calf.rotation.x = 0.501 * bend;
    boot.rotation.x = -(leg.rotation.x + calf.rotation.x);
    leg.position.y = 1.274 + 0.107 * bend;
  }
}

// Reboot wears the courier's return arrow on a raised chest plate.
function reboot(root, item, tool) {
  const legs = runners(root);
  box(root, ink, 0, 1.278, 0, 0.772, 0.291, 0.508, 0.098);
  box(root, silver, 0, 1.316, 0.168, 0.602, 0.195, 0.252, 0.065);
  box(root, navy, 0, 1.32, 0.305, 0.23, 0.144, 0.064, 0.024);
  for (let i = 0; i < 3; i++) {
    const y = 1.462 + i * 0.086;
    cyl(root, i === 1 ? metal : ink, 0, y, 0, 0.277 + i * 0.029, 0.082);
    for (const j of sides)
      box(
        root,
        silver,
        j * (0.266 + i * 0.019),
        y,
        -0.062,
        0.131,
        0.064,
        0.23,
        0.028,
      );
  }
  const body = group(root, 0, 1.993);
  box(body, navy, 0, -0.015, 0, 0.972, 0.631, 0.563, 0.152);
  box(body, silver, 0, 0.124, 0, 1.05, 0.35, 0.586, 0.143);
  box(body, ink, 0, 0.023, -0.276, 0.442, 0.552, 0.191, 0.091);
  for (const j of sides) {
    const side = group(body, j * 0.282, 0.024, 0.12);
    side.rotation.z = -j * 0.324;
    box(side, silver, 0, 0, 0, 0.435, 0.489, 0.462, 0.093);
    box(side, navy, 0.139 * j, 0, -0.176, 0.088, 0.285, 0.291, 0.044);
    box(side, cyan, 0, 0.084, 0.233, 0.28, 0.053, 0.024);
  }
  const emblem = group(body, 0, -0.015, 0.359);
  cyl(emblem, ink, 0, 0, 0, 0.229, 0.096, "z", 6);
  cyl(emblem, petrol, 0, 0, 0.05, 0.176, 0.062, "z");
  box(emblem, cyan, 0.013, 0.015, 0.086, 0.223, 0.041, 0.023);
  box(emblem, cyan, 0.106, -0.041, 0.086, 0.04, 0.129, 0.023);
  for (const j of sides)
    box(
      emblem,
      cyan,
      -0.074,
      0.012 + j * 0.037,
      0.09,
      0.119,
      0.04,
      0.02,
    ).rotation.z = j * 0.761;
  cyl(body, ink, 0, 0.371, 0, 0.177, 0.271);
  cyl(body, cyan, 0, 0.38, 0, 0.182, 0.037);
  const head = group(body, 0, 0.72, 0.048);
  box(head, silver, 0, 0.048, -0.023, 0.758, 0.708, 0.679, 0.192);
  box(head, ink, 0, -0.008, 0.102, 0.793, 0.402, 0.654, 0.144);
  box(head, navy, 0, -0.008, 0.335, 0.714, 0.259, 0.212, 0.075);
  box(head, cyan, 0, 0, 0.428, 0.647, 0.105, 0.09, 0.041);
  box(head, silver, 0, -0.227, 0.156, 0.565, 0.172, 0.481, 0.067);
  box(head, metal, 0, -0.273, 0.394, 0.211, 0.038, 0.029);
  for (const j of sides) {
    cyl(head, metal, j * 0.39, -0.009, -0.019, 0.159, 0.089, "x");
    cyl(head, cyan, j * 0.441, -0.009, -0.019, 0.111, 0.022, "x");
    cyl(head, ink, j * 0.461, -0.009, -0.019, 0.076, 0.023, "x");
    box(
      head,
      cyan,
      j * 0.365,
      0,
      0.301,
      0.044,
      0.092,
      0.172,
      0.018,
    ).rotation.y = j * -0.418;
  }
  const arms = sides.map((j) => {
    const shoulder = group(body, j * 0.625, 0.153);
    box(shoulder, ink, 0, -0.195, 0, 0.291, 0.524, 0.306, 0.092);
    box(shoulder, silver, 0, 0, 0, 0.39, 0.392, 0.508, 0.126);
    cyl(shoulder, navy, 0.162 * j, 0, 0, 0.163, 0.113, "x");
    cyl(shoulder, cyan, 0.228 * j, 0, 0, 0.102, 0.039, "x");
    const arm = group(shoulder, j * 0.072, -0.407, 0);
    cyl(arm, metal, 0, 0, 0, 0.152, 0.323, "x");
    box(arm, silver, 0, -0.218, 0, 0.316, 0.391, 0.4, 0.076);
    box(arm, navy, j * 0.151, -0.223, 0, 0.034, 0.243, 0.136, 0.016);
    cyl(arm, cyan, 0, -0.404, 0, 0.14, 0.064);
    return { shoulder, arm };
  });
  const [free, grip] = arms;
  free.arm.rotation.x = -0.419;
  box(free.arm, ink, 0, -0.508, 0.023, 0.26, 0.201, 0.305, 0.071);
  for (let i = -1; i <= 1; i++)
    box(free.arm, silver, 0, -0.634, i * 0.097, 0.226, 0.153, 0.081, 0.034);
  grip.arm.rotation.z = 0.178;
  grip.arm.rotation.x = -2.218;
  const hand = group(grip.arm, 0, -0.549, 0);
  hand.rotation.x = 2.218;
  wrist(hand, item, tool, 0.013, 0.091, 0.137);
  root.userData.stride = (t) => {
    const move = wave(t);
    run(legs, move);
    free.shoulder.rotation.x = move * 0.503;
    grip.shoulder.rotation.x = -move * 0.12;
    body.rotation.y = move * 0.17;
    head.rotation.y = -move * 0.198;
  };
  root.userData.special = (t) => {
    const pulse = peak(t);
    body.rotation.z = -pulse * 0.134;
    free.arm.rotation.x = -0.419 - pulse * 1.77;
    grip.shoulder.rotation.x = pulse * 0.241;
    emblem.rotation.z = -Math.PI * 2 * t;
    head.rotation.x = pulse * 0.35;
  };
  return root;
}

export const expressBots = {
  Overhead: overhead,
  Stampede: stampede,
  Faxwell: faxwell,
  Reboot: reboot,
};
