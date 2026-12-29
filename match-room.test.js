import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, expireTurn, seatView } from "./match-room.js";
import { equip, readySeat } from "./any-kit.js";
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
  call("B2", "set_name", { name: "Pallet Jack" });
  call("A2", "set_name", { name: "pallet jack" });
  assert.deepEqual(
    r.state.seats.filter((a) => a.id[1] === "2").map((a) => a.name),
    ["pallet jack 2", "Pallet Jack"],
  );
  // Sending the same name again keeps it.
  call("B2", "set_name", { name: "Pallet Jack" });
  assert.equal(r.state.seats.find((a) => a.id === "B2").name, "Pallet Jack");
  assert.throws(() => call("A2", "ready"), /Choose bot, weapon and utility/);
  for (const id of ["A2", "B2"]) equip(r, id);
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
  for (const who of ["host", "B1"]) readySeat(r, who, false);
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

test("rejected gameplay cannot publish chat and accepted lines share limits and team visibility", () => {
  const r = lobbyState({
    hostSeat: null,
    opener: "A",
    controls: { A1: "Agent", A2: "Agent", B1: "Agent", B2: "Agent" },
  });
  for (const { id } of r.state.seats) readySeat(r, id, true);
  seatRequest(r, "host", false, "launch", { revision: r.revision });
  const me = seatView(r, "A1");
  const route = me.options.routes.find((o) => o.steps.length === 2);
  const play = {
    revision: r.revision,
    action: "move_path",
    steps: route.steps,
    teamCall: "Cover the lift",
    quip: "Your battery is showing.",
    note: "Need the upper meeting.",
  };
  assert.throws(() =>
    seatRequest(r, "A1", true, "play", { ...play, steps: ["sideways"] }),
  );
  assert.equal(r.comms.length, 0);
  const res = seatRequest(r, "A1", true, "play", play);
  assert.equal(res.deltas.length, 2);
  assert.deepEqual(
    r.comms.map((c) => c.seq),
    [1, 1],
  );
  assert.deepEqual(
    seatView(r, "B2").comms.map((c) => c.channel),
    ["All"],
  );
  assert.equal(seatView(r, "A2").comms.length, 2);
  assert.equal(seatView(r, "watch").comms.length, 2);
  assert.throws(
    () => seatRequest(r, "A1", true, "say", { text: "Cover the lift" }),
    /Duplicate Team/,
  );
  assert.deepEqual(seatView(r, "A1").canSend, {
    quip: true,
    teamCall: true,
    ping: true,
  });
  const pass = seatRequest(r, "A1", true, "play", {
    ...play,
    action: "wait",
    steps: undefined,
    revision: r.revision,
  });
  assert.deepEqual(pass.moveResult.alreadySent, ["teamCall", "quip"]);
  assert.equal(r.comms.length, 2);
  assert.equal(seatView(r, "B1").lastEvent.note, undefined);
  assert.equal(seatView(r, "watch").lastEvent.note, play.note);
});

test("an agent can follow objective routes upstairs across turns without an external map", () => {
  const r = lobbyState({
    hostSeat: null,
    generate: { mode: "escort" },
    controls: { A1: "Agent", A2: "Agent" },
    opener: "A",
  });
  for (const { id } of r.state.seats) readySeat(r, id, true);
  seatRequest(r, "host", false, "launch", { revision: r.revision });
  const first = seatView(r, "A1");
  assert.equal(first.field.objectives[0].tiles[0][2], 1);
  assert.ok(first.field.objectives[0].climbAt);
  assert.equal(first.field.L1.split("\n").length, first.board.height);
  let climbed = false;
  for (let i = 0; i < 30 && r.state.parcel; i++) {
    const v = seatView(r, r.state.activeSeat, { boardHash: first.boardHash });
    assert.equal(v.board, undefined);
    const route =
      v.selfSeat === "A1" &&
      v.field.objectives.find((g) => g.name === "Parcel")?.route;
    if (route) {
      assert.ok(
        v.options.routes.some((r) => String(r.steps) === String(route.steps)),
      );
      climbed ||= route.steps.includes("climb");
    }
    seatRequest(r, v.selfSeat, true, "play", {
      revision: v.revision,
      ...(route
        ? {
            action: "move_path",
            steps: route.steps,
            allowSprint: route.allowSprint,
          }
        : { action: "wait" }),
    });
  }
  assert.ok(climbed);
  assert.ok(r.state.seats[0].parcel);
});

test("a pasted agent key cannot enter the lobby, chat, or match record", () => {
  const text = "Oops, GLHF_" + "aB".repeat(32);
  assert.throws(() => lobbyState({ brief: text }), /agent key/i);
  const { r, call } = start();
  for (const id of ["A2", "B2"]) equip(r, id);
  for (const id of ["host", "A2", "B1", "B2"]) call(id, "ready");
  call("host", "launch");
  const before = structuredClone(r);
  assert.throws(() => call("A2", "say", { text }), /agent key/i);
  assert.deepEqual(r, before);
  const action = call("host", "play", {
    action: "wait",
    teamCall: text,
    quip: text,
    note: text,
  });
  assert.equal(action.moveResult.turnEnded, true);
  for (const field of ["note", "quip", "teamCall"])
    assert.match(action.moveResult.omitted[field], /agent key/i);
  assert.ok(!JSON.stringify([r, action]).includes(text));
  call("A2", "say", { text: "glhf_team at the lift" });
});

test("a private room refuses a side's second Gauss", () => {
  const { r, call } = start();
  const gauss = (bot) => ({ bot, weapon: "Gauss", utility: "Bubble" });
  call("host", "loadout", gauss("Dusty"));
  call("host", "ready", { ready: true });
  assert.throws(
    () => call("A2", "loadout", gauss("Otto")),
    /A1 already has Gauss.*You can take Glock/,
  );
  call("B1", "loadout", gauss("Dusty"));
});

test("two teammates can try Gauss, and only the first to ready up keeps it", () => {
  const { r, call } = start();
  const gauss = (bot) => ({ bot, weapon: "Gauss", utility: "Bubble" });
  call("host", "loadout", gauss("Dusty"));
  call("A2", "loadout", gauss("Otto"));
  call("host", "ready", { ready: true });
  assert.throws(
    () => call("A2", "ready", { ready: true }),
    /A1 already has Gauss/,
  );
  assert.equal(r.state.seats.find((a) => a.id === "A2").ready, false);
});
