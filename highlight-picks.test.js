import test from "node:test";
import assert from "node:assert/strict";
import { highlights, reelFor } from "./highlight-picks.js";
import { playPoint } from "./highlight-camera.js";

// A small capture in the same delta format used for archived matches.
// No agent, board simulation, clock or model calls are involved here.
function tape(id, count = 12, mode = "hill") {
  const seats = Object.fromEntries(
    ["A1", "B1", "A2", "B2"].map((id, i) => [
      i,
      {
        id,
        team: id[0],
        name: "Player " + id,
        model: { tier: "standard" },
        pos: [i, 2],
      },
    ]),
  );
  const first = {
    seats,
    activeSeat: "A1",
    phase: "playing",
    score: { A: 0, B: 0 },
    aboard: 0,
    owners: [null],
  };
  return {
    id,
    initial: { board: { mode, zones: [{ name: "Terminal" }] } },
    deltas: [first, ...Array.from({ length: count }, () => ({}))],
    events: Array.from({ length: count }, (_, i) => ({
      seq: i + 1,
      round: 1,
      seat: "A1",
      action: "east",
    })),
    public: [],
  };
}

test("a reel uses captured results, objective changes and multiple different games", () => {
  const over = tape("upset");
  const seats = over.deltas[0].seats;
  seats[0].model.tier = "small";
  over.deltas[12] = { phase: "ended", winner: "A", score: { A: 3, B: 2 } };
  over.events[1].action = "trample";
  const bus = tape("bus", 11, "escort");
  bus.deltas[11] = { aboard: 4 };
  const flag = tape("flag", 7, "ctf");
  flag.deltas[7] = { score: { A: 1, B: 0 } };
  const dom = tape("takeover", 9, "dom");
  dom.deltas[9] = { owners: ["B"] };
  const plays = [over, bus, flag, dom].map((tape) => ({
    tape,
    url: "/replay/" + tape.id,
  }));
  const original = structuredClone(plays);
  const reel = reelFor(plays, 4);
  assert.deepEqual(
    reel.map((p) => p.clip.category),
    ["Upset", "Capture", "Boarding", "Takeover"],
  );
  assert.equal(reel.at(-1).clip.title, "Team B takes Terminal");
  assert.deepEqual(plays, original);
  delete seats[0].model;
  assert.equal(highlights(over)[0].category, "Photo finish");
});

test("clips include the exchange that set up a play and never grab a future reply", () => {
  const saved = tape("calls", 4);
  const call = (seat, seq, text) => ({ seat, seq, text, channel: "Team" });
  saved.public = [
    call("A2", 0, "Pass?"),
    call("A1", 2, "On it"),
    call("B1", 3, "Wrong channel"),
  ];
  saved.events[2].action = "handoff";
  saved.booth = [
    { seq: 4, channel: "Booth", host: "color", text: "A later play" },
  ];
  const [play] = highlights(saved);
  assert.equal(play.start, 0);
  assert.equal(play.end, 3);
  assert.equal(play.quote, "On it");
  assert.equal(play.speaker, "Player A1");
  assert.equal(play.category, "Relay");
  saved.events[2].action = "east";
  delete saved.booth;
  assert.equal(highlights(saved)[0].category, "On comms");
  saved.public = saved.public.slice(1);
  assert.deepEqual(highlights(saved), []);
});

test("recorded booth picks and multi-tag plays stay short and separate", () => {
  const saved = tape("tags", 18);
  saved.events[0].disabled = ["B1"];
  saved.events[1].disabled = ["B1", "B2"];
  saved.events[3].action = "throw";
  saved.booth = [
    { seq: 16, channel: "Booth", host: "color", text: "The box has a plan." },
  ];
  const list = highlights(saved);
  assert.equal(list.length, 2);
  assert.equal(list[0].title, "Player B1 + Player B2 out");
  assert.equal(list[1].quote, "The box has a plan.");
  assert.ok(list[1].start > list[0].end);
  assert.ok(
    list.every((p) => p.end <= saved.events.length && p.end - p.start <= 8),
  );
  assert.deepEqual(highlights(saved, 1), list.slice(0, 1));
  delete saved.booth;
  assert.deepEqual(highlights(saved), list.slice(0, 1));
});

test("timeouts and no-op turns alone cannot earn a highlight", () => {
  const saved = tape("quiet");
  for (const e of saved.events) e.action = "wait";
  saved.deltas[11] = { score: { A: 1, B: 0 } };
  saved.deltas[12] = { phase: "ended", winner: "A" };
  saved.events[11].timeout = true;
  assert.deepEqual(highlights(saved), []);
});

test("replays show the move's landing deck even when the next seat is upstairs", () => {
  const frame = {
    activeSeat: "B1",
    seats: [
      { id: "A1", pos: [4, 2] },
      { id: "B1", pos: [2, 1, 1] },
    ],
    lastEvent: { seat: "A1", from: [3, 2], to: [4, 2] },
  };
  assert.deepEqual(playPoint(frame), [4, 2]);
  assert.deepEqual(playPoint(frame, true), [2, 1, 1]);
  delete frame.lastEvent.to;
  assert.deepEqual(playPoint(frame), [4, 2]);
  frame.seats[0].pos = null;
  assert.deepEqual(playPoint(frame), [3, 2]);
});
