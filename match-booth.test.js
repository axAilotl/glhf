import assert from "node:assert/strict";
import test from "node:test";
import { boothLine } from "./match-booth.js";
import { privateLobby } from "./agent-games.js";
import { seatRequest } from "./match-room.js";
import { playMatch } from "./match.js";
import { anyKit, readySeat } from "./any-kit.js";

function hill() {
  const r = privateLobby({
    ...anyKit,
    mode: "hill",
    duel: true,
    seed: 1,
    name: "Carbon",
  });
  readySeat(r, "B1", true);
  const state = r.state;
  state.seats[0].pos = [12, 4];
  state.seats[1].pos = [11, 4];
  return state;
}

test("the Booth calls a shove off a contested point without speaking for a player", () => {
  const s = hill(),
    after = playMatch(s, { action: "shove", target: [11, 4] }).at(-1);
  Object.assign(after.lastEvent, { seq: 28, round: s.round });
  const copy = structuredClone(after);
  const line = boothLine(after, s);
  assert.equal(line.channel, "Booth");
  assert.equal(line.seat, "Booth");
  assert.equal(line.seq, 28);
  assert.match(line.text, /Carbon cleared the tie at Returns/);
  assert.deepEqual(after, copy);
  assert.equal(boothLine({ ...after, selfSeat: "B1" }, s), undefined);
  for (const channel of ["All", "Team"]) {
    assert.ok(
      boothLine(
        {
          ...after,
          comms: [{ text: "Line", round: s.round, seq: 27, channel }],
        },
        s,
      ),
    );
  }
  assert.equal(
    boothLine(
      {
        ...after,
        comms: [{ text: "Line", round: s.round, seq: 27, channel: "Picket" }],
      },
      s,
    ),
    undefined,
  );
  after.lastEvent.note = "Taking Returns for the point.";
  assert.equal(boothLine(after, s), undefined);
});

test("no Booth on cursor-only updates, missed turns or the opening frame", () => {
  const s = hill();
  assert.equal(boothLine(s), undefined);
  const after = playMatch(s, { action: "wait" }).at(-1);
  after.lastEvent.timeout = true;
  assert.equal(boothLine(after, s), undefined);
});
