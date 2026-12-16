import test from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3 } from "three";
import { createStage, stageActor } from "./effect-stage.js";
import { effectKinds, lengthOf } from "./effect-timing.js";

const from = [4, 4],
  to = [6, 4];
// Enough of every field for any choreography, in both directions over a ledge.
const sample = (kind, a = from, b = to) => ({
  kind,
  wait: 40,
  id: "A1",
  other: "B1",
  from: a,
  to: b,
  at: b,
  recoil: [],
  landing: b,
  tiles: [b],
  arcs: [[a, b]],
  cargo: "parcel",
  hits: [
    { id: "B1", at: b, out: false },
    { id: "P0", at: b, out: true },
  ],
  ...(["throw", "Forklift"].includes(kind)
    ? { carry: { kind: "worker", id: "W1", hp: 2 }, drop: true }
    : {}),
});
function setup(deck) {
  const world = new Group();
  const pieces = new Map(
    [
      ["A1", to],
      ["B1", to],
    ].map(([id, at]) => {
      const node = new Group();
      node.position.set(at[0], 0, at[1]);
      world.add(node);
      const parts = Object.fromEntries(
        ["goo", "bubble", "cargo"].map((key) => {
          const part = new Group();
          part.position.y = 1;
          node.add(part);
          return [key, part];
        }),
      );
      return [id, stageActor(at, node, parts)];
    }),
  );
  return {
    world,
    pieces,
    options: {
      deck,
      find: (id) => pieces.get(id),
      ghost: (id, parent) => !!parent,
      facing: () => {},
    },
  };
}
const finite = (o) =>
  [...o.position, ...o.scale, ...o.quaternion].every(Number.isFinite);

test("every effect draws finite props and returns borrowed pieces exactly", () => {
  for (const kind of effectKinds)
    for (const [deck, a, b] of [
      [0, from, to],
      [0, [4, 4, 1], [4, 4]],
      [1, [4, 4, 1], [4, 4]],
      [1, [4, 4], [4, 4, 1]],
    ]) {
      const stage = createStage();
      const { world, pieces, options } = setup(deck);
      const before = JSON.stringify(
        [...pieces.values()].map(({ node }) => [node.position, node.scale]),
      );
      stage.play([sample(kind, a, b)], world, options);
      let seen = 0;
      for (let ms = 0; stage.tick(ms); ms += 16) {
        world.traverse((o) => {
          assert.ok(finite(o), kind + " " + ms);
          if (o.isMesh) {
            seen++;
            assert.ok(!o.castShadow, kind + " would bake a shadow");
          }
        });
        assert.ok(ms < lengthOf(kind) + 80, kind + " never ends");
      }
      if (deck === 0 && a === from) assert.ok(seen, kind + " drew nothing");
      assert.equal(world.children.at(-1).children.length, 0);
      for (const { node, goo, bubble } of pieces.values()) {
        assert.ok(node.visible && goo.visible, kind);
        assert.ok(Math.abs(node.rotation.z) < 1e-9, kind);
        assert.ok(goo.scale.distanceTo(new Vector3(1, 1, 1)) < 1e-9, kind);
        assert.ok(bubble.scale.distanceTo(new Vector3(1, 1, 1)) < 1e-9, kind);
      }
      const round = (json) =>
        json.replace(
          /-?\d+\.\d{6,}(e-?\d+)?/g,
          (n) => Number(n).toFixed(5) * 1,
        );
      assert.equal(
        round(
          JSON.stringify(
            [...pieces.values()].map(({ node }) => [node.position, node.scale]),
          ),
        ),
        before,
        kind,
      );
      stage.dispose();
    }
});

test("interrupting effects leaves nothing queued and frees what it made", () => {
  const stage = createStage();
  const { world, options } = setup(0);
  const alive = new Set();
  const track = (thing) => {
    if (alive.has(thing)) return;
    alive.add(thing);
    thing.addEventListener("dispose", () => alive.delete(thing));
  };
  let shapes;
  // A 4x replay cuts every step off after a frame or two.
  for (let i = 0; i < 40; i++) {
    stage.clear();
    stage.play(
      effectKinds.map((kind) => sample(kind)),
      world,
      options,
    );
    const root = world.children.at(-1);
    const owned = new Set();
    root.traverse((o) => {
      if (o.isMesh && o.material.transparent) owned.add(o.material);
    });
    for (const m of owned) track(m);
    stage.tick(120);
    stage.clear();
    // The shield film is shared with the board and outlives every effect.
    assert.equal(alive.size, 0);
    assert.equal(stage.busy, false);
    assert.equal(root.parent, null);
    assert.equal(root.children.length, 0);
    shapes ??= world.children.length;
    assert.equal(world.children.length, shapes);
  }
  stage.dispose();
});

test("an effect waiting its turn shows only what already stood there", () => {
  // A parcel, a passenger, a crate or a coat exists before its effect starts.
  const standing = new Set([
    "Magnet",
    "handoff",
    "throw",
    "Forklift",
    "crate",
    "dissolve",
  ]);
  for (const kind of effectKinds) {
    const stage = createStage();
    const { world, pieces, options } = setup(0);
    // Walk first, then act, as a batch of two live frames does.
    const { node } = pieces.get("A1");
    const driven = stage.play([{ ...sample(kind), broke: true }], world, {
      ...options,
      start: 300,
    });
    node.position.set(5, 0, 4);
    const there = node.position.clone();
    stage.tick(100);
    const early = [];
    world.updateMatrixWorld(true);
    world.children.at(-1).traverseVisible((o) => {
      if (o.isMesh && o.getWorldScale(new Vector3()).length() > 0.01)
        early.push(o);
    });
    if (!standing.has(kind)) assert.equal(early.length, 0, kind);
    if (!driven.has("A1"))
      assert.ok(node.position.distanceTo(there) < 1e-9, kind + " moved early");
    stage.dispose();
  }
});

test("with both floors up, one piece makes the whole trip between them", () => {
  const gap = 2.7;
  for (const [kind, a, b] of [
    ["fall", [4, 4, 1], [5, 4]],
    ["Jetpack", [4, 4], [4, 4, 1]],
    ["Grapple", [4, 4, 1], [4, 4]],
  ]) {
    const stage = createStage();
    const { world, pieces, options } = setup(0);
    const { node } = pieces.get("A1");
    const height = (p) => (p[2] ? gap : 0);
    node.position.set(b[0], height(b), b[1]);
    const home = node.position.clone();
    pieces.set("A1", stageActor(b, node, {}, height(b)));
    let ghosts = 0;
    const effect = { ...sample(kind, a, b), path: [b], hits: [] };
    stage.play([effect], world, {
      ...options,
      both: true,
      gap,
      ghost: () => ++ghosts,
    });
    stage.tick(effect.wait);
    assert.ok(Math.abs(node.position.y - height(a)) < 0.2, kind + " start");
    let low = Infinity,
      high = -Infinity;
    for (let ms = effect.wait; stage.tick(ms); ms += 16) {
      low = Math.min(low, node.position.y);
      high = Math.max(high, node.position.y);
    }
    assert.ok(low > -0.1 && high > gap - 0.3 && high < gap + 1.4, kind);
    assert.equal(ghosts, 0, kind + " drew a second body");
    assert.ok(node.position.distanceTo(home) < 1e-9, kind + " end");
    stage.dispose();
  }
});
