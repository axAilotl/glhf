import test from "node:test";
import assert from "node:assert/strict";
import {
  agentName,
  actorLabel,
  displayName,
  namedBark,
  recordedName,
} from "./agent-name.js";
import { startRun, makeEvent, playEvent } from "./run.js";
import { newCapture, appendCapture, frames } from "./tape.js";
import { publication } from "./publication.js";
import { clef, direct, situation } from "./director.js";
test("normalize short public names and reject controls, markup and identifiers disguised as names", () => {
  assert.equal(agentName("  Ｍó   O'李-2.0  "), "Mó O'李-2.0");
  for (const name of [
    null,
    {},
    [],
    "  ",
    "..",
    "A".repeat(25),
    "a\nb",
    "a\u202eb",
    "\tname",
    "<name>",
    "https://url",
  ])
    assert.throws(() => agentName(name), /agent name/);
  const s = { bot: "Dusty", agentName: "Mó", actor: "Agent" };
  assert.equal(displayName(s), "Mó");
  assert.equal(actorLabel(s), "Mó");
  assert.equal(actorLabel({ ...s, actor: "Human" }), "Human");
  assert.equal(
    recordedName({
      initial: {},
      events: [{ action: "set_name", agentName: "Mó" }],
    }),
    "Mó",
  );
});
test("local picketers can address the courier on a recorded clip", () => {
  const s = { agentName: "Mó", tick: 1, bark: { tick: 1, clip: 14 } };
  assert.equal(namedBark(s), "Return to sender, Mó!");
  assert.equal(namedBark({ ...s, tick: 2 }), undefined);
  assert.equal(namedBark({ ...s, agentName: null }), undefined);
});
test("live dialogue names the agent locally without sending its name to either model", async () => {
  const calls = [];
  const moment = situation(
    { ...startRun({}), agentName: "Balsa Seven" },
    "wait",
  );
  for (const response of ["Courier, get off the clock!", "Break time!"]) {
    const result = await direct(moment, async (model, input) => {
      calls.push(input);
      return model === clef
        ? { answers: { order: { choice: "normal" } } }
        : { response };
    });
    assert.match(result.line, /Balsa Seven/);
    assert.doesNotMatch(result.line, /courier/i);
  }
  assert.equal(calls.length, 4);
  assert.doesNotMatch(JSON.stringify(calls), /Balsa Seven/);
});

test("a recorded voice line and its attribution survive replay publication", () => {
  for (const inSetup of [true, false]) {
    const name = "Pallet Jack";
    let s = startRun(inSetup ? { agentName: name } : {});
    const tape = newCapture(s);
    if (!inSetup) {
      s = playEvent(s, makeEvent(s, "set_name", { name }, "Agent"));
      appendCapture(tape, s);
    }
    const cmd = makeEvent(s, "play", { action: "wait" }, "Agent");
    cmd.director = {
      order: "normal",
      speaker: 0,
      line: name + "! Your break is over!",
    };
    s = playEvent(s, cmd);
    appendCapture(tape, s);
    const saved = publication("replay", {
      title: "The shift",
      data: JSON.parse(JSON.stringify(tape)),
    }).data;
    const states = frames(saved);
    assert.equal(recordedName(saved), name);
    assert.equal(states[0].agentName, inSetup ? name : undefined);
    assert.equal(actorLabel(states.at(-1)), name);
    assert.equal(namedBark(states.at(-1)), cmd.director.line);
  }
});
