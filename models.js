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
  if (name === "Glock") {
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
export function robot(parent, bot, tool) {
  const root = group(parent),
    dog = bot === "Biscuit";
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
