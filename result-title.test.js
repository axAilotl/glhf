import test from "node:test";
import assert from "node:assert/strict";
import { matchResult, openTitle } from "./result-title.js";

test("a list can leave out the result of every kind of match", () => {
  const score = { A: 12, B: 7 };
  const ends = [
    ...["hill", "ctf", "dom"].flatMap((mode) =>
      ["A", "B", "draw"].map((winner) => ({ mode, winner, score })),
    ),
    ...["escort", "drill", "overtime"].flatMap((mode) =>
      ["A", "loss"].map((winner) => ({ mode, winner, aboard: 3, round: 14 })),
    ),
    ...["A", "G", "L", "draw"].map((winner) => ({
      mode: "rumble",
      winner,
      round: 12,
    })),
  ];
  for (const end of ends)
    for (const names of ["Quill vs Raven", "Us · A wins 3–2 vs Team · Two"]) {
      const title = names + " · " + matchResult(end);
      assert.equal(openTitle({ title, auto: true }), names, title);
      // Somebody typed this one.
      assert.equal(openTitle({ title }), title);
    }
  const title = "How B wins 3–7";
  assert.equal(openTitle({ title, auto: true }), title);
});
