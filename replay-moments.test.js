import test from "node:test";
import assert from "node:assert/strict";
import { replayMoments } from "./replay-moments.js";
import { apart, match, put } from "./test-room.js";

test("the list keeps a player's note and the score from who hasn't seen the end", () => {
  const m = match("hill", null, (s, seats) => put(seats, apart));
  const { room } = m;
  const frames = [{ ...room.state, lastEvent: null }];
  frames.push(m.play("wait", undefined, "We win this 5 to 3 from here.")[1]);
  const [point] = room.state.board.zones[room.state.zoneIndex].tiles;
  room.state.seats.find((a) => a.id === "B1").pos = point;
  while (room.state.round < 2) frames.push(m.play("wait")[1]);
  const list = replayMoments(frames);
  assert.deepEqual(
    list.map((x) => x.label),
    ["Start", "We win this 5 to 3 from here.", "0 – 1"],
  );
  assert.deepEqual(
    list.map((x) => x.blind),
    ["Start", "A1 note", "Score"],
  );
});
