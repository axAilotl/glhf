import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, expireTurn } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { publication } from "./publication.js";
for (const mode of ["hill", "ctf", "dom", "escort"])
  test(
    mode +
      " recorded steps, score, public chat and final timeout are public-only",
    () => {
      const r = lobbyState({ hostSeat: null, generate: { mode }, opener: "A" });
      for (const seat of r.state.seats)
        seatRequest(r, seat.id, false, "ready", { revision: r.revision });
      const initial = seatRequest(r, "host", false, "launch", {
        revision: r.revision,
      });
      const entries = [{ delta: initial.initial }];
      seatRequest(r, "A1", false, "say", { text: "Private" });
      seatRequest(r, "A2", false, "say", { channel: "All", text: "Banana" });
      while (r.deadline) entries.push(...expireTurn(r, r.deadline));
      const clip = matchTape(r, entries);
      const record = publication("replay", { title: "Shipping", data: clip });
      const frames = Array.from(matchFrames(record.data));
      assert.equal(frames.length, clip.deltas.length);
      assert.equal(frames.at(-1).lastEvent.timeout, true);
      assert.deepEqual(frames.at(-1).score, r.state.score);
      assert.deepEqual(frames.at(-1).seats, r.state.seats);
      assert.equal(record.data.public[0].text, "Banana");
      assert.ok(!JSON.stringify(record).includes("Private"));
      assert.equal(
        publication("map", { title: "Home", data: r.state.board }).data.hash,
        r.state.board.hash,
      );
      assert.throws(() =>
        normalizeMatchTape({
          ...clip,
          events: Array(4097).fill(clip.events[0]),
        }),
      );
      assert.throws(() =>
        normalizeMatchTape({ ...clip, public: [{ channel: "Team" }] }),
      );
    },
  );
test("a 4,096-event capture fits the upload limit and cannot carry private data or navigation", () => {
  const r = lobbyState({ duel: true });
  for (const id of ["host", "B1"])
    seatRequest(r, id, false, "ready", { revision: r.revision });
  const { initial } = seatRequest(r, "host", false, "launch", {
    revision: r.revision,
  });
  const entries = [{ delta: initial }];
  while (r.deadline) entries.push(...expireTurn(r, r.deadline));
  const clip = matchTape(r, entries);
  const count = 4096 - clip.events.length;
  const moves = Array.from({ length: count }, () => ({
    ...clip.events[0],
    timeout: undefined,
    action: "swap",
    message: "Kit change",
    private: "omit",
  }));
  clip.events = [...moves, ...clip.events].map((event, i) => ({
    ...event,
    seq: i + 1,
    revision: i + 10,
  }));
  clip.deltas.splice(
    1,
    0,
    ...Array(count).fill({
      hostSeat: "A1",
      invites: {},
      comms: [{ text: "omit" }],
    }),
  );
  const clean = normalizeMatchTape(clip);
  assert.equal(clean.events.length, 4096);
  assert.ok(!JSON.stringify(clean).includes("omit"));
  assert.ok(new TextEncoder().encode(JSON.stringify(clean)).length < 3000000);
  clip.deltas[0].owners = ["Unexpected owner"];
  assert.throws(() => normalizeMatchTape(clip));
});
