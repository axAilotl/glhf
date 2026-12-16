import { box, cyl, group } from "../models.js";

const glow = 0x47ffff,
  shell = 0xf2f3ee,
  alu = 0xb3bcc2,
  navy = 0x2a3542,
  teal = 0x2f8a84,
  mustard = 0xe2a838,
  plum = 0x7d4a6c,
  tan = 0x9b7657;

// Four sizes of luggage, all of them declared as carry-on.
function suitcase(g, color, x, y, z, turn = 0) {
  const bag = group(g, x, y, z);
  bag.rotation.y = turn;
  box(bag, color, 0, 0.11, 0, 0.42, 0.22, 0.3, 0.04);
  for (const d of [-1, 1]) box(bag, navy, d * 0.12, 0.11, 0, 0.04, 0.23, 0.31);
  box(bag, shell, 0, 0.11, 0.15, 0.12, 0.1, 0.02);
}

function freight(g, x, y) {
  box(g, navy, 0, 0.06, 0, 0.94, 0.12, 0.94, 0.02);
  box(g, alu, 0, 0.56, 0, 0.9, 0.9, 0.9, 0.03);
  const band = (x + y) % 2 ? teal : mustard;
  box(g, band, 0, 0.82, 0, 0.92, 0.16, 0.92);
  for (const a of [0, Math.PI / 2]) {
    const face = group(g);
    face.rotation.y = a;
    for (const d of [-1, 0, 1])
      box(face, shell, d * 0.3, 0.42, 0.455, 0.05, 0.56, 0.03);
    box(face, navy, 0.15, 0.42, 0.46, 0.16, 0.08, 0.03);
  }
  box(g, shell, 0, 1.02, 0, 0.74, 0.04, 0.74);
  for (const d of [-1, 1]) box(g, alu, d * 0.2, 1.05, 0, 0.06, 0.04, 0.74);
}

function baggage(g, x, y) {
  box(g, navy, 0, 0.2, 0, 0.94, 0.12, 0.88, 0.02);
  for (const i of [-1, 1])
    for (const j of [-1, 1])
      cyl(g, navy, i * 0.3, 0.12, j * 0.4, 0.12, 0.1, "z", 10);
  box(g, alu, 0, 0.28, 0, 0.92, 0.06, 0.86);
  const bags = [plum, mustard, teal, tan];
  const pick = (i) => bags[(i + x + y) % 4];
  suitcase(g, pick(0), -0.22, 0.31, -0.2);
  suitcase(g, pick(1), 0.23, 0.31, -0.2);
  suitcase(g, pick(2), -0.22, 0.31, 0.2);
  suitcase(g, pick(3), 0.23, 0.31, 0.2);
  suitcase(g, pick(3), -0.14, 0.53, -0.06, 0.3);
  suitcase(g, pick(0), 0.24, 0.53, 0.05, 1.4);
  suitcase(g, pick(2), 0, 0.75, 0, -0.35);
}

function tug(g, x, y) {
  const cart = group(g);
  cart.rotation.y = (x + y) % 2 ? Math.PI / 2 : 0;
  box(cart, mustard, 0, 0.36, 0, 0.8, 0.4, 0.94, 0.06);
  box(cart, navy, 0, 0.22, 0, 0.84, 0.12, 0.96, 0.02);
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      cyl(cart, navy, i * 0.4, 0.18, j * 0.28, 0.18, 0.12, "x", 12);
      cyl(cart, alu, i * 0.465, 0.18, j * 0.28, 0.08, 0.02, "x", 8);
    }
  box(cart, navy, 0, 0.74, -0.17, 0.66, 0.4, 0.5, 0.03);
  box(cart, 0x9ccfd4, 0, 0.76, -0.17, 0.68, 0.24, 0.38);
  box(cart, 0x9ccfd4, 0, 0.76, -0.17, 0.5, 0.24, 0.52);
  box(cart, shell, 0, 0.97, -0.17, 0.78, 0.08, 0.6, 0.02);
  cyl(cart, mustard, 0, 1.05, -0.17, 0.08, 0.1, "y", 8);
  for (const d of [-1, 1])
    box(cart, shell, d * 0.26, 0.42, 0.47, 0.14, 0.1, 0.03);
  for (const d of [-1, 0, 1])
    box(cart, navy, d * 0.16, 0.565, 0.28, 0.08, 0.02, 0.24);
}

function fuel(g, x, y) {
  const cart = group(g);
  cart.rotation.y = (x + y) % 2 ? Math.PI / 2 : 0;
  box(cart, navy, 0, 0.19, 0, 0.94, 0.16, 0.86, 0.02);
  for (const d of [-1, 1])
    cyl(cart, navy, d * 0.28, 0.13, 0, 0.13, 0.9, "z", 10);
  cyl(cart, shell, 0, 0.62, 0, 0.37, 0.88, "x", 16);
  for (const d of [-1, 1])
    cyl(cart, teal, d * 0.26, 0.62, 0, 0.38, 0.14, "x", 16);
  cyl(cart, alu, 0, 1.01, 0, 0.14, 0.08, "y", 12);
  box(cart, navy, 0, 1.06, 0, 0.2, 0.03, 0.05);
  box(cart, mustard, 0, 0.4, 0.4, 0.34, 0.24, 0.1, 0.02);
  box(cart, navy, 0, 0.42, 0.455, 0.2, 0.1, 0.02);
}

function checkIn(g, x, y) {
  box(g, navy, 0, 0.06, 0, 0.88, 0.12, 0.84);
  box(g, shell, 0, 0.38, 0, 0.94, 0.54, 0.9, 0.04);
  box(g, teal, 0, 0.38, 0, 0.96, 0.18, 0.92);
  box(g, tan, 0, 0.68, 0, 0.98, 0.07, 0.94, 0.02);
  const screen = group(g, 0, 0.95, -0.1);
  screen.rotation.y = Math.PI / 4;
  box(screen, navy, 0, -0.16, 0, 0.1, 0.16, 0.1);
  box(screen, navy, 0, 0.06, 0, 0.6, 0.36, 0.1, 0.02);
  box(screen, glow, 0, 0.06, 0.055, 0.5, 0.26, 0.02);
  box(screen, navy, -0.04, 0.1, 0.07, 0.34, 0.04, 0.02);
  box(screen, navy, -0.1, 0.02, 0.07, 0.22, 0.04, 0.02);
  if ((x + y) % 2) suitcase(g, plum, 0.2, 0.71, 0.26, 0.2);
  else {
    box(g, mustard, 0.26, 0.76, 0.24, 0.16, 0.1, 0.12, 0.02);
    box(g, shell, -0.22, 0.73, 0.3, 0.24, 0.03, 0.14);
  }
}

// Everything is delayed, including the sign that says so.
function departures(g, x, y) {
  box(g, navy, 0, 0.18, 0, 0.92, 0.36, 0.92, 0.03);
  box(g, alu, 0, 0.39, 0, 0.8, 0.06, 0.8, 0.02);
  const sign = group(g, 0, 0.86, 0);
  sign.rotation.y = Math.PI / 4;
  box(sign, navy, 0, 0, 0, 1, 0.88, 0.2, 0.03);
  box(sign, mustard, 0, 0.35, 0.095, 0.9, 0.1, 0.03);
  for (let row = 0; row < 4; row++) {
    const late = (row + x + y) % 3 === 0;
    box(sign, shell, -0.27, 0.2 - row * 0.15, 0.1, 0.32, 0.07, 0.02);
    box(sign, shell, 0.05, 0.2 - row * 0.15, 0.1, 0.2, 0.07, 0.02);
    box(
      sign,
      late ? glow : mustard,
      0.32,
      0.2 - row * 0.15,
      0.1,
      0.22,
      0.07,
      0.02,
    );
  }
}

function seats(g, x, y) {
  const row = group(g);
  row.rotation.y = (x + y) % 2 ? Math.PI / 2 : 0;
  box(row, navy, 0, 0.1, 0, 0.84, 0.2, 0.7, 0.02);
  box(row, alu, 0, 0.24, 0, 0.94, 0.08, 0.92, 0.02);
  for (const side of [-1, 1])
    for (const i of [-1, 1]) {
      box(row, plum, i * 0.23, 0.35, side * 0.26, 0.4, 0.16, 0.42, 0.05);
      box(row, plum, i * 0.23, 0.63, side * 0.09, 0.4, 0.54, 0.14, 0.05);
    }
  for (const i of [-1, 0, 1])
    box(row, alu, i * 0.45, 0.5, 0, 0.05, 0.06, 0.78, 0.02);
  // Left behind at gate 12 and now running the place.
  box(row, tan, -0.23, 0.52, 0.28, 0.2, 0.2, 0.18, 0.06);
  box(row, tan, -0.23, 0.69, 0.28, 0.2, 0.18, 0.17, 0.06);
  for (const d of [-1, 1]) {
    box(row, tan, -0.23 + d * 0.08, 0.79, 0.28, 0.07, 0.07, 0.07, 0.02);
    box(row, navy, -0.23 + d * 0.045, 0.71, 0.37, 0.03, 0.04, 0.02);
  }
}

function coffee(g) {
  box(g, navy, 0, 0.06, 0, 0.88, 0.12, 0.88);
  box(g, teal, 0, 0.36, 0, 0.92, 0.5, 0.92, 0.04);
  box(g, tan, 0, 0.64, 0, 0.98, 0.07, 0.98, 0.02);
  for (const a of [0, Math.PI / 2]) {
    const face = group(g);
    face.rotation.y = a;
    box(face, shell, 0, 0.38, 0.465, 0.56, 0.24, 0.02);
    for (const i of [0, 1])
      box(face, navy, -0.05 * i, 0.42 - i * 0.1, 0.48, 0.36, 0.04, 0.02);
  }
  cyl(g, shell, 0, 0.94, 0, 0.23, 0.54, "y", 12);
  cyl(g, tan, 0, 0.93, 0, 0.245, 0.24, "y", 12);
  cyl(g, navy, 0, 1.23, 0, 0.26, 0.07, "y", 12);
  box(g, shell, 0.06, 1.28, 0.06, 0.1, 0.04, 0.06);
}

// The ground floor is the apron. Upstairs is the part with the carpet.
const apron = [freight, baggage, tug, freight, fuel],
  lounge = [checkIn, seats, departures, coffee];
export function prop(g, x, y, deck = 0) {
  const kinds = deck ? lounge : apron;
  kinds[(x * 3 + y * 2 + (y >> 1)) % kinds.length](g, x, y);
}

export function backdrop(g) {
  box(g, 0xe9b58d, 0, 0.6, -11, 40, 1.2, 0.2);
  for (const [x, y, w] of [
    [-3.4, 4.3, 2.2],
    [2.9, 3.7, 1.7],
    [5.6, 4.6, 2.4],
  ])
    box(g, 0xfff0e2, x, y, -11, w, 0.36, 0.2, 0.1);
  // A jet, nose on, waiting for a gate since lunch.
  box(g, teal, 0, 4.1, -10.4, 0.22, 2.4, 0.2);
  cyl(g, teal, 0, 2.35, -9.9, 1.5, 0.3, "z", 32);
  cyl(g, shell, 0, 2.35, -9.7, 1.4, 0.3, "z", 32);
  cyl(g, alu, 0, 2.05, -9.5, 0.62, 0.3, "z", 24);
  for (const d of [-1, 1]) {
    box(g, navy, d * 0.36, 3.02, -9.5, 0.64, 0.34, 0.08).rotation.z = -d * 0.16;
    box(g, alu, d * 4, 2.1, -10, 6, 0.2, 0.3).rotation.z = d * 0.1;
    cyl(g, navy, d * 0.16, 0.36, -9.6, 0.36, 0.2, "x", 12);
  }
  box(g, navy, 0, 0.7, -9.7, 0.14, 0.9, 0.1);
  // Terminal glass and a sign for each way you should not go.
  for (let z = -8; z <= 2; z += 3.2) {
    for (const d of [-1, 1]) box(g, shell, d * 1.85, 2, z, 0.16, 4, 0.2);
    box(g, shell, 0, 4.05, z, 3.9, 0.18, 0.2);
  }
  for (const d of [-1, 1]) {
    box(g, navy, d * 1.15, 3.6, -5, 0.95, 0.38, 0.08);
    box(g, mustard, d * 1.15 - 0.28, 3.6, -4.95, 0.22, 0.22, 0.04);
    box(g, shell, d * 1.15 + 0.14, 3.6, -4.95, 0.46, 0.08, 0.04);
    box(g, mustard, d * 1.34, 0.012, 0, 0.08, 0.02, 22);
  }
}
