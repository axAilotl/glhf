// Runs recorded before Season 3 gear came to missions. A saved run is played
// again by the live engine, so every rule it used has to stay as it was, down
// to the last field. Do not record these again to make a change pass.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { generateMission } from "./mission-generator.js";
import { playEvent, restoreRun } from "./run.js";
import { appendCapture, frames, newCapture, normalizeTape } from "./tape.js";

const { runs, missions } = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/solo-runs.json.gz", import.meta.url)),
  ),
);
const hash = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const json = (v) => JSON.parse(JSON.stringify(v));
const played = ({ saved, tape }) =>
  tape.events.reduce(
    (states, event) => [...states, playEvent(states.at(-1), event)],
    [restoreRun(saved ?? tape.initial, tape.id)],
  );

test("every frozen run plays to the same states, byte for byte", () => {
  for (const run of runs) assert.equal(hash(played(run)), run.states);
});

test("every frozen run records and opens as the same replay file", () => {
  for (const run of runs) {
    const [first, ...rest] = played(run);
    const tape = newCapture(first);
    tape.created = run.tape.created;
    for (const s of rest) appendCapture(tape, s);
    assert.deepEqual(json(tape), run.tape);
    assert.equal(hash(normalizeTape(run.tape)), run.file);
  }
});

test("a command log from before captured replays still plays", () => {
  // Those logs hold neither live orders nor Sprint steps.
  const plain = runs.filter(({ tape }) =>
    tape.events.every((e) => !e.director && !e.sprint),
  );
  assert.ok(plain.length > 5);
  for (const run of plain) {
    const { id, created, events, phase } = run.tape;
    const initial = run.saved ?? run.tape.initial;
    const log = { version: 2, id, created, initial, events, phase };
    assert.equal(hash(frames(log)), run.states);
    assert.equal(normalizeTape(log).events.length, events.length);
  }
});

test("a mission seed still builds the same map", () => {
  for (const { options, board } of missions)
    assert.equal(hash(generateMission(options)), board, options.seed);
});
