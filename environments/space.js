import { box, cyl, group } from "../models.js";

const glow = 0x47ffff,
  hull = 0xf1f4f8,
  shade = 0xaab4c8,
  navy = 0x27314f,
  orange = 0xff8a2b;

function pod(g, x) {
  const band = x % 2 ? orange : 0x3f7fe0;
  box(g, navy, 0, 0.07, 0, 0.84, 0.14, 0.84);
  box(g, hull, 0, 0.53, 0, 0.94, 0.84, 0.94, 0.12);
  for (const d of [-1, 1])
    box(g, band, 0, 0.53, d * 0.27, 0.96, 0.86, 0.1, 0.04);
  for (const [axis, dx, dz] of [
    ["x", 0.47, 0],
    ["z", 0, 0.47],
  ]) {
    cyl(g, navy, dx, 0.53, dz, 0.22, 0.03, axis, 12);
    cyl(
      g,
      axis === "x" ? shade : glow,
      dx * 1.015,
      0.53,
      dz * 1.015,
      0.14,
      0.03,
      axis,
      12,
    );
  }
  box(g, shade, 0, 0.97, 0, 0.42, 0.06, 0.42, 0.02);
  box(g, navy, 0, 1.01, 0, 0.3, 0.05, 0.08);
}

function hydroponics(g, x, y) {
  box(g, navy, 0, 0.17, 0, 0.9, 0.34, 0.86, 0.03);
  box(g, hull, 0, 0.38, 0, 0.96, 0.16, 0.92, 0.04);
  box(g, 0x5a4033, 0, 0.465, 0, 0.82, 0.03, 0.78);
  box(g, glow, 0, 0.2, 0.44, 0.7, 0.05, 0.02);
  box(g, glow, 0.46, 0.2, 0, 0.02, 0.05, 0.66);
  for (const i of [-1, 0, 1])
    for (const j of [-1, 1]) {
      const tall = (i + j + x + y) % 2 ? 0.3 : 0.2;
      box(
        g,
        0x3f9f58,
        i * 0.26,
        0.47 + tall / 2,
        j * 0.2,
        0.2,
        tall,
        0.26,
        0.06,
      );
      box(
        g,
        tall > 0.25 ? 0xff5a45 : 0x8ed35f,
        i * 0.26 + 0.05,
        0.49 + tall,
        j * 0.2 + 0.05,
        0.1,
        0.09,
        0.1,
        0.03,
      );
    }
  // One grow lamp on a corner post leaves the beds in view.
  box(g, shade, -0.4, 0.75, -0.38, 0.07, 0.66, 0.07);
  box(g, hull, 0, 1.1, -0.38, 0.88, 0.09, 0.15, 0.03);
  box(g, glow, 0, 1.045, -0.36, 0.74, 0.03, 0.09);
}

function console(g, x, y) {
  box(g, navy, 0, 0.27, 0, 0.92, 0.54, 0.8, 0.04);
  box(g, hull, 0, 0.56, 0, 0.96, 0.08, 0.88, 0.03);
  for (const d of [-1, 1])
    box(g, orange, d * 0.36, 0.27, 0.405, 0.08, 0.4, 0.03);
  box(g, shade, 0, 0.27, 0.405, 0.46, 0.3, 0.03);
  const desk = group(g, 0, 0.64, 0.18);
  desk.rotation.x = 0.4;
  box(desk, shade, 0, 0, 0, 0.84, 0.08, 0.38, 0.02);
  for (let i = 0; i < 4; i++)
    box(
      desk,
      [0xff4f45, 0xffc233, 0x43c977, glow][(i + x + y) % 4],
      -0.27 + i * 0.18,
      0.05,
      0.02,
      0.1,
      0.04,
      0.12,
    );
  box(g, navy, 0, 0.9, -0.22, 0.9, 0.5, 0.14, 0.04);
  box(g, glow, -0.17, 0.92, -0.14, 0.44, 0.32, 0.02);
  box(g, navy, -0.17, 0.9, -0.125, 0.3, 0.04, 0.02).rotation.z = 0.4;
  box(g, orange, 0.26, 1, -0.14, 0.26, 0.13, 0.02);
  box(g, 0x43c977, 0.26, 0.82, -0.14, 0.26, 0.13, 0.02);
}

function solar(g) {
  box(g, hull, 0, 0.23, 0, 0.88, 0.46, 0.84, 0.06);
  box(g, orange, 0, 0.3, 0, 0.9, 0.09, 0.86);
  box(g, navy, 0, 0.58, -0.04, 0.24, 0.3, 0.24);
  const panel = group(g, 0, 0.8, 0);
  panel.rotation.x = 0.42;
  box(panel, hull, 0, 0, 0, 0.96, 0.06, 0.92, 0.02);
  for (const i of [-1, 0, 1])
    for (const j of [-1, 0, 1])
      box(
        panel,
        (i + j) % 2 ? 0x2b5fc4 : 0x1f479e,
        i * 0.3,
        0.037,
        j * 0.285,
        0.275,
        0.02,
        0.26,
      );
}

export function prop(g, x, y) {
  [pod, console, hydroponics, solar][(x * 3 + y * 2 + (y >> 1)) % 4](g, x, y);
}

export function backdrop(g) {
  box(g, 0x0b1027, 0, 6, -10.6, 40, 16, 0.2);
  for (let i = 0; i < 90; i++) {
    const size = 0.04 + (i % 3) * 0.025;
    box(
      g,
      i % 7 ? 0xffffff : 0xffd98a,
      ((i * 7.31) % 21) - 10.5,
      0.4 + ((i * 3.77) % 5.2),
      -10.4,
      size,
      size,
      0.02,
    );
  }
  // A ringed planet outside the loading bay window.
  cyl(g, 0xff9d5c, 1.05, 2.45, -10, 1.02, 0.1, "z", 32);
  for (const [y, w] of [
    [2.85, 1.7],
    [2.35, 2],
  ])
    box(g, 0xffc48a, 1.05, y, -9.93, w, 0.16, 0.04);
  box(g, 0xf7e3bb, 1.05, 2.42, -9.88, 3.3, 0.1, 0.04).rotation.z = 0.32;
  cyl(g, 0xc9d2e2, -1.45, 3.35, -10, 0.3, 0.1, "z", 20);
  for (let z = -8; z <= 2; z += 3.2) {
    for (const d of [-1, 1]) box(g, hull, d * 1.85, 2, z, 0.2, 4, 0.34, 0.05);
    box(g, hull, 0, 4.02, z, 3.9, 0.24, 0.34, 0.05);
    box(g, glow, 0, 3.87, z, 2.6, 0.06, 0.2);
  }
  for (const d of [-1, 1]) box(g, orange, d * 1.25, 0.012, 0, 0.09, 0.02, 22);
}
