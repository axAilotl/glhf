import * as T from "three";
import {
  box,
  cyl,
  group,
  brass,
  silver,
  ink,
  rubber,
  metal,
} from "./primitives.js";

const sides = [-1, 1];
const navy = 0x213556,
  edge = 0x445979,
  midnight = 0x101c30,
  iron = 0x384251,
  ochre = 0xba8235,
  bone = 0xe6d7b5;
const flare = new T.MeshBasicMaterial({ color: 0xff4316 });
const heat = new T.MeshBasicMaterial({ color: 0xffb039 });
const cache = new Map();

function cached(key, make) {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
}

function part(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

// Fine enamel wear stays fixed in local space while the player rotates the shell.
function enamel(color) {
  return cached(color, () => {
    const map = cached("patina", () => {
      let seed = 591;
      function noise() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      }
      const size = 128,
        data = new Uint8Array(size * size * 4);
      for (let i = 0; i < data.length; i += 4) {
        const value = 192 + noise() * 63;
        data.set([value, value, value, 255], i);
      }
      for (let i = 0; i < 55; i++) {
        const x = Math.floor(noise() * size),
          y = Math.floor(noise() * size);
        const length = 2 + Math.floor(noise() * 10);
        for (let j = 0; j < length && x + j < size; j++) {
          const v = noise() * 100 + 53;
          data.set([v, v, v, 255], (y * size + x + j) * 4);
        }
      }
      const texture = new T.DataTexture(data, size, size);
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.magFilter = T.LinearFilter;
      texture.minFilter = T.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;
      return texture;
    });
    return new T.MeshStandardMaterial({
      color,
      map,
      roughness: 0.52,
      metalness: 0.23,
    });
  });
}

// Armor cross sections run from the back of the machine to the front.
export function shell(parent, color, x, y, z, width, profile, bevel = 0.027) {
  const geometry = cached([width, profile, bevel].join(), () => {
    const shape = new T.Shape(
      profile.map(([depth, h]) => new T.Vector2(depth, h)),
    );
    shape.closePath();
    const geo = new T.ExtrudeGeometry(shape, {
      depth: width,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 1,
    });
    return geo.translate(0, 0, -width / 2).rotateY(-Math.PI / 2);
  });
  return part(parent, geometry, enamel(color), x, y, z);
}

function cable(parent, points, thickness = 0.048) {
  const tube = cached(
    "hose" + [points, thickness],
    () =>
      new T.TubeGeometry(
        new T.CatmullRomCurve3(points.map((v) => new T.Vector3(...v))),
        16,
        thickness,
        7,
        false,
      ),
  );
  part(parent, tube, enamel(0x11151d));
}

function bolt(g, x, y, z, r = 0.033) {
  cyl(g, silver, x, y, z, r, 0.035, "z", 6);
}

// The outermost corners and bolt holes catch bare metal where paint has chipped.
function scuffs(face, j) {
  const chips = cached("scuffs" + j, () => {
    const geo = new T.BufferGeometry();
    const points = [];
    for (const [x, y, dx, dy] of [
      [-0.312, 0.395, 0.061, 0.034],
      [0.301, 0.163, -0.071, -0.035],
      [-0.227, 0.497, 0.098, -0.016],
      [0.274, -0.34, 0.032, -0.047],
      [-0.277, -0.501, 0.075, 0.02],
      [0.162, -0.473, 0.119, -0.034],
      [0.111, 0.262, -0.104, -0.041],
      [0.082, 0.254, -0.039, -0.016],
    ]) {
      points.push(
        j * x,
        y,
        0,
        j * (x + dx),
        y + dy,
        0,
        j * (x + 0.008),
        y - 0.014,
        0,
      );
    }
    geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    return geo;
  });
  const worn = cached(
    "scrapes",
    () => new T.MeshBasicMaterial({ color: 0x91a0b4, side: T.DoubleSide }),
  );
  part(face, chips, worn, 0, 0, 0.044);
}

// The winged letter and its overdue stamp are cast into the breastplate.
function crest(g) {
  const badge = group(g, 0, -0.012, 0.105);
  for (const j of sides) {
    for (let i = 0; i < 3; i++) {
      const feather = box(
        badge,
        i === 0 ? brass : ochre,
        j * (0.259 - i * 0.027),
        0.085 - i * 0.064,
        0,
        0.229 - i * 0.027,
        0.047,
        0.05,
        0.012,
      );
      feather.rotation.z = j * 0.36;
    }
  }
  box(badge, brass, 0, 0, 0.022, 0.359, 0.25, 0.068, 0.019);
  for (const j of sides)
    box(
      badge,
      midnight,
      j * 0.076,
      0.039,
      0.06,
      0.206,
      0.034,
      0.015,
    ).rotation.z = j * 0.59;
  cyl(badge, 0xae271a, 0, -0.093, 0.067, 0.07, 0.026, "z", 8);
  const ribbon = group(g, 0, -0.282, 0.118);
  for (const j of sides)
    box(
      ribbon,
      ochre,
      j * 0.308,
      -0.053,
      -0.023,
      0.133,
      0.124,
      0.045,
    ).rotation.z = -j * 0.4;
  box(ribbon, brass, 0, 0, 0, 0.597, 0.176, 0.047, 0.015);
  // Five-row stencil reading LATE.
  const plate = cached("late", () => {
    const rows = [
      "100011101110111",
      "100010100100100",
      "100011100100110",
      "100010100100100",
      "111010100100111",
    ]
      .reverse()
      .join("");
    const data = Uint8Array.from(
      [...rows].flatMap((p) => [32, 23, 13, p === "1" ? 255 : 0]),
    );
    const texture = new T.DataTexture(data, 15, 5);
    texture.needsUpdate = true;
    return new T.MeshBasicMaterial({ map: texture, alphaTest: 0.5 });
  });
  part(
    ribbon,
    cached("stencil", () => new T.PlaneGeometry(0.374, 0.098)),
    plate,
    0,
    0,
    0.026,
  );
}

function breastplate(g) {
  const plate = group(g, 0, 1.265, 0.705);
  plate.rotation.x = -0.207;
  box(plate, iron, 0, 0, -0.044, 0.944, 1.207, 0.188, 0.049);
  box(plate, midnight, 0, 0, 0.042, 0.843, 1.124, 0.053, 0.016);
  for (const j of sides) {
    box(plate, brass, j * 0.402, 0, 0.067, 0.036, 1.122, 0.06);
    box(plate, edge, 0, j * 0.546, 0.081, 0.878, 0.058, 0.06);
    for (const i of sides) bolt(plate, j * 0.417, i * 0.543, 0.125);
    box(plate, iron, j * 0.223, -0.598, 0.052, 0.147, 0.107, 0.1, 0.02);
  }
  box(plate, ink, 0, 0.342, 0.081, 0.736, 0.248, 0.053, 0.028);
  box(plate, rubber, 0, 0.34, 0.114, 0.7, 0.161, 0.056);
  for (const j of sides) {
    box(plate, brass, 0, 0.34 + j * 0.097, 0.142, 0.705, 0.033, 0.046);
    box(plate, 0, 0.163 * j, 0.335, 0.143, 0.272, 0.088, 0.015).material =
      flare;
    box(plate, 0, 0.164 * j, 0.333, 0.157, 0.172, 0.041, 0.012).material = heat;
  }
  box(plate, navy, 0, 0.479, 0.135, 0.8, 0.097, 0.214, 0.019);
  box(plate, edge, 0, 0.195, 0.117, 0.752, 0.045, 0.112);
  crest(plate);
}

function flank(g, j) {
  const body = group(g, j * 0.854, 1.228);
  shell(body, navy, 0, 0, 0, 0.635, [
    [-0.752, -0.497],
    [-0.752, 0.5],
    [-0.565, 0.71],
    [0.434, 0.71],
    [0.742, -0.304],
    [0.58, -0.673],
    [-0.5, -0.673],
  ]);
  const face = group(body, 0, 0.206, 0.613);
  face.rotation.x = -0.295;
  box(face, edge, 0, 0, 0, 0.687, 1.062, 0.048);
  box(face, navy, 0, -0.007, 0.021, 0.623, 1.022, 0.039).material =
    enamel(0x304873);
  for (const h of sides) {
    for (const k of sides) bolt(face, 0.288 * h, 0.472 * k, 0.049, 0.025);
    box(face, metal, h * 0.325, h * 0.219, 0.029, 0.017, 0.254, 0.009);
  }
  scuffs(face, j);
  if (j > 0) {
    // Faded depot number, two chipped strokes and a recessed bank of lenses.
    for (const k of sides) {
      box(face, bone, k * 0.066, 0.039, 0.05, 0.059, 0.296, 0.019).rotation.z =
        -k * 0.379;
    }
    box(face, ink, 0, 0.363, 0.051, 0.46, 0.121, 0.065);
    for (let i = 0; i < 3; i++) {
      cyl(
        face,
        brass,
        -0.147 + i * 0.133,
        0.362,
        0.088,
        0.055 - i * 0.007,
        0.032,
        "z",
        12,
      );
      const lens = cyl(
        face,
        rubber,
        -0.147 + i * 0.133,
        0.362,
        0.111,
        0.036 - i * 0.006,
        0.021,
        "z",
        12,
      );
      if (!i) lens.material = flare;
    }
    for (let i = -1; i <= 1; i++) {
      box(face, midnight, i * 0.124, -0.289, 0.051, 0.081, 0.212, 0.026);
      box(face, metal, i * 0.124, -0.277, 0.063, 0.038, 0.178, 0.026);
    }
  } else {
    const postmark = group(face, 0, 0.102, 0.054);
    cyl(postmark, bone, 0, 0, 0, 0.241, 0.022, "z", 24);
    cyl(postmark, navy, 0, 0, 0.014, 0.192, 0.024, "z", 24);
    for (const sign of sides)
      box(
        postmark,
        bone,
        sign * 0.055,
        0,
        0.029,
        0.056,
        0.269,
        0.02,
      ).rotation.z = -sign * 0.6;
    for (let i = -1; i <= 1; i++)
      box(face, edge, 0, -0.286 + i * 0.079, 0.061, 0.431, 0.035, 0.025);
  }
  const vent = group(body, 0, -0.489, 0.696);
  vent.rotation.x = 0.39;
  box(vent, rubber, 0, 0, 0, 0.557, 0.215, 0.047);
  for (let i = -2; i <= 2; i++)
    box(vent, 0, i * 0.096, 0, 0.025, 0.041, 0.112, 0.015).material = flare;
  // The cutaway shoulder shields straddle the swivel under each arm.
  const shoulder = group(body, j * 0.479, -0.098, -0.095);
  shell(shoulder, midnight, 0, 0, 0, 0.367, [
    [-0.577, -0.404],
    [-0.577, 0.327],
    [-0.357, 0.533],
    [0.304, 0.533],
    [0.635, -0.083],
    [0.45, -0.409],
  ]);
  box(shoulder, navy, j * 0.197, -0.186, 0, 0.067, 0.342, 0.897, 0.035);
  box(shoulder, edge, j * 0.21, 0.065, -0.051, 0.062, 0.078, 0.901, 0.028);
  for (let i = -1; i <= 1; i++)
    box(
      shoulder,
      ochre,
      j * 0.235,
      -0.191,
      i * 0.122,
      0.017,
      0.198,
      0.046,
    ).rotation.x = 0.345;
  for (const sign of sides)
    cyl(shoulder, metal, j * 0.239, -0.184, sign * 0.352, 0.061, 0.044, "x", 6);
  cyl(body, iron, j * 0.174, 0.266, -0.738, 0.112, 0.887, "y", 12);
  cyl(body, brass, j * 0.174, 0.66, -0.738, 0.126, 0.063, "y", 12);
  cyl(body, ink, j * 0.174, 0.734, -0.738, 0.143, 0.114, "y", 12);
  cyl(body, rubber, j * 0.174, 0.797, -0.738, 0.094, 0.025, "y", 12);
  for (let i = -2; i <= 2; i++)
    box(body, ink, 0, 0.749, i * 0.114 - 0.116, 0.375, 0.027, 0.065);
}
// A piston leg with a plated foot, from a hip 1.165 off the floor.
export function strut(g, j) {
  const hip = group(g, j * 0.622, 1.165);
  hip.rotation.z = 0.124 * j;
  cyl(hip, metal, 0, -0.163, 0, 0.189, 0.418);
  for (const k of sides) cyl(hip, ochre, k * 0.157, -0.13, 0.134, 0.058, 0.473);
  cyl(hip, rubber, 0, -0.249, 0, 0.235, 0.666, "x");
  cyl(hip, iron, j * 0.337, -0.249, 0, 0.191, 0.091, "x", 10);
  cyl(hip, brass, j * 0.387, -0.249, 0, 0.079, 0.044, "x", 8);
  const greave = group(hip, 0, -0.223);
  shell(greave, navy, 0, 0, 0, 0.58, [
    [-0.27, -0.609],
    [-0.261, -0.046],
    [0.203, 0.087],
    [0.363, -0.026],
    [0.492, -0.571],
  ]);
  const plate = group(greave, 0, -0.291, 0.469);
  plate.rotation.x = -0.23;
  box(plate, navy, 0, 0, 0, 0.694, 0.579, 0.082, 0.028).material = enamel(navy);
  for (const k of sides) {
    box(plate, iron, 0, k * 0.251, 0.048, 0.727, 0.044, 0.064);
    bolt(plate, k * 0.274, 0.208, 0.055, 0.028);
    box(
      plate,
      j > 0 ? brass : silver,
      k * 0.083,
      0.013,
      0.056,
      0.212,
      0.065,
      0.036,
    ).rotation.z = k * 0.558;
  }
  const foot = group(hip, 0, -0.981);
  foot.rotation.z = -0.124 * j;
  box(foot, rubber, 0, -0.133, 0.109, 0.907, 0.119, 1.128, 0.032);
  shell(foot, midnight, 0, 0, 0, 0.794, [
    [-0.383, -0.064],
    [-0.383, 0.134],
    [0.243, 0.19],
    [0.569, 0.061],
    [0.628, -0.064],
  ]);
  for (let i = -1; i <= 1; i++) {
    box(foot, iron, i * 0.274, -0.042, 0.619, 0.24, 0.169, 0.29, 0.033);
    box(foot, edge, i * 0.274, 0.031, 0.617, 0.149, 0.049, 0.236);
  }
  return { hip, foot, j };
}

export function march(legs, step) {
  for (const { hip, foot, j } of legs) {
    hip.rotation.x = -j * step * 0.325;
    hip.position.y = 1.165 + Math.max(0, j * step) * 0.252;
    foot.rotation.x = -hip.rotation.x;
  }
}

function arm(g, j) {
  const pivot = group(g, j * 1.288, 0.704, -0.095);
  cyl(pivot, iron, 0, -0.058, 0, 0.282, 0.433);
  cyl(pivot, rubber, 0, -0.394, 0, 0.223, 0.654);
  cyl(pivot, iron, 0, -0.458, 0, 0.301, 0.689, "x", 12);
  cyl(pivot, midnight, j * 0.366, -0.458, 0, 0.219, 0.089, "x", 12);
  cyl(pivot, metal, j * 0.414, -0.458, 0, 0.127, 0.041, "x", 8);
  cable(pivot, [
    [j * 0.206, -0.035, -0.238],
    [j * 0.304, -0.31, -0.457],
    [j * 0.192, -0.771, -0.28],
    [j * 0.21, -0.735, 0.333],
  ]);
  const socket = group(pivot, 0, -0.421, 0.151);
  cyl(socket, rubber, 0, 0, 0.051, 0.266, 0.299, "z", 12);
  cyl(socket, navy, 0, 0, 0.377, 0.349, 0.548, "z", 10);
  for (const z of [0.143, 0.62])
    cyl(socket, metal, 0, 0, z, 0.375, 0.062, "z", 10);
  return { pivot, socket };
}

function gauntlet(parent) {
  const { pivot, socket } = arm(parent, -1);
  socket.rotation.x = 0.162;
  socket.rotation.y = -0.061;
  const grip = group(socket, 0, 0, 0.747);
  grip.scale.setScalar(1.09);
  cyl(grip, midnight, 0, 0, -0.15, 0.486, 0.603, "z", 12);
  cyl(grip, navy, 0, 0, -0.041, 0.502, 0.303, "z", 12);
  cyl(grip, iron, 0, 0, 0.097, 0.512, 0.065, "z", 12);
  cyl(grip, rubber, 0, 0, 0.147, 0.441, 0.105, "z", 12);
  cyl(grip, metal, 0, 0, 0.219, 0.203, 0.137, "z", 8);
  cyl(grip, ink, 0, 0, 0.296, 0.132, 0.035, "z", 8);
  cyl(grip, 0, 0, 0, 0.322, 0.081, 0.021, "z", 10).material = flare;
  const fingers = [];
  for (let i = 0; i < 4; i++) {
    const finger = group(grip);
    finger.rotation.z = Math.PI * (i * 0.5 + 0.238);
    box(finger, iron, 0, 0.446, 0.05, 0.239, 0.15, 0.242, 0.029);
    const knuckle = group(finger, 0, 0.425, 0.155);
    knuckle.scale.z = 1.378;
    knuckle.rotation.x = -0.17;
    cyl(knuckle, iron, 0, 0, 0, 0.111, 0.306, "x", 10);
    for (const j of sides)
      cyl(knuckle, brass, j * 0.151, 0, 0, 0.056, 0.031, "x", 8);
    shell(
      knuckle,
      metal,
      0,
      0,
      0,
      0.179,
      [
        [-0.01, -0.069],
        [-0.01, 0.075],
        [0.215, 0.087],
        [0.302, -0.041],
        [0.195, -0.121],
      ],
      0.018,
    );
    shell(
      knuckle,
      0xb9ad9f,
      0,
      0,
      0,
      0.153,
      [
        [0.169, -0.115],
        [0.236, 0.042],
        [0.322, -0.084],
        [0.291, -0.241],
        [0.203, -0.273],
      ],
      0.012,
    );
    fingers.push(knuckle);
  }
  return { pivot, grip, fingers };
}

function mount(parent, item, tool) {
  const { socket, pivot } = arm(parent, 1);
  socket.rotation.x = -0.214;
  const hand = group(socket, 0, 0, 0.826);
  box(hand, midnight, 0, 0, -0.149, 0.653, 0.578, 0.556, 0.089);
  for (const j of sides) {
    box(hand, navy, j * 0.268, 0.1, -0.039, 0.136, 0.434, 0.498, 0.041);
    box(hand, brass, j * 0.268, 0.132, 0.167, 0.143, 0.341, 0.054);
  }
  hand.add(item);
  item.position.set(0.04, 0.172, 0.159);
  item.rotation.y = -0.504;
  item.rotation.z = tool === "Chainsword" ? 0.892 : 0.31;
  item.scale.setScalar(tool === "Chainsword" ? 0.78 : 0.95);
  return pivot;
}

export function stampede(root, item, tool) {
  const legs = sides.map((j) => strut(root, j));
  const body = group(root, 0, 1.161);
  cyl(body, ink, 0, 0, 0, 0.561, 0.411, "y", 12);
  cyl(body, ochre, 0, 0.145, 0, 0.579, 0.061, "y", 12);
  cyl(body, metal, 0, -0.067, 0, 0.298, 1.45, "x");
  box(body, midnight, 0, -0.049, 0.343, 0.52, 0.461, 0.381, 0.058);
  for (let i = -1; i <= 1; i++)
    box(body, metal, 0, i * 0.1 - 0.031, 0.533, 0.391, 0.038, 0.051);
  for (const j of sides) {
    cable(body, [
      [j * 0.16, -0.01, 0.385],
      [j * 0.277, -0.246, 0.397],
      [j * 0.59, -0.067, 0.381],
      [j * 0.608, 0.61, 0.211],
    ]);
    cable(
      body,
      [
        [j * 0.793, 0.672, -0.208],
        [j * 0.831, 0.147, -0.186],
        [j * 0.975, 0.06, -0.041],
        [j * 1.261, 0.201, 0.151],
      ],
      0.063,
    );
    flank(body, j);
  }
  box(body, midnight, 0, 1.089, -0.086, 1.469, 1.432, 1.203, 0.097);
  box(body, iron, 0, 0.587, 0.319, 1.166, 0.406, 0.773, 0.051);
  box(body, navy, 0, 1.768, -0.071, 1.143, 0.18, 1.191, 0.059);
  for (let i = -2; i <= 2; i++)
    box(body, iron, 0, 1.089 + i * 0.149, -0.711, 0.767, 0.065, 0.066);
  for (let i = -2; i <= 2; i++)
    box(body, ink, 0, 1.871, i * 0.154 - 0.068, 0.669, 0.043, 0.073);
  breastplate(body);
  const { pivot, grip, fingers } = gauntlet(body);
  const socket = mount(body, item, tool);
  root.userData.stride = (t) => {
    const step = Math.sin(t * 2 * Math.PI);
    march(legs, step);
    body.rotation.y = step * 0.072;
    body.position.y = 1.161 - Math.abs(step) * 0.071;
    pivot.rotation.x = step * 0.152;
    socket.rotation.x = -step * 0.089;
  };
  root.userData.special = (t) => {
    const rise = Math.sin(Math.min(1, t / 0.63) * Math.PI);
    const strike = Math.sin(Math.max(0, (t - 0.52) / 0.48) * Math.PI);
    legs[0].hip.position.y = 1.165 + 0.428 * rise;
    legs[0].hip.rotation.x = -0.527 * rise;
    body.rotation.x = 0.149 * strike - 0.13 * rise;
    body.position.y = 1.161 - 0.179 * strike;
    pivot.rotation.x = -0.279 * rise;
    grip.rotation.z = rise * 0.552;
    for (const finger of fingers)
      finger.rotation.x = -0.17 + (0.38 * strike - 0.265 * rise);
  };
  return root;
}
