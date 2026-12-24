import test from "node:test";
import assert from "node:assert/strict";
import { Color, Group, Vector3 } from "three";
import { cheerAt, createVenue, tensionAt } from "./venue.js";
import { contactShade, floorSurface } from "./floor-surface.js";
import { themes } from "./themes.js";

const seen = (venue) => venue.root.children.filter((o) => o.visible).length;

test("a low camera never looks at the back of the nearest stand", () => {
  const venue = createVenue({ width: 24, height: 24 });
  // The hall, two far towers, and all four sides from the usual height.
  venue.look(new Vector3(1, 1.2, 1).normalize());
  const high = seen(venue);
  venue.look(new Vector3(1, 0.4, 1).normalize());
  assert.equal(seen(venue), high - 2);
  venue.root.traverse((o) => assert.ok(!o.castShadow));
  venue.dispose();
});

test("the crowd cheers when a knock-out lands and then settles", () => {
  const run = [{ from: 1000, effects: [{ kind: "ko", wait: 200 }] }];
  assert.equal(cheerAt(run, 1199), 0);
  assert.equal(cheerAt(run, 1200), 0.9);
  assert.ok(cheerAt(run, 1900) < 0.9);
  assert.equal(cheerAt(run, 9000), 0);
  assert.equal(cheerAt(null, 0), 0);
});

test("the crowd rises turn by turn through a last round that is still open", () => {
  const s = {
    ...{ mode: "hill", phase: "playing", round: 17, roundCap: 17 },
    ...{ seats: Array(4).fill({}), score: { A: 4, B: 4 } },
  };
  const turns = [1, 2, 3, 4].map((turnIndex) => tensionAt({ ...s, turnIndex }));
  assert.ok(turns[0] > 0);
  for (const [i, x] of turns.entries()) assert.ok(!i || x > turns[i - 1]);
  assert.ok(turns[3] < 1);
  assert.equal(tensionAt({ ...s, turnIndex: 1, round: 16 }), 0);
  assert.equal(tensionAt({ ...s, turnIndex: 1, score: { A: 6, B: 4 } }), 0);
  // They get to their feet. The boards on the wall keep still until it counts.
  const venue = createVenue({ width: 24, height: 24 });
  const people = (tension) => {
    venue.live(5, 0, tension);
    let height = 0;
    venue.root.traverse((o) => (height += o.position.y));
    return height;
  };
  assert.ok(people(0.7) > people(0) + 0.5);
  venue.dispose();
});

test("every district has a floor for both decks, one mesh each", () => {
  for (const theme of Object.keys(themes))
    for (const deck of [0, 1]) {
      const group = new Group();
      floorSurface(
        group,
        theme,
        [
          [0, 0],
          [1, 0],
        ],
        deck,
      );
      const [mesh] = group.children;
      assert.equal(group.children.length, 1);
      assert.ok(mesh.material.map, theme);
      // A shiny floor turns white all at once from some camera angles.
      assert.ok(mesh.material.isMeshLambertMaterial, theme);
      mesh.geometry.computeBoundingBox();
      assert.ok(Math.abs(mesh.geometry.boundingBox.max.x - 1.482) < 1e-6);
    }
});

test("two crates side by side share one outline of contact shade", () => {
  const corners = (solids) => {
    const group = new Group();
    contactShade(group, solids);
    return group.children[0].geometry.attributes.position.count;
  };
  // Four sides and four corners alone, six and four as a pair.
  assert.equal(corners([[3, 3]]), 32);
  assert.equal(
    corners([
      [3, 3],
      [4, 3],
    ]),
    40,
  );
});

test("a co-op hall has nobody in the colours of a team that isn't there", () => {
  const colours = (mode) => {
    const venue = createVenue({ width: 24, height: 24, mode });
    let red = 0,
      blue = 0;
    const paint = new Color();
    venue.root.traverse((o) => {
      for (let i = 0; o.instanceColor && i < o.count; i++) {
        o.getColorAt(i, paint);
        const { r, b } = paint;
        if (r > 0.6 && b < 0.2) red++;
        if (b > 0.5 && r < 0.1) blue++;
      }
    });
    venue.dispose();
    return { red, blue };
  };
  const against = colours("hill");
  assert.ok(against.red > 20 && against.blue > 20);
  for (const mode of ["escort", "drill", "overtime"]) {
    const { red, blue } = colours(mode);
    assert.equal(red, 0, mode);
    assert.ok(blue > against.blue, mode);
  }
});
