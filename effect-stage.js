// A small stage for effects that live for under a second. It owns every shape
// and paint it creates, so clearing it removes a half-finished effect at once
// and nothing is left to queue up behind a fast replay.
import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { floorOf, same } from "./board.js";
import { clearance } from "./decks.js";
import { lengthOf } from "./effect-timing.js";
import { clamp } from "./effect-primitives.js";
import { choreography } from "./gear-effects.js";

// Unit shapes, scaled per piece. A whole match needs only these few buffers.
const shapes = {
  box: () => new RoundedBoxGeometry(1, 1, 1, 2, 0.14),
  ball: () => new T.IcosahedronGeometry(0.5, 1),
  ring: () => new T.TorusGeometry(0.5, 0.05, 6, 22).rotateX(Math.PI / 2),
  disc: () => new T.CylinderGeometry(0.5, 0.5, 1, 18),
  cone: () => new T.ConeGeometry(0.5, 1, 8),
};

export function createStage() {
  const root = new T.Group();
  const geometry = new Map(),
    paints = new Map();
  let casts = [],
    owned = [];
  function paint(color, opacity) {
    if (opacity < 1) {
      const own = new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        side: T.DoubleSide,
      });
      owned.push(own);
      return own;
    }
    if (!paints.has(color))
      paints.set(
        color,
        new T.MeshStandardMaterial({
          color,
          roughness: 0.42,
          emissive: color,
          emissiveIntensity: 0.32,
        }),
      );
    return paints.get(color);
  }
  function add(
    parent,
    shape,
    color,
    [w, h, d],
    [x, y, z] = [0, 0, 0],
    opacity = 1,
  ) {
    if (!geometry.has(shape)) geometry.set(shape, shapes[shape]());
    const mesh = new T.Mesh(geometry.get(shape), paint(color, opacity));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  function clear() {
    casts = [];
    for (const paint of owned) paint.dispose();
    owned = [];
    root.clear();
    root.removeFromParent();
  }

  // `find(id)` returns a drawn piece and `ghost(id, parent)` rebuilds one from
  // the frame before, for a target that is already off the board.
  // `grow` enlarges whatever the effect adds, never the pieces it borrows. A
  // board seen from further away needs more of it to read at all.
  // `both` shows the two floors together, `gap` apart, measured from `deck`.
  function play(
    effects,
    parent,
    {
      deck,
      both = false,
      gap = clearance,
      find,
      ghost,
      facing,
      start = 0,
      grow = 1.4,
    },
  ) {
    if (!root.parent) parent.add(root);
    // Who each effect moves, and from when.
    const driven = new Map();
    for (const effect of effects) {
      const scene = new T.Group();
      const actors = new Set();
      const borrow = (id) => {
        const actor = id == null ? null : find(id);
        if (!actor) return;
        actors.add(actor);
        return actor;
      };
      const props = [];
      const kit = {
        scene,
        grow,
        deck,
        gap,
        facing,
        shown: (p) => both || floorOf(p) === deck,
        point: (p, y = 0) =>
          new T.Vector3(p[0], (floorOf(p) - deck) * gap + y, p[1]),
        group(parent = scene, at = [0, 0, 0]) {
          const g = new T.Group();
          g.position.set(...at);
          parent.add(g);
          return g;
        },
        // A group whose contents are enlarged around its own origin.
        prop(at) {
          const g = kit.group(scene, at);
          props.push(g);
          return g;
        },
        add: (shape, color, size, at, opacity, parent = scene) =>
          add(
            parent,
            shape,
            color,
            parent === scene ? size.map((v) => v * grow) : size,
            at,
            opacity,
          ),
        actor: borrow,
        // Move a piece only if this effect leaves it where the board has it.
        drive(id, last) {
          const actor = borrow(id);
          if (!actor || (last && !same(actor.at, last))) return;
          driven.set(id, start + effect.wait);
          return actor;
        },
        ghost(id, parent = scene) {
          const g = new T.Group();
          if (!ghost(id, g)) return;
          parent.add(g);
          return g;
        },
      };
      const step = choreography[effect.kind]?.(kit, effect);
      if (!step) continue;
      for (const { children } of props)
        for (const part of children) {
          part.position.multiplyScalar(grow);
          part.scale.multiplyScalar(grow);
        }
      // The shadow map is baked before effects move. Leave no shadows behind.
      scene.traverse((o) => {
        o.castShadow = o.receiveShadow = false;
      });
      root.add(scene);
      // Pose hidden or flying pieces now, ahead of a delayed effect.
      step(0);
      casts.push({
        step,
        scene,
        actors: [...actors],
        from: start + effect.wait,
        length: lengthOf(effect.kind),
      });
    }
    return driven;
  }
  // Returns false once every effect has landed.
  function tick(ms) {
    const done = [];
    for (const cast of casts) {
      // Already posed at 0. Until its turn the pieces belong to their walk.
      if (ms < cast.from) continue;
      const t = clamp((ms - cast.from) / cast.length);
      cast.scene.visible = t < 1;
      cast.step(t);
      if (t === 1) done.push(cast);
    }
    for (const cast of done) {
      cast.scene.removeFromParent();
      for (const a of cast.actors) a.restore();
    }
    if (done.length) casts = casts.filter((c) => !done.includes(c));
    return casts.length > 0;
  }
  return {
    play,
    tick,
    clear,
    get busy() {
      return casts.length > 0;
    },
    dispose() {
      clear();
      for (const g of geometry.values()) g.dispose();
      for (const p of paints.values()) p.dispose();
      geometry.clear();
      paints.clear();
    },
  };
}

// Wrap a drawn piece. `place` takes board coordinates whatever its parent is.
// `level` is the height its tile is drawn at.
export function stageActor(at, node, parts = {}, level = 0) {
  const home = node.position.clone(),
    scale = node.scale.clone();
  let placed = false;
  return {
    at,
    node,
    ...parts,
    place(x, y, z) {
      placed = true;
      node.position.set(
        home.x + x - at[0],
        home.y + y - level,
        home.z + z - at[1],
      );
    },
    size(k, y = k) {
      node.scale.set(scale.x * k, scale.y * y, scale.z * k);
    },
    // Undo only what effects touched. Footsteps may still be using the rest.
    restore() {
      if (!placed) return;
      placed = false;
      node.position.copy(home);
    },
  };
}
