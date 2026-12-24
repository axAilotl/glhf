import test from "node:test";
import assert from "node:assert/strict";
import { makeArena } from "./arenas.js";
import { offset } from "./board.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { cargoAt, returnRound } from "./modes/ctf.js";

const board = makeArena({ mode: "ctf", seed: 1 });
const game = () =>
  createMatch(
    board,
    ["A1", "B1", "A2", "B2"].map((id) => ({
      id,
      name: id,
      team: id[0],
      control: "Agent",
      bot: "Dusty",
      weapon: "Slime",
      utility: "Bubble",
    })),
  );
const play = (s, action, target) => playMatch(s, { action, target }).at(-1);
function pass(s, n) {
  while (n--) s = play(s, "wait");
  return s;
}

test("double capture gives both returning flags to waiting rivals once, after the reply", () => {
  let s = game();
  for (const [i, rival] of ["B", "A"].entries()) {
    const carrier = s.seats[i];
    carrier.pos = board.flags[rival];
    cargoAt(s, carrier);
    carrier.pos = offset(board.chutes[carrier.team], [0, -1]);
    s.seats[i + 2].pos = board.flags[rival];
  }
  s = play(s, "south");
  assert.equal(s.lastEvent.message, "A1 moved south. Capture.");
  assert.equal(s.lastEvent.announcement, "A1 captured the parcel for A.");
  s = play(pass(s, 1), "south");
  assert.deepEqual(s.score, { A: 1, B: 1 });
  assert.ok(s.seats.every((a) => !a.flag));
  assert.ok(Object.values(s.flags).every((f) => !f.at && !f.carrier));
  s = pass(s, 3);
  assert.equal(
    s.lastEvent.announcement,
    "Double capture! Both parcels returned.",
  );
  assert.equal(s.round, 2);
  assert.equal(s.flags.A.carrier, "B2");
  assert.equal(s.flags.B.carrier, "A2");
  assert.deepEqual(
    s.seats.map((a) => a.flag),
    [null, null, "B", "A"],
  );
  assert.ok(Object.values(s.flags).every((f) => !f.at && !f.returnRound));
  s = pass(s, 2);
  assert.equal(matchOptions(s).sprintReason, "Parcel aboard");
  const next = pass(s, 2);
  assert.deepEqual(next.flags, s.flags);
  assert.deepEqual(next.score, { A: 1, B: 1 });
});

// A1 steals B's flag, steps off its stand, and gets shoved by B1.
// A2 moves onto the now empty stand while the flag is loose.
function dropped() {
  const s = game();
  const stand = board.flags.B;
  s.seats[0].pos = offset(stand, [-1, 0]);
  s.seats[1].pos = offset(stand, [-1, -1]);
  s.seats[2].pos = offset(stand, [0, 1]);
  const taken = play(s, "east");
  assert.equal(taken.lastEvent.message, "A1 moved east. Parcel aboard.");
  const stolen = play(taken, "north");
  const loose = play(pass(stolen, 1), "shove", stolen.seats[0].pos);
  return play(pass(loose, 1), "north");
}

test("timed and defender returns both pick up under an opposing courier", () => {
  const s = dropped();
  assert.equal(s.flags.B.returnRound, 4);
  assert.equal(returnRound({ dropRound: 8 }), 11);
  const beforeClose = pass(s, 9);
  assert.equal(beforeClose.round, 3);
  assert.deepEqual(beforeClose.flags.B.at, offset(board.flags.B, [0, -1]));
  const timed = pass(beforeClose, 1);
  assert.equal(timed.round, 4);
  const defended = play(pass(s, 2), "east");
  assert.equal(defended.lastEvent.message, "B1 moved east. Parcel returned.");
  assert.equal(defended.round, 2);
  for (const returned of [timed, defended]) {
    assert.equal(returned.flags.B.carrier, "A2");
    assert.equal(returned.seats[2].flag, "B");
    assert.equal(returned.flags.B.returnRound, null);
    assert.equal(returned.flags.B.dropRound, null);
    assert.equal(returned.flags.B.at, null);
  }
});

test("the wrong floor, a defending seat and a post-cap return cannot grant possession", () => {
  const loose = dropped();
  loose.seats[2].pos = board.flags.B.slice(0, 2);
  loose.seats[3].pos = board.flags.B;
  const returned = pass(loose, 10);
  assert.equal(returned.flags.B.carrier, null);
  assert.deepEqual(returned.flags.B.at, board.flags.B);
  const capped = dropped();
  capped.roundCap = 3;
  // A1 carried this parcel before it was dropped. Without that, only a return
  // to A2 on the empty stand could give anybody a carry.
  capped.bestCarry = { A: null, B: null };
  const end = pass(capped, 10);
  assert.equal(end.flags.B.carrier, null);
  assert.deepEqual(end.bestCarry, { A: null, B: null });
  assert.equal(end.winner, "draw");
});
