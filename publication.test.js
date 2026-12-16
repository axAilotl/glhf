import test from "node:test";
import assert from "node:assert/strict";
import { publication, overview } from "./publication.js";
import { startRun, makeEvent, playEvent } from "./run.js";
import { frames } from "./tape.js";

function recording() {
  let run = startRun({
    brief: "Make the dock laugh.",
    layout: "Overflow",
    count: 0,
  });
  const events = [];
  for (const [name, params] of [
    ["say", { text: "I ordered the large cardboard box." }],
    ["play", { action: "north", note: "Taking the scenic route." }],
  ]) {
    const event = makeEvent(run, name, params, "Agent");
    events.push(event);
    run = playEvent(run, event);
  }
  return {
    version: 2,
    id: run.runId,
    created: new Date().toISOString(),
    initial: run.initial,
    phase: run.phase,
    events,
  };
}

test("publishing a room map keeps only validated board fields", () => {
  const run = startRun({ bot: "Otto", brief: "Local only.", count: 4 });
  const { data } = publication("map", {
    title: "My map",
    data: { ...run, revision: 77, agentSetup: true },
  });
  assert.equal(data.layout, "Custom");
  assert.equal(data.count, 4);
  assert.deepEqual(data.walls, run.walls);
  for (const field of [
    "brief",
    "bot",
    "revision",
    "runId",
    "agentSetup",
    "weapon",
    "initial",
    "log",
  ])
    assert.ok(!(field in data));
  data.walls.length = 0;
  assert.ok(run.walls.length);
  assert.throws(
    () =>
      publication("map", {
        title: "Broken",
        data: { ...run, dock: run.start },
      }),
    /occupy/,
  );
  assert.throws(
    () => publication("map", { title: "Broken", data: { ...run, count: 20 } }),
    /count/,
  );
});

test("a replay is rebuilt from its setup and accepted actions, with no room or private fields", () => {
  const tape = recording();
  tape.phase = "won";
  tape.initial.room = "private room";
  tape.events[0].extra = "unrelated text";
  const result = publication("replay", { title: "  On   break ", data: tape });
  assert.equal(result.title, "On break");
  assert.equal(result.data.phase, "playing");
  assert.equal(result.data.initial.room, undefined);
  assert.equal(result.data.events[0].extra, undefined);
  assert.equal(result.data.events[1].note, "Taking the scenic route.");
  assert.equal(frames(result.data)[1].speech.text, tape.events[0].text);
  assert.deepEqual(frames(result.data)[2].pos, [0, 9]);
  assert.ok(!overview(result).description.includes("laugh"));
});
test("malformed or impossible recordings and pasted agent links are refused", () => {
  for (const patch of [
    { seq: 9 },
    { round: 7 },
    { actor: "Someone" },
    { action: "west" },
    { action: "north", target: [0, 9] },
  ]) {
    const data = recording();
    Object.assign(data.events[1], patch);
    assert.throws(() => publication("replay", { title: "Clip", data }));
  }
  const data = recording();
  assert.throws(() => publication("replay", { title: " ", data }), /title/);
  data.events[0].text = "https://glhf.cgic.ai/mcp/" + "a".repeat(64);
  assert.throws(
    () => publication("replay", { title: "Clip", data }),
    /private room/,
  );
});

test("solo setup removes pasted keys and game messages refuse them before recording", () => {
  const key = "glhf_" + "a".repeat(64);
  const run = startRun({ brief: `Hello ${key} and ${key.toUpperCase()}!` });
  assert.equal(
    run.initial.brief,
    "Hello [private agent key omitted] and [private agent key omitted]!",
  );
  assert.throws(
    () => makeEvent(run, "say", { text: key }, "Agent"),
    /agent key/i,
  );
  for (const field of ["note", "quip"])
    assert.throws(
      () => makeEvent(run, "play", { action: "wait", [field]: key }, "Agent"),
      /agent key/i,
    );
});
