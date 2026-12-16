import test from "node:test";
import assert from "node:assert/strict";
import { privateLobby } from "./agent-games.js";
import { seatRequest, seatView, expireTurn } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { escortSignal, picketCall } from "./escort-director.js";
import { playMatch } from "./match.js";
import { metered, budget } from "./allowance.js";
import { clef } from "./director.js";
import { anyKit, readySeat } from "./test-kits.js";

function start(mode = "escort") {
  const room = privateLobby({
    ...anyKit,
    mode,
    duel: mode === "hill",
    name: "Secret Name",
    seed: 1,
  });
  const { initial } = readySeat(room, room.state.seats[1].id, true);
  const frames = [{ delta: initial }];
  async function play(args, choose) {
    const result = await seatRequest(
      room,
      room.state.activeSeat,
      true,
      "play",
      { revision: room.revision, action: "wait", ...args },
      choose,
    );
    frames.push(...result.deltas);
    return result;
  }
  return { room, frames, play };
}
const selection = (order = "parcel", line = "b") => ({
  answers: { order: { choice: order }, line: { choice: line } },
});

test("one Clef decision at the shared patrol boundary, with player dialogue kept outside the model", async () => {
  const { room, play, frames } = start();
  const requests = [];
  const choose = async (input) => {
    requests.push(input);
    return selection();
  };
  await play(
    { teamCall: "Secret plan", note: "Secret goal", quip: "Secret roast" },
    choose,
  );
  await play({ action: "swap" }, choose);
  await assert.rejects(play({ action: "help", target: [0, 0] }, choose));
  await assert.rejects(play({ revision: 0 }, choose));
  assert.equal(requests.length, 0);
  const normal = playMatch(room.state, { action: "wait" }).at(-1);
  const seq = room.seq;
  const { moveResult } = await play(
    { teamCall: "Secret reply", note: "Secret caption", quip: "" },
    choose,
  );
  assert.ok(moveResult.omitted.quip);
  assert.equal(moveResult.turnEnded, true);
  assert.equal(requests.length, 1);
  const [input] = requests;
  assert.equal(input.model, "clef-flash");
  assert.equal(input.state.incident, "reply");
  assert.doesNotMatch(JSON.stringify(input), /Secret/);
  assert.equal(room.seq, seq + 1);
  assert.notDeepEqual(room.state.patrol[0].pos, normal.patrol[0].pos);
  assert.deepEqual(room.state.patrol[0].pos, [15, 6]);
  const npc = room.comms.at(-1);
  assert.equal(npc.source, "Clef");
  assert.equal(npc.text, "Secret Name! " + input.questions.line.criteria.b);
  assert.equal(npc.round, 1);
  assert.equal(npc.seq, room.seq);
  assert.equal(npc.order, "parcel");
  for (const who of ["A1", "A2", "watch"])
    assert.deepEqual(seatView(room, who).comms.at(-1), npc);
  const observer = seatView(room, room.state.activeSeat, {
    inbox: room.comms.length,
  });
  assert.ok(observer.field.heard.some((c) => c.channel === "Picket"));
  assert.match(observer.field.radio.quip, /comeback/);
  for (let i = 0; i < 2; i++) await play({}, choose);
  assert.equal(requests.length, 1, "quiet intervening round");
  while (room.deadline) frames.push(...expireTurn(room, room.deadline));
  assert.equal(requests.length, 1, "timed passes never infer");
  const tape = normalizeMatchTape(matchTape(room, frames));
  const seen = Array.from(matchFrames(tape));
  assert.equal(
    seen[npc.seq - 1].comms.some((c) => c.channel === "Picket"),
    false,
  );
  assert.deepEqual(seen[npc.seq].comms.at(-1), npc);
  assert.deepEqual(seen.at(-1).patrol, room.state.patrol);
  assert.equal(tape.public.filter((c) => c.channel === "Picket").length, 1);
  for (const patch of [
    { seat: "A1" },
    { source: "A1" },
    { order: "warp" },
    { seat: "P99" },
  ]) {
    const invalid = structuredClone(tape);
    Object.assign(invalid.public.at(-1), patch);
    assert.throws(() => normalizeMatchTape(invalid));
  }
});

test("budget exhaustion and malformed answers preserve ordinary movement and identify local quips", async () => {
  const { room, play } = start();
  await play({});
  const expected = playMatch(room.state, { action: "wait" }).at(-1);
  const signal = escortSignal(room.state, []);
  for (const answer of [
    null,
    {},
    selection("teleport"),
    selection("patrol", "arbitrary text"),
    selection("carrier"),
  ]) {
    const message = picketCall(signal, answer);
    assert.equal(message.source, "Local");
    assert.equal(message.order, "patrol");
    assert.equal(message.text, signal.input.questions.line.criteria.a);
  }
  const kv = new Map([["spent", budget]]);
  let ran = false;
  await play({}, (input) =>
    metered(kv, clef, input, () => {
      ran = true;
    }),
  );
  assert.equal(ran, false);
  assert.equal(kv.get("spent"), budget);
  assert.deepEqual(room.state.patrol, expected.patrol);
  assert.equal(room.comms.at(-1).source, "Local");
});

test("only visible signals can redirect a Chaser and a nearby Double still wins", () => {
  const { room } = start();
  const s = room.state;
  const chaser = s.patrol.find((u) => u.chaser);
  const [a, b] = s.seats;
  a.parcel = true;
  s.parcel = null;
  function pursue(order) {
    const first = playMatch(s, { action: "wait" }).at(-1);
    return playMatch(first, { action: "wait" }, () => order)
      .at(-1)
      .patrol.find((u) => u.chaser).pursuit;
  }
  assert.equal(pursue("patrol"), b.id);
  assert.equal(pursue("carrier"), a.id);
  a.cover = 2;
  const input = escortSignal(s, []).input;
  assert.equal(input.state.couriers.length, 1);
  assert.equal(input.state.couriers[0].id, b.id);
  assert.equal(input.questions.order.criteria.carrier, undefined);
  assert.equal(pursue("carrier"), b.id);
  a.cover = 0;
  s.doubles.push({
    id: "DA1",
    kind: "double",
    pos: [chaser.pos[0] + 1, chaser.pos[1]],
    hp: 1,
    fresh: 1,
    steps: [],
    remaining: 2,
  });
  assert.equal(pursue("carrier"), "DA1");
});

test("no model decision in competitive games, empty patrols or when all units are incapacitated", async () => {
  for (const mode of ["hill", "escort"]) {
    const { room, play } = start(mode);
    if (mode === "escort") {
      const s = room.state;
      for (const p of s.patrol) p.stun = 2;
      assert.equal(escortSignal(s, []), undefined);
      s.patrol = [];
    }
    for (let i = 0; i < 3; i++)
      await play({}, async () => assert.fail("unexpected inference"));
    assert.deepEqual(room.comms, []);
  }
});
