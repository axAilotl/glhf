import { box, cyl, group } from "../models.js";

const bark = 0x7b4d2b,
  wood = 0xe0b277,
  stone = 0x8d9291,
  pale = 0xa8adaa,
  moss = 0x74a545;

function pine(g, x, y) {
  const [dark, mid, light] =
    (x + y) % 2
      ? [0x24593c, 0x2f7148, 0x469159]
      : [0x2c6136, 0x3d7f3f, 0x5da14b];
  // A root mound fills the tile, so the tree reads as solid cover.
  box(g, 0x6b5237, 0, 0.07, 0, 0.9, 0.14, 0.9, 0.05);
  box(g, moss, 0, 0.13, 0, 0.8, 0.06, 0.8, 0.025);
  cyl(g, bark, 0, 0.24, 0, 0.14, 0.3, "y", 8);
  for (const [i, color] of [dark, mid, light].entries()) {
    const r = 0.45 - i * 0.105,
      at = 0.45 + i * 0.28;
    cyl(g, color, 0, at, 0, r, 0.2, "y", 7).rotation.y = i * 0.45;
    cyl(g, color, 0, at + 0.13, 0, r * 0.76, 0.12, "y", 7).rotation.y =
      i * 0.45 + 0.2;
  }
  cyl(g, light, 0, 1.22, 0, 0.1, 0.16, "y", 7);
}

function boulder(g, x, y) {
  const a = ((x + y * 2) % 4) * (Math.PI / 2);
  const rock = group(g);
  rock.rotation.y = a;
  box(rock, stone, 0, 0.33, 0, 0.92, 0.66, 0.86, 0.14);
  box(rock, pale, -0.12, 0.66, -0.1, 0.62, 0.44, 0.6, 0.13);
  box(rock, 0x777d7e, 0.3, 0.2, 0.28, 0.34, 0.4, 0.34, 0.1);
  box(rock, moss, -0.12, 0.875, -0.1, 0.46, 0.06, 0.44, 0.025);
  box(rock, 0x8cbc52, 0.29, 0.655, 0.16, 0.28, 0.05, 0.32, 0.02);
  // One optimistic daisy.
  box(rock, 0xfff6da, 0.29, 0.7, 0.16, 0.14, 0.04, 0.14, 0.015);
  box(rock, 0xffc233, 0.29, 0.725, 0.16, 0.06, 0.03, 0.06);
}

function logs(g, x, y) {
  const pile = group(g);
  pile.rotation.y = (x + y) % 2 ? Math.PI / 2 : 0;
  for (const [i, j] of [
    [-1, 0],
    [0, 0],
    [1, 0],
    [-0.5, 1],
    [0.5, 1],
    [0, 2],
  ]) {
    const at = [i * 0.31, 0.16 + j * 0.265, 0];
    cyl(pile, j % 2 ? 0x8d5a33 : bark, ...at, 0.16, 0.88, "z", 10);
    cyl(pile, wood, ...at, 0.125, 0.92, "z", 10);
    cyl(pile, 0xb9824a, ...at, 0.06, 0.94, "z", 8);
  }
  box(pile, moss, 0.03, 0.85, 0.14, 0.16, 0.05, 0.34, 0.02);
}

function stump(g, x) {
  cyl(g, 0x6b4327, 0, 0.1, 0, 0.47, 0.2, "y", 9);
  cyl(g, bark, 0, 0.34, 0, 0.4, 0.5, "y", 9);
  cyl(g, wood, 0, 0.6, 0, 0.36, 0.04, "y", 9);
  cyl(g, 0xb9824a, 0, 0.615, 0, 0.23, 0.03, "y", 9);
  cyl(g, wood, 0, 0.625, 0, 0.14, 0.03, "y", 9);
  const cap = x % 2 ? 0xd9402f : 0xe8702a;
  for (const [dx, dz, size] of [
    [-0.1, -0.12, 1],
    [0.16, 0.06, 0.7],
    [-0.14, 0.18, 0.55],
  ]) {
    const m = group(g, dx, 0.62, dz);
    m.scale.setScalar(size);
    cyl(m, 0xfff0d6, 0, 0.12, 0, 0.065, 0.24, "y", 8);
    cyl(m, cap, 0, 0.28, 0, 0.2, 0.1, "y", 9);
    cyl(m, cap, 0, 0.36, 0, 0.13, 0.08, "y", 9);
    for (const [u, v] of [
      [0.13, 0.04],
      [-0.06, 0.14],
      [-0.1, -0.1],
    ])
      box(m, 0xfff6e4, u, 0.335, v, 0.055, 0.02, 0.055);
  }
}

// Trees crowd the valley. Rock takes over above the tree line.
const valley = [pine, boulder, pine, logs, pine, stump],
  ridge = [boulder, pine, boulder, boulder, stump];
export function prop(g, x, y, deck = 0) {
  const kinds = deck ? ridge : valley;
  kinds[(x * 5 + y * 3 + (x >> 2)) % kinds.length](g, x, y);
}

export function backdrop(g) {
  // Two overlapping ranges, with snow on the far one.
  for (let i = -5; i <= 5; i++) {
    const far = 2.5 + ((i * i * 2) % 5) * 0.42;
    for (const [color, y, size, z] of [
      [0x7f97a8, far - 1.5, 3.1, -10.2],
      [0xffffff, far + 0.02, 0.96, -9.6],
      // Rock over the lower half leaves a chevron of snow at the peak.
      [0x7f97a8, far - 0.62, 1.1, -9.5],
    ])
      box(g, color, i * 2.1, y, z, size, size, 1).rotation.z = Math.PI / 4;
    box(
      g,
      i % 2 ? 0x56805a : 0x49724f,
      i * 2.1 + 1,
      0.15,
      -8.4,
      2.5,
      2.5,
      0.8,
    ).rotation.z = Math.PI / 4;
  }
  cyl(g, 0xfff0a8, -1.5, 3.9, -11, 0.42, 0.1, "z", 24);
  for (const [x, y] of [
    [0.7, 4.1],
    [3.1, 3.7],
  ])
    for (const d of [-1, 0, 1])
      box(g, 0xffffff, x + d * 0.4, y + (d ? 0 : 0.1), -9, 0.62, 0.3, 0.2, 0.1);
  box(g, 0xd6b883, 0, 0.005, -1, 1.5, 0.02, 15);
  for (let z = -7; z <= 3; z++)
    box(g, 0xbf9d68, z % 2 ? 0.4 : -0.35, 0.018, z, 0.34, 0.02, 0.2);
}
