import test from "node:test";
import assert from "node:assert/strict";
import { matchTools } from "./match-protocol.js";
import { expireTurn, lobbyState, seatRequest, seatView } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { readySeat } from "./test-kits.js";

function launch() {
  const room = lobbyState({
    hostSeat: null,
    opener: "A",
    generate: { mode: "dom", seed: 1 },
    controls: { A1: "Agent", A2: "Agent", B1: "Agent", B2: "Agent" },
  });
  const call = (id, tool, args) =>
    seatRequest(room, id, id !== "host", tool, {
      revision: room.revision,
      ...args,
    });
  for (const seat of room.state.seats) readySeat(room, seat.id, true);
  const entries = [{ delta: call("host", "launch").initial }];
  function play(args) {
    const { deltas } = call("A1", "play", args);
    entries.push(...deltas);
    return deltas.map((d) => d.event);
  }
  function finish() {
    while (room.deadline) entries.push(...expireTurn(room, room.deadline));
    return normalizeMatchTape(matchTape(room, entries));
  }
  return { room, play, call, finish };
}

test("play and say advertise optional independent source declarations", () => {
  const schema = (name) => matchTools.find((t) => t.name === name).inputSchema;
  const { properties, required } = schema("play");
  assert.deepEqual(properties.actionSource.enum, [
    "live",
    "scripted",
    "fallback",
    "unknown",
  ]);
  assert.deepEqual(properties.messageSource.enum, [
    "original",
    "templated",
    "unknown",
  ]);
  assert.deepEqual(
    schema("say").properties.messageSource,
    properties.messageSource,
  );
  assert.deepEqual(required, ["revision", "action"]);
  assert.ok(!schema("say").required.includes("messageSource"));
});

test("a route has one action source and each accepted line keeps its own source in the replay", () => {
  const { room, play, call, finish } = launch();
  const { steps } = seatView(room, "A1").options.routes.find(
    (r) => r.steps.length === 2 && !r.stop && !r.allowSprint,
  );
  const [first, second] = play({
    action: "move_path",
    steps,
    actionSource: "live",
    messageSource: "templated",
    note: "Holding B",
    teamCall: "On my way",
    quip: "Make room",
  });
  assert.equal(first.actionSource, "live");
  assert.equal(first.messageSource, "templated");
  assert.equal(second.actionSource, undefined);
  assert.equal(second.messageSource, undefined);
  call("A2", "say", { text: "Copy", messageSource: "original" });
  call("A2", "say", { ping: "GO", at: [1, 1], messageSource: "templated" });
  assert.deepEqual(
    seatView(room, "B1").comms.map((c) => c.text),
    ["Make room"],
  );
  assert.deepEqual(seatView(room, "watch").comms, room.comms);
  play({
    action: "wait",
    actionSource: "fallback",
    note: "Stay",
    messageSource: "original",
  });
  const rival = seatView(room, "B1").lastEvent;
  for (const key of ["note", "messageSource", "actionSource"])
    assert.equal(rival[key], undefined);
  assert.equal(seatView(room, "A2").lastEvent.note, "Stay");
  assert.equal(seatView(room, "watch").lastEvent.actionSource, "fallback");
  const tape = finish();
  assert.deepEqual(
    tape.events.flatMap((e) => e.actionSource ?? []),
    ["live", "fallback"],
  );
  assert.deepEqual(
    tape.public.map((c) => c.messageSource),
    ["templated", "templated", "original", undefined],
  );
  const frames = [...matchFrames(tape)];
  assert.equal(frames[1].lastEvent.messageSource, "templated");
  assert.equal(frames[3].lastEvent.messageSource, "original");
  assert.equal(frames.at(-1).lastEvent.timeout, true);
});

test("unrecognized declarations cannot cancel a play, inject text or relabel old frames", () => {
  const { play, finish } = launch();
  const [swap] = play({ action: "swap", note: "New kit" });
  assert.equal(swap.actionSource, "unknown");
  assert.equal(swap.messageSource, "unknown");
  const [event] = play({
    action: "wait",
    actionSource: ["live"],
    messageSource: { text: "never store" },
    teamCall: "Copy",
    note: "x".repeat(181),
  });
  assert.equal(event.actionSource, "unknown");
  assert.equal(event.messageSource, undefined);
  const tape = finish();
  assert.equal(tape.events[0].actionSource, "unknown");
  assert.equal(tape.public[0].messageSource, "unknown");
  tape.events[1].actionSource = "never store";
  tape.events[1].messageSource = "original";
  tape.events[2].actionSource = "scripted";
  tape.public[0].messageSource = "never store";
  const filtered = normalizeMatchTape(tape);
  assert.equal(filtered.events[1].actionSource, "unknown");
  assert.equal(filtered.events[1].messageSource, undefined);
  assert.equal(filtered.events[2].actionSource, undefined);
  assert.equal(filtered.public[0].messageSource, "unknown");
  for (const row of [...tape.events, ...tape.public]) {
    delete row.actionSource;
    delete row.messageSource;
  }
  assert.deepEqual(normalizeMatchTape(tape), tape);
});
