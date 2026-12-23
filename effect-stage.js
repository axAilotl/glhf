// A small stage for effects that live for under a second. It owns every shape
// and paint it creates, so clearing it removes a half-finished effect at once
// and nothing is left to queue up behind a fast replay.
import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { floorOf, same } from "./board.js";
import { clearance } from "./decks.js";
import { lengthOf } from "./effect-timing.js";
import { clamp, haze } from "./effect-primitives.js";
import { choreography } from "./gear-effects.js";
import { placeWords } from "./board-labels.js";
import { moments } from "./moment-effects.js";

// Unit shapes, scaled per piece. A whole match needs only these few buffers.
const shapes = {
  box: () => new RoundedBoxGeometry(1, 1, 1, 2, 0.14),
  ball: () => new T.IcosahedronGeometry(0.5, 1),
  ring: () => new T.TorusGeometry(0.5, 0.05, 6, 22).rotateX(Math.PI / 2),
  disc: () => new T.CylinderGeometry(0.5, 0.5, 1, 18),
  cone: () => new T.ConeGeometry(0.5, 1, 8),
  // Open at both ends and standing on its origin, for a shaft of light.
  tube: () =>
    haze(
      new T.CylinderGeometry(0.5, 0.5, 1, 18, 1, true).translate(0, 0.5, 0),
      (x, y) => 1 - y,
    ),
  // Flat, with steps between the middle and the rim for the light to fall off.
  glow: () =>
    haze(
      new T.RingGeometry(0, 0.5, 20, 5),
      (x, y) => Math.max(0, 1 - 2 * Math.hypot(x, y)) ** 1.5,
    ),
};
const soft = new Set(["tube", "glow"]);

const tint = new T.Color(),
  matrix = new T.Matrix4(),
  scale = new T.Vector3(),
  straight = new T.Euler();

export function createStage() {
  const root = new T.Group();
  const geometry = new Map(),
    paints = new Map();
  // Many small pieces of one shape in a single draw.
  const chips = new T.MeshStandardMaterial({ roughness: 0.42 });
  let casts = [],
    owned = [],
    spelled = 0;
  function paint(color, opacity, shape) {
    if (opacity < 1 || soft.has(shape)) {
      const own = new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        side: T.DoubleSide,
        vertexColors: soft.has(shape),
        // A glow is light in the lens. Nothing on the board cuts into it.
        depthTest: shape !== "glow",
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
  function shaped(shape) {
    if (!geometry.has(shape)) geometry.set(shape, shapes[shape]());
    return geometry.get(shape);
  }
  function caption() {
    const own = new T.MeshBasicMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    owned.push(own);
    return own;
  }
  // One entry in `colors` per piece. `put` places one and `done` sends them.
  // `loud` ones are flat light in front of everything, like a caption.
  function swarm(shape, colors, parent, loud) {
    const mesh = new T.InstancedMesh(
      shaped(shape),
      loud ? caption() : chips,
      colors.length,
    );
    if (loud) mesh.renderOrder = 2;
    // As bright as the pieces that glow a little by themselves.
    colors.forEach((c, i) =>
      mesh.setColorAt(i, tint.setHex(c).multiplyScalar(loud ? 1 : 1.3)),
    );
    mesh.frustumCulled = false;
    owned.push(mesh);
    parent.add(mesh);
    return {
      put(i, x, y, z, size, turn) {
        matrix.makeRotationFromEuler(turn ?? straight);
        matrix.scale(scale.setScalar(size)).setPosition(x, y, z);
        mesh.setMatrixAt(i, matrix);
      },
      done: () => (mesh.instanceMatrix.needsUpdate = true),
    };
  }
  function add(
    parent,
    shape,
    color,
    [w, h, d],
    [x, y, z] = [0, 0, 0],
    opacity = 1,
  ) {
    const mesh = new T.Mesh(shaped(shape), paint(color, opacity, shape));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  function clear() {
    casts = [];
    for (const thing of owned) thing.dispose();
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
      const props = [],
        signs = [];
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
        // A prop with letters on it, `height` above its tile. `reach` runs from
        // its middle to its edges, and it floats up by `rise`. The holder is
        // what `letters` moves.
        sign(tile, { height, reach, rise }) {
          const home = tile.clone().setY(tile.y + height);
          const holder = kit.group(scene, home.toArray());
          const node = kit.group(holder);
          props.push(node);
          const [wide, tall] = reach.map((n) => n * grow);
          signs.push({ node, holder, tile, home, wide, tall, rise });
          return node;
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
        swarm: (shape, colors, parent = scene, loud = false) =>
          swarm(shape, colors, parent, loud),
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
      const step = (choreography[effect.kind] ?? moments[effect.kind])?.(
        kit,
        effect,
      );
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
        signs,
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
  // Puts the letters that are up right now where all of them can be read in a
  // picture of `w` by `h` pixels: inside its free part and beside each other.
  // Those of a play the camera has left go with it. Returns the space they
  // take, for the labels to keep clear of.
  function letters(cam, w, h, free) {
    const px = h / (cam.top - cam.bottom);
    const [right, up] = [0, 1].map((i) =>
      new T.Vector3().setFromMatrixColumn(cam.matrixWorld, i),
    );
    const seen = ({ holder, tile }) => {
      const p = holder.parent.localToWorld(tile.clone()).project(cam);
      return Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
    };
    const words = casts
      .filter(({ scene }) => scene.visible)
      .flatMap(({ signs }) => signs)
      .filter((sign) => {
        sign.holder.position.copy(sign.home);
        return sign.node.visible && seen(sign);
      });
    // Whoever was there first stays put.
    for (const word of words) word.seen ??= ++spelled;
    words.sort((a, b) => a.seen - b.seen);
    for (const word of words) {
      const { home, holder, wide, tall, rise } = word;
      const p = holder.parent.localToWorld(home.clone()).project(cam);
      const [x, y] = [((p.x + 1) * w) / 2, ((1 - p.y) * h) / 2];
      word.box = {
        left: x - wide * px,
        right: x + wide * px,
        top: y - (tall + rise * up.y) * px,
        bottom: y + tall * px,
      };
    }
    return placeWords(words, w, h, free).map(([dx, dy, box], i) => {
      const { home, holder } = words[i];
      holder.position
        .copy(home)
        .addScaledVector(right, dx / px)
        .addScaledVector(up, -dy / px);
      return box;
    });
  }
  return {
    play,
    tick,
    clear,
    letters,
    get busy() {
      return casts.length > 0;
    },
    dispose() {
      clear();
      for (const g of geometry.values()) g.dispose();
      for (const p of paints.values()) p.dispose();
      chips.dispose();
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
