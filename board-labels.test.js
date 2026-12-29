import test from "node:test";
import assert from "node:assert/strict";
import { nameTag, placeLabels, placeWords } from "./board-labels.js";

// Labels of 60 by 20 px in a picture of 400 by 300.
const element = (landmark) => ({
  hidden: false,
  offsetWidth: 60,
  offsetHeight: 20,
  classList: { contains: (name) => landmark && name === "mp-landmark" },
  style: { setProperty() {} },
});
const boxOf = ({ el, marker }) => {
  const [left, top] = el.style.transform.match(/-?[\d.]+/g).map(Number);
  const [w, h] = marker ? [13, 13] : [60, 20];
  return { left, top, right: left + w, bottom: top + h };
};
const apart = (a, b) =>
  a.right <= b.left ||
  b.right <= a.left ||
  a.bottom <= b.top ||
  b.bottom <= a.top;

test("no label or marker covers the letters of a play", () => {
  const word = { left: 150, right: 250, top: 90, bottom: 150 };
  const tags = [
    { el: element(), marker: true },
    { el: element(), body: {} },
    { el: element() },
    { el: element(true) },
  ];
  const middle = () => [0, 0.1];
  placeLabels(tags, 400, 300, [], middle);
  assert.deepEqual(
    tags.map((t) => t.el.hidden),
    [false, false, false, true],
  );
  assert.ok(tags.slice(0, 3).some((t) => !apart(boxOf(t), word)));
  placeLabels(tags, 400, 300, [word], middle);
  assert.equal(tags[0].el.hidden, true, "a marker can't move, so it goes");
  assert.equal(tags[3].el.hidden, true, "nor can the name of a place");
  for (const tag of tags)
    if (!tag.el.hidden) assert.ok(apart(boxOf(tag), word));
  // Everything comes back when the word is gone.
  placeLabels(tags, 400, 300, [], middle);
  assert.equal(tags[0].el.hidden, false);
});

test("in a crowd a label leaves the buttons, and a line leads back to its place", () => {
  const drawn = (landmark) => {
    const el = element(landmark);
    el.line = {};
    el.style.setProperty = (key, value) => (el.line[key] = value);
    return el;
  };
  // Where the line of a label ends, from where it starts.
  const end = ({ el }, left, top) => {
    const long = parseFloat(el.line["--leader"]),
      angle = parseFloat(el.line["--angle"]);
    return [left + long * Math.cos(angle), top + long * Math.sin(angle)];
  };
  const buttons = { left: 0, right: 250, top: 0, bottom: 40 };
  const robot = { el: drawn(), body: {} };
  const spots = [0, 1, 2].map(() => ({
    el: drawn(),
    ground: () => [0, -0.1],
  }));
  const figure = { left: 180, right: 220, top: 110, bottom: 150 };
  const tags = [robot, ...spots];
  const at = (tag) => (tag.body ? [-0.5, 0.95] : [0, 0]);
  placeLabels(tags, 400, 300, [], at);
  assert.ok(!apart(boxOf(robot), buttons), "it would be behind them");
  placeLabels(tags, 400, 300, [], at, { taken: [buttons], seen: [figure] });
  for (const tag of tags) {
    assert.equal(tag.el.hidden, false);
    assert.ok(apart(boxOf(tag), buttons));
    for (const other of tags)
      if (other !== tag) assert.ok(apart(boxOf(tag), boxOf(other)));
  }
  // The first has room beside the robot that stands on its spot.
  assert.ok(apart(boxOf(spots[0]), figure), "it covers a robot");
  for (const spot of spots) {
    const { left, top, bottom } = boxOf(spot);
    const from = spot.el.line["--from"] === "0%" ? top : bottom;
    const [x, y] = end(spot, left + 30, from);
    // A label right over its floor, 15 px up, or closer needs no line.
    const near = spot.el.line["--leader"] === "0px" ? 15 : 1;
    assert.ok(Math.hypot(x - 200, y - 165) <= near, `it ends at ${x}, ${y}`);
  }
  // It stays while a robot moves a little, and goes back when nothing is there.
  const before = boxOf(spots[0]);
  const seen = [{ ...figure, left: 183, right: 223 }];
  placeLabels(tags, 400, 300, [], at, { taken: [buttons], seen });
  assert.deepEqual(boxOf(spots[0]), before);
  placeLabels([spots[0]], 400, 300, [], at, { taken: [], seen: [] });
  assert.equal(spots[0].el.line["--leader"], "0px");
});

test("only the robots a close shot is about carry their names", () => {
  assert.match(nameTag("A1", "Rook", ["A1", "B2"]), /Rook/);
  assert.equal(nameTag("B1", "Nova", ["A1", "B2"]), "");
  // A live match has no camera operator to ask.
  assert.equal(nameTag("A1", "Rook", undefined), "");
});

test("two words of a play stand beside each other, inside the free picture", () => {
  const box = (left, top) => ({
    left,
    top,
    right: left + 80,
    bottom: top + 40,
  });
  const free = { left: 0, right: 0, top: 0.1, bottom: 0.3 };
  const inside = ({ left, right, top, bottom }) =>
    left >= 0 && right <= 400 && top >= 30 - 1e-9 && bottom <= 210 + 1e-9;
  // A knock-out on the zone that pays, two knock-outs side by side, and both
  // of them at the edge of the picture.
  for (const [a, b] of [
    [box(150, 100), box(170, 110)],
    [box(150, 100), box(200, 104)],
    [box(150, 5), box(160, 5)],
    [box(-30, 190), box(-10, 200)],
  ]) {
    const placed = placeWords([{ box: a }, { box: b }], 400, 300, free);
    const boxes = placed.map((p) => p[2]);
    assert.ok(apart(...boxes), "they lie on each other");
    assert.ok(boxes.every(inside), "one is outside the free picture");
  }
  // One with room stays where it is, whoever comes next to it.
  const [first] = placeWords(
    [{ box: box(150, 100) }, { box: box(150, 90) }],
    400,
    300,
    free,
  );
  assert.deepEqual(first.slice(0, 2), [0, 0]);
});

test("a word keeps out of a corner that is taken, and off its neighbour", () => {
  const box = (left, top) => ({
    ...{ left, top },
    ...{ right: left + 80, bottom: top + 40 },
  });
  const corner = { left: 0, right: 0.35, top: 0, bottom: 0.18 };
  const placed = placeWords(
    [{ box: box(100, 20) }, { box: box(110, 20) }],
    400,
    300,
    { taken: [corner] },
  ).map((p) => p[2]);
  for (const word of placed)
    assert.ok(word.left >= 140 || word.top >= 54, "it covers the score");
  const [a, b] = placed;
  const gap = Math.max(
    ...[a.left - b.right, b.left - a.right],
    ...[a.top - b.bottom, b.top - a.bottom],
  );
  assert.ok(gap > 10, "two words read as one");
});

test("four words at once find room on a phone", () => {
  // A knock-out in a round that pays both teams for three places.
  const at = (left, top, wide, tall = 62) => ({
    box: { left, top, right: left + wide, bottom: top + tall },
  });
  const words = [
    at(190, 170, 84),
    at(62, 180, 88),
    at(282, 252, 88),
    at(300, 252, 88),
  ];
  const boxes = placeWords(words, 480, 566, {
    ...{ left: 0.02, right: 0.02, top: 0.13, bottom: 0.42 },
  }).map((p) => p[2]);
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(0, i)) assert.ok(apart(a, b));
});

test("a word keeps its side while the camera moves", () => {
  const words = [{}, {}];
  const sides = new Set();
  // The second word slides past the middle of the first.
  for (let x = 90; x < 210; x += 5) {
    words[0].box = { left: 150, right: 230, top: 100, bottom: 140 };
    words[1].box = { left: x, right: x + 80, top: 119, bottom: 159 };
    placeWords(words, 400, 300);
    sides.add(words[1].side);
  }
  assert.equal(sides.size, 1);
});
