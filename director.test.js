import { test } from "node:test";
import assert from "node:assert/strict";
import { budget, metered } from "./allowance.js";
import {
  clef,
  inkling,
  situation,
  direct,
  orderInput,
  voiceInput,
  spokenLine,
} from "./director.js";
import { startRun, playEvent, makeEvent } from "./run.js";

function play(s, action, onPatrol) {
  return playEvent(s, makeEvent(s, "play", { action }, "Human"), onPatrol);
}
test("AI runs only at a legal patrol boundary and sees no private text or hidden coordinates", () => {
  const s = startRun({ brief: "Private instruction", bot: "Dusty" });
  const moments = [];
  const prepare = (board) => moments.push(situation(board, "north"));
  assert.throws(() => play(s, "west", prepare));
  const first = play(play(s, "swap", prepare), "north", prepare);
  assert.equal(moments.length, 0);
  const lastMove = play(
    play(play(first, "north", prepare), "north", prepare),
    "south",
    prepare,
  );
  assert.equal(lastMove.movesLeft, 0);
  assert.equal(lastMove.actionsLeft, 1);
  assert.equal(moments.length, 0);
  play(lastMove, "wait", prepare);
  assert.equal(moments.length, 1);
  const moment = moments[0];
  assert.ok(moment.talk);
  assert.equal(moment.report.lastSeen, undefined);
  assert.ok(!("pos" in moment.report));
  assert.ok(
    !JSON.stringify([orderInput(moment.report), voiceInput(moment)]).includes(
      "Private instruction",
    ),
  );
  assert.equal(situation({ ...s, liveAI: false }, "wait"), null);
  assert.equal(
    situation({ ...s, lastOrder: { round: s.turn - 1 } }, "wait"),
    null,
  );
  assert.equal(situation({ ...s, patrol: [] }, "wait"), null);
});
test("only a bounded choice and a spoken line pass through, with independent fallbacks", async () => {
  const m = situation(startRun({}), "wait");
  const order = { answers: { order: { choice: "guard" } } };
  const voice = {
    choices: [{ message: { content: "The union rejects your floor plan." } }],
  };
  const selected = await direct(m, async (model) =>
    model === clef ? order : voice,
  );
  assert.equal(selected.order, "guard");
  assert.equal(selected.line, voice.choices[0].message.content);
  const bad = await direct(m, async (model) =>
    model === clef ? { answers: { order: { choice: "teleport" } } } : voice,
  );
  assert.ok(bad.fallback);
  assert.equal(bad.line, selected.line);
  const unavailable = await direct(m, async (model) => {
    if (model === clef) return order;
    throw Error("No voice");
  });
  assert.deepEqual(unavailable, { order: "guard", voiceFallback: true });
  const lost = await direct(m, async () => {
    throw Error();
  });
  assert.deepEqual(lost, {
    order: "normal",
    fallback: true,
    voiceFallback: true,
  });
});
test("only complete dialogue reaches the game", () => {
  const input = voiceInput(situation(startRun({}), "wait"));
  assert.equal(input.chat_template_kwargs.enable_thinking, false);
  assert.equal(
    spokenLine({
      choices: [{ message: { content: "", reasoning: "ignore" } }],
    }),
    undefined,
  );
  assert.equal(
    spokenLine({
      choices: [{ finish_reason: "length", message: { content: "A bit of" } }],
    }),
    undefined,
  );
  assert.equal(spokenLine({ response: "<b>bad</b>" }), undefined);
  for (const line of ['"Sole control" of a rug?', "“Sole control” of a rug?"])
    assert.equal(spokenLine({ response: line }), line);
  assert.equal(spokenLine({ response: '"Too late."' }), "Too late.");
  assert.equal(
    spokenLine({ response: "“Package deal? Hard pass.”" }),
    "Package deal? Hard pass.",
  );
});
test("the budget reserves before concurrency, reconciles metered usage, and stops at the shared ceiling", async () => {
  const kv = new Map();
  kv.put = kv.set;
  kv.put("spent", budget - 1_000_000);
  let requests = 0;
  const invoke = async () => {
    requests++;
    return { usage: { input_tokens: 100 } };
  };
  await Promise.all([
    metered(kv, clef, {}, invoke),
    metered(kv, clef, {}, invoke),
  ]);
  assert.equal(requests, 1);
  assert.equal(kv.get("spent"), budget - 1_000_000 + 3800);
  kv.put("spent", budget);
  for (const model of [clef, inkling])
    assert.equal(await metered(kv, model, {}, invoke), null);
  assert.equal(requests, 1);
  kv.put("spent", 0);
  await metered(kv, inkling, {}, async () => ({
    usage: { prompt_tokens: 140, completion_tokens: 21 },
  }));
  assert.equal(kv.get("spent"), 63000);
});
test("a timed-out model backs off, keeps its reservation and leaves the other model online", async () => {
  const kv = new Map();
  kv.put = kv.set;
  assert.equal(
    await metered(kv, clef, {}, () => new Promise(() => {}), 5),
    null,
  );
  const reserved = kv.get("spent");
  assert.ok(reserved > 0);
  let called = false;
  await metered(kv, clef, {}, () => {
    called = true;
  });
  assert.equal(called, false);
  assert.equal(kv.get("spent"), reserved);
  const response = await metered(kv, inkling, {}, async () => ({
    usage: { input_tokens: 180, output_tokens: 12 },
  }));
  assert.ok(response);
  assert.equal(kv.get("spent") - reserved, 66000);
});
test("a player's command cannot issue squad orders and an accepted plan survives co-op playback", () => {
  const s = startRun({});
  const event = makeEvent(
    s,
    "play",
    { action: "wait", director: { order: "guard" } },
    "Human",
  );
  assert.equal(event.director, undefined);
  const ordinary = playEvent(s, event);
  const ordered = {
    ...event,
    director: { order: "guard", speaker: 1, line: "Nobody clock out yet!" },
  };
  const next = playEvent(s, ordered);
  assert.ok(next.patrol.some((u) => u.mode === "guard"));
  assert.notDeepEqual(ordinary.visitors, next.visitors);
  assert.deepEqual(next.bark.at, next.visitors[1]);
  assert.equal(next.bark.text, ordered.director.line);
  assert.deepEqual(next, playEvent(s, JSON.parse(JSON.stringify(ordered))));
});

test("an exhausted allowance resolves the same turn with local movement and a recorded line", async () => {
  const kv = new Map([["spent", budget]]);
  kv.put = kv.set;
  let attempts = 0;
  const state = startRun({ liveAI: true });
  const director = await direct(situation(state, "wait"), (model, body) =>
    metered(kv, model, body, () => {
      attempts++;
    }),
  );
  const event = makeEvent(state, "play", { action: "wait" }, "Agent");
  const local = playEvent(state, event);
  const result = playEvent(state, { ...event, director });
  assert.equal(attempts, 0);
  assert.equal(result.turn, state.turn + 1);
  assert.equal(result.lastOrder.fallback, true);
  assert.deepEqual(result.visitors, local.visitors);
  assert.deepEqual(result.patrol, local.patrol);
  assert.ok(Number.isInteger(result.bark.clip));
});
