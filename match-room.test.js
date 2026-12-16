import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, expireTurn, seatView } from "./match-room.js";
const start = () => {
  const r = lobbyState({
    hostSeat: "A1",
    controls: { A2: "Agent", B2: "Agent" },
    opener: "A",
  });
  const call = (who, name, args = {}) =>
    seatRequest(
      r,
      who,
      "Agent" === r.state.seats.find((x) => x.id === who)?.control,
      name,
      { revision: r.revision, ...args },
    );
  return { r, call };
};
test("ready, isolated authority, expiry once and rotated rematch", () => {
  const { r, call } = start();
  assert.throws(() => call("B1", "launch"));
  assert.throws(() => call("host", "launch"));
  call("A2", "set_name", { name: "Pallet Jack" });
  for (const id of ["host", "B1", "A2", "B2"])
    call(id, "ready", { ready: true });
  call("host", "launch");
  assert.equal(r.state.activeSeat, "A1");
  assert.throws(() => call("B1", "play", { action: "wait" }));
  assert.throws(() => call("watch", "play", { action: "wait" }));
  assert.throws(() => call("host", "play", { seat: "B1", action: "wait" }));
  const rev = r.revision,
    deadline = r.deadline;
  call("A2", "say", { text: "private" });
  assert.equal(rev, r.revision);
  assert.equal(deadline, r.deadline);
  assert.equal(seatView(r, "B1", {}).comms.length, 0);
  assert.equal(seatView(r, "host", {}).comms.length, 1);
  assert.equal(seatView(r, "watch", {}).selfSeat, null);
  const t = expireTurn(r, deadline);
  assert.equal(t.length, 1);
  assert.equal(r.state.turnIndex, 2);
  assert.equal(expireTurn(r, deadline).length, 0);
  assert.throws(() => call("host", "play", { revision: rev, action: "wait" }));
  while (r.state.phase === "playing")
    call(r.state.activeSeat === "A1" ? "host" : r.state.activeSeat, "play", {
      action: "wait",
    });
  const hash = r.state.board.hash;
  call("host", "rematch", { swap: true });
  assert.equal(r.state.board.hash, hash);
  assert.equal(r.hostSeat, "B1");
  assert.equal(r.opener, "B");
});
test("compact duels price two seats, alternate, and reopen as a two-seat recording", async () => {
  const { matchTape, normalizeMatchTape, matchFrames } =
    await import("./match-tape.js");
  const r = lobbyState({ duel: true });
  assert.equal(r.state.seats.length, 2);
  assert.throws(() => lobbyState({ duel: true, generate: { mode: "ctf" } }));
  for (const who of ["host", "B1"])
    seatRequest(r, who, false, "ready", { revision: r.revision });
  const frames = [
    {
      delta: seatRequest(r, "host", false, "launch", { revision: r.revision })
        .initial,
    },
  ];
  while (r.deadline) frames.push(...expireTurn(r, r.deadline));
  const states = Array.from(
    matchFrames(normalizeMatchTape(matchTape(r, frames))),
  );
  assert.equal(states.length, 31);
  assert.deepEqual(
    states.slice(0, 4).map((s) => s.activeSeat),
    ["A1", "B1", "A1", "B1"],
  );
});

test("agent seed-only rerolls keep lobby mode and footprint without modifying it in preview", () => {
  const r = lobbyState({
    generate: {
      recipe: "merger",
      size: "compact",
      mode: "ctf",
      theme: "server",
      density: "dense",
    },
  });
  const before = structuredClone(r);
  const args = { revision: r.revision, generate: { seed: 42 } };
  const { mapPreview } = seatRequest(r, "host", false, "edit_map", args);
  assert.deepEqual(r, before);
  for (const key of ["recipe", "mode", "theme", "density", "size"])
    assert.equal(mapPreview[key], before.state.board[key]);
  seatRequest(r, "host", false, "edit_map", { ...args, preview: false });
  assert.deepEqual(r.state.board, mapPreview);
});

test("seed-only edits keep a host's locked rooms unless explicitly released", () => {
  const r = lobbyState({ generate: { mode: "hill", seed: 2 } });
  const board = { ...r.state.board, locks: [9] };
  seatRequest(r, "host", false, "edit_map", {
    revision: r.revision,
    board,
    preview: false,
  });
  for (const locks of [undefined, []]) {
    const generate = { seed: 3, ...(locks ? { locks } : {}) };
    const { mapPreview } = seatRequest(r, "host", false, "edit_map", {
      revision: r.revision,
      generate,
    });
    assert.deepEqual(mapPreview.locks, locks ?? [9]);
  }
});
