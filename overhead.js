import {
  group,
  box,
  cyl,
  cyan,
  gold,
  ink,
  metal,
  orange,
  silver,
  white,
} from "./primitives.js";

const plum = 0x7b5cf0,
  aubergine = 0x35266f,
  coffee = 0x4a2812,
  sides = [-1, 1];
// The lowest part of the hull stays off the floor, even at the dip of a bob.
const altitude = 0.6;

// A ducted thruster. The flame is scaled from its nozzle down.
export function thruster(parent, x, z, size) {
  const pod = group(parent, x, 0.2, z);
  pod.scale.setScalar(size);
  cyl(pod, ink, 0, 0, 0, 0.36, 0.44);
  cyl(pod, plum, 0, 0.02, 0, 0.42, 0.24);
  cyl(pod, silver, 0, 0.165, 0, 0.435, 0.07);
  cyl(pod, ink, 0, 0.225, 0, 0.31, 0.03);
  for (let i = 0; i < 3; i++)
    box(pod, metal, 0, 0.245, 0, 0.58, 0.03, 0.07).rotation.y = i * 1.047;
  cyl(pod, metal, 0, -0.2, 0, 0.38, 0.1);
  const flame = group(pod, 0, -0.25, 0);
  cyl(flame, cyan, 0, -0.02, 0, 0.3, 0.05);
  cyl(flame, cyan, 0, -0.11, 0, 0.21, 0.14);
  cyl(flame, cyan, 0, -0.24, 0, 0.12, 0.14);
  return flame;
}

function suit(body) {
  box(body, aubergine, 0, 0.42, 0, 1, 0.36, 0.78, 0.13);
  box(body, plum, 0, 0.83, 0, 1.12, 0.86, 0.84, 0.2);
  box(body, white, 0, 0.88, 0.372, 0.46, 0.76, 0.14, 0.04);
  for (const j of sides) {
    box(
      body,
      aubergine,
      j * 0.235,
      0.93,
      0.42,
      0.15,
      0.7,
      0.09,
      0.03,
    ).rotation.z = -j * 0.24;
    box(body, plum, j * 0.6, 1.06, 0, 0.32, 0.36, 0.58, 0.12);
  }
  box(body, orange, 0, 1.13, 0.465, 0.19, 0.13, 0.08, 0.03);
  box(body, orange, 0, 0.86, 0.46, 0.15, 0.46, 0.05, 0.02);
  box(body, orange, 0, 0.62, 0.46, 0.14, 0.14, 0.045).rotation.z = 0.785;
  for (const i of [0, 1])
    box(body, silver, -0.43 + i * 0.075, 1.01, 0.428, 0.035, 0.18, 0.035);
  // A visitor pass that has been temporary since the day it was issued.
  const pass = group(body, 0.36, 0.74, 0.45);
  box(pass, cyan, 0, 0.1, 0, 0.035, 0.24, 0.02);
  box(pass, gold, 0, -0.11, 0.015, 0.25, 0.31, 0.04, 0.02);
  box(pass, ink, 0, -0.05, 0.038, 0.13, 0.12, 0.012);
  box(pass, ink, 0, -0.19, 0.038, 0.17, 0.035, 0.012);
  return pass;
}

function face(head) {
  box(head, white, 0, 0, 0, 1.12, 0.74, 0.8, 0.18);
  box(head, plum, 0, 0.23, -0.06, 1.17, 0.3, 0.75, 0.12);
  box(head, ink, 0, -0.035, 0.33, 0.96, 0.5, 0.2, 0.09);
  for (const j of sides) {
    // Half closed. It has read the report already.
    box(head, cyan, j * 0.22, -0.01, 0.435, 0.22, 0.12, 0.035, 0.02);
    box(
      head,
      orange,
      j * 0.23,
      0.105,
      0.44,
      0.29,
      0.055,
      0.05,
      0.02,
    ).rotation.z = j * 0.2;
    cyl(head, ink, j * 0.57, 0, 0, 0.21, 0.1, "x");
    cyl(head, cyan, j * 0.625, 0, 0, 0.11, 0.025, "x");
  }
  box(head, cyan, 0.03, -0.18, 0.435, 0.19, 0.04, 0.03);
  box(head, ink, 0, 0.36, -0.02, 0.16, 0.13, 1.0, 0.05).rotation.y = 1.571;
  // Four strands, carefully arranged.
  for (let i = 0; i < 4; i++)
    box(head, ink, 0.02, 0.405, 0.2 - i * 0.13, 0.86, 0.045, 0.06).rotation.y =
      0.2;
  box(head, ink, -0.52, -0.2, 0.24, 0.05, 0.05, 0.46, 0.02).rotation.y = 0.3;
  box(head, orange, -0.42, -0.21, 0.5, 0.13, 0.1, 0.1, 0.04);
}

function mug(parent) {
  const arm = group(parent, -0.78, 1.02, 0.02);
  box(arm, ink, 0, -0.22, 0.03, 0.2, 0.42, 0.22, 0.07);
  box(arm, plum, 0, -0.42, 0.27, 0.25, 0.25, 0.56, 0.08);
  box(arm, silver, 0, -0.4, 0.58, 0.22, 0.2, 0.17, 0.05);
  const cup = group(arm, 0, -0.2, 0.68);
  cyl(cup, gold, 0, 0, 0, 0.21, 0.38);
  cyl(cup, coffee, 0, 0.185, 0, 0.17, 0.02);
  box(cup, gold, -0.25, 0, 0, 0.1, 0.22, 0.07, 0.03);
  box(cup, ink, 0.02, 0.01, 0.205, 0.07, 0.2, 0.02);
  return { arm, cup };
}

function grip(parent, item, tool) {
  const arm = group(parent, 0.78, 1.06, 0);
  box(arm, ink, 0.03, -0.18, 0, 0.2, 0.4, 0.22, 0.07);
  box(arm, plum, 0.07, -0.28, 0.27, 0.25, 0.25, 0.54, 0.08).rotation.x = -0.35;
  const hand = group(arm, 0.08, 0.02, 0.54);
  box(hand, ink, 0, -0.14, 0, 0.32, 0.25, 0.38, 0.07);
  for (let i = -1; i <= 1; i++)
    box(hand, silver, i * 0.105, -0.11, 0.185, 0.085, 0.16, 0.09, 0.025);
  hand.add(item);
  item.position.set(0.02, 0.08, 0);
  item.rotation.y = -0.5;
  item.rotation.z = tool === "Chainsword" ? 1.02 : 0.44;
  item.scale.setScalar(tool === "Chainsword" ? 0.74 : 0.88);
  return arm;
}

// Middle management on three thrusters. Never sets foot on the shop floor.
export function overhead(root, item, tool) {
  const hull = group(root, 0, altitude);
  const flames = [
    thruster(hull, -0.82, 0.14, 1),
    thruster(hull, 0.82, 0.14, 1),
    thruster(hull, 0, -0.78, 0.82),
  ];
  for (const j of sides)
    box(hull, metal, j * 0.46, 0.2, 0.08, 0.5, 0.12, 0.2, 0.04);
  cyl(hull, ink, 0, 0.14, 0, 0.54, 0.22);
  cyl(hull, aubergine, 0, 0.22, 0, 0.6, 0.12);
  cyl(hull, cyan, 0, 0.015, 0, 0.38, 0.04);
  const body = group(hull);
  const pass = suit(body);
  cyl(body, ink, 0, 1.28, 0, 0.2, 0.16);
  const head = group(body, 0, 1.7, 0.04);
  face(head);
  const { arm, cup } = mug(body);
  const hand = grip(body, item, tool);
  // Idling rocks a few hundredths either side of 0, a step runs from 0 to 1.
  root.userData.stride = (t) => {
    const bob = Math.sin(t * 2 * Math.PI),
      go = Math.sin(t * Math.PI) ** 2;
    hull.position.y = altitude + bob * 0.24;
    hull.rotation.x = go * 0.34;
    body.rotation.x = -go * 0.1;
    head.rotation.x = -go * 0.16;
    head.rotation.z = bob * 0.05;
    pass.rotation.x = -go * 0.5;
    pass.rotation.z = bob * 0.14;
    // The coffee stays level whatever the rest of it is doing.
    cup.rotation.x = -go * 0.24;
    arm.rotation.x = bob * 0.07;
    hand.rotation.x = -bob * 0.07;
    for (const flame of flames) flame.scale.y = 1 + bob * 0.5 + go * 0.9;
  };
  return root;
}
