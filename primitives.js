import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
export const ink = 0x20232a,
  rubber = 0x10131a,
  metal = 0x525963,
  white = 0xeeeade,
  orange = 0xff5715,
  gold = 0xffbb18,
  cyan = 0x47ffff,
  silver = 0xc9d4e1,
  brass = 0xf4af45,
  mint = 0x94ffde,
  lime = 0xd6ff6e,
  cream = 0xfff7dc;
// Lamps and screens keep their colour in any light.
const unlit = new Set([cyan, mint, lime, cream]);
const mats = new Map(),
  geos = new Map();
export function mesh(parent, key, build, color, x, y, z) {
  if (!geos.has(key)) geos.set(key, build());
  if (!mats.has(color))
    mats.set(
      color,
      unlit.has(color)
        ? new T.MeshBasicMaterial({ color })
        : new T.MeshStandardMaterial({
            color,
            roughness: color === silver || color === brass ? 0.29 : 0.56,
            metalness:
              color === silver || color === brass
                ? 0.51
                : color === metal
                  ? 0.45
                  : 0.08,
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
export function ball(p, c, x, y, z, w, h = w, d = w) {
  const o = mesh(
    p,
    "ball",
    () => new T.SphereGeometry(0.5, 40, 26),
    c,
    x,
    y,
    z,
  );
  o.scale.set(w, h, d);
  return o;
}
