import { box, cyl, group } from "../models.js";

const glow = 0x47ffff,
  shell = 0xf3f5f1,
  steel = 0xa9b6be,
  slate = 0x34434f,
  mint = 0x74dcbb,
  violet = 0xa984e6,
  amber = 0xf6b83c;

// Something in a jar that has read its own consent form.
function tank(g, x) {
  box(g, slate, 0, 0.1, 0, 0.92, 0.2, 0.92, 0.03);
  box(g, shell, 0, 0.23, 0, 0.84, 0.08, 0.84, 0.02);
  cyl(g, x % 2 ? mint : violet, 0, 0.64, 0, 0.36, 0.78, "y", 16);
  cyl(g, shell, 0, 1.06, 0, 0.41, 0.1, "y", 16);
  cyl(g, slate, 0, 1.13, 0, 0.24, 0.05, "y", 12);
  cyl(g, steel, 0, 1.19, 0, 0.1, 0.1, "y", 8);
  for (const d of [-1, 1]) box(g, steel, d * 0.4, 0.64, 0, 0.06, 0.78, 0.12);
  const front = group(g);
  front.rotation.y = Math.PI / 4;
  box(front, shell, 0, 0.74, 0.31, 0.34, 0.28, 0.16, 0.07);
  for (const d of [-1, 0, 1])
    box(front, shell, d * 0.12, 0.53, 0.33, 0.07, 0.2, 0.08, 0.03);
  for (const d of [-1, 1])
    box(front, slate, d * 0.08, 0.75, 0.39, 0.055, 0.09, 0.02);
}

function fumeHood(g, x, y) {
  box(g, shell, 0, 0.26, 0, 0.92, 0.52, 0.84, 0.03);
  for (const d of [-1, 1]) {
    box(g, steel, d * 0.22, 0.27, 0.42, 0.4, 0.38, 0.03);
    box(g, slate, d * 0.06, 0.27, 0.44, 0.03, 0.16, 0.03);
  }
  box(g, slate, 0, 0.55, 0, 0.96, 0.08, 0.92, 0.02);
  box(g, steel, 0, 0.88, -0.36, 0.92, 0.6, 0.1);
  box(g, shell, 0, 1.2, -0.24, 0.96, 0.12, 0.4, 0.03);
  box(g, glow, 0, 1.12, -0.24, 0.7, 0.03, 0.2);
  for (const i of [-1, 0, 1]) {
    const color = [mint, violet, amber][(i + x + y + 1) % 3];
    const z = i ? 0.1 : 0.24;
    cyl(g, color, i * 0.27, 0.68, z, 0.115, 0.18, "y", 10);
    cyl(g, shell, i * 0.27, 0.82, z, 0.045, 0.12, "y", 8);
  }
}

function cryo(g, x, y) {
  box(g, slate, 0, 0.09, 0, 0.94, 0.18, 0.94, 0.03);
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const cold = (i + j) / 2 === ((x + y) % 2 ? 0 : 1);
      cyl(g, steel, i * 0.23, 0.56, j * 0.23, 0.21, 0.78, "y", 12);
      cyl(
        g,
        cold ? mint : violet,
        i * 0.23,
        0.7,
        j * 0.23,
        0.215,
        0.12,
        "y",
        12,
      );
      cyl(g, shell, i * 0.23, 0.98, j * 0.23, 0.18, 0.08, "y", 12);
      cyl(g, slate, i * 0.23, 1.05, j * 0.23, 0.06, 0.08, "y", 8);
    }
  box(g, slate, 0, 0.42, 0, 0.94, 0.06, 0.94);
}

function centrifuge(g) {
  box(g, slate, 0, 0.06, 0, 0.84, 0.12, 0.84);
  box(g, shell, 0, 0.44, 0, 0.94, 0.68, 0.94, 0.12);
  box(g, violet, 0, 0.27, 0, 0.96, 0.08, 0.96, 0.03);
  for (const a of [0, Math.PI / 2]) {
    const face = group(g);
    face.rotation.y = a;
    box(face, slate, 0, 0.52, 0.47, 0.5, 0.2, 0.03);
    box(face, glow, -0.08, 0.52, 0.485, 0.26, 0.1, 0.02);
    box(face, amber, 0.16, 0.52, 0.485, 0.08, 0.08, 0.02);
  }
  cyl(g, slate, 0, 0.79, 0, 0.38, 0.05, "y", 16);
  cyl(g, steel, 0, 0.83, 0, 0.1, 0.1, "y", 8);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    cyl(
      g,
      i % 2 ? mint : amber,
      Math.sin(a) * 0.26,
      0.86,
      Math.cos(a) * 0.26,
      0.07,
      0.13,
      "y",
      8,
    );
  }
}

// A delivery route for a much smaller courier.
function maze(g) {
  box(g, slate, 0, 0.21, 0, 0.84, 0.42, 0.84, 0.03);
  box(g, violet, 0, 0.45, 0, 0.94, 0.08, 0.94, 0.02);
  box(g, shell, 0, 0.51, 0, 0.94, 0.06, 0.94);
  for (const d of [-1, 1]) {
    box(g, steel, d * 0.44, 0.62, 0, 0.06, 0.18, 0.94);
    box(g, steel, 0, 0.62, d * 0.44, 0.82, 0.18, 0.06);
  }
  box(g, steel, -0.12, 0.62, -0.17, 0.6, 0.18, 0.06);
  box(g, steel, 0.13, 0.62, 0.14, 0.6, 0.18, 0.06);
  box(g, steel, 0.16, 0.62, 0, 0.06, 0.18, 0.28);
  box(g, amber, 0.3, 0.61, 0, 0.16, 0.14, 0.14, 0.02);
  box(g, shell, -0.26, 0.61, 0.29, 0.18, 0.13, 0.13, 0.05);
  for (const d of [-1, 1])
    box(g, violet, -0.18, 0.69, 0.29 + d * 0.06, 0.04, 0.07, 0.06);
}

export function prop(g, x, y) {
  [tank, fumeHood, cryo, maze, centrifuge][(x * 3 + y * 2 + (y >> 1)) % 5](
    g,
    x,
    y,
  );
}

export function backdrop(g) {
  box(g, 0xc7d6d4, 0, 3, -10, 26, 6, 0.3);
  for (let i = -6; i <= 6; i++)
    box(g, 0xdce8e4, i * 1.9, 3, -9.8, 1.78, 5.6, 0.1);
  // An observation window, staffed.
  box(g, slate, 0, 2.5, -9.6, 5.4, 2.3, 0.2);
  box(g, 0x9fdcd5, 0, 2.5, -9.48, 5.1, 2, 0.06);
  for (const [i, x] of [-1.5, 0, 1.4].entries()) {
    box(g, shell, x, 1.95, -9.4, 0.62, 0.84, 0.08, 0.03);
    box(g, [0xd19c60, 0xfdc194, 0x8a5a3c][i], x, 2.58, -9.4, 0.4, 0.42, 0.08);
    box(g, slate, x, 2.62, -9.35, 0.42, 0.1, 0.06);
    box(g, amber, x + 0.16, 1.95, -9.35, 0.2, 0.28, 0.04);
  }
  for (let z = -8; z <= 3; z += 2.4) {
    box(g, steel, 0, 4.1, z, 3.9, 0.12, 0.8);
    box(g, 0xffffff, 0, 4, z, 2.4, 0.1, 0.5);
  }
  for (const d of [-1, 1]) {
    box(g, violet, d * 1.38, 0.012, 0, 0.08, 0.02, 22);
    box(g, mint, d * 1.22, 0.012, 0, 0.08, 0.02, 22);
  }
}
