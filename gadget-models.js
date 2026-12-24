import {
  Box3,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import {
  box,
  cyl,
  group,
  ink,
  metal,
  white,
  gold,
  silver,
  cyan,
  orange,
  brass,
} from "./primitives.js";

const cherry = 0xe32022,
  berry = 0xa30932,
  iris = 0x7342d8,
  jade = 0x15876a,
  blue = 0x1f61da,
  mint = 0x17d374;
const sides = [-1, 1];

function sauce(g) {
  const bottle = group(g, 0.37, 0.048);
  cyl(bottle, cherry, 0, 0, 0, 0.345, 0.803, "x", 20);
  cyl(bottle, berry, -0.413, 0, 0, 0.35, 0.09, "x", 20);
  cyl(bottle, white, -0.018, 0, 0, 0.354, 0.462, "x", 20);
  cyl(bottle, cherry, 0.421, 0, 0, 0.295, 0.128, "x", 20);
  cyl(bottle, jade, 0.547, 0, 0, 0.204, 0.17, "x", 16);
  cyl(bottle, 0x88c725, 0.693, 0, 0, 0.113, 0.21, "x", 12);
  for (const d of sides) {
    // Little chili label on both sides of the bottle.
    const pepper = group(bottle, 0, 0, 0.342 * d);
    pepper.rotation.z = -0.64;
    box(pepper, cherry, 0, -0.022, 0, 0.179, 0.274, 0.06, 0.029);
    box(
      pepper,
      cherry,
      0.054,
      -0.168,
      0,
      0.108,
      0.162,
      0.061,
      0.028,
    ).rotation.z = 0.68;
    box(pepper, jade, -0.03, 0.159, 0, 0.065, 0.134, 0.065).rotation.z = 0.31;
    box(pepper, jade, 0, 0.106, 0, 0.197, 0.065, 0.068);
  }
  for (const [x, y, size] of [
    [0.88, 0, 0.106],
    [1.067, 0.085, 0.071],
    [1.149, -0.055, 0.047],
  ])
    box(
      bottle,
      orange,
      x,
      y,
      0,
      size * 2,
      size * 1.59,
      size * 1.48,
      0.049,
    ).rotation.z = 0.37;
  box(g, ink, 0, -0.235, 0, 0.238, 0.378, 0.321, 0.059);
}

export function alarm(g) {
  cyl(g, cherry, 0, 0, 0, 0.45, 0.36, "z", 24);
  for (const d of sides) {
    cyl(g, berry, 0, 0, 0.176 * d, 0.464, 0.047, "z", 24);
    cyl(g, gold, 0, 0, 0.207 * d, 0.406, 0.055, "z", 24);
    cyl(g, 0xffefc2, 0, 0, 0.243 * d, 0.355, 0.033, "z", 24);
    box(g, ink, 0, 0.121, 0.264 * d, 0.054, 0.247, 0.024);
    box(g, ink, 0.074, -0.053, 0.264 * d, 0.207, 0.055, 0.024).rotation.z =
      -0.6;
    cyl(g, cherry, 0, 0, 0.285 * d, 0.052, 0.035, "z", 10);
    const bell = group(g, 0.272 * d, 0.433, 0);
    bell.rotation.z = -0.59 * d;
    cyl(bell, ink, 0, -0.042, 0, 0.054, 0.199);
    cyl(bell, cherry, 0, 0.049, 0, 0.205, 0.116, "y", 16);
    cyl(bell, orange, 0, 0.126, 0, 0.146, 0.075, "y", 12);
    box(g, ink, 0.226 * d, -0.41, 0, 0.11, 0.211, 0.188).rotation.z = 0.45 * d;
  }
}

function snooze(g) {
  box(g, iris, 0.363, -0.23, 0, 1.12, 0.246, 0.529, 0.092);
  box(g, gold, 0.386, -0.288, 0, 0.95, 0.062, 0.546);
  for (let i = 0; i < 3; i++)
    cyl(g, metal, 0.55, -0.109 + i * 0.064, 0, 0.217, 0.041);
  const timer = group(g, 0.55, 0.374, 0);
  timer.scale.setScalar(0.86);
  timer.rotation.z = -0.38;
  alarm(timer);
}

function arc(g) {
  cyl(g, iris, 0.13, 0, 0, 0.273, 0.655, "x");
  cyl(g, ink, -0.116, 0, 0, 0.3, 0.136, "x");
  cyl(g, cyan, 0.692, 0, 0, 0.169, 0.613, "x");
  for (let i = 0; i < 5; i++)
    cyl(
      g,
      i % 2 ? gold : brass,
      0.373 + i * 0.113,
      0,
      0,
      0.43 - i * 0.047,
      0.069,
      "x",
      16,
    );
  box(g, blue, 1.024, 0, 0, 0.376, 0.44, 0.44, 0.159);
  for (const d of sides) {
    const spark = group(g, 1.052, d * 0.204, 0);
    spark.rotation.x = d < 0 ? Math.PI : 0;
    for (const [x, y, tilt] of [
      [0, 0.067, 0.62],
      [0.029, 0.19, -1.08],
      [0.06, 0.334, 0.68],
    ])
      box(spark, cyan, x, y, 0, 0.089, 0.255, 0.109).rotation.z = tilt;
  }
}

function swap(g) {
  const badge = group(g, 0.474, 0, 0);
  badge.rotation.z = -0.38;
  cyl(badge, iris, 0, 0, 0, 0.626, 0.355, "z", 12);
  cyl(badge, ink, 0, 0, 0, 0.528, 0.444, "z", 12);
  for (const d of sides) {
    const arrow = group(badge, 0, d * 0.175, 0);
    arrow.rotation.z = d === 1 ? 0 : Math.PI;
    const paint = d === 1 ? cyan : 0xfc587e;
    box(arrow, paint, -0.012, 0, 0, 0.674, 0.102, 0.487);
    for (const side of sides)
      box(arrow, paint, 0.24, side * 0.086, 0, 0.308, 0.11, 0.493).rotation.z =
        -side * 0.741;
  }
}

function twin(g) {
  const lens = group(g, 0.433, 0, 0);
  lens.rotation.z = -0.38;
  cyl(lens, ink, 0, -0.238, 0, 0.47, 0.315, "y", 12);
  cyl(lens, blue, 0, -0.238, 0, 0.487, 0.176, "y", 12);
  cyl(lens, cyan, 0, -0.062, 0, 0.342, 0.088, "y", 12);
  for (const d of sides) {
    const c = d === 1 ? 0x16caff : blue;
    const image = group(lens, 0.238 * d, 0.349 + d * 0.06, 0.082 * d);
    box(image, c, 0, -0.129, 0, 0.321, 0.22, 0.242, 0.048);
    box(image, c, 0, 0.146, 0, 0.426, 0.298, 0.295, 0.056);
    for (const face of sides) {
      box(image, ink, 0, 0.146, face * 0.135, 0.382, 0.18, 0.069, 0.025);
      box(image, cyan, 0.082, 0.146, face * 0.173, 0.06, 0.089, 0.024);
      box(image, cyan, -0.082, 0.146, face * 0.173, 0.06, 0.089, 0.024);
    }
  }
}

function lift(g) {
  const frame = group(g, 0.18, 0.057, 0);
  frame.rotation.z = -0.38;
  frame.rotation.y = -0.52;
  box(frame, gold, 0, 0, 0, 0.361, 0.654, 0.918, 0.105);
  box(frame, ink, 0.039, 0, 0, 0.175, 0.383, 1.025, 0.072);
  for (const d of sides) {
    box(frame, ink, 0.22, 0, 0.36 * d, 0.161, 1.155, 0.146);
    box(frame, silver, 0.298, 0, 0.36 * d, 0.084, 0.873, 0.091);
    box(frame, gold, 0.36, -0.235, 0.36 * d, 0.16, 0.59, 0.181, 0.025);
    box(frame, ink, 0.762, -0.482, 0.36 * d, 0.933, 0.136, 0.186, 0.034);
    box(frame, gold, 1.181, -0.472, 0.36 * d, 0.111, 0.143, 0.191);
  }
  box(frame, gold, 0.212, 0.518, 0, 0.224, 0.16, 0.96, 0.035);
  for (let i = -1; i <= 1; i++)
    box(frame, ink, 0.333, 0.518, i * 0.208, 0.036, 0.162, 0.081).rotation.x =
      -0.4;
  cyl(frame, orange, 0.204, 0.66, 0, 0.133, 0.158);
}

// Every repair starts and ends with a roll of tape.
function tape(g) {
  box(g, ink, -0.06, -0.24, 0, 0.26, 0.52, 0.3, 0.06).rotation.z = -0.3;
  box(g, mint, 0.3, -0.12, 0, 0.84, 0.2, 0.34, 0.06);
  const roll = group(g, 0.36, 0.2, 0);
  cyl(roll, silver, 0, 0, 0, 0.47, 0.34, "z", 32);
  for (const d of sides) {
    cyl(roll, mint, 0, 0, 0.18 * d, 0.39, 0.07, "z", 32);
    box(roll, white, 0, 0, 0.225 * d, 0.5, 0.17, 0.04, 0.015);
    box(roll, white, 0, 0, 0.225 * d, 0.17, 0.5, 0.04, 0.015);
  }
  // The loose end, over a toothed cutter.
  box(g, silver, 0.86, 0.035, 0, 0.42, 0.04, 0.29).rotation.z = -0.32;
  box(g, ink, 0.78, -0.08, 0, 0.13, 0.22, 0.36, 0.03);
  for (let i = -1; i <= 1; i++)
    box(g, gold, 0.87, 0, i * 0.105, 0.09, 0.09, 0.07).rotation.z = 0.785;
}

export const gadgetModels = {
  Flamer: sauce,
  Mortar: snooze,
  Arc: arc,
  Transpose: swap,
  Double: twin,
  Forklift: lift,
  Hotfix: tape,
};

export const slimeColors = [0x7be02a, 0xb6ff4d, 0x4fb522];

// How much there is to cover, in the coordinates of the piece's own tile.
export function buildOf(node, tile) {
  tile.updateWorldMatrix(true, true);
  const low = new Vector3().setFromMatrixPosition(tile.matrixWorld);
  const { min, max } = new Box3().setFromObject(node);
  // A raised arm or sign should not widen the coat.
  const half = Math.min(max.x - min.x, max.z - min.z) / 2;
  return { height: max.y - low.y, reach: half * 0.86 };
}
// A dollop on the head, drips of uneven length down the sides and a puddle to
// stand in. Faces and team colours stay readable through the gaps.
export function slimeCoat(g, { height = 1, reach = 0.33 } = {}) {
  const [green, shine, deep] = slimeColors;
  const top = Math.max(0.5, Math.min(1.25, height));
  const r = Math.max(0.28, Math.min(0.42, reach));
  cyl(g, deep, 0.02, 0.135, 0, 0.56, 0.05, "y", 11);
  cyl(g, green, -0.03, 0.15, 0.03, 0.5, 0.06, "y", 9);
  for (const [x, z, size] of [
    [0.52, 0.2, 0.15],
    [-0.46, 0.34, 0.19],
    [0.1, -0.56, 0.16],
  ])
    cyl(g, green, x, 0.145, z, size, 0.055, "y", 9);
  box(g, green, 0, top - 0.02, 0, r * 2.15, 0.2, r * 2.05, 0.095);
  box(g, green, 0.03, top + 0.11, -0.02, 0.46, 0.18, 0.44, 0.085);
  box(g, shine, -0.1, top + 0.18, 0.08, 0.2, 0.1, 0.17, 0.045);
  for (let i = 0; i < 9; i++) {
    const turn = i * 0.698 + 0.2,
      drop = top * [0.62, 0.3, 0.46, 0.74, 0.34, 0.55, 0.28, 0.68, 0.42][i];
    const x = Math.cos(turn) * r,
      z = Math.sin(turn) * r;
    box(g, i % 3 ? green : deep, x, top - drop / 2, z, 0.15, drop, 0.15, 0.07);
    box(g, i % 2 ? green : shine, x, top - drop, z, 0.19, 0.17, 0.19, 0.08);
  }
  // Strands holding both sides to the floor.
  for (const d of sides)
    box(g, deep, d * 0.4, 0.27, d * 0.16, 0.11, 0.34, 0.11, 0.05).rotation.z =
      d * 0.4;
  return g;
}

const film = new SphereGeometry(0.68, 24, 16);
const skin = new MeshBasicMaterial({
  color: 0x15ccff,
  transparent: true,
  opacity: 0.3,
  depthWrite: false,
});
const glint = new MeshBasicMaterial({ color: 0xd9f8ff });
// One band for each hit point the shield has left, so its strength can be
// counted from any distance. The last one also has a thinner film.
const thin = skin.clone();
thin.opacity = 0.17;
const hoop = new TorusGeometry(0.69, 0.034, 6, 36).rotateX(Math.PI / 2);
const bands = [
  [0.53, 0],
  [0.53, Math.PI / 2],
];
// The shield around a courier, with highlights so it reads as a bubble.
export function bubbleShell(parent, strength = bands.length) {
  const g = group(parent);
  const shell = new Mesh(film, strength > 1 ? skin : thin);
  for (const [y, tilt] of bands.slice(0, strength)) {
    const band = new Mesh(hoop, glint);
    band.position.y = y;
    band.rotation.set(tilt ? 0.42 : -0.3, 0, tilt);
    g.add(band);
  }
  shell.position.y = 0.53;
  g.add(shell);
  for (const [x, y, z, w, h] of [
    [-0.3, 1, 0.34, 0.2, 0.07],
    [-0.45, 0.82, 0.34, 0.07, 0.12],
    [0.42, 0.2, 0.4, 0.1, 0.06],
  ]) {
    const shine = box(g, 0xffffff, x, y, z, w, h, 0.06, 0.025);
    shine.castShadow = shine.receiveShadow = false;
  }
  return g;
}
