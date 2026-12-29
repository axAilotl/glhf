import assert from "node:assert/strict";
import test from "node:test";
import { boothLine } from "./match-booth.js";
import { moments } from "./fixtures/moments.js";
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

test("a knock-out is called when the robot stands again in the same step", () => {
  const [before, after] = moments["only out"];
  const back = after.seats.find((a) => a.id === after.lastEvent.respawn);
  assert.deepEqual(after.lastEvent.disabled, [back.id]);
  assert.ok(back.hp > 0);
  const heard = (seq) =>
    boothLine({ ...after, lastEvent: { ...after.lastEvent, seq } }, before)
      .text;
  const lines = [1, 2, 3].map(heard);
  for (const text of lines) {
    assert.ok(text.startsWith(back.name + " is down. "), text);
    assert.match(text, /next turn/i);
  }
  // Not the same sentence for every knock-out of a match.
  assert.equal(new Set(lines).size, 3);
});

test("a blow that takes out several robots names all of them", () => {
  const said = (name) => {
    const [before, after] = moments[name];
    const lost = after.lastEvent.disabled.map(
      (id) => after.seats.find((a) => a.id === id).name,
    );
    const { text } = boothLine(after, before);
    for (const one of lost) assert.ok(text.includes(one), text);
    return text;
  };
  assert.match(
    said("clears the point and a teammate"),
    / are down, with a robot out on each side\.$/,
  );
  assert.match(said("two out for a teammate"), / are down at once\.$/);
});

test("a rumble's calls tell the closing floor from a blow", () => {
  const ids = [..."ABCDEFGH"].map((side) => side + 1);
  // The longest name a player can choose.
  const seat = (id) => ({ id, team: id[0], name: id.padEnd(24, "~"), hp: 2 });
  const before = { mode: "rumble", seats: ids.map(seat), board: { zones: [] } };
  const heard = (lastEvent, change = {}) => {
    const seats = before.seats.map((a) => ({ ...a, ...change[a.id] }));
    const event = {
      seat: "H1",
      action: "wait",
      round: 6,
      seq: 9,
      ...lastEvent,
    };
    const line = boothLine({ ...before, seats, lastEvent: event }, before);
    assert.ok(line.text.length <= 160, line.text);
    return line.text.replace(/~+/g, "");
  };
  const down = { hp: 0, out: false },
    out = { hp: 0, out: true };
  // Back on its feet in the same step, it was taken all the same.
  assert.equal(heard({ closed: ["A1"] }), "The closing floor takes A1.");
  assert.equal(
    heard({ closed: ["C1"] }, { C1: out }),
    "The closing floor takes C1. No redeploys left.",
  );
  assert.equal(
    heard({ closed: ["A1", "G1", "H1"] }, { A1: down, G1: down }),
    "The closing floor takes A1, G1 and H1.",
  );
  assert.equal(heard({ closed: ids }), "The closing floor takes 8 robots.");
  assert.equal(
    heard({ disabled: ["B1"] }, { B1: out }),
    "B1 is down. No redeploys left.",
  );
  // A blow has a name to it. One robot's own mistake has none.
  assert.equal(
    heard({ disabled: ["B1"], action: "use" }, { B1: down }),
    "H1 knocks out B1.",
  );
  assert.equal(
    heard({ disabled: ["H1"], action: "use" }, { H1: down }),
    "H1 is down.",
  );
  assert.equal(
    heard({ disabled: ["B1", "C1"] }, { B1: down, C1: down }),
    "B1 and C1 are down.",
  );
  assert.equal(
    heard({ disabled: ["B1", "C1"], closed: ["D1"] }, { D1: out }),
    "B1 and C1 are down. The closing floor takes D1. No redeploys left.",
  );
  assert.equal(
    heard({ disabled: ["B1"], closed: ["C1", "D1", "E1"] }, { B1: down }),
    "B1 is down. The closing floor takes 3 robots.",
  );
});

test("a parcel that a knock-out sets loose is part of the call", () => {
  const [before, after] = structuredClone(moments["only cargo"]);
  const flag = after.flags.A;
  const carrier = before.seats.find((a) => a.flag);
  assert.ok(!flag.carrier && flag.dropRound);
  after.lastEvent.disabled = [carrier.id];
  const call = (away) => {
    const twoOut = [before, after].map((s) => ({
      ...s,
      flags: { ...s.flags, B: { ...s.flags.B, carrier: away } },
    }));
    return boothLine(twoOut[1], twoOut[0]).text;
  };
  assert.equal(call(null), carrier.name + " is down. The parcel is loose.");
  // With both parcels out there, it says which.
  assert.equal(
    call("A2"),
    carrier.name + " is down. The Team A parcel is loose.",
  );
});

test("a delivery names who brought it, and the turns the other team has left", () => {
  const [start] = moments["only cargo"];
  const { chutes } = start.board;
  const call = (more, seats = {}) => {
    const s = {
      ...start,
      ...{ round: 5, roundCap: 20, phase: "playing", turnIndex: 27 },
      score: { A: 2, B: 0 },
      seats: start.seats.map((a) => ({ ...a, pos: null, ...seats[a.id] })),
      ...more,
    };
    s.lastEvent = { ...start.lastEvent, seat: s.activeSeat, action: "wait" };
    return boothLine(s, { ...s, score: { ...s.score, A: s.score.A - 1 } }).text;
  };
  // Third turn of six. Of team B only two act before the bell, because the
  // seats after it belong to the next round.
  const nextSeats = ["B2", "A3", "B3", "A1", "B1"];
  const turn = { activeSeat: "A2", nextSeats };
  const home = { A3: { pos: chutes.A, name: "Carrier" } };
  // Whoever stands on the chute banked it, whoever's turn it is.
  assert.equal(
    call(turn, home),
    "Carrier banks the parcel. The score is 2 to 0. Team B still has 2 turns this round.",
  );
  assert.match(
    call({ ...turn, activeSeat: "B2", nextSeats: ["A3", "B3"], turnIndex: 28 }),
    / Team B still has 2 turns this round\.$/,
  );
  assert.match(
    call({ activeSeat: "A3", nextSeats: ["B3", "A1"], turnIndex: 29 }, home),
    / Team B still has 1 turn this round\.$/,
  );
  // Nothing about turns when they have none, when it is level or at the end.
  const plain = "Carrier banks the parcel. The score is ";
  for (const [more, score] of [
    [{ activeSeat: "A3", nextSeats: ["B1"], turnIndex: 30 }, "2 to 0."],
    [{ ...turn, score: { A: 1, B: 1 } }, "1 to 1."],
    [{ ...turn, phase: "ended" }, "2 to 0."],
  ])
    assert.equal(call(more, home), plain + score);
  // Nobody on the chute any more: no name is better than a wrong one.
  assert.match(call(turn), /^Parcel banked\. The score is 2 to 0\./);
});

test("no Booth on cursor-only updates, missed turns or the opening frame", () => {
  const s = hill();
  assert.equal(boothLine(s), undefined);
  const after = playMatch(s, { action: "wait" }).at(-1);
  after.lastEvent.timeout = true;
  assert.equal(boothLine(after, s), undefined);
});
