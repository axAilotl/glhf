import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
const ink = 0x20232a,
  rubber = 0x10131a,
  metal = 0x525963,
  white = 0xeeeade,
  orange = 0xff5715,
  gold = 0xffbb18,
  cyan = 0x47ffff;
const mats = new Map(),
  geos = new Map();
function mesh(parent, key, build, color, x, y, z) {
  if (!geos.has(key)) geos.set(key, build());
  if (!mats.has(color))
    mats.set(
      color,
      color === cyan
        ? new T.MeshBasicMaterial({ color })
        : new T.MeshStandardMaterial({
            color,
            roughness: 0.56,
            metalness: color === metal ? 0.45 : 0.08,
          }),
    );
  const o = new T.Mesh(geos.get(key), mats.get(color));
  o.castShadow = o.receiveShadow = true;
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}
export function group(parent, x = 0, y = 0, z = 0) {
  const g = new T.Group();
  parent.add(g);
  g.position.set(x, y, z);
  return g;
}
export function box(p, c, x, y, z, w, h, d, r = 0) {
  const o = mesh(
    p,
    [w, h, d, r].join(),
    () =>
      r ? new RoundedBoxGeometry(w, h, d, 3, r) : new T.BoxGeometry(w, h, d),
    c,
    x,
    y,
    z,
  );
  return o;
}
export function cyl(p, c, x, y, z, r, h, axis = "y", n = 48) {
  const o = mesh(
    p,
    "c" + [r, h, n],
    () => new T.CylinderGeometry(r, r, h, n),
    c,
    x,
    y,
    z,
  );
  if (axis === "x") o.rotation.z = Math.PI / 2;
  if (axis === "z") o.rotation.x = Math.PI / 2;
  return o;
}
function joint(g, x, y, r) {
  for (const [c, radius, d] of [
    [ink, r, 0.45],
    [metal, r * 0.76, 0.48],
    [orange, r * 0.58, 0.5],
    [ink, r * 0.27, 0.52],
  ])
    cyl(g, c, x, y, 0, radius, d, "z", 24);
}
function link(g, x, y, a, b) {
  const l = group(g, (x + a) / 2, (y + b) / 2);
  l.rotation.z = -Math.atan2(a - x, b - y);
  const h = Math.hypot(a - x, b - y);
  box(l, ink, 0, 0, 0, 0.32, h, 0.31, 0.05);
  for (const z of [-0.17, 0.17]) {
    box(l, white, 0, 0, z, 0.25, h * 0.83, 0.08, 0.04);
    box(l, metal, 0, 0, z * 1.26, 0.073, h * 0.45, 0.01, 0.005);
  }
}
export function gear(parent, name) {
  const p = group(parent);
  if (name === "Boomer") {
    box(p, ink, 0.18, 0, 0, 0.65, 0.23, 0.23, 0.06);
    const disc = group(p, 0.67, 0.12, 0);
    disc.rotation.z = 0.32;
    disc.rotation.x = 0.38;
    cyl(disc, 0xf52b66, 0, 0, 0, 0.53, 0.145);
    cyl(disc, white, 0, 0.074, 0, 0.409, 0.036);
    cyl(disc, 0xf52b66, 0, 0.109, 0, 0.298, 0.05);
    for (let i = 0; i < 8; i++) {
      const fin = group(disc);
      fin.rotation.y = (i * Math.PI) / 4;
      box(fin, gold, 0, 0, 0.49, 0.16, 0.165, 0.18, 0.06);
    }
  } else if (name === "Slime") {
    cyl(p, ink, 0.25, 0, 0, 0.22, 0.97, "x");
    for (const j of [-1, 1])
      cyl(p, 0x64c922, 0.4 + j * 0.32, 0, 0, 0.37, 0.19, "x");
    cyl(p, 0x46a323, 0.37, 0, 0, 0.325, 0.55, "x");
    cyl(p, 0xa6fe44, 0.86, 0, 0, 0.229, 0.31, "x");
    box(p, 0x97ff36, 0.82, -0.26, 0.13, 0.18, 0.5, 0.145, 0.066);
    for (const j of [-1, 1])
      box(p, white, 0.4, 0.12, j * 0.3, 0.21, 0.134, 0.066, 0.032);
  } else if (name === "Bass") {
    const speaker = group(p, 0.46, 0.07, 0);
    speaker.rotation.y = -0.6;
    box(speaker, 0x5726ae, 0, 0, 0, 0.65, 1.08, 0.79, 0.092);
    for (const i of [-1, 1]) {
      cyl(speaker, rubber, 0.327, i * 0.259, 0, 0.25, 0.105, "x");
      cyl(speaker, cyan, 0.389, i * 0.259, 0, 0.19, 0.038, "x");
      cyl(speaker, ink, 0.421, i * 0.259, 0, 0.146, 0.069, "x");
    }
  } else if (name === "Magnet") {
    cyl(p, metal, -0.09, 0, 0, 0.17, 0.49, "x");
    box(p, 0xe8301e, 0.23, 0, 0, 0.37, 1, 0.39, 0.16);
    for (const j of [-1, 1]) {
      box(p, 0xe8301e, 0.57, j * 0.34, 0, 0.81, 0.32, 0.39, 0.07);
      box(p, white, 1.02, j * 0.34, 0, 0.25, 0.32, 0.4, 0.035);
      box(p, ink, 1.17, j * 0.34, 0, 0.075, 0.28, 0.36, 0.022);
    }
  } else if (name === "Bubble" || name === "Portal") {
    const c = name === "Portal" ? 0x803beb : 0x0398ba;
    cyl(p, ink, 0.12, 0, 0, 0.235, 0.84, "x");
    for (let i = 0; i < 4; i++)
      cyl(p, i % 2 ? cyan : c, 0.1 + i * 0.125, 0, 0, 0.265, 0.08, "x");
    const emitter = group(p, 0.74, 0, 0);
    emitter.rotation.y = -0.62;
    for (let i = 0; i < 16; i++) {
      const ring = group(emitter);
      ring.rotation.x = (i * Math.PI) / 8;
      box(ring, i % 4 === 0 ? white : c, 0, 0.47, 0, 0.23, 0.13, 0.2, 0.035);
      box(ring, cyan, 0, 0.39, 0, 0.19, 0.045, 0.18);
    }
    if (name === "Bubble") {
      cyl(emitter, 0x1b8dbb, 0, 0, 0, 0.39, 0.12, "x", 8);
      for (const j of [-1, 1])
        box(emitter, white, 0.08, 0, 0, 0.06, 0.46, 0.11, 0.02).rotation.x =
          j * 0.785;
    }
  } else if (name === "Glock") {
    box(p, rubber, -0.21, -0.17, 0, 0.34, 0.56, 0.31, 0.05).rotation.z = -0.2;
    box(p, ink, 0.1, 0.08, 0, 1.14, 0.32, 0.36, 0.05);
    box(p, metal, 0.09, 0.22, 0, 1.21, 0.25, 0.38, 0.04);
    box(p, orange, 0.68, 0.18, 0, 0.16, 0.33, 0.4, 0.04);
    box(p, ink, 0.51, 0.37, 0, 0.1, 0.07, 0.18);
    for (let i = 0; i < 5; i++)
      box(
        p,
        rubber,
        -0.43 + i * 0.065,
        0.22,
        0.192,
        0.033,
        0.16,
        0.014,
      ).rotation.z = -0.22;
    box(p, orange, 0.24, 0.218, 0.198, 0.21, 0.056, 0.014);
  } else if (name === "Chainsword") {
    box(p, ink, -0.3, 0, 0, 0.76, 0.16, 0.22, 0.05);
    box(p, orange, 0, 0, 0, 0.19, 0.82, 0.35, 0.05);
    box(p, ink, 0.81, 0, 0, 1.6, 0.46, 0.24, 0.11);
    box(p, gold, 0.79, 0, 0, 1.45, 0.29, 0.26, 0.08);
    for (let i = 0; i < 10; i++)
      for (let j of [-1, 1])
        box(
          p,
          metal,
          0.18 + 0.14 * i,
          0.23 * j,
          0,
          0.115,
          0.15,
          0.17,
        ).rotation.z = 0.5;
    for (let i = 0; i < 4; i++)
      box(p, ink, 0.25 + 0.16 * i, 0, 0.137, 0.072, 0.28, 0.02).rotation.z =
        -0.4;
  } else {
    for (let i = 0; i < 6; i++) cyl(p, metal, i * 0.105, 0, 0, 0.16, 0.06, "x");
    box(p, 0xdc2320, 0.88, 0, 0, 0.7, 0.7, 0.62, 0.21);
    box(p, 0xb62015, 0.77, -0.17, 0.26, 0.38, 0.32, 0.26, 0.12);
    cyl(p, white, 0.53, 0, 0, 0.28, 0.18, "x");
  }
  return p;
}

function newChassis(root, bot, tool) {
  const human = bot === "Otto",
    paint = human ? 0x3184ed : gold,
    parts = [];
  if (human) {
    for (const j of [-1, 1]) {
      const leg = group(root, 0.285 * j, 1.22, 0);
      parts.push({ leg, j });
      box(leg, metal, 0, -0.32, 0, 0.33, 0.64, 0.4, 0.08);
      box(leg, white, 0, -0.32, 0.1, 0.36, 0.4, 0.32, 0.07);
      cyl(leg, ink, 0, -0.61, 0, 0.19, 0.4, "x");
      box(leg, paint, 0, -0.89, 0.035, 0.4, 0.49, 0.45, 0.075);
      box(leg, ink, 0, -1.105, 0.11, 0.47, 0.225, 0.68, 0.07);
      box(leg, white, 0, -1.052, 0.285, 0.45, 0.13, 0.36, 0.055);
    }
    box(root, ink, 0, 1.26, 0, 0.92, 0.33, 0.56, 0.13);
    cyl(root, metal, 0, 1.48, 0, 0.315, 0.25);
    box(root, white, 0, 1.87, 0, 1.07, 0.72, 0.7, 0.16);
    box(root, paint, 0, 1.99, 0.28, 1, 0.34, 0.24, 0.09);
    box(root, ink, 0, 1.96, 0.411, 0.49, 0.175, 0.055, 0.02);
    for (let i = -1; i <= 1; i++)
      box(root, cyan, i * 0.123, 1.965, 0.447, 0.06, 0.077, 0.02);
    cyl(root, ink, 0, 2.27, 0, 0.23, 0.23);
    for (const j of [-1, 1])
      box(root, paint, j * 0.682, 2.02, 0, 0.43, 0.44, 0.68, 0.11);
    link(root, -0.73, 1.99, -0.84, 1.42);
    joint(root, -0.84, 1.42, 0.18);
    box(root, white, -0.86, 1.23, 0.167, 0.34, 0.42, 0.49, 0.075);
    box(root, ink, -0.86, 0.98, 0.25, 0.32, 0.22, 0.36, 0.06);
    for (const j of [-1, 1])
      box(root, metal, -0.86 + j * 0.119, 0.89, 0.34, 0.105, 0.2, 0.34, 0.04);
  } else {
    for (const j of [-1, 1]) {
      const track = group(root, j * 0.762, 0.417, 0);
      box(track, rubber, 0, 0, 0, 0.525, 0.78, 2.35, 0.235);
      for (const y of [-1, 1])
        for (let i = -5; i <= 5; i++)
          box(track, metal, 0, y * 0.388, i * 0.178, 0.54, 0.055, 0.115, 0.016);
      for (let i = -1; i <= 1; i++) {
        const wheel = group(track, j * 0.29, 0, i * 0.736);
        parts.push({ wheel });
        cyl(wheel, metal, 0, 0, 0, 0.338, 0.13, "x");
        cyl(wheel, paint, 0.078 * j, 0, 0, 0.246, 0.06, "x");
        cyl(wheel, ink, 0.118 * j, 0, 0, 0.099, 0.07, "x");
        for (let k = 0; k < 6; k++)
          cyl(
            wheel,
            ink,
            0.115 * j,
            Math.sin(k * 1.047) * 0.17,
            Math.cos(k * 1.047) * 0.17,
            0.034,
            0.04,
            "x",
            8,
          );
      }
    }
    box(root, paint, 0, 0.734, 0, 1.47, 0.67, 2, 0.145);
    box(root, ink, 0, 0.81, 0.97, 1.17, 0.34, 0.14, 0.067);
    for (let j of [-1, 1])
      cyl(root, cyan, j * 0.428, 0.82, 1.05, 0.092, 0.04, "z");
    for (let i = -2; i <= 2; i++)
      box(root, metal, i * 0.112, 0.813, 1.05, 0.055, 0.165, 0.028);
    cyl(root, ink, 0, 1.091, 0, 0.59, 0.15);
    link(root, 0, 1.14, -0.355, 1.66);
  }
  const head = group(
    root,
    human ? 0 : -0.35,
    human ? 2.63 : 1.89,
    human ? 0 : 0.21,
  );
  if (human) {
    box(head, white, 0, 0, 0, 0.98, 0.78, 0.81, 0.173);
    box(head, ink, 0, 0.025, 0.291, 0.923, 0.458, 0.31, 0.132);
    for (const j of [-1, 1]) {
      cyl(head, paint, j * 0.49, 0, 0, 0.21, 0.11, "x");
      box(head, cyan, j * 0.194, 0.037, 0.45, 0.105, 0.22, 0.034, 0.015);
    }
    box(head, metal, 0, -0.263, 0.39, 0.265, 0.054, 0.039);
  } else {
    box(head, paint, 0, 0, 0, 1.24, 0.61, 0.68, 0.099);
    for (const j of [-1, 1]) {
      cyl(head, metal, j * 0.31, 0, 0.32, 0.274, 0.25, "z");
      cyl(head, rubber, j * 0.31, 0, 0.456, 0.219, 0.07, "z");
      cyl(head, cyan, j * 0.31, 0, 0.5, 0.118, 0.03, "z");
    }
    cyl(head, ink, -0.443, 0.5, -0.16, 0.032, 0.49);
    cyl(head, orange, -0.443, 0.774, -0.16, 0.064, 0.098);
  }
  const arm = group(root, human ? 0.68 : 0.38, human ? 1.95 : 1.15, -0.04);
  link(arm, 0, 0, 0.45, human ? -0.37 : 0.55);
  link(arm, 0.45, human ? -0.37 : 0.55, 0.66, human ? 0.21 : 1.16);
  joint(arm, 0.45, human ? -0.37 : 0.55, 0.21);
  const hand = group(arm, 0.74, human ? 0.37 : 1.35);
  box(hand, metal, -0.13, -0.214, 0, 0.38, 0.26, 0.44, 0.045);
  hand.rotation.y = -0.22;
  const item = gear(hand, tool);
  item.rotation.z = tool === "Chainsword" ? 0.94 : 0.38;
  if (tool === "Chainsword") item.scale.setScalar(0.79);
  root.userData.stride = (t) => {
    const wave = Math.sin(t * Math.PI * 2);
    for (const { leg, j, wheel } of parts) {
      if (leg) {
        leg.rotation.x = wave * j * 0.54;
        leg.position.y = 1.22 + Math.max(0, j * wave) * 0.16;
      } else wheel.rotation.x = t * Math.PI * 3;
    }
    head.rotation.z = 0.06 * wave;
    arm.rotation.x = -wave * 0.16;
  };
  return root;
}
export function robot(parent, bot, tool) {
  const root = group(parent),
    dog = bot === "Biscuit";
  if (bot === "Otto" || bot === "Tread") return newChassis(root, bot, tool);
  const limbs = [];
  if (!dog) {
    for (let j of [-1, 1]) {
      cyl(root, rubber, j * 0.9, 0.26, 0, 0.285, 0.44, "x");
      const brush = group(root, j * 0.87, 0.077, 0.84);
      limbs.push({ part: brush, side: j });
      for (let i = 0; i < 7; i++)
        box(brush, metal, 0, 0, 0, 0.09, 0.075, 0.64).rotation.y = i * 0.88;
    }
    for (let [y, r, h, c] of [
      [0.26, 1.13, 0.23, rubber],
      [0.405, 1.26, 0.18, metal],
      [0.51, 1.28, 0.11, ink],
      [0.7, 1.26, 0.31, orange],
      [0.874, 1.22, 0.056, ink],
      [0.924, 1.2, 0.075, white],
      [0.98, 1.12, 0.052, white],
      [1.03, 0.72, 0.075, ink],
    ])
      cyl(root, c, 0, y, 0, r, h, "y", 80);
    for (let i = 0; i < 40; i++) {
      const ring = group(root);
      ring.rotation.y = (i * Math.PI) / 20;
      if (i > 3 && i < 37)
        box(ring, ink, 0, 0.69, 1.255, 0.057, 0.165, 0.02, 0.01);
      if (i % 5 === 0) cyl(ring, metal, 0, 0.976, 1.04, 0.038, 0.02);
    }
    box(root, ink, 0, 0.68, 1.216, 0.83, 0.23, 0.14, 0.055);
    for (let i = -2; i <= 2; i++)
      box(
        root,
        i === 0 ? cyan : metal,
        i * 0.13,
        0.69,
        1.29,
        0.084,
        0.044,
        0.02,
      );
  } else {
    box(root, orange, 0, 1.12, 0, 1.2, 0.66, 1.95, 0.19);
    box(root, ink, 0, 1.36, 0, 1.25, 0.21, 1.65, 0.09);
    for (let j of [-1, 1])
      for (let k of [-1, 1]) {
        const hip = group(root, j * 0.67, 1.13, k * 0.66);
        limbs.push({ part: hip, side: j * k });
        let leg = group(hip, 0, -1.13, 0);
        leg.rotation.y = Math.PI / 2;
        link(leg, 0, 1.13, -0.32, 0.65);
        link(leg, -0.32, 0.65, 0.07, 0.12);
        joint(leg, 0, 1.13, 0.235);
        joint(leg, -0.32, 0.65, 0.16);
        box(leg, rubber, 0.06, 0.1, 0, 0.43, 0.19, 0.29, 0.08);
      }
  }
  const head = group(
    root,
    dog ? 0 : -0.27,
    dog ? 1.68 : 1.41,
    dog ? 0.93 : 0.37,
  );
  box(head, orange, 0, 0, 0, 1.42, 0.88, 0.95, 0.21);
  box(head, ink, 0, 0, 0.356, 1.35, 0.795, 0.4, 0.18);
  box(head, rubber, 0, 0, 0.46, 1.23, 0.69, 0.23, 0.11);
  for (const j of [-1, 1]) {
    box(head, cyan, j * 0.255, 0.016, 0.582, 0.133, 0.32, 0.043, 0.021);
    cyl(head, ink, j * 0.703, 0, 0, 0.247, 0.08, "x");
    cyl(head, white, j * 0.755, 0, 0, 0.178, 0.055, "x");
    if (dog)
      box(head, ink, j * 0.49, 0.46, -0.16, 0.23, 0.48, 0.31, 0.07).rotation.z =
        -j * 0.32;
  }
  if (!dog) {
    cyl(head, ink, -0.49, 0.62, -0.17, 0.036, 0.55);
    cyl(head, orange, -0.49, 0.92, -0.17, 0.076, 0.14);
  }
  const arm = group(root, dog ? 0.21 : 0.36, dog ? 1.49 : 1.06, -0.34);
  cyl(arm, ink, 0, 0, 0, 0.36, 0.19);
  link(arm, 0, 0.08, 0.66, 0.73);
  link(arm, 0.66, 0.73, 0.42, 1.49);
  joint(arm, 0, 0.08, 0.22);
  joint(arm, 0.66, 0.73, 0.23);
  joint(arm, 0.42, 1.49, 0.18);
  const mount = group(arm, 0.67, 1.62);
  mount.rotation.y = -0.28;
  const obj = gear(mount, tool);
  obj.rotation.z = tool === "Chainsword" ? 0.35 : 0.09;
  if (tool === "Chainsword") obj.position.set(0.14, -0.08, 0);
  box(mount, metal, -0.24, -0.27, 0, 0.41, 0.19, 0.45, 0.045);
  root.userData.stride = (t) => {
    const swing = Math.sin(t * 2 * Math.PI);
    for (const { part, side } of limbs) {
      if (dog) {
        part.rotation.x = swing * side * 0.42;
        part.position.y =
          1.13 + Math.max(0, side * Math.sin(4 * t * Math.PI)) * 0.13;
      } else part.rotation.y = t * side * 4 * Math.PI;
    }
    head.rotation.z = swing * 0.082;
    arm.rotation.x = swing * 0.13;
  };
  return root;
}
