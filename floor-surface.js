// The floor of a match board as one mesh per deck. A pattern runs across tile
// borders in board space, so a district reads as concrete, carpet or grass
// instead of flat paint, and every tile gets a bevel that catches the light.
import * as T from "three";
import { floorColor, themes } from "./themes.js";

const size = 256,
  // Tiles until a pattern repeats.
  repeat = 6;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
function hash(x, y, seed = 0) {
  let n = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 7 * seed, 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  return ((n ^ (n >>> 13)) >>> 0) / 0xffffffff;
}
// Value noise from 0 to 1 that wraps after `nx` by `ny` cells.
function noise(u, v, nx, ny = nx, seed = 0) {
  const x = u * nx,
    y = v * ny,
    i = Math.floor(x),
    j = Math.floor(y);
  const s = smooth(x - i),
    t = smooth(y - j);
  const at = (a, b) => hash(a % nx, b % ny, seed);
  return mix(
    mix(at(i, j), at(i + 1, j), s),
    mix(at(i, j + 1), at(i + 1, j + 1), s),
    t,
  );
}
const speck = (u, v, n, seed) =>
  hash(Math.floor(u * n), Math.floor(v * n), seed);

// Brightness from 0 to 1 for each kind of floor. Nothing here may be as strong
// as the difference between two tiles of the checkerboard, let alone a mark.
const patterns = {
  // Poured slabs: cloudy, with a little grit.
  concrete: (u, v) =>
    0.55 * noise(u, v, 7) +
    0.25 * noise(u, v, 23, 23, 2) +
    0.2 * speck(u, v, 128, 3),
  // Brushed plate, lit along the grain.
  metal: (u, v) => 0.7 * noise(u, v, 6, 128, 4) + 0.3 * noise(u, v, 5, 5, 5),
  // Short loops in rows.
  carpet: (u, v) =>
    0.5 * speck(u, v, 128, 6) +
    0.25 * (Math.floor(v * 128) % 2) +
    0.25 * noise(u, v, 9, 9, 7),
  // Chips of stone in a pale bed.
  terrazzo: (u, v) =>
    0.72 +
    0.18 * noise(u, v, 6, 6, 8) -
    (noise(u, v, 118, 118, 9) > 0.74 ? 0.45 : 0),
  // Mown in clumps.
  grass: (u, v) =>
    0.45 * noise(u, v, 9, 9, 10) + 0.55 * noise(u, v, 90, 38, 11),
  // Wind ripples that wander.
  sand: (u, v) =>
    0.5 +
    0.24 * Math.sin((v * 34 + noise(u, v, 6, 6, 12) * 1.5) * Math.PI * 2) +
    0.26 * noise(u, v, 11, 11, 13),
  // Dry patches and standing water.
  wet: (u, v) =>
    0.25 +
    0.6 * smooth(Math.min(1, Math.max(0, noise(u, v, 8, 8, 14) * 2.4 - 0.7))) +
    0.15 * speck(u, v, 128, 15),
};
const depth = {
  concrete: 0.2,
  metal: 0.2,
  carpet: 0.2,
  terrazzo: 0.17,
  grass: 0.3,
  sand: 0.16,
  wet: 0.3,
};

const materials = new Map();
function material(kind) {
  if (materials.has(kind)) return materials.get(kind);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const light = patterns[kind](x / size, y / size);
      const value = Math.round(255 * (1 - depth[kind] * (1 - light)));
      data.set([value, value, value, 255], (y * size + x) * 4);
    }
  const map = new T.DataTexture(data, size, size);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  // No shine. The lamps are so far away that a whole floor would mirror one at
  // the same angle, and turn white under a camera that comes round to it.
  const made = new T.MeshLambertMaterial({ map, vertexColors: true });
  // The pattern only takes light away. Give the average back.
  made.color.setScalar(1 + depth[kind] * 0.6);
  materials.set(kind, made);
  return made;
}

// Corners of a square ring, in the order that makes its quads face outwards.
const corners = [
  [-1, -1],
  [-1, 1],
  [1, 1],
  [1, -1],
];
const half = 0.482,
  bevel = 0.026;
const rings = [
  { r: half - bevel, y: 0 },
  { r: half, y: -bevel },
  { r: half, y: -0.07 },
];

// `tiles` are the ones with a floor. `deck` picks the paint and the material.
export function floorSurface(parent, theme, tiles, deck) {
  const position = [],
    normal = [],
    color = [],
    uv = [],
    index = [];
  const paint = new T.Color();
  for (const [x, z] of tiles) {
    // Slabs are never quite the same shade.
    const shade = 0.965 + 0.07 * hash(x, z, 21 + deck);
    paint.setHex(floorColor(theme, [x, z, deck])).multiplyScalar(shade);
    const quad = (points, [nx, ny, nz]) => {
      const n = position.length / 3;
      for (const [px, py, pz] of points) {
        position.push(x + px, py, z + pz);
        normal.push(nx, ny, nz);
        color.push(paint.r, paint.g, paint.b);
        uv.push((x + px) / repeat, (z + pz) / repeat);
      }
      index.push(n, n + 1, n + 2, n, n + 2, n + 3);
    };
    const at = ({ r, y }, [cx, cz]) => [cx * r, y, cz * r];
    quad(
      corners.map((c) => at(rings[0], c)),
      [0, 1, 0],
    );
    for (let i = 0; i < 4; i++) {
      const a = corners[i],
        b = corners[(i + 1) % 4];
      const out = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      for (const [k, rise] of [
        [0, Math.SQRT1_2],
        [1, 0],
      ]) {
        const flat = Math.sqrt(1 - rise * rise);
        quad(
          [
            at(rings[k], a),
            at(rings[k + 1], a),
            at(rings[k + 1], b),
            at(rings[k], b),
          ],
          [out[0] * flat, rise, out[1] * flat],
        );
      }
    }
  }
  parent.add(
    built(
      { position, normal, color, uv },
      index,
      material(surfaceOf(theme, deck)),
    ),
  );
}
const surfaceOf = (theme, deck) => {
  const { surface, upperSurface = surface } = themes[theme];
  return deck ? upperSurface : surface;
};

// A mesh made for one board. Whoever batches it frees its shape as well.
function built(attributes, index, paint) {
  const shape = new T.BufferGeometry();
  for (const [name, list] of Object.entries(attributes))
    shape.setAttribute(
      name,
      new T.Float32BufferAttribute(
        list,
        list.length / (attributes.position.length / 3),
      ),
    );
  shape.setIndex(index);
  shape.userData.owned = true;
  const mesh = new T.Mesh(shape, paint);
  mesh.receiveShadow = true;
  return mesh;
}

const gloom = new T.MeshBasicMaterial({
  color: 0x0c1018,
  vertexColors: true,
  transparent: true,
  depthWrite: false,
});
const inner = 0.4,
  outer = 0.86,
  darkness = 0.44;
// Contact shading: the floor darkens towards whatever stands on it. It is a
// skirt around each solid tile, left out where two of them touch, so a row of
// crates sits in one soft outline. One mesh per layer and no shader.
export function contactShade(parent, solids) {
  const position = [],
    color = [],
    index = [];
  const taken = new Set(solids.map(([x, z]) => x + "," + z));
  const solid = (x, z) => taken.has(x + "," + z);
  for (const [x, z] of solids) {
    const quad = (points) => {
      const n = position.length / 3;
      for (const [px, pz, a] of points) {
        position.push(x + px, 0.0125, z + pz);
        color.push(1, 1, 1, a);
      }
      index.push(n, n + 1, n + 2, n, n + 2, n + 3);
    };
    for (let i = 0; i < 4; i++) {
      const [ax, az] = corners[i],
        [bx, bz] = corners[(i + 1) % 4];
      const dx = (ax + bx) / 2,
        dz = (az + bz) / 2;
      const [cx, cz] = corners[(i + 2) % 4];
      // The side the corner `b` shares with the next edge.
      const ex = (bx + cx) / 2,
        ez = (bz + cz) / 2;
      const side = !solid(x + dx, z + dz);
      // A neighbour carries the skirt on, so run it up to the border.
      const reach = (sx, sz) => (solid(x + sx, z + sz) ? 0.5 : inner);
      const from = reach(ax - dx, az - dz),
        to = reach(bx - dx, bz - dz);
      const along = (r, k, a) => [
        dx * r + (dx ? 0 : k),
        dz * r + (dz ? 0 : k),
        a,
      ];
      const start = (dx ? az : ax) * from,
        end = (dx ? bz : bx) * to;
      if (side)
        quad([
          along(inner, start, darkness),
          along(outer, start, 0),
          along(outer, end, 0),
          along(inner, end, darkness),
        ]);
      if (side && !solid(x + ex, z + ez) && !solid(x + bx, z + bz))
        quad([
          [bx * inner, bz * inner, darkness],
          [dx * outer + ex * inner, dz * outer + ez * inner, 0],
          [bx * 0.72, bz * 0.72, 0],
          [ex * outer + dx * inner, ez * outer + dz * inner, 0],
        ]);
    }
  }
  if (position.length) parent.add(built({ position, color }, index, gloom));
}
