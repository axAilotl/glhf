// Reusable pieces of an effect. Each builds its meshes once on a stage kit and
// returns `(t) => void` for its own 0 to 1 run, hiding itself outside it.
import { Vector3 } from "three";

export const clamp = (x) => Math.max(0, Math.min(1, x));
export const span = (t, from, to) => clamp((t - from) / (to - from));
export const arc = (t) => Math.sin(Math.PI * clamp(t));
export const ease = (t) => t * t * (3 - 2 * t);
// Overshoots a little before settling on 1.
export const springy = (t) =>
  t >= 1 ? 1 : 1 - Math.cos(t * Math.PI * 2.4) * (1 - t) ** 2;

const up = new Vector3(0, 1, 0);

// Throw `node` from a to b. `height` 0 is a straight shot.
export function projectile(node, a, b, height = 0) {
  return (t) => {
    node.visible = t > 0 && t < 1;
    node.position.lerpVectors(a, b, t);
    node.position.y += arc(t) * height;
  };
}
// Chips flying out of one point and falling back.
export function burst(
  kit,
  at,
  { colors, n = 8, speed = 0.55, height = 0.75, size = 0.15, shape = "box" },
) {
  const g = kit.group(kit.scene, at.toArray());
  n = Math.round(n * 1.3);
  speed *= kit.grow;
  height *= kit.grow;
  size *= kit.grow;
  const bits = Array.from({ length: n }, (_, i) => {
    const turn = i * 2.399,
      reach = speed * (1 + (i % 4) * 0.27);
    return {
      mesh: kit.add(
        shape,
        colors[i % colors.length],
        [0, 0, 0],
        [0, 0, 0],
        1,
        g,
      ),
      x: Math.cos(turn) * reach,
      z: Math.sin(turn) * reach,
      h: height * (0.6 + (i % 5) * 0.2),
      s: size * (1 - (i % 3) * 0.18),
      turn,
    };
  });
  return (t) => {
    g.visible = t > 0 && t < 1;
    for (const { mesh, x, z, h, s, turn } of bits) {
      mesh.position.set(x * t, h * 4 * t * (1 - t) - at.y * t * t * 0.8, z * t);
      mesh.rotation.set(t * 6, turn, t * 9);
      mesh.scale.setScalar(s * (1 - t * t));
    }
  };
}
// A flat ring growing from one radius to another.
export function ring(
  kit,
  at,
  color,
  { from = 0.2, to = 1, opacity = 0.85, exact } = {},
) {
  // A ring that marks a weapon's reach must not promise more tiles.
  if (!exact) to *= kit.grow;
  const mesh = kit.add("ring", color, [1, 1, 1], at.toArray(), 0.99);
  return (t) => {
    mesh.visible = t > 0 && t < 1;
    const d = 2 * (from + (to - from) * (1 - (1 - t) ** 2));
    mesh.scale.set(d, 1 + d, d);
    mesh.material.opacity = opacity * (1 - t);
  };
}
// Droplets thrown out over a puddle that spreads and soaks away.
export function splat(kit, at, colors, { size = 0.9, n = 9 } = {}) {
  size *= kit.grow;
  const puddle = kit.add(
    "disc",
    colors[0],
    [0, 0, 0],
    [at.x, at.y + 0.1, at.z],
  );
  const drops = burst(kit, at.clone().setY(at.y + 0.5), {
    colors,
    n,
    speed: 0.55,
    height: 0.5,
    size: 0.22,
    shape: "ball",
  });
  return (t) => {
    puddle.visible = t > 0 && t < 1;
    const d = size * springy(clamp(t * 1.6)) * (1 - span(t, 0.75, 1));
    puddle.scale.set(d, 0.05, d);
    drops(t);
  };
}
// Stretch a mesh between two moving points.
export function beam(node, a, b) {
  node.position.lerpVectors(a, b, 0.5);
  const d = new Vector3().subVectors(b, a);
  node.scale.y = Math.max(0.001, d.length());
  if (d.lengthSq()) node.quaternion.setFromUnitVectors(up, d.normalize());
}
// Blobs marching one behind another along a line.
export function stream(
  kit,
  a,
  b,
  colors,
  { n = 9, size = 0.22, height = 0.3 } = {},
) {
  size *= kit.grow;
  const blobs = Array.from({ length: n }, (_, i) => ({
    mesh: kit.add("ball", colors[i % colors.length], [size, size, size]),
    lag: (i / n) * 0.55,
    s: size * (0.75 + (i % 3) * 0.25),
  }));
  return (t) => {
    for (const { mesh, lag, s } of blobs) {
      const u = span(t, lag, lag + 0.45);
      mesh.visible = u > 0 && u < 1;
      mesh.position.lerpVectors(a, b, u);
      mesh.position.y += arc(u) * height;
      mesh.scale.setScalar(s * (0.7 + u * 0.6));
    }
  };
}
// Sag, spread, then bubble away. Leaves `node` flat and hidden.
export function dissolve(kit, node, at, colors) {
  const bubbles = Array.from({ length: 6 }, (_, i) => ({
    mesh: kit.add("ball", colors[i % colors.length], [0, 0, 0]),
    x: Math.cos(i * 2.399) * 0.34,
    z: Math.sin(i * 2.399) * 0.34,
    lag: 0.1 + i * 0.09,
    s: 0.11 + (i % 3) * 0.04,
  }));
  return (t) => {
    const sag = ease(span(t, 0, 0.75)),
      gone = span(t, 0.7, 1);
    const wide = (1 + sag * 0.22) * (1 - gone);
    node.visible = t < 1;
    node.scale.set(
      wide || 0.001,
      Math.max(0.04, 1 - sag * 0.95),
      wide || 0.001,
    );
    for (const { mesh, x, z, lag, s } of bubbles) {
      const u = span(t, lag, lag + 0.45);
      mesh.visible = u > 0 && u < 1;
      mesh.position.set(at.x + x, at.y + 0.15 + u * 0.75, at.z + z);
      mesh.scale.setScalar(s * arc(u));
    }
  };
}
