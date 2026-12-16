import { box, cyl, group } from "../models.js";

const glow = 0x47ffff,
  machine = 0x3d7a6b,
  dark = 0x2c3638,
  steel = 0x9ba7aa,
  cream = 0xf1e7d0,
  brass = 0xd8a23c,
  copper = 0x855a4c;

function gear(g, color, x, y, z, size = 1) {
  const cog = group(g, x, y, z);
  cog.scale.setScalar(size);
  cyl(cog, color, 0, 0, 0, 0.32, 0.12, "y", 16);
  for (let i = 0; i < 4; i++)
    box(cog, color, 0, 0, 0, 0.8, 0.11, 0.13).rotation.y = (i * Math.PI) / 4;
  cyl(cog, dark, 0, 0.02, 0, 0.14, 0.12, "y", 12);
  return cog;
}

// The arm that builds couriers has opinions about which way up they go.
function arm(g, x, y) {
  box(g, dark, 0, 0.08, 0, 0.94, 0.16, 0.94, 0.02);
  box(g, machine, 0, 0.32, 0, 0.82, 0.34, 0.82, 0.04);
  cyl(g, steel, 0, 0.53, 0, 0.3, 0.1, "y", 12);
  const body = group(g, 0, 0.58, 0);
  body.rotation.y = Math.PI / 4 + ((x + y) % 4) * (Math.PI / 2);
  box(body, brass, -0.14, 0.24, 0, 0.2, 0.54, 0.24, 0.04).rotation.z = 0.35;
  cyl(body, dark, -0.23, 0.49, 0, 0.13, 0.28, "z", 12);
  box(body, brass, 0.02, 0.6, 0, 0.54, 0.17, 0.2, 0.04).rotation.z = 0.28;
  cyl(body, dark, 0.26, 0.66, 0, 0.1, 0.24, "z", 12);
  box(body, steel, 0.27, 0.5, 0, 0.1, 0.22, 0.1);
  // Mid-assembly courier head.
  box(body, cream, 0.27, 0.3, 0, 0.3, 0.22, 0.3, 0.05);
  box(body, dark, 0.27, 0.16, 0, 0.14, 0.08, 0.14);
}

function press(g) {
  box(g, dark, 0, 0.07, 0, 0.94, 0.14, 0.94, 0.02);
  box(g, machine, 0, 0.3, 0, 0.9, 0.34, 0.88, 0.04);
  box(g, steel, 0, 0.5, 0, 0.6, 0.08, 0.74);
  for (const d of [-1, 1]) {
    box(g, machine, d * 0.36, 0.74, 0, 0.17, 0.6, 0.74, 0.03);
    box(g, cream, d * 0.36, 0.74, 0.375, 0.09, 0.4, 0.02);
  }
  box(g, machine, 0, 1.11, 0, 0.94, 0.24, 0.84, 0.04);
  box(g, dark, 0, 1.25, 0, 0.5, 0.06, 0.5);
  cyl(g, steel, 0, 1.32, 0, 0.16, 0.14, "y", 12);
  cyl(g, steel, 0, 0.92, 0, 0.14, 0.2, "y", 12);
  box(g, dark, 0, 0.8, 0, 0.46, 0.08, 0.6);
  box(g, brass, 0, 0.58, 0, 0.36, 0.08, 0.5);
  box(g, glow, 0, 1.11, 0.425, 0.3, 0.06, 0.02);
}

function gearbox(g, x, y) {
  box(g, dark, 0, 0.07, 0, 0.94, 0.14, 0.94, 0.02);
  box(g, machine, 0, 0.42, 0, 0.88, 0.58, 0.88, 0.05);
  box(g, dark, 0, 0.73, 0, 0.94, 0.06, 0.94, 0.02);
  const turn = (x + y) % 2;
  gear(g, brass, -0.08, 0.83, -0.08, 0.94);
  gear(g, copper, 0.25, 0.94, 0.25, 0.55).rotation.y = 0.39;
  for (const a of [0, Math.PI / 2]) {
    const face = group(g);
    face.rotation.y = a;
    cyl(face, cream, turn ? -0.2 : 0.2, 0.46, 0.45, 0.14, 0.04, "z", 12);
    box(face, dark, turn ? -0.2 : 0.2, 0.49, 0.475, 0.03, 0.12, 0.02);
    for (const i of [0, 1])
      box(
        face,
        i ? brass : steel,
        (turn ? 0.08 : -0.28) + i * 0.2,
        0.46,
        0.45,
        0.12,
        0.12,
        0.04,
      );
  }
}

function boiler(g, x, y) {
  const body = group(g);
  body.rotation.y = (x + y) % 2 ? Math.PI / 2 : 0;
  box(body, dark, 0, 0.12, 0, 0.94, 0.24, 0.88, 0.02);
  cyl(body, copper, 0, 0.6, 0, 0.4, 0.86, "x", 16);
  for (const d of [-1, 0, 1])
    cyl(body, brass, d * 0.34, 0.6, 0, 0.415, 0.06, "x", 16);
  cyl(body, dark, 0.44, 0.6, 0, 0.2, 0.04, "x", 12);
  cyl(body, dark, -0.44, 0.6, 0, 0.2, 0.04, "x", 12);
  cyl(body, steel, 0.17, 1.06, 0, 0.1, 0.2, "y", 12);
  cyl(body, steel, 0.17, 1.17, 0, 0.16, 0.06, "y", 12);
  cyl(body, cream, -0.17, 1.02, 0, 0.14, 0.08, "y", 12);
  box(body, dark, -0.17, 1.07, 0.03, 0.03, 0.02, 0.13);
}

// Courier heads, sold separately. They can hear you.
function heads(g, x, y) {
  box(g, dark, 0, 0.07, 0, 0.94, 0.14, 0.94, 0.02);
  box(g, machine, 0, 0.36, 0, 0.9, 0.46, 0.9, 0.03);
  for (const a of [0, Math.PI / 2]) {
    const face = group(g);
    face.rotation.y = a;
    for (const i of [0, 1])
      box(face, dark, 0, 0.27 + i * 0.18, 0.45, 0.7, 0.08, 0.03);
  }
  box(g, dark, 0, 0.6, 0, 0.94, 0.06, 0.94, 0.02);
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const head = group(g, i * 0.22, 0.76, j * 0.22);
      head.rotation.y = Math.PI / 4;
      const odd = i + j * 2 === ((x + y) % 2 ? 3 : -1);
      box(head, odd ? brass : cream, 0, 0, 0, 0.3, 0.25, 0.28, 0.05);
      box(head, dark, 0, 0.01, 0.135, 0.25, 0.12, 0.03);
      for (const d of [-1, 1])
        box(head, odd ? glow : steel, d * 0.06, 0.01, 0.155, 0.05, 0.06, 0.02);
      cyl(head, steel, 0, 0.16, 0, 0.04, 0.08, "y", 8);
    }
}

export function prop(g, x, y) {
  [arm, gearbox, press, heads, boiler][(x * 3 + y * 2 + (y >> 1)) % 5](g, x, y);
}

export function backdrop(g) {
  box(g, 0x4c5a58, 0, 3, -10, 30, 6, 0.3);
  // Tall windows under a sawtooth roof. Afternoon light, second shift.
  for (let i = -5; i <= 5; i++) {
    box(g, 0xf4d79a, i * 2.1, 2.9, -9.8, 1.66, 2.7, 0.08);
    for (const d of [-1, 0, 1]) {
      box(g, dark, i * 2.1 + d * 0.42, 2.9, -9.72, 0.06, 2.7, 0.06);
      box(g, dark, i * 2.1, 2.9 + d * 0.8, -9.72, 1.66, 0.06, 0.06);
    }
  }
  for (const [x, size] of [
    [-1.05, 2.5],
    [0.75, 1.7],
  ]) {
    const cog = gear(g, brass, x, size * 0.62 + 0.6, -8.6, size);
    cog.rotation.x = Math.PI / 2;
  }
  for (let z = -8; z <= 3; z += 2.4) {
    box(g, dark, 0, 4.2, z, 3.9, 0.16, 0.2);
    cyl(g, dark, 0, 3.95, z, 0.04, 0.4, "y", 8);
    cyl(g, machine, 0, 3.72, z, 0.44, 0.12, "y", 12);
    cyl(g, 0xfff0c4, 0, 3.64, z, 0.34, 0.06, "y", 12);
  }
  for (const d of [-1, 1]) {
    cyl(g, copper, d * 1.7, 3.5, -2, 0.13, 15, "z", 10);
    box(g, brass, d * 1.34, 0.012, 0, 0.12, 0.02, 22);
  }
}
