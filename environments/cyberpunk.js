import { box, cyl, group } from "../models.js";

// 0x47ffff is the one unlit paint, so every glowing part uses it.
const glow = 0x47ffff,
  pink = 0xff3f9f,
  plum = 0x3a2358,
  night = 0x1b1430,
  amber = 0xffc233;

function vending(g, x) {
  const shell = x % 2 ? 0xe23a8c : 0x3c55c9;
  box(g, night, 0, 0.05, 0, 0.88, 0.1, 0.8);
  box(g, shell, 0, 0.6, 0, 0.86, 1.02, 0.76, 0.04);
  box(g, night, -0.09, 0.69, 0.38, 0.56, 0.66, 0.03);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 3; i++)
      box(
        g,
        [amber, 0x64e08a, 0xff7a4d][(row + i) % 3],
        -0.25 + i * 0.16,
        0.48 + row * 0.21,
        0.4,
        0.09,
        0.13,
        0.05,
      );
    box(g, glow, -0.09, 0.4 + row * 0.21, 0.4, 0.52, 0.022, 0.03);
  }
  box(g, glow, 0.29, 0.79, 0.39, 0.11, 0.2, 0.02);
  box(g, 0xfff1d8, 0.29, 0.5, 0.39, 0.11, 0.1, 0.03);
  box(g, night, -0.09, 0.21, 0.39, 0.5, 0.13, 0.03);
  // The lit side panel reads from the other isometric face.
  box(g, night, 0.43, 0.62, 0, 0.02, 0.72, 0.5);
  for (const d of [-1, 0, 1])
    box(g, d ? glow : amber, 0.445, 0.62 + d * 0.2, 0, 0.02, 0.07, 0.36);
  box(g, x % 2 ? 0x8e2a63 : 0x2c3d8e, 0, 1.12, 0, 0.74, 0.06, 0.64, 0.02);
}

function noodleSign(g) {
  box(g, 0x4b4468, 0, 0.26, 0, 0.92, 0.52, 0.84, 0.04);
  box(g, pink, 0, 0.45, 0, 0.94, 0.07, 0.86);
  box(g, 0x6d648c, 0, 0.54, 0, 0.96, 0.06, 0.88, 0.02);
  const sign = group(g, 0, 0.88, 0);
  sign.rotation.y = Math.PI / 4;
  box(sign, night, 0, 0, 0, 0.86, 0.66, 0.16, 0.03);
  for (const d of [-1, 1]) {
    box(sign, pink, 0, d * 0.3, 0.07, 0.84, 0.05, 0.07);
    box(sign, pink, d * 0.4, 0, 0.07, 0.05, 0.6, 0.07);
    box(sign, amber, 0.07 + d * 0.05, 0.14, 0.11, 0.03, 0.24, 0.03).rotation.z =
      -0.5;
  }
  box(sign, glow, 0, 0, 0.1, 0.5, 0.06, 0.04);
  box(sign, 0xfff1d8, 0, -0.07, 0.1, 0.42, 0.1, 0.04);
  box(sign, 0xfff1d8, 0, -0.15, 0.1, 0.28, 0.08, 0.04);
}

function holoAd(g, x, y) {
  box(g, night, 0, 0.21, 0, 0.9, 0.42, 0.9, 0.05);
  box(g, plum, 0, 0.45, 0, 0.8, 0.1, 0.8, 0.03);
  cyl(g, glow, 0, 0.51, 0, 0.31, 0.03, "y", 12);
  for (const [a, dx, dz] of [
    [0, 0, 0.455],
    [Math.PI / 2, 0.455, 0],
  ]) {
    const face = group(g, dx, 0.23, dz);
    face.rotation.y = a;
    for (const d of [-1, 0, 1])
      box(face, d ? pink : glow, d * 0.25, 0, 0, 0.17, 0.12, 0.02);
  }
  const ad = group(g, 0, 0.86, 0);
  ad.rotation.y = Math.PI / 4;
  if ((x + y) % 2) {
    // A heart, two lobes and a point.
    for (const d of [-1, 1])
      box(ad, pink, d * 0.11, 0.06, 0, 0.23, 0.36, 0.12, 0.05).rotation.z =
        d * 0.75;
    box(ad, 0xffd0e8, -0.13, 0.12, 0.07, 0.07, 0.07, 0.03);
  } else {
    // A courier robot winks at passers-by.
    box(ad, glow, 0, 0.02, 0, 0.5, 0.36, 0.12);
    box(ad, night, 0, 0.02, 0.06, 0.4, 0.23, 0.03);
    box(ad, glow, -0.1, 0.04, 0.09, 0.08, 0.1, 0.02);
    box(ad, glow, 0.1, 0.04, 0.09, 0.1, 0.03, 0.02);
    box(ad, pink, 0, 0.25, 0, 0.05, 0.12, 0.05);
  }
}

function cables(g) {
  box(g, 0x2b2744, 0, 0.36, -0.04, 0.88, 0.72, 0.78, 0.04);
  box(g, 0x584f7c, 0, 0.75, -0.04, 0.92, 0.08, 0.82, 0.02);
  for (let i = 0; i < 4; i++) {
    const color = i % 2 ? 0x3f6fd8 : 0xb83282;
    box(g, color, -0.3 + i * 0.2, 0.36, 0.38, 0.09, 0.58, 0.1, 0.03);
    box(g, color, 0.44, 0.36, -0.32 + i * 0.18, 0.06, 0.58, 0.08, 0.02);
  }
  for (const y of [0.17, 0.55]) {
    box(g, night, 0, y, 0.41, 0.82, 0.07, 0.09);
    box(g, night, 0.455, y, -0.04, 0.06, 0.07, 0.74);
  }
  // A spool left on top by somebody's cousin.
  cyl(g, 0x584f7c, 0, 0.83, 0, 0.29, 0.06, "y", 12);
  cyl(g, amber, 0, 0.94, 0, 0.21, 0.17, "y", 12);
  cyl(g, 0x584f7c, 0, 1.05, 0, 0.29, 0.06, "y", 12);
  cyl(g, glow, 0, 1.09, 0, 0.08, 0.03, "y", 8);
}

export function prop(g, x, y) {
  [vending, noodleSign, cables, holoAd][(x * 3 + y * 2 + (y >> 1)) % 4](
    g,
    x,
    y,
  );
}

export function backdrop(g) {
  for (let i = -5; i <= 5; i++) {
    const height = 4 + ((i * i * 3) % 5) * 1.15,
      x = i * 1.95;
    box(g, i % 2 ? 0x34215c : 0x2a2a5e, x, height / 2, -9.6, 1.8, height, 1.2);
    for (let j = 0.8; j < height - 0.5; j += 0.8)
      for (const d of [-1, 0, 1])
        if ((i * 5 + Math.round(j * 10) + d * 3) % 4)
          box(
            g,
            [glow, pink, amber][Math.abs(i + d + Math.round(j)) % 3],
            x + d * 0.52,
            j,
            -8.97,
            0.34,
            0.2,
            0.04,
          );
  }
  for (const [x, y, color] of [
    [-1.15, 3.25, pink],
    [1.2, 2.75, glow],
    [-0.95, 2.1, amber],
  ]) {
    box(g, night, x, y, -4.2, 0.82, 0.6, 0.14);
    box(g, color, x, y, -4.11, 0.7, 0.07, 0.05);
    box(g, color, x, y + 0.17, -4.11, 0.46, 0.07, 0.05);
    box(g, color, x, y - 0.17, -4.11, 0.58, 0.07, 0.05);
  }
  for (const d of [-1, 1]) {
    box(g, glow, d * 1.38, 0.012, 0, 0.06, 0.02, 22);
    box(g, pink, d * 1.22, 0.012, 0, 0.06, 0.02, 22);
  }
}
