// Plays that no knock-out goes with: a handoff, a parcel that comes loose or
// goes home, and a swap that takes the point. Each runs through a real room.
import test from "node:test";
import assert from "node:assert/strict";
import { moments } from "./fixtures/moments.js";
import { moment } from "./highlight-picks.js";
import { landing } from "./landing.js";
import { playCalls } from "./play-calls.js";
import { directReplay } from "./replay-plan.js";
import { apart, match, put } from "./test-room.js";

const carry = (s, a, team) => {
  a.flag = team;
  Object.assign(s.flags[team], { at: null, carrier: a.id });
};
// The recorded round decides which version comes up. Try them all.
const heard = (pair) =>
  Array.from({ length: 12 }, (_, round) =>
    playCalls(
      pair.map((s) => ({ ...s, round, roundCap: 99 })),
      [],
    ).map((c) => c.text),
  ).flat();
const name = (s, id) => s.seats.find((a) => a.id === id).name;

test("a handoff is a play, and the call names who has the parcel now", () => {
  const m = match("ctf", null, (s, seats) => {
    put(seats, { ...apart, A2: [5, 6] });
    seats.A2.accept = true;
    carry(s, seats.A1, "B");
  });
  const pair = m.play("handoff", [5, 6]);
  const { play, size, landed } = landing(...pair);
  assert.deepEqual([play, size, landed], ["Relay", 2, true]);
  const texts = heard(pair);
  assert.ok(texts.length >= 8);
  for (const text of texts) assert.ok(text.includes(name(m.last, "A2")), text);
});

test("a parcel knocked out of a robot's hands is called, and named if both are out", () => {
  const pair = moments["only cargo"];
  assert.equal(landing(...pair).play, "Loose parcel");
  const both = pair.map((s) => ({
    ...s,
    flags: { ...s.flags, B: { ...s.flags.B, at: null, carrier: "A2" } },
  }));
  const alone = both.map((s) => ({
    ...s,
    flags: { ...s.flags, B: { ...s.flags.B, carrier: null } },
  }));
  for (const [frames, says] of [
    [both, /Team A parcel/],
    [alone, /(?<!Team A )parcel/],
  ]) {
    const texts = heard(frames);
    assert.ok(texts.length >= 8);
    for (const text of texts) assert.match(text, says);
  }
});

test("a carrier who goes down is called with the parcel on the floor", () => {
  const m = match("ctf", { weapon: "Boomer" }, (s, seats) => {
    put(seats, apart);
    seats.B1.hp = 1;
    carry(s, seats.B1, "A");
  });
  const texts = heard(m.play("use", [8, 5]));
  assert.ok(texts.length >= 8);
  for (const text of texts) {
    assert.ok(text.includes(name(m.last, "B1")), text);
    assert.match(text, /parcel|carrier|dropped/i);
  }
});

test("a touch that sends the parcel home is called", () => {
  const m = match("ctf", null, (s, seats) => {
    put(seats, apart);
    Object.assign(s.flags.A, {
      at: [6, 5],
      carrier: null,
      dropRound: s.round,
      returnRound: s.round + 3,
    });
  });
  const pair = m.play("east");
  assert.equal(m.last.flags.A.dropRound, null);
  assert.deepEqual(landing(...pair).play, "Parcel back");
  const texts = heard(pair);
  assert.ok(texts.length >= 8);
  for (const text of texts) assert.match(text, /parcel/);
});

test("the swap that wins the match is slow and seen twice, not the wait that ends it", () => {
  const m = match("hill", null, (s, seats) => put(seats, apart));
  while (m.room.state.activeSeat !== "B2") m.play("wait");
  const { state } = m.room;
  const [point] = state.board.zones[state.zoneIndex].tiles;
  const [x, y] = point;
  const seats = Object.fromEntries(state.seats.map((a) => [a.id, a]));
  put(seats, { ...apart, B2: [x + 4, y], A1: point });
  seats.B2.utility = "Transpose";
  state.roundCap = state.round;
  const frames = [m.play("swap")[1]];
  frames.push(m.play("use_utility", point)[1]);
  const swap = frames.length - 1;
  while (m.room.state.phase === "playing") frames.push(m.play("wait")[1]);
  assert.equal(m.last.winner, "B");
  assert.equal(landing(frames[swap - 1], frames[swap]).play, "Swap");

  const plays = frames
    .flatMap((s, end) => {
      const found = end && moment(s, frames[end - 1]);
      return found ? [{ score: found[0], category: found[1], end }] : [];
    })
    .sort((a, b) => b.score - a.score);
  assert.equal(plays[0].category, "Photo finish");
  assert.equal(plays[0].end, frames.length - 1);
  const { entries } = directReplay(frames, { plays });
  assert.ok(entries[swap].slow && entries[swap].replay);
  assert.ok(entries.every((e, i) => i === swap || (!e.slow && !e.replay)));
  const texts = heard(frames.slice(swap - 1, swap + 1));
  assert.ok(texts.length >= 8);
  for (const text of texts) {
    assert.ok(text.includes(name(m.last, "B2")), text);
    assert.ok(text.includes(name(m.last, "A1")), text);
  }
});
