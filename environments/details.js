import { box, group } from "../models.js";

// Flat floor dressing for empty tiles. Everything stays under 0.01 so route
// marks, sight stripes and objective plates always cover it. Colors sit close
// to the floor, because a detail must never look like a pickup.
const hash = (x, y) => {
  let n = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  return (n ^ (n >>> 13)) >>> 0;
};
const flat = (g, color, x, z, w, d) => box(g, color, x, 0.003, z, w, 0.008, d);

// A second coat, clear of the first so the two never shimmer.
const over = (g, color, x, z, w, d) => box(g, color, x, 0.005, z, w, 0.008, d);

const details = {
  // Worn tape corners and a stencilled arrow.
  warehouse(g, n) {
    if (n % 2) {
      flat(g, 0xe9c25a, -0.17, -0.38, 0.42, 0.07);
      flat(g, 0xe9c25a, -0.38, -0.17, 0.07, 0.42);
    } else
      for (const d of [-1, 1])
        flat(g, 0xb9b8af, d * 0.1, 0, 0.3, 0.07).rotation.y = -d * 0.75;
  },
  // Perforated cooling tiles and taped-down patch cables.
  server(g, n) {
    if (n % 3)
      for (const i of [-1.5, -0.5, 0.5, 1.5])
        flat(g, 0x46576a, 0, i * 0.15, 0.56, 0.06);
    else {
      flat(g, 0x77b9c6, 0.2, 0, 0.04, 0.9);
      flat(g, 0xd9a552, 0.28, 0, 0.04, 0.9);
    }
  },
  // Dropped fries and a paper napkin.
  diner(g, n) {
    if (n % 2)
      for (const [x, z, a] of [
        [-0.15, 0.1, 0.5],
        [0.04, -0.06, -0.7],
        [0.16, 0.13, 1.3],
      ])
        flat(g, 0xeebb4a, x, z, 0.2, 0.05).rotation.y = a;
    else {
      const napkin = group(g);
      napkin.rotation.y = 0.4;
      flat(napkin, 0xfffaf0, 0, 0, 0.32, 0.32);
      over(napkin, 0xe9a08c, 0, 0.1, 0.32, 0.04);
    }
  },
  // Soft wind ripples and a few pebbles.
  desert(g, n) {
    if (n % 3)
      for (const [x, z, w] of [
        [-0.1, -0.1, 0.44],
        [0.12, 0.08, 0.5],
      ])
        flat(g, 0xdcae76, x, z, w, 0.045).rotation.y = -0.2;
    else
      for (const [x, z] of [
        [-0.2, 0.14],
        [0.12, -0.2],
        [0.24, 0.2],
      ])
        flat(g, 0xc08c58, x, z, 0.1, 0.08).rotation.y = x * 4;
  },
  // Carpet inlays and an abandoned memo.
  office(g, n) {
    if (n % 3)
      for (const d of [-1, 1]) flat(g, 0x9db3ae, d * 0.16, 0, 0.06, 0.6);
    else {
      const memo = group(g, 0.08, 0, -0.06);
      memo.rotation.y = -0.35;
      flat(memo, 0xf6f5ea, 0, 0, 0.26, 0.34);
      for (const z of [-0.08, 0, 0.08])
        box(memo, 0x9aaab0, 0, 0.005, z, 0.17, 0.008, 0.025);
    }
  },
  // Storm drains and lane paint.
  city(g, n) {
    if (n % 2) {
      flat(g, 0x7f909d, 0, 0, 0.46, 0.4);
      for (const i of [-1, 0, 1])
        box(g, 0x5f707e, 0, 0.005, i * 0.11, 0.36, 0.008, 0.05);
    } else flat(g, 0xdfe6e4, 0, 0, 0.56, 0.08);
  },
  // Circuit traces, half of them still working.
  cyberpunk(g, n) {
    const paint = n % 2 ? 0xc75a9c : 0x4fa9b8;
    flat(g, paint, -0.14, -0.2, 0.5, 0.045);
    flat(g, paint, 0.11, 0.03, 0.045, 0.46);
    flat(g, paint, 0.24, 0.26, 0.26, 0.045);
    over(g, 0xa9a2c2, -0.39, -0.2, 0.1, 0.1);
  },
  // Deck rivets and the odd maintenance hatch. No slanted stripes here: those
  // mean that a picketer is watching.
  space(g, n) {
    for (const x of [-0.36, 0.36])
      for (const z of [-0.36, 0.36]) flat(g, 0x6f7d9b, x, z, 0.08, 0.08);
    if (n % 3 === 0) {
      flat(g, 0x7c8aa8, 0, 0, 0.44, 0.44);
      box(g, 0xb9c4d8, 0, 0.005, 0, 0.36, 0.008, 0.36);
      box(g, 0x6f7d9b, 0, 0.006, 0, 0.2, 0.008, 0.05);
    }
  },
  // Meadow tufts and wildflowers. Scree and lichen above the tree line.
  forest(g, n, deck) {
    const spots = [
      [-0.24, -0.16],
      [0.14, 0.22],
      [0.26, -0.22],
    ];
    if (deck)
      for (const [i, [x, z]] of spots.entries())
        flat(g, i ? 0x998c75 : 0xa3ad7c, x, z, 0.16, 0.11).rotation.y = i + 0.4;
    else
      for (const [i, [x, z]] of spots.entries()) {
        for (const d of [-1, 1])
          flat(g, 0x7b9450, x + d * 0.045, z, 0.045, 0.17).rotation.y = d * 0.5;
        if (n % 2 && i)
          over(g, n % 4 === 1 ? 0xfff3d6 : 0xf0c94f, x, z + 0.07, 0.07, 0.07);
      }
  },
  // Drains and calibration crosses. Taped-off samples in the clean room.
  lab(g, n, deck) {
    if (n % 3 === 0) {
      flat(g, 0x8b9ca1, 0, 0, 0.3, 0.3);
      for (const i of [-1, 0, 1]) over(g, 0x6f8188, 0, i * 0.08, 0.22, 0.035);
    } else if (deck)
      for (const d of [-1, 1]) {
        flat(g, 0x918fab, d * 0.3, 0, 0.04, 0.64);
        flat(g, 0x918fab, 0, d * 0.3, 0.56, 0.04);
      }
    else {
      flat(g, 0x84979c, 0, 0, 0.3, 0.045);
      flat(g, 0x84979c, 0, 0.0875, 0.045, 0.13);
      flat(g, 0x84979c, 0, -0.0875, 0.045, 0.13);
    }
  },
  // Oil, dropped washers and bolted floor plates.
  factory(g, n, deck) {
    if (deck) {
      for (const x of [-0.36, 0.36])
        for (const z of [-0.36, 0.36]) flat(g, 0x75827f, x, z, 0.08, 0.08);
      if (n % 2)
        for (const [x, z] of [
          [-0.15, -0.12],
          [0.15, -0.12],
          [0, 0.12],
        ])
          flat(g, 0x84918f, x, z, 0.17, 0.05);
    } else if (n % 2) {
      flat(g, 0x918a7f, -0.06, 0.04, 0.4, 0.26).rotation.y = 0.5;
      over(g, 0x857e74, 0, 0.02, 0.2, 0.15).rotation.y = 0.2;
    } else
      for (const [x, z] of [
        [-0.2, 0.1],
        [0.16, -0.18],
        [0.22, 0.2],
      ]) {
        flat(g, 0x7f7a72, x, z, 0.12, 0.12).rotation.y = x * 4;
        over(g, 0xada69a, x, z, 0.05, 0.05).rotation.y = x * 4;
      }
  },
  // Apron joints and tie-down points. Carpet chosen by committee upstairs.
  airport(g, n, deck) {
    if (deck)
      for (const [x, z, a] of [
        [-0.2, -0.16, 0],
        [0.18, 0.04, 1],
        [-0.1, 0.24, 0],
      ]) {
        flat(g, 0x6f8f8d, x, z, a ? 0.05 : 0.24, a ? 0.24 : 0.05);
        over(g, 0xbfae83, x, z, 0.07, 0.07);
      }
    else if (n % 2) {
      flat(g, 0xb4b7b5, 0, 0, 0.56, 0.07);
    } else {
      flat(g, 0x7c8186, 0, 0, 0.24, 0.24);
      over(g, 0x676d73, 0, 0, 0.14, 0.05);
    }
  },
};

export function floorDetail(g, theme, [x, y, deck = 0]) {
  const n = hash(x + deck * 31, y);
  // Roughly one tile in four, so the board keeps its quiet checkerboard.
  if (n % 4) return;
  details[theme](g, n >>> 4, deck);
}
