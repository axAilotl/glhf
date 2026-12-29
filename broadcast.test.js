import test from "node:test";
import assert from "node:assert/strict";
import { announce, cueCard, deepseek } from "./broadcast-ai.js";
import { BroadcastDesk } from "./broadcast-desk.js";
import { exchange, highlight, localBooth, replayTrack } from "./broadcast.js";
import { cost, budget, metered } from "./allowance.js";
import { inkling } from "./director.js";
import { privateLobby } from "./agent-games.js";
import { seatRequest, seatView } from "./match-room.js";
import { matchTape, matchFrames, normalizeMatchTape } from "./match-tape.js";
import { createMatch, playMatch } from "./match.js";
import { makeArena } from "./arenas.js";
import { anyKit, readySeat } from "./any-kit.js";
import { rosterFor } from "./roster.js";

function start() {
  const r = privateLobby({
    ...anyKit,
    mode: "hill",
    duel: true,
    name: "No Players In Prompt",
    brief: "No Brief In Prompt",
    seed: 1,
  });
  const { initial } = readySeat(r, "B1", true);
  return { r, entries: [{ delta: initial }] };
}
const wait = (r) =>
  seatRequest(r, r.state.activeSeat, true, "play", {
    revision: r.revision,
    action: "wait",
  });

test("the color call hears the actual anchor and neither model sees player content", async () => {
  const { r } = start();
  const s = r.state;
  s.seats[0].pos = [12, 4];
  s.seats[1].pos = [11, 4];
  s.board.zones[0].name = "No Map In Prompt";
  const after = playMatch(s, { action: "shove", target: [11, 4] }).at(-1);
  Object.assign(after.lastEvent, {
    seq: 28,
    round: 4,
    message: "No Message In Prompt",
  });
  after.comms = [
    { seq: 27, round: 4, text: "No Chat In Prompt", channel: "Team" },
  ];
  const beat = highlight(after, s, []);
  assert.match(beat.anchor, /A1 cleared the tie at Zone1/);
  const card = cueCard(after, beat, {
    Hal: "Welcome back.",
    Pip: "That's one way to put it.",
  });
  const seen = [];
  const result = await announce(card, async (model, input) => {
    seen.push({ model, input });
    return {
      choices: [
        {
          message: {
            content:
              model === inkling
                ? "A1 clears Zone1 with a final shove."
                : "That's one way to clear a meeting, Hal.",
          },
        },
      ],
    };
  });
  assert.deepEqual(
    seen.map((c) => c.model),
    [inkling, deepseek],
  );
  assert.ok(seen[1].input.messages[1].content.includes(result.anchor));
  assert.ok(seen[0].input.messages[1].content.includes(card.previous.Pip));
  assert.ok(!JSON.stringify(seen).includes("In Prompt"));
  const pair = exchange(after, beat, result);
  assert.deepEqual(
    pair.map((c) => c.source),
    ["Inkling", "DeepSeek"],
  );
  assert.match(pair[0].text, /No Players In Prompt clears No Map In Prompt/);
});

test("only usable lines air, falling back independently and preserving the setup", async () => {
  const { r } = start();
  const beat = highlight(r.state, null, []);
  const card = cueCard(r.state, beat);
  for (const bad of [
    "Pip: ",
    "B2 scores 99.",
    "a\u202Ehidden",
    "<b>tags</b>",
    "https://nope.test",
    "a\nsecond voice",
  ]) {
    let prompt;
    const result = await announce(card, async (model, input) => {
      if (model === inkling) return { response: bad };
      prompt = input.messages[1].content;
      return { response: "We're awarding points for attendance now?" };
    });
    assert.ok(prompt.includes(beat.anchor));
    const pair = exchange(r.state, beat, result);
    assert.equal(pair[0].source, "Local");
    assert.equal(pair[0].text, beat.anchor);
    assert.equal(pair[1].source, "DeepSeek");
  }
  const spoken = await announce(card, async (model) => {
    if (model === deepseek) throw Error("offline");
    return { response: "The Hill is open for business, Pip." };
  });
  assert.deepEqual(
    exchange(r.state, beat, spoken).map((c) => c.source),
    ["Inkling", "Local"],
  );
});

test("a delayed call does not hold a turn, change the deadline, leak to seats, or reissue on a cold start", async () => {
  const { r } = start();
  const desk = new BroadcastDesk();
  let job;
  const pending = Promise.withResolvers();
  const s = r.state;
  const result = wait(r);
  await desk.play(
    r,
    s,
    result.deltas,
    () => pending.promise,
    (p) => (job = p),
  );
  assert.equal(desk.drain(r), false);
  const restored = structuredClone(r);
  assert.ok(new BroadcastDesk().drain(restored));
  assert.equal(restored.booth[0].source, "Local");
  const next = r.state;
  const more = wait(r);
  await desk.play(
    r,
    next,
    more.deltas,
    () => assert.fail(),
    () => assert.fail(),
  );
  const { revision, deadline, seq } = r;
  pending.resolve({
    anchor: "The Hill is open.",
    color: "I've already filed a complaint.",
  });
  await job;
  assert.ok(desk.drain(r));
  assert.ok(!desk.drain(r));
  assert.deepEqual([r.revision, r.deadline, r.seq], [revision, deadline, seq]);
  for (const who of ["A1", "B1"]) {
    const view = seatView(r, who);
    assert.equal(view.booth, undefined);
    assert.ok(!JSON.stringify(view).includes("filed a complaint"));
  }
  const watch = seatView(r, "watch", {
    revision,
    boardHash: r.state.board.hash,
  });
  assert.ok(watch.unchanged);
  assert.deepEqual(watch.booth, r.booth);
  assert.equal(watch.booth[1].source, "DeepSeek");
  assert.equal(watch.booth[1].seq, 0);
});

test("sign-off waits only after the terminal play and playback is independent of inference", async () => {
  const { r, entries } = start();
  const desk = new BroadcastDesk();
  let calls = 0;
  const jobs = [];
  while (r.deadline) {
    const before = r.state;
    const { deltas } = wait(r);
    entries.push(...deltas);
    await desk.play(
      r,
      before,
      deltas,
      async (card) => {
        calls++;
        if (calls > 1) assert.ok(card.previous.Pip);
        return { anchor: card.event, color: "The meeting adjourns itself." };
      },
      (p) => jobs.push(p),
    );
    await Promise.all(jobs);
    if (r.deadline) desk.drain(r);
  }
  assert.equal(r.pendingCall, undefined);
  assert.equal(r.booth.at(-1).seq, r.seq);
  assert.equal(r.booth.length, calls * 2);
  assert.ok(calls >= 2 && calls <= 12);
  const tape = normalizeMatchTape(matchTape(r, entries));
  assert.deepEqual(tape.booth, r.booth);
  const frames = Array.from(matchFrames(tape));
  assert.deepEqual(frames.at(-1).booth, r.booth);
  delete tape.booth;
  const legacy = Array.from(matchFrames(tape));
  const local = localBooth(legacy);
  assert.ok(local.every((c) => c.source === "Local"));
  assert.deepEqual(localBooth(legacy), local);
  assert.equal(local.at(-1).seq, r.seq);
  const end = r.seq - 1;
  const cut = { start: end, end };
  assert.deepEqual(replayTrack(tape, legacy).booth, local);
  assert.deepEqual(
    replayTrack(tape, legacy, cut).booth,
    local.slice(-2).map((line) => ({ ...line, seq: end })),
  );
  assert.deepEqual(replayTrack({ ...tape, booth: [] }, legacy, cut).booth, []);
});

test("both hosts share the same cash ceiling, including partial budget and usage in tokens", async () => {
  assert.equal(
    cost(inkling, { prompt_tokens: 200, completion_tokens: 25 }),
    85000,
  );
  assert.equal(cost(deepseek, { input_tokens: 200, output_tokens: 25 }), 90000);
  const kv = new Map([["spent", budget - cost(deepseek)]]);
  kv.put = kv.set;
  const { r } = start();
  const beat = highlight(r.state, null, []);
  const card = cueCard(r.state, beat);
  const models = [];
  const run = async (name, input) =>
    metered(kv, name, input, async (model) => {
      models.push(model);
      return {
        response: "You call that a meeting?",
        usage: { input_tokens: 200, output_tokens: 25 },
      };
    });
  const pair = exchange(r.state, beat, await announce(card, run));
  assert.deepEqual(models, [deepseek]);
  assert.deepEqual(
    pair.map((c) => c.source),
    ["Local", "DeepSeek"],
  );
  kv.put("spent", budget);
  const local = exchange(r.state, beat, await announce(card, run));
  assert.ok(local.every((c) => c.source === "Local"));
  assert.deepEqual(models, [deepseek]);
});

test("matches end on different jokes, by the seed of the map", () => {
  const { r } = start();
  const last = (winner, seed) =>
    highlight(
      {
        ...r.state,
        ...{ phase: "ended", winner, lastEvent: { seq: 9, round: 3 } },
        board: { ...r.state.board, seed },
      },
      r.state,
      [{ seq: 0, round: 1, text: "Hello." }],
    );
  for (const [winner, count, anchor] of [
    ["A", 7, "Team A wins. Final score, A 0, B 0."],
    ["draw", 3, "It ends in a draw, 0 to 0."],
  ]) {
    const seeds = Array.from({ length: count }, (_, i) => 4102 + i);
    const ends = seeds.map((seed) => last(winner, seed));
    for (const end of ends) assert.equal(end.anchor, anchor);
    assert.equal(new Set(ends.map((end) => end.color)).size, count);
    assert.deepEqual(last(winner, 4102), ends[0]);
    assert.ok(last(winner).color, "a map without a seed");
  }
});

test("Pip has another answer ready before he tells a joke twice", () => {
  const { r } = start();
  const s = r.state;
  s.seats[0].pos = [12, 4];
  s.seats[1].pos = [11, 4];
  const after = playMatch(s, { action: "shove", target: [11, 4] }).at(-1);
  Object.assign(after.lastEvent, { seq: 28, round: 4 });
  const track = [];
  const tell = () => {
    const { color } = highlight(after, s, track);
    // As if it had been said long ago.
    track.push({ seq: 0, round: 0, host: "color", text: color });
    return color;
  };
  const [first, second, third] = [tell(), tell(), tell()];
  assert.notEqual(first, second);
  // Out of answers, he starts again.
  assert.equal(third, first);
});

test("the booth names every seat on a three-player team", () => {
  const { state } = privateLobby({
    ...anyKit,
    mode: "hill",
    name: "Juno",
    seed: 1,
    teamSize: 3,
  });
  state.seats.find((a) => a.id === "A3").name = "Pepper";
  state.seats.find((a) => a.id === "B3").name = "Gizmo";
  const [anchor, color] = exchange(state, {
    seq: 0,
    round: 1,
    anchor: "A3 is down.",
    color: "So is B3.",
  });
  assert.equal(anchor.text, "Pepper is down.");
  assert.equal(color.text, "So is Gizmo.");
});

test("the booth names every side of a rumble and every spot", () => {
  const board = makeArena({ mode: "rumble", size: "grand", seed: 4 });
  const seats = rosterFor("rumble", 12).map((id) => ({
    id,
    name: "Bot " + id[0],
  }));
  const [anchor, color] = exchange(
    { board, seats },
    { seq: 0, round: 1, anchor: "L1 is down.", color: "C1 saw it at Zone7." },
  );
  assert.equal(anchor.text, "Bot L is down.");
  assert.equal(color.text, `Bot C saw it at ${board.zones[6].name}.`);
});

test("a call has to name the seats of its own match and no others", async () => {
  const aired = async (mode, ids, event, line) => {
    const robots = Object.fromEntries(ids.map((id) => [id, "Dusty"]));
    const pair = await announce(
      { event, show: mode, robots },
      async (model) => ({
        response: model === inkling ? line : "Quiet.",
      }),
    );
    return pair?.anchor === line;
  };
  const rumble = rosterFor("rumble", 5);
  const down = "D1 is down.";
  assert.ok(await aired("rumble", rumble, down, "D1 hits the floor."));
  assert.ok(!(await aired("rumble", rumble, down, "Somebody hits the floor.")));
  assert.ok(!(await aired("rumble", rumble, down, "E1 floors D1.")));
  // With two teams, C to L are ordinary words.
  const teams = ["A1", "B1"];
  assert.ok(
    await aired("hill", teams, "B1 is down.", "B1 needs an F1 pit stop."),
  );
  assert.ok(!(await aired("hill", teams, "B1 is down.", "A1 floors B1.")));
});

test("a call marked exact is read as written, and only the joke is asked for", async () => {
  const event = "The floor closes in as round 6 ends. 3 spots stay open.";
  const asked = [];
  const pair = await announce(
    { event, exact: true, show: "rumble", robots: { A1: "Dusty" } },
    async (model, { messages }) => {
      asked.push([model === inkling, messages.at(-1).content]);
      return { response: "Quiet." };
    },
  );
  assert.deepEqual(
    asked.map(([anchor]) => anchor),
    [false],
  );
  assert.ok(asked[0][1].includes(event));
  assert.deepEqual(pair, { anchor: undefined, color: "Quiet." });
});

test("the Last Bus sign-off counts the workers left behind and calls a full bus", () => {
  const seats = ["A1", "A2"].map((id) => ({
    id,
    team: "A",
    name: id,
    bot: "Dusty",
    control: "Agent",
    weapon: "Slime",
    utility: "Bubble",
  }));
  for (const [n, anchor] of [
    [2, "Delivery complete. 2 of 4 workers made the bus. 2 left behind."],
    [4, "Delivery complete. All four workers made the bus."],
  ]) {
    let s = createMatch(makeArena({ mode: "escort" }), seats);
    s.seats[0].pos = s.dock;
    s.seats[0].parcel = true;
    s.parcel = null;
    for (const w of s.workers.slice(0, n)) {
      w.aboard = true;
      w.pos = null;
      s.aboard++;
    }
    s = playMatch(s, { action: "dispatch" }).at(-1);
    let before = s;
    while (s.phase === "playing") {
      before = s;
      s = playMatch(s, { action: "wait" }).at(-1);
    }
    assert.equal(s.winner, "A");
    assert.equal(highlight(s, before, []).anchor, anchor);
  }
});
