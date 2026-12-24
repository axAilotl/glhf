import test from "node:test";
import assert from "node:assert/strict";
import { lettersOf, stillLabels } from "./moment-effects.js";

const unit = (id, hp, pos = [2, 2]) => ({ id, team: id[0], hp, pos });
const frame = (seats) => ({ seats, patrol: [], workers: [], doubles: [] });
const step = (before, after, effects) => ({
  before: frame(before),
  after: frame(after),
  effects,
});
const texts = (s) => stillLabels(s).map((l) => l.text);

test("a still board names every moment once", () => {
  const ko = { kind: "ko", id: "B1", at: [4, 2], by: "A", team: "B", wait: 0 };
  // The one who went down lost health too. "KO" says it all.
  const play = step(
    [unit("A1", 5), unit("B1", 2, [4, 2]), unit("B2", 6, [5, 2])],
    [unit("A1", 5), unit("B1", 0, null), unit("B2", 4, [6, 2])],
    [{ kind: "Glock", at: [4, 2], wait: 0 }, ko],
  );
  assert.deepEqual(stillLabels(play), [
    { at: [4, 2], text: "KO", style: "mp-moment side-A" },
    { at: [6, 2], text: "−2 HP", style: "mp-moment" },
  ]);
  const calm = [unit("A1", 5)];
  const deliver = { kind: "deliver", at: [1, 1], team: "A", wait: 0 };
  const score = { kind: "score", at: [3, 3], team: "B", points: 2, tiles: [] };
  assert.deepEqual(texts(step(calm, calm, [deliver, score])), ["+1", "+2"]);
  assert.deepEqual(texts(step(calm, calm, [{ ...deliver, text: "*" }])), [
    "Dispatched",
  ]);
  assert.deepEqual(texts(step(calm, calm, [])), []);
  assert.deepEqual(stillLabels(null), []);
});

test("letters say how much room they need, except where there are none", () => {
  const at = [4, 2];
  const [ko] = lettersOf([{ kind: "ko", at, team: "B", by: "A" }]);
  const [wide, tall] = ko.room(1);
  assert.ok(wide > tall && tall > 0);
  assert.deepEqual(
    ko.room(2),
    [wide, tall].map((n) => n * 2),
  );
  assert.ok(ko.height(2) > ko.height(1));
  // A picketer goes down without letters, and so does a plain shot.
  assert.deepEqual(
    lettersOf([
      { kind: "ko", at },
      { kind: "Glock", at },
    ]),
    [],
  );
});
