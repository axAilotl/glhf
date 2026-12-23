import test from "node:test";
import assert from "node:assert/strict";
import { createStrain } from "./frame-strain.js";

test("six slow drawings in a row mean a slow machine, and hiccups do not", () => {
  const strain = createStrain();
  const feed = (...list) => list.map(strain).at(-1);
  assert.equal(feed(200, 200, 200, 200, 200, 16), false);
  // A gap of a second is a hidden tab, not a slow drawing.
  assert.equal(feed(200, 200, 200, 200, 200, 5000, 200), false);
  assert.equal(feed(200, 200, 200, 200), false);
  assert.equal(feed(200), true);
  assert.equal(feed(16, 16, 16), true, "once slow, it stays slow");
});
