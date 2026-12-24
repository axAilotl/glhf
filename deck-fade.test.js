import test from "node:test";
import assert from "node:assert/strict";
import { Group, Raycaster, Vector3 } from "three";
import {
  BOTH,
  coveredAbove,
  createFade,
  deckHits,
  fadedPiece,
  fadedTerrain,
  level,
  pieceHit,
} from "./deck-fade.js";
import { openClearance as gap } from "./decks.js";
import { box, group } from "./primitives.js";

// The board camera, seen from the unit it looks at.
const toward = new Vector3(1, 1.25, 1).normalize();
const at = (x, y, z) => new Vector3(x, y, z);
// Where the sight line from a unit's chest crosses the upper floor.
const above = (p) =>
  at(p.x, p.y + 0.6, p.z).addScaledVector(toward, (gap - 0.6) / toward.y);

function settled(pieces, focus) {
  const fade = createFade(4);
  fade.look(toward);
  fade.update(pieces, focus, Infinity);
  return fade;
}

test("all nine upper tiles stay solid through their corners before fading", () => {
  const fade = settled([{ id: "A1", at: at(0, gap, 0) }], null);
  for (const x of [-1.5, -1, 0, 1, 1.5])
    for (const z of [-1.5, -1, 0, 1, 1.5])
      assert.equal(fade.seenAt(at(x, gap, z)), 1);
  const far = fade.seenAt(at(6, gap, 0));
  assert.equal(far, 0.375);
  const edge = fade.seenAt(at(2, gap, 0));
  const corner = fade.seenAt(at(2, gap, 2));
  assert.ok(far < corner && corner < edge && edge < 1);
  // The ground never fades by itself, and objectives upstairs stay readable.
  assert.equal(fade.seenAt(at(6, 0.7, 0)), 1);
  assert.equal(fade.seenAt(at(6, gap, 0), false), 1);
});

test("the solid area follows each upper unit, even away from camera focus", () => {
  const pieces = [
    { id: "A1", at: at(-6, gap, -6) },
    { id: "B1", at: at(4, gap, 4) },
  ];
  const fade = settled(pieces, "A1");
  assert.equal(fade.seenAt(at(5.5, gap, 5.5)), 1);
  pieces[1].at = at(5, gap, 4);
  fade.update(pieces, "A1", 16);
  assert.equal(fade.seenAt(at(6.5, gap, 5.5)), 1);
  assert.ok(fade.seenAt(at(2.5, gap, 4)) < 1);
});

test("the unit in focus wins over a solid floor and over other units", () => {
  const below = { id: "A1", at: at(0, 0, 0) };
  const roof = above(below.at);
  const over = { id: "B1", at: at(roof.x, gap, roof.z) };
  assert.equal(settled([below, over], "B1").seenAt(roof), 1);
  const fade = settled([below, over], "A1");
  assert.equal(fade.seenAt(roof), 0);
  assert.equal(fade.seenAt(roof.clone().setY(gap + 0.5), false), 0.25);
  // Never the unit itself or the tiles around its feet.
  assert.equal(fade.seenAt(at(0, 0.9, 0), false), 1);
  assert.equal(fade.seenAt(at(1, 0, 1)), 1);
});

test("focus glides between units and then rests", () => {
  const units = [
    { id: "A1", at: at(0, 0, 0) },
    { id: "B1", at: at(9, gap, 9) },
  ];
  const fade = settled(units, "B1");
  const roof = above(units[0].at);
  let last = fade.seenAt(roof),
    frames = 0;
  while (fade.update(units, "A1", 16)) {
    const now = fade.seenAt(roof);
    assert.ok(now <= last);
    last = now;
    assert.ok(++frames < 200);
  }
  assert.ok(frames > 10);
  assert.equal(fade.seenAt(roof), 0);
});

test("picking keeps each viewport's own cutaways when a second board renders", () => {
  const p = at(0, 0, 0);
  const first = settled([{ id: "me", at: p }], "me");
  const second = settled([{ id: "B1", at: above(p) }], "B1");
  assert.equal(second.seenAt(above(p)), 1);
  assert.equal(first.seenAt(above(p)), 0);
});

test("fading copies a shared material once and leaves the original alone", () => {
  const { material } = box(group(new Group()), 0x123456, 0, 0, 0, 1, 1, 1);
  for (const faded of [fadedTerrain, fadedPiece]) {
    const copy = faded(material);
    assert.notEqual(copy, material);
    assert.equal(faded(material), copy);
    assert.equal(faded(copy), copy);
  }
  assert.notEqual(fadedTerrain(material), fadedPiece(material));
  assert.equal(material.alphaToCoverage, false);
});

test("a focused deck stays solid and the opposite deck and pieces stay translucent", () => {
  const below = { id: "A1", at: at(0, 0, 0) };
  const roof = above(below.at);
  const units = [below, { id: "B1", at: roof }];
  const fade = settled(units, "A1");
  assert.equal(fade.seenAt(roof), 0);
  for (const deck of [1, 0]) {
    fade.update(units, "A1", 0, deck);
    for (const terrain of [true, false]) {
      const parts = units.map((unit) =>
        fade.seenAt(unit.at.clone().add(at(0, terrain ? 0 : 0.6, 0)), terrain),
      );
      assert.equal(parts[deck], 1);
      assert.ok(parts[1 - deck] > 0 && parts[1 - deck] < 1);
    }
  }
  fade.update(units, "A1", 0, BOTH);
  assert.equal(fade.seenAt(roof), 0);
  assert.equal(fade.seenAt(at(7, gap, 0)), 0.375);
});

test("the same ray reaches the focused floor or both visible tiles on a shared board", () => {
  const board = { floors: 2, width: 30, height: 22, voids: [], walls: [] };
  const center = [14.5, 10.5];
  const ray = new Raycaster(
    at(0, 0, 0).addScaledVector(toward, 8),
    toward.clone().negate(),
  ).ray;
  const fade = settled([], null);
  const roofed = (p) => coveredAbove(p, toward, center, fade, board, []);
  const hits = (deck) => deckHits(ray, center, deck, board, roofed);
  const lower = [15, 11],
    upper = [17, 13, 1];
  assert.equal(level(lower), 0);
  assert.equal(level(upper), gap);
  assert.deepEqual(hits(0), [lower]);
  assert.deepEqual(hits(1), [upper]);
  assert.deepEqual(hits(BOTH), [upper, lower]);
  fade.update([{ id: "B1", at: at(2, gap, 2) }], null, Infinity);
  assert.deepEqual(hits(BOTH), [upper]);
  board.voids.push(upper);
  assert.deepEqual(hits(BOTH), [lower]);
});

test("aiming at a model uses the focused deck and skips bystanders and hidden pieces", () => {
  const bodies = [0, 1].map((z) => {
    const body = new Group();
    body.position.y = gap * z;
    body.userData.target = { tile: z ? [2, 2, 1] : [2, 2] };
    box(body, 0x123456, 0, 0.5, 0, 1, 1, 1);
    body.updateMatrixWorld(true);
    return body;
  });
  const ray = new Raycaster(at(0, 8, 0), at(0, -1, 0));
  const hit = (deck, eligible, roof = false) =>
    pieceHit(ray, bodies, deck, () => roof, eligible)?.tile;
  assert.deepEqual(hit(0), [2, 2]);
  assert.deepEqual(hit(1), [2, 2, 1]);
  assert.deepEqual(hit(BOTH), [2, 2, 1]);
  assert.deepEqual(
    hit(BOTH, (p) => !p[2]),
    [2, 2],
  );
  assert.equal(
    hit(0, () => false),
    undefined,
  );
  bodies[1].children[0].visible = false;
  assert.deepEqual(hit(BOTH), [2, 2]);
  bodies[1].children[0].visible = true;
  bodies[1].visible = false;
  assert.equal(hit(1), undefined);
  assert.equal(hit(BOTH, undefined, true), undefined);
});
