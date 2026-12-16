// Hal Hertz and Pip Sparks, built from the couriers' shapes and paint. Each is
// a seated rig of named joints behind a desk. The face is drawn on the screen
// with flat shapes that morph, so it moves in an exported model as well.
import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  group,
  box,
  cyl,
  ball,
  mesh,
  ink,
  rubber,
  metal,
  silver,
  white,
  orange,
  mint,
  lime,
  cream,
} from "./primitives.js";

const sides = [-1, 1];
const glass = 0x172738,
  sheen = 0x365163,
  pads = 0x4f5c69;
const upper = 0.72,
  fore = 0.68;

function joint(parent, name, x = 0, y = 0, z = 0) {
  const g = group(parent, x, y, z);
  g.name = name;
  return g;
}

// A flat strip across the screen. `rows(u)` gives its bottom and top edge at
// u from -1 to 1. Every other function is a morph: where the same edges go.
function strip(parent, name, color, width, rows, morphs) {
  const n = 18;
  const edges = (fn) => {
    const points = [];
    for (let i = 0; i <= n; i++) {
      const u = -Math.cos((i / n) * Math.PI);
      const [low, high] = fn(u);
      points.push((u * width) / 2, low, 0, (u * width) / 2, high, 0);
    }
    return points;
  };
  const geometry = new T.BufferGeometry();
  const base = edges(rows);
  const attribute = (values) => new T.Float32BufferAttribute(values, 3);
  geometry.setAttribute("position", attribute(base));
  geometry.setAttribute(
    "normal",
    attribute(base.map((_, i) => (i % 3 === 2 ? 1 : 0))),
  );
  geometry.setIndex(
    Array.from({ length: n }, (_, i) => {
      const a = i * 2;
      return [a, a + 2, a + 1, a + 1, a + 2, a + 3];
    }).flat(),
  );
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = Object.entries(morphs).map(
    ([key, fn]) => {
      const moved = attribute(edges(fn).map((v, i) => v - base[i]));
      moved.name = key;
      return moved;
    },
  );
  const o = mesh(parent, "strip " + name, () => geometry, color, 0, 0, 0);
  o.name = name;
  o.castShadow = o.receiveShadow = false;
  // The geometry is shared by both eyes, and the pose by neither.
  o.updateMorphTargets();
  return o;
}
const round = (u, k = 2.6) => (1 - Math.abs(u) ** k) ** (1 / k);

function screenFace(head, role, light, { z, eye, gap, w, h, mouth, y = 0 }) {
  const face = joint(head, "face", 0, y, z);
  const eyes = sides.map((j) => {
    const socket = joint(face, j < 0 ? "eyeL" : "eyeR", j * gap, eye);
    strip(
      socket,
      role + "Eye",
      light,
      w,
      (u) => [-h * round(u), h * round(u)],
      {
        shut: (u) => [-0.028 * round(u), 0.028 * round(u)],
        happy: (u) => {
          const arch = h * 0.85 * (1 - u * u) - h * 0.35;
          return [arch - 0.05 * round(u, 6), arch + 0.05 * round(u, 6)];
        },
      },
    );
    return socket;
  });
  const brows = sides.map((j) => {
    const brow = joint(face, j < 0 ? "browL" : "browR", j * gap, eye + h);
    box(brow, role === "anchor" ? cream : light, 0, 0, 0, w * 1.6, 0.06, 0.03);
    return brow;
  });
  const lips = joint(face, "lips", 0, mouth);
  const line = 0.032;
  strip(
    lips,
    role + "Mouth",
    light,
    0.5,
    (u) => [-line * round(u, 6), line * round(u, 6)],
    {
      smile: (u) => {
        const curve = 0.15 * (u * u - 0.3);
        return [curve - line * round(u, 6), curve + line * round(u, 6)];
      },
      open: (u) => [-0.19 * round(u, 2.2), 0.05 * round(u, 3)],
    },
  );
  return { face, eyes, brows, lips };
}

function cups(head, shell, light, x, y, size) {
  for (const j of sides) {
    cyl(head, pads, j * x, y, -0.06, size, 0.19, "x");
    cyl(head, shell, j * (x + 0.1), y, -0.06, size * 0.82, 0.08, "x");
    cyl(head, light, j * (x + 0.145), y, -0.06, size * 0.62, 0.03, "x");
  }
}
// The headset's arm bends round to a foam tip at the corner of the mouth.
function boom(head, x, y, tipX, tipY, z) {
  const points = [
    [x, y - 0.2, 0],
    [x, tipY, z * 0.55],
    [tipX, tipY, z],
  ].map((p) => new T.Vector3(...p));
  for (const [i, a] of points.slice(0, -1).entries()) {
    const b = points[i + 1];
    const rod = cyl(head, ink, 0, 0, 0, 0.035, 1, "y", 10);
    rod.position.lerpVectors(a, b, 0.5);
    rod.scale.y = a.distanceTo(b) + 0.04;
    rod.quaternion.setFromUnitVectors(
      new T.Vector3(0, 1, 0),
      b.clone().sub(a).normalize(),
    );
  }
  ball(head, rubber, tipX, tipY, z, 0.21, 0.17, 0.17);
}

function halHead(head) {
  const amber = 0xd98c2a,
    yellow = 0xffcf54;
  box(head, yellow, 0, 0.66, 0.06, 1.72, 1.34, 1, 0.24);
  box(head, amber, 0, 0.66, -0.32, 1.6, 1.22, 0.66, 0.26);
  box(head, amber, 0, 0.66, -0.66, 1.06, 0.82, 0.3, 0.13);
  for (let i = -1; i <= 1; i++)
    box(head, ink, 0, 0.66 + i * 0.17, -0.815, 0.62, 0.05, 0.02);
  box(head, 0xffef9d, -0.1, 1.315, 0.3, 1.06, 0.05, 0.2, 0.024);
  box(head, amber, 0, 0.69, 0.53, 1.45, 1.03, 0.1, 0.05);
  box(head, glass, 0, 0.69, 0.56, 1.36, 0.94, 0.1, 0.05);
  box(head, sheen, 0.4, 0.28, 0.609, 0.3, 0.03, 0.012);
  box(head, sheen, 0.6, 0.4, 0.609, 0.03, 0.16, 0.012);
  for (const i of [0, 1])
    box(head, ink, 0.52 + i * 0.12, 0.1, 0.56, 0.07, 0.05, 0.03);
  for (const [j, tip, tall] of [
    [-1, orange, 0.5],
    [1, 0xffca54, 0.56],
  ]) {
    const rod = joint(
      head,
      j < 0 ? "antennaL" : "antennaR",
      j * 0.2,
      1.3,
      -0.1,
    );
    rod.rotation.z = -j * 0.42;
    cyl(rod, ink, 0, 0.02, 0, 0.11, 0.1);
    cyl(rod, silver, 0, tall / 2, 0, 0.035, tall, "y", 12);
    ball(rod, tip, 0, tall, 0, 0.19);
  }
  // A headband square enough for a square head.
  box(head, ink, 0, 1.325, -0.06, 1.62, 0.1, 0.24, 0.045);
  for (const j of sides) {
    box(head, ink, j * 0.8, 1.25, -0.06, 0.1, 0.26, 0.24, 0.045).rotation.z =
      j * 0.72;
    box(head, ink, j * 0.875, 0.96, -0.06, 0.09, 0.5, 0.24, 0.04);
  }
  cups(head, ink, mint, 0.93, 0.64, 0.33);
  boom(head, -0.98, 0.64, -0.66, 0.15, 0.68);
  const parts = screenFace(head, "anchor", mint, {
    y: 0.69,
    z: 0.618,
    eye: 0.08,
    gap: 0.29,
    w: 0.19,
    h: 0.15,
    mouth: -0.25,
  });
  // A moustache with some body to it, riding on the upper lip.
  const moustache = joint(parts.face, "moustache", 0, -0.14, 0.03);
  for (const j of sides) {
    const half = group(moustache, j * 0.17, 0, 0);
    half.rotation.z = -j * 0.3;
    ball(half, white, 0, 0, 0, 0.42, 0.19, 0.13);
    ball(half, white, j * 0.2, 0.045, 0, 0.2, 0.11, 0.1).rotation.z = j * 0.75;
  }
  return { ...parts, moustache };
}

const flat = (points, depth, bevel) => () => {
  const outline = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
  return new T.ExtrudeGeometry(outline, {
    depth,
    bevelEnabled: !!bevel,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
  }).translate(0, 0, -depth / 2);
};
const tuft = [
  [-0.3, -0.06],
  [-0.27, 0.14],
  [-0.1, 0.4],
  [0.2, 0.68],
  [0.16, 0.42],
  [0.36, 0.5],
  [0.62, 0.48],
  [0.42, 0.28],
  [0.3, -0.06],
];
const bolt = [
  [0.03, 0.17],
  [0.11, 0.17],
  [0.05, 0.04],
  [0.13, 0.04],
  [-0.06, -0.18],
  [-0.01, -0.02],
  [-0.1, -0.02],
];

function pipHead(head) {
  const violet = 0xb49aff,
    plum = 0x7652be;
  ball(head, violet, 0, 0.68, 0, 1.72, 1.44, 1.46);
  ball(head, plum, 0, 0.64, -0.09, 1.68, 1.4, 1.46);
  ball(head, 0xe8d9ff, -0.34, 1.2, 0.34, 0.42, 0.1, 0.14).rotation.z = 0.32;
  const hair = joint(head, "hair", 0, 1.34, 0);
  for (const [x, z, turn, size, shade] of [
    [0, 0.08, 0.12, 0.86, 0xd2f76a],
    [-0.05, -0.1, 0.5, 0.74, 0xb4dd4c],
    [0.06, -0.22, -0.4, 0.66, 0xb4dd4c],
  ]) {
    const lock = mesh(hair, "tuft", flat(tuft, 0.13, 0.06), shade, x, 0, z);
    lock.rotation.y = turn;
    lock.scale.setScalar(size);
  }
  box(head, plum, 0, 0.66, 0.6, 1.38, 0.92, 0.28, 0.135);
  box(head, glass, 0, 0.66, 0.645, 1.28, 0.82, 0.24, 0.118);
  box(head, sheen, -0.34, 0.32, 0.763, 0.26, 0.03, 0.012);
  mesh(
    head,
    "band",
    () => new T.TorusGeometry(0.87, 0.065, 12, 40, Math.PI),
    ink,
    0,
    0.66,
    -0.06,
  ).scale.y = 0.92;
  cups(head, 0x59507d, lime, 0.88, 0.62, 0.36);
  for (const j of sides) {
    const mark = mesh(
      head,
      "bolt",
      flat(bolt, 0.02, 0),
      ink,
      j * 1.05,
      0.62,
      -0.06,
    );
    mark.rotation.y = (j * Math.PI) / 2;
  }
  boom(head, 0.94, 0.62, 0.6, 0.2, 0.76);
  return screenFace(head, "color", lime, {
    y: 0.68,
    z: 0.772,
    eye: 0.05,
    gap: 0.27,
    w: 0.19,
    h: 0.14,
    mouth: -0.15,
  });
}

// Arms hang straight down when unposed. `reach` bends them to a target.
function arm(torso, j, { sleeve, cuff, glove }) {
  const name = j < 0 ? "L" : "R";
  const shoulder = joint(torso, "shoulder" + name, j * 0.6, 0.74, 0);
  ball(shoulder, sleeve, 0, 0, 0, 0.4);
  box(shoulder, sleeve, 0, -0.34, 0, 0.27, 0.72, 0.29, 0.11);
  const elbow = joint(shoulder, "elbow" + name, 0, -upper, 0);
  ball(elbow, sleeve, 0, 0, 0, 0.28);
  box(elbow, sleeve, 0, -0.28, 0, 0.25, 0.58, 0.26, 0.1);
  box(elbow, cuff, 0, -0.57, 0, 0.29, 0.09, 0.3, 0.035);
  const hand = joint(elbow, "hand" + name, 0, -fore, 0);
  box(hand, glove, 0, -0.08, 0, 0.3, 0.26, 0.2, 0.08);
  for (let i = -1; i <= 1; i++)
    box(hand, glove, i * 0.1, -0.25, 0.02, 0.093, 0.2, 0.14, 0.04);
  box(hand, glove, -j * 0.19, -0.1, 0.05, 0.1, 0.2, 0.12, 0.04).rotation.z =
    -j * 0.5;
  return { shoulder, elbow, hand, j };
}

function legs(chair, cloth, shoe, sole) {
  return sides.map((j) => {
    const leg = joint(chair, j < 0 ? "legL" : "legR", j * 0.23, 1.12, 0.08);
    box(leg, cloth, 0, 0, 0.25, 0.33, 0.31, 0.68, 0.12);
    const knee = joint(leg, j < 0 ? "kneeL" : "kneeR", 0, -0.02, 0.5);
    box(knee, cloth, 0, -0.3, 0, 0.28, 0.7, 0.29, 0.11);
    box(knee, shoe, 0, -0.69, 0.09, 0.32, 0.2, 0.52, 0.08);
    box(knee, sole, 0, -0.79, 0.09, 0.335, 0.06, 0.54, 0.025);
    return knee;
  });
}

const looks = {
  anchor: {
    sleeve: 0x20475a,
    cuff: white,
    glove: white,
    seat: 0x9b4a2f,
    piping: 0xd98c2a,
    cloth: 0x1a3746,
    shoe: 0x5a3020,
    sole: ink,
    trim: orange,
    head: halHead,
    body(torso) {
      const suit = 0x20475a,
        lapel = 0x478398;
      box(torso, suit, 0, 0.42, 0, 1.12, 0.98, 0.7, 0.2);
      box(torso, white, 0, 0.6, 0.3, 0.5, 0.6, 0.13, 0.05);
      for (const j of sides) {
        box(
          torso,
          lapel,
          j * 0.25,
          0.55,
          0.36,
          0.2,
          0.62,
          0.07,
          0.03,
        ).rotation.z = -j * 0.36;
        box(
          torso,
          white,
          j * 0.15,
          0.9,
          0.28,
          0.25,
          0.14,
          0.2,
          0.04,
        ).rotation.z = j * 0.5;
      }
      box(torso, cream, 0.38, 0.62, 0.41, 0.15, 0.1, 0.03, 0.012).rotation.z =
        0.12;
      cyl(torso, pads, 0, 0.96, 0, 0.2, 0.26);
      const tie = joint(torso, "tie", 0, 0.83, 0.39);
      box(tie, orange, 0, 0, 0, 0.17, 0.14, 0.1, 0.035);
      box(tie, orange, 0, -0.27, 0.01, 0.2, 0.42, 0.055, 0.022);
      box(tie, 0xffca54, 0, -0.2, 0.042, 0.19, 0.045, 0.01).rotation.z = 0.5;
      box(tie, 0xffca54, 0, -0.33, 0.042, 0.19, 0.045, 0.01).rotation.z = 0.5;
    },
    chair(chair, back) {
      box(back, 0x9b4a2f, 0, 0.82, -0.1, 1.2, 1.5, 0.24, 0.11);
      for (const x of [-0.32, 0, 0.32])
        for (const z of [0.02, -0.22])
          box(back, 0xb55c3b, x, 0.86, z, 0.27, 1.2, 0.07, 0.034);
    },
    props(desk, top) {
      // Coffee and the notes he never looks at.
      const mug = group(desk, -1, top + 0.13, 0.28);
      cyl(mug, orange, 0, 0, 0, 0.13, 0.26, "y", 28);
      cyl(mug, 0x3a2016, 0, 0.126, 0, 0.11, 0.02, "y", 28);
      box(mug, orange, -0.16, 0, 0, 0.12, 0.16, 0.05, 0.02);
      for (const [x, turn] of [
        [0.02, 0.05],
        [0.05, -0.09],
      ]) {
        const page = box(desk, white, x, top + 0.012, 0.24, 0.5, 0.016, 0.36);
        page.rotation.y = turn;
      }
    },
  },
  color: {
    sleeve: 0x7d58cb,
    cuff: 0x5b3fa0,
    glove: 0xd4f582,
    seat: ink,
    piping: 0xc7ff63,
    cloth: 0x33305a,
    shoe: white,
    sole: 0xc7ff63,
    trim: 0xc7ff63,
    head: pipHead,
    body(torso) {
      const jacket = 0x7d58cb,
        collar = 0xc7ff63;
      box(torso, jacket, 0, 0.41, 0, 1.06, 0.96, 0.7, 0.23);
      box(torso, 0x5b3fa0, 0, 0.4, 0.345, 0.07, 0.8, 0.03, 0.012);
      box(torso, 0x9a79e2, 0, 0.2, 0.33, 0.72, 0.3, 0.07, 0.03);
      for (const j of sides) {
        box(
          torso,
          collar,
          j * 0.22,
          0.87,
          0.24,
          0.42,
          0.2,
          0.24,
          0.07,
        ).rotation.z = j * 0.34;
        cyl(torso, white, j * 0.14, 0.64, 0.365, 0.022, 0.26, "y", 8);
      }
      box(torso, collar, 0, 0.91, -0.12, 0.76, 0.22, 0.4, 0.09);
      cyl(torso, 0x59507d, 0, 0.97, 0, 0.2, 0.26);
    },
    chair(chair, back) {
      box(back, ink, 0, 0.82, -0.1, 1.06, 1.5, 0.2, 0.09);
      for (const j of sides) {
        box(back, 0xc7ff63, j * 0.44, 0.9, 0.01, 0.15, 1.2, 0.1, 0.04);
        box(back, ink, j * 0.57, 1, 0.07, 0.16, 0.8, 0.24, 0.07);
      }
      box(back, 0x5b3fa0, 0, 0.35, 0.02, 0.6, 0.3, 0.12, 0.05);
      box(back, 0x5b3fa0, 0, 0.86, -0.2, 0.72, 1.16, 0.06, 0.028);
      mesh(back, "bolt", flat(bolt, 0.02, 0), lime, 0, 0.92, -0.24).scale.set(
        2.4,
        2.4,
        1,
      );
    },
    props(desk, top) {
      const can = group(desk, 1, top + 0.17, 0.26);
      cyl(can, 0xc7ff63, 0, 0, 0, 0.1, 0.3, "y", 28);
      for (const j of sides)
        cyl(can, silver, 0, j * 0.16, 0, 0.085, 0.03, "y", 28);
      mesh(can, "bolt", flat(bolt, 0.02, 0), ink, 0, 0, 0.1);
      for (let i = 0; i < 3; i++)
        box(
          desk,
          [0xff7044, 0xc7ff63, 0xb49aff][i],
          -0.14 + i * 0.16,
          top + 0.035,
          0.26,
          0.12,
          0.05,
          0.12,
          0.02,
        );
      box(desk, ink, 0.02, top + 0.01, 0.26, 0.56, 0.04, 0.26, 0.015);
    },
  },
};

export const deskTop = 1.5;
function furniture(root, look) {
  const desk = joint(root, "desk", 0, 0, 0.98);
  box(desk, white, 0, deskTop - 0.05, 0.16, 2.7, 0.1, 0.94, 0.04);
  box(desk, look.trim, 0, deskTop - 0.13, 0.6, 2.7, 0.07, 0.08, 0.02);
  box(desk, 0x22344b, 0, 0.74, 0.5, 2.7, 1.24, 0.12, 0.04);
  for (let i = -2; i <= 2; i++)
    box(desk, 0x2d4562, i * 0.52, 0.74, 0.565, 0.44, 1, 0.04, 0.015);
  box(desk, look.trim, 0, 0.16, 0.57, 2.7, 0.06, 0.03);
  look.props(desk, deskTop);
  const base = joint(root, "base");
  for (let i = 0; i < 5; i++) {
    const spoke = group(base);
    spoke.rotation.y = (i * Math.PI * 2) / 5;
    box(spoke, metal, 0, 0.17, 0.28, 0.12, 0.09, 0.6, 0.035);
    cyl(spoke, rubber, 0, 0.085, 0.55, 0.085, 0.1, "x", 20);
  }
  cyl(base, silver, 0, 0.5, 0, 0.07, 0.7, "y", 20);
}

// Bake the parts of each joint into one mesh per paint. The pair then cost
// about as much to draw as one courier does in loose parts.
function weld(root) {
  const joints = [];
  root.updateMatrixWorld(true);
  root.traverse((node) => node.name && !node.isMesh && joints.push(node));
  const home = (node) => {
    while (!joints.includes(node)) node = node.parent;
    return node;
  };
  const sets = new Map(joints.map((g) => [g, new Map()]));
  const loose = [];
  root.traverse((node) => {
    if (!node.isMesh || node.morphTargetInfluences) return;
    const owner = home(node.parent);
    const paints = sets.get(owner);
    const { geometry, material } = node;
    const copy = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    copy.deleteAttribute("uv");
    copy.applyMatrix4(
      owner.matrixWorld.clone().invert().multiply(node.matrixWorld),
    );
    if (!paints.has(material)) paints.set(material, []);
    paints.get(material).push(copy);
    loose.push(node);
  });
  for (const node of loose) node.removeFromParent();
  for (const [owner, paints] of sets) {
    for (const child of owner.children.slice())
      if (!child.name) child.removeFromParent();
    for (const [material, parts] of paints) {
      const o = new T.Mesh(mergeGeometries(parts), material);
      o.castShadow = o.receiveShadow = true;
      owner.add(o);
      for (const part of parts) part.dispose();
    }
  }
}

export function hostModel(role) {
  const look = looks[role];
  const root = new T.Group();
  root.name = role === "anchor" ? "Hal Hertz" : "Pip Sparks";
  furniture(root, look);
  const chair = joint(root, "chair");
  box(chair, look.seat, 0, 0.9, 0.04, 1.06, 0.2, 0.98, 0.09);
  box(chair, look.piping, 0, 0.8, 0.04, 0.9, 0.05, 0.84, 0.02);
  const knees = legs(chair, look.cloth, look.shoe, look.sole);
  const back = joint(chair, "back", 0, 0.98, -0.42);
  look.chair(chair, back);
  const torso = joint(chair, "torso", 0, 1.08, -0.04);
  look.body(torso);
  const arms = sides.map((j) => arm(torso, j, look));
  const head = joint(torso, "head", 0, 1.06, 0.02);
  const face = look.head(head);
  weld(root);
  return { role, root, chair, back, torso, head, knees, arms, ...face };
}

const down = new T.Vector3(),
  side = new T.Vector3(),
  across = new T.Vector3(),
  to = new T.Vector3(),
  bend = new T.Vector3(),
  elbowAt = new T.Vector3(),
  basis = new T.Matrix4(),
  turned = new T.Quaternion();
function aim(out, from, target, normal) {
  // Limbs point down their own -y.
  down.subVectors(from, target).normalize();
  across.copy(normal);
  side.crossVectors(across, down).normalize();
  return out.setFromRotationMatrix(basis.makeBasis(across, down, side));
}
// Bend an arm so its wrist meets a point given in the chair's space. Elbows
// stay out to the side. A point out of reach is pointed at.
function reach({ shoulder, elbow, j }, torso, x, y, z) {
  const start = shoulder.position;
  to.set(x, y, z).applyMatrix4(basis.copy(torso.matrix).invert()).sub(start);
  const d = Math.min(Math.max(to.length(), 0.2), upper + fore - 0.005);
  to.normalize();
  bend.set(j, -0.45, -0.35);
  bend.addScaledVector(to, -bend.dot(to)).normalize();
  const along = (upper ** 2 - fore ** 2 + d * d) / (2 * d);
  elbowAt
    .copy(start)
    .addScaledVector(to, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, upper ** 2 - along ** 2)));
  to.multiplyScalar(d).add(start);
  const normal = new T.Vector3()
    .crossVectors(bend, down.subVectors(to, start).normalize())
    .normalize()
    .multiplyScalar(j);
  aim(shoulder.quaternion, start, elbowAt, normal);
  aim(elbow.quaternion, elbowAt, to, normal).premultiply(
    turned.copy(shoulder.quaternion).invert(),
  );
}

// Put a model into a pose from host-moves.js.
export function applyPose(model, p) {
  const { chair, back, torso, head, knees, arms, eyes, brows, lips } = model;
  chair.rotation.y = p.spin;
  chair.position.y = p.rise * 0.3;
  back.rotation.x = -p.recline * 0.55;
  torso.position.y = 1.08 + p.rise;
  torso.rotation.set(p.lean - p.recline * 0.6, p.turn, p.tilt, "YXZ");
  torso.updateMatrix();
  head.rotation.set(p.nod, p.yaw, p.cock, "YXZ");
  for (const [i, knee] of knees.entries())
    knee.rotation.x = -(i ? p.kickR : p.kickL);
  const [l, r] = arms;
  reach(l, torso, p.lx, p.ly, p.lz);
  reach(r, torso, p.rx, p.ry, p.rz);
  l.hand.rotation.set(p.lbend, 0, 0);
  r.hand.rotation.set(p.rbend, 0, 0);
  for (const [i, socket] of eyes.entries()) {
    const [eye] = socket.children;
    const happy = Math.min(1, p.happy);
    eye.morphTargetInfluences[0] = Math.min(1 - happy, p.shut);
    eye.morphTargetInfluences[1] = happy;
    socket.position.x = (i ? 1 : -1) * Math.abs(eyeHome(model, i).x) + p.gazeX;
    socket.position.y = eyeHome(model, i).y + p.gazeY;
    socket.scale.setScalar(1 + p.wide * 0.3);
  }
  for (const [i, brow] of brows.entries()) {
    const j = i ? 1 : -1;
    brow.position.x = j * Math.abs(eyeHome(model, i).x) + p.gazeX * 0.7;
    brow.position.y =
      eyeHome(model, i).y + 0.24 + (p.brow + (i ? p.quirk : -p.quirk)) * 0.055;
    brow.rotation.z = -j * p.worry * 0.5;
  }
  const [mouth] = lips.children;
  mouth.morphTargetInfluences[0] = p.smile;
  mouth.morphTargetInfluences[1] = p.open;
  lips.scale.x = p.width;
  lips.position.x = p.gazeX * 0.5;
  if (model.moustache) {
    model.moustache.position.set(
      p.gazeX * 0.5,
      -0.14 + p.open * 0.035 + p.smile * 0.012,
      0.03,
    );
    model.moustache.scale.set(1 + p.smile * 0.07, 1 + p.open * 0.1, 1);
  }
  const { tie, hair } = extras(model);
  if (tie) tie.rotation.set(0, 0, p.tie);
  if (hair) hair.rotation.set(p.flop * 0.4, 0, p.flop * 0.5);
}
const eyeHome = (model, i) =>
  (model.home ??= model.eyes.map((e) => e.position.clone()))[i];
const extras = (model) =>
  (model.extras ??= {
    tie: model.torso.getObjectByName("tie"),
    hair: model.head.getObjectByName("hair"),
  });
