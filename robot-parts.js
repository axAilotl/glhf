// Joints and limbs that more than one robot is built from.
import {
  group,
  box,
  cyl,
  ink,
  metal,
  white,
  orange,
  rubber,
} from "./primitives.js";

export function joint(g, x, y, r) {
  for (const [c, radius, d] of [
    [ink, r, 0.45],
    [metal, r * 0.76, 0.48],
    [orange, r * 0.58, 0.5],
    [ink, r * 0.27, 0.52],
  ])
    cyl(g, c, x, y, 0, radius, d, "z", 24);
}
export function link(g, x, y, a, b) {
  const l = group(g, (x + a) / 2, (y + b) / 2);
  l.rotation.z = -Math.atan2(a - x, b - y);
  const h = Math.hypot(a - x, b - y);
  box(l, ink, 0, 0, 0, 0.32, h, 0.31, 0.05);
  for (const z of [-0.17, 0.17]) {
    box(l, white, 0, 0, z, 0.25, h * 0.83, 0.08, 0.04);
    box(l, metal, 0, 0, z * 1.26, 0.073, h * 0.45, 0.01, 0.005);
  }
}
// A hound's leg, from a hip 1.13 off the floor.
export function hound(hip) {
  const leg = group(hip, 0, -1.13, 0);
  leg.rotation.y = Math.PI / 2;
  link(leg, 0, 1.13, -0.32, 0.65);
  link(leg, -0.32, 0.65, 0.07, 0.12);
  joint(leg, 0, 1.13, 0.235);
  joint(leg, -0.32, 0.65, 0.16);
  box(leg, rubber, 0.06, 0.1, 0, 0.43, 0.19, 0.29, 0.08);
}
