import test from "node:test";
import assert from "node:assert/strict";
import { makeArena } from "./arenas.js";
import { returnMarks, returnNote, returnTiles } from "./match-return.js";

test("one set of return marks is in use at a time, and it is the one the rules use", () => {
  const board = makeArena({
    recipe: "packing",
    mode: "hill",
    size: "grand",
    seed: 4,
    movementVersion: 2,
  });
  assert.equal(board.returns.A.length, 3);
  const used = new Set();
  for (let round = 1; round <= board.roundCap; round++) {
    const marks = returnMarks({ board, round });
    for (const team of ["A", "B"]) {
      const live = marks.filter((m) => m.now && m.team === team);
      assert.deepEqual(
        live.map((m) => m.at),
        returnTiles({ board, round }, team),
      );
      used.add(team + live.map((m) => m.at).join("/"));
    }
    // No tile is marked twice for one team.
    const keys = marks.map((m) => m.team + m.at);
    assert.equal(new Set(keys).size, keys.length);
  }
  assert.ok(used.size > 2, "the set in use changes during the match");
  assert.deepEqual(returnMarks({ board: { pads: board.pads }, round: 1 }), []);
});

test("the feed says who is back and where", () => {
  const seats = [{ id: "B2", pos: [5, 9] }];
  const place = (p) => "L0 · " + p.slice(0, 2);
  assert.equal(
    returnNote({ seats, lastEvent: { respawn: "B2" } }, place),
    "B2 is back at L0 · 5,9.",
  );
  assert.equal(
    returnNote(
      {
        seats: [...seats, { id: "A1", pos: null }],
        lastEvent: { returned: ["A1"], respawn: "B2" },
      },
      place,
    ),
    "A1 came back and was knocked out again. B2 is back at L0 · 5,9.",
  );
  assert.equal(returnNote({ seats, lastEvent: { seat: "B2" } }, place), "");
  assert.equal(returnNote({ seats, lastEvent: null }, place), "");
});
