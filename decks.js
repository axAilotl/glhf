import { floorOf, has, inBounds, offset, WIDTH, HEIGHT } from "./board.js";
import { box, cyl, group } from "./models.js";
import { teams } from "./livery.js";
import { themes } from "./themes.js";

const ink = 0x182239,
  light = 0xfff5d2;
const colors = {
  elevators: 0x00cdfa,
  ramps: 0x24dca3,
  stairs: 0x8653f2,
  ladders: 0xffb212,
  rampA: teams.A,
  rampB: teams.B,
};
export const linkLabels = {
  elevators: "Elevator",
  ramps: "Ramp",
  stairs: "Stairs",
  ladders: "Ladder",
};

// The inactive floor is a recessed, unmarked relief. The only brightly
// colored surfaces, targets and game pieces belong to the selected deck.
export const clearance = 1.45;
// With both floors drawn at once, the upper one is lifted clear of the couriers
// and cover below it.
export const openClearance = 2.7;
export function underlay(terrain, state) {
  const [edge, floor, cover, lid] = themes[state.theme].deck.below;
  const below = group(terrain, -(WIDTH - 1) / 2, -clearance, -(HEIGHT - 1) / 2);
  for (let x = 0; x < WIDTH; x++)
    for (let y = 0; y < HEIGHT; y++) {
      const p = [x, y];
      if (has(state.voids, p)) continue;
      box(below, edge, x, -0.08, y, 1, 0.16, 1);
      box(below, floor, x, 0.008, y, 0.97, 0.026, 0.97);
      if (has(state.walls, p) || has(state.crates, p)) {
        box(below, cover, x, 0.18, y, 0.88, 0.34, 0.88);
        box(below, lid, x, 0.36, y, 0.9, 0.035, 0.9);
      }
    }
}

export const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
// Weathered rock hangs from a ridge where other decks show a thin slab. Keep
// it inside the tile so the ground and drop pins beyond the ledge stay clear.
export function cliff(tile, [x, y], [dx, dy], colors) {
  for (const side of [-1, 1]) {
    const n = (x * 5 + y * 3 + dx + 2 * dy + side + 8) % 3,
      height = 0.82 + n * 0.12;
    box(
      tile,
      colors[(n + (side > 0)) % 2],
      dx ? dx * 0.4 : side * 0.25,
      -0.35 - height / 2,
      dy ? dy * 0.4 : side * 0.25,
      dx ? 0.2 : 0.5,
      height,
      dy ? 0.2 : 0.5,
    );
  }
}

export function upperRim(tile, p, voids, deck) {
  for (const d of directions) {
    const q = offset(p, d);
    if (inBounds(q) && !has(voids, q)) continue;
    const [dx, dy] = d;
    if (deck.cliff) cliff(tile, p, d, deck.cliff);
    // Narrow, interrupted edge tape hints at ledges without covering pickups.
    box(
      tile,
      deck.rim,
      dx * 0.501,
      -0.177,
      dy * 0.501,
      dx ? 0.02 : 1,
      0.19,
      dx ? 1 : 0.02,
    );
    box(
      tile,
      deck.tape,
      dx * 0.514,
      -0.145,
      dy * 0.514,
      dx ? 0.012 : 0.5,
      0.048,
      dx ? 0.5 : 0.012,
    );
  }
}

function border(g, c, base) {
  for (const d of [-1, 1]) {
    box(g, c, 0, base, d * 0.449, 0.962, 0.042, 0.065);
    box(g, c, d * 0.449, base, 0, 0.065, 0.042, 0.86);
  }
}

export function connector(
  tile,
  kind,
  p,
  occupied,
  danger,
  watched,
  drop = clearance,
) {
  const c = colors[kind];
  const upper = floorOf(p) === 1;
  if (upper)
    for (const d of [-1, 1])
      box(tile, ink, d * 0.369, -drop / 2, -0.341, 0.136, drop, 0.136);
  box(tile, ink, 0, 0.031, 0, 0.961, 0.054, 0.961);
  border(tile, c, 0.077);
  // Keep sight warnings readable above the raised platform.
  if (danger || watched) {
    for (const side of [-1, 1])
      for (const n of [-1, 0, 1])
        box(
          tile,
          danger ? 0xff2617 : 0xff781d,
          0.218 * n,
          0.116,
          side * 0.438,
          0.101,
          0.052,
          0.122,
        ).rotation.y = 0.43;
  }
  if (occupied) return;
  if (kind === "elevators") {
    for (const d of [-1, 1]) {
      box(tile, ink, d * 0.4, 0.445, -0.32, 0.1, 0.89, 0.121);
      box(tile, c, d * 0.4, 0.434, -0.252, 0.06, 0.646, 0.02);
      box(tile, 0x316886, d * 0.158, 0.44, -0.314, 0.298, 0.729, 0.064);
    }
    box(tile, ink, 0, 0.9, -0.318, 0.946, 0.154, 0.17);
    box(tile, 0x47ffff, 0, 0.907, -0.221, 0.528, 0.072, 0.036);
    box(tile, 0x10698f, 0, 0.066, 0.072, 0.757, 0.038, 0.63);
    for (const d of [-1, 1])
      box(tile, light, d * 0.112, 0.103, 0.112, 0.39, 0.035, 0.133).rotation.y =
        d * (upper ? 0.62 : -0.62);
  } else if (kind === "ladders") {
    for (const d of [-1, 1]) {
      box(tile, c, d * 0.268, 0.541, -0.15, 0.088, 1.02, 0.1).rotation.x =
        -0.26;
      box(tile, ink, d * 0.268, 1.034, -0.28, 0.113, 0.089, 0.112);
    }
    for (let i = 0; i < 5; i++)
      box(
        tile,
        light,
        0,
        0.17 + i * 0.19,
        -0.053 - i * 0.05,
        0.46,
        0.066,
        0.078,
      );
  } else if (kind === "stairs") {
    for (let i = 0; i < 4; i++) {
      const h = 0.146 * (i + 1),
        z = 0.3 - i * 0.2;
      box(tile, 0x472e88, 0, h / 2 + 0.06, z, 0.739, h, 0.2);
      box(tile, c, 0, h + 0.06, z, 0.752, 0.024, 0.202);
      box(tile, light, 0, h + 0.076, z + 0.077, 0.73, 0.023, 0.052);
    }
  } else {
    const ramp = group(tile, 0, 0.295, 0);
    ramp.rotation.x = 0.5;
    box(ramp, kind === "ramps" ? 0x0b756c : ink, 0, 0, 0, 0.771, 0.072, 0.853);
    for (const d of [-1, 1]) {
      box(ramp, c, d * 0.35, 0.068, 0, 0.077, 0.111, 0.89);
      for (const z of [-0.17, 0.14])
        box(ramp, light, d * 0.111, 0.049, z, 0.302, 0.035, 0.094).rotation.y =
          -d * 0.58;
    }
  }
}

// Use corner brackets for flight, leaving objectives and units visible in
// the centre. Keep the distinctive concentric rings for portal destinations.
export function landing(tile, kind, occupied) {
  const color =
    kind === "trample" ? 0xff4435 : kind === "Jetpack" ? 0x1affff : 0xffdf2e;
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      for (const horizontal of [false, true]) {
        const u = (horizontal ? 0.323 : 0.425) * x,
          v = (horizontal ? 0.425 : 0.323) * z;
        box(
          tile,
          ink,
          u,
          0.121,
          v,
          horizontal ? 0.31 : 0.107,
          0.066,
          horizontal ? 0.107 : 0.31,
        );
        box(
          tile,
          color,
          u,
          0.162,
          v,
          horizontal ? 0.264 : 0.074,
          0.036,
          horizontal ? 0.074 : 0.264,
        );
      }
    }
  if (occupied) return;
  if (kind === "Portal") {
    cyl(tile, 0x7123e2, 0, 0.075, 0, 0.427, 0.074, "y", 16);
    cyl(tile, 0x47ffff, 0, 0.116, 0, 0.36, 0.048, "y", 16);
    cyl(tile, 0x311858, 0, 0.14, 0, 0.25, 0.012, "y", 16);
  } else {
    cyl(tile, ink, 0, 0.05, 0, 0.098, 0.056, "y", 8);
    cyl(tile, color, 0, 0.087, 0, 0.062, 0.036, "y", 8);
  }
}

// A downward pin floats over the first empty tile beyond an exposed edge.
export function dropPin(tile, safe) {
  const color = safe ? 0x2fd6af : 0xff5b24;
  cyl(tile, ink, 0, 0.051, 0, 0.22, 0.08, "y", 8);
  cyl(tile, color, 0, 0.099, 0, 0.172, 0.039, "y", 8);
  box(tile, ink, 0, -0.155, 0, 0.138, 0.373, 0.138);
  for (const axis of [0, Math.PI / 2]) {
    const head = group(tile, 0, -0.29, 0);
    head.rotation.y = axis;
    for (const d of [-1, 1])
      box(head, color, 0.087 * d, 0, 0, 0.102, 0.33, 0.097).rotation.z =
        -d * 0.72;
  }
}
