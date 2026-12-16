import test from "node:test";
import assert from "node:assert/strict";
import { startRun, makeEvent, playEvent } from "./run.js";
import { newCapture, appendCapture, normalizeTape, frames } from "./tape.js";
import { publication } from "./publication.js";

function recorder(config = {}) {
  let s = startRun(config);
  const tape = newCapture(s);
  function record(action, args = {}, director) {
    const event = makeEvent(
      s,
      action === "say" ? "say" : "play",
      { action, ...args },
      "Agent",
    );
    if (director) event.director = director;
    s = playEvent(s, event);
    appendCapture(tape, s);
    return s;
  }
  return { tape, record };
}

test("a captured AI round replays positions and dialogue from a compact, redactable tape", () => {
  const { tape, record } = recorder({
    liveAI: true,
    layout: "Overflow",
    brief: "Parcel first!",
  });
  record("say", { text: "Shipping it." });
  record("north", { note: "Try the side aisle." });
  const director = {
    order: "guard",
    speaker: 0,
    line: "My lunch is in that package!",
  };
  const actual = record("wait", {}, director);
  record("wait", {}, { order: "normal", fallback: true, voiceFallback: true });
  const file = JSON.parse(JSON.stringify(tape));
  assert.equal(file.version, 3);
  assert.equal(file.deltas.length, 5);
  assert.deepEqual(file.deltas[1], {});
  assert.doesNotMatch(
    JSON.stringify(file.deltas),
    /Shipping it|side aisle|lunch|Parcel first|walls/,
  );
  file.initial.brief = "";
  delete file.events[1].note;
  const copy = publication("replay", { title: "Lunch", data: file }).data;
  assert.doesNotMatch(JSON.stringify(copy), /side aisle|Parcel first/);
  const states = frames(copy);
  assert.equal(states[1].speech.text, "Shipping it.");
  const viewed = states[3];
  for (const key of [
    "visitors",
    "sight",
    "pos",
    "workerHP",
    "bark",
    "lastEvent",
    "turn",
    "tick",
  ])
    assert.deepEqual(viewed[key], actual[key], key);
  assert.deepEqual(
    viewed.patrol.map((u) => u.mode),
    actual.patrol.map((u) => u.mode),
  );
  assert.equal(states[4].lastEvent.director.voiceFallback, true);
  assert.ok(Number.isInteger(states[4].bark.clip));
});

test("replay uses the recorded scene rather than re-running the selected order", () => {
  const { tape, record } = recorder({ bot: "Tread", liveAI: true });
  const delivered = record("wait", {}, { order: "guard" });
  const patrol = delivered.visitors;
  // The order label alone cannot reproduce a historical patrol implementation.
  // Removing metadata for publication must not move any of the figures.
  delete tape.events[0].director;
  const replayed = frames(normalizeTape(tape))[1];
  assert.deepEqual(replayed.visitors, patrol);
  assert.equal(replayed.patrol[0].mode, "guard");
  assert.equal(replayed.lastEvent.director, undefined);
});

test("animated jumps, equipment swaps and the original board survive capture", () => {
  const { tape, record } = recorder({
    layout: "Burger Borough",
    utility: "Portal",
  });
  record("north");
  record("swap");
  const end = record("use", { target: [2, 9] });
  const copy = normalizeTape(tape);
  const result = frames(copy).at(-1);
  for (const key of [
    "gear",
    "jump",
    "cooldown",
    "exits",
    "ammo",
    "pos",
    "workers",
    "crates",
    "walls",
    "heading",
    "sight",
  ])
    assert.deepEqual(result[key], end[key], key);
  assert.deepEqual(copy, normalizeTape(copy));
  // A later version of a named map or robot may have different defaults.
  copy.initial.layout = "Dock 01";
  copy.initial.maxHP = 8;
  const historical = frames(normalizeTape(copy))[0];
  assert.deepEqual(historical.walls, end.walls);
  assert.equal(historical.maxHP, 8);
});

test("capture validation drops unrelated fields and rejects invalid render values", () => {
  const { tape, record } = recorder({ liveAI: true });
  record(
    "wait",
    {},
    { order: "cutoff", line: "Don't squeeze the boxes.", speaker: 0 },
  );
  tape.room = "private";
  tape.initial.revision = 90;
  tape.events[0].director.secret = "private";
  tape.deltas[0].note = "private";
  const copy = normalizeTape(tape);
  assert.doesNotMatch(JSON.stringify(copy), /private|revision/);
  tape.events[0].director.line = "/room/" + "a".repeat(48);
  assert.throws(
    () => publication("replay", { title: "Test", data: tape }),
    /private room/,
  );
  for (const mutate of [
    (t) => t.deltas.pop(),
    (t) => (t.deltas[1].pos = [16, 7]),
    (t) => (t.deltas[1].gear = "Invalid"),
    (t) => (t.deltas[0].units[0][1] = 19),
    (t) => (t.deltas[1].bark = [[0, 0], 500]),
    (t) => (t.deltas[1].workerHP = []),
    (t) => (t.events[0].actor = "Director"),
    (t) => (t.events[0].director.order = "fly"),
    (t) => (t.events[0].target = [14, 11]),
    (t) => (t.events[0].seq = 99),
    (t) => (t.deltas[1].phase = "won"),
  ]) {
    const edited = structuredClone(copy);
    mutate(edited);
    assert.throws(() => normalizeTape(edited));
  }
});
test("a quip rides the first tile without altering its action, note or cost", async () => {
  const { movePath } = await import("./move-path.js");
  const state = startRun({ bot: "Dusty", count: 0 });
  const tape = newCapture(state);
  const move = await movePath(
    state,
    {
      steps: ["east", "east"],
      note: "Following the aisle",
      quip: "My wheels have tenure.",
    },
    "Agent",
  );
  for (const frame of move.frames) appendCapture(tape, frame);
  const seen = frames(normalizeTape(tape));
  assert.equal(seen[1].speech.text, "My wheels have tenure.");
  assert.equal(seen[1].lastEvent.note, "Following the aisle");
  assert.equal(seen[2].speech, undefined);
  assert.equal(seen[2].movesLeft, state.movesLeft - 2);
});
