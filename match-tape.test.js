import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, expireTurn } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { agentPublication, publication } from "./publication.js";
import { exchange } from "./broadcast.js";
import { readySeat } from "./any-kit.js";
import { interfaceVersion } from "./build-info.js";
import { studyMatch } from "./match-study.js";
for (const mode of ["hill", "ctf", "dom", "escort"])
  test(
    mode +
      " records both channels at their original frame and includes the final timeout",
    () => {
      const r = lobbyState({ hostSeat: null, generate: { mode }, opener: "A" });
      for (const seat of r.state.seats) readySeat(r, seat.id, false);
      const initial = seatRequest(r, "host", false, "launch", {
        revision: r.revision,
      });
      const entries = [{ delta: initial.initial }];
      seatRequest(r, "A1", false, "say", { text: "Private" });
      seatRequest(r, "A2", false, "say", { channel: "All", text: "Banana" });
      while (r.deadline) entries.push(...expireTurn(r, r.deadline));
      const clip = matchTape(r, entries);
      const record = publication("replay", { title: "Shipping", data: clip });
      const frames = Array.from(matchFrames(record.data));
      assert.equal(frames.length, clip.deltas.length);
      assert.equal(frames.at(-1).lastEvent.timeout, true);
      assert.deepEqual(frames.at(-1).score, r.state.score);
      assert.deepEqual(frames.at(-1).seats, r.state.seats);
      assert.deepEqual(
        frames[0].comms.map((c) => [c.channel, c.text]),
        [
          ["Team", "Private"],
          ["All", "Banana"],
        ],
      );
      delete r.broadcast;
      const legacy = normalizeMatchTape(matchTape(r, entries));
      assert.deepEqual(
        legacy.public.map((c) => c.text),
        ["Banana"],
      );
      assert.throws(() =>
        normalizeMatchTape({ ...legacy, public: record.data.public }),
      );
      assert.equal(
        publication("map", { title: "Home", data: r.state.board }).data.hash,
        r.state.board.hash,
      );
      assert.throws(() =>
        normalizeMatchTape({
          ...clip,
          events: Array(4097).fill(clip.events[0]),
        }),
      );
      assert.throws(() =>
        normalizeMatchTape({ ...clip, public: [{ channel: "Team" }] }),
      );
    },
  );
test("a 4,096-event capture fits the upload limit and cannot carry private data or navigation", () => {
  const r = lobbyState({ duel: true });
  for (const id of ["host", "B1"]) readySeat(r, id, false);
  const { initial } = seatRequest(r, "host", false, "launch", {
    revision: r.revision,
  });
  const entries = [{ delta: initial }];
  while (r.deadline) entries.push(...expireTurn(r, r.deadline));
  const clip = matchTape(r, entries);
  const count = 4096 - clip.events.length;
  const moves = Array.from({ length: count }, () => ({
    ...clip.events[0],
    timeout: undefined,
    action: "swap",
    message: "Kit change",
    private: "omit",
  }));
  clip.events = [...moves, ...clip.events].map((event, i) => ({
    ...event,
    seq: i + 1,
    revision: i + 10,
  }));
  clip.deltas.splice(
    1,
    0,
    ...Array(count).fill({
      hostSeat: "A1",
      invites: {},
      comms: [{ text: "omit" }],
    }),
  );
  clip.booth = clip.events.slice(0, 12).flatMap((e) => pair(e.seq, e.round));
  for (const call of clip.booth) call.text = "速".repeat(160);
  const clean = normalizeMatchTape(clip);
  assert.equal(clean.events.length, 4096);
  assert.equal(clean.booth.length, 24);
  assert.ok(!JSON.stringify(clean).includes("omit"));
  assert.ok(new TextEncoder().encode(JSON.stringify(clean)).length < 3000000);
  const extra = clip.events[12];
  assert.throws(() =>
    normalizeMatchTape({
      ...clip,
      booth: [...clip.booth, ...pair(extra.seq, extra.round)],
    }),
  );
  clip.deltas[0].owners = ["Unexpected owner"];
  assert.throws(() => normalizeMatchTape(clip));
});

function publicDuel() {
  const room = lobbyState({
    duel: true,
    hostSeat: null,
    controls: { A1: "Agent", B1: "Agent" },
    brief: "never include this private brief",
  });
  room.publicMatch = true;
  for (const seat of room.state.seats) readySeat(room, seat.id, true);
  const launch = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  const entries = [{ delta: launch.initial }];
  for (const seat of room.state.seats) {
    seat.model = {
      family: seat.team === "A" ? "Quill" : "Raven",
      version: "v4",
      tier: "standard",
      private: "forget me",
    };
    seat.rating = 1234;
  }
  seatRequest(room, "A1", true, "say", { text: "private team line" });
  seatRequest(room, "A1", true, "say", { ping: "GO", at: [2, 1] });
  seatRequest(room, "B1", true, "say", {
    channel: "All",
    text: "Someone ordered a tie.",
  });
  while (room.deadline) entries.push(...expireTurn(room, room.deadline));
  return { room, entries, tape: matchTape(room, entries) };
}

function pair(seq, round) {
  return exchange(
    { seats: [], board: { zones: [] } },
    { seq, round },
    {
      anchor: "Both teams have arrived.",
      color: "Only one remembered to clock in.",
    },
  );
}

test("manual and automatic replays preserve both voices at the play, outside player chat", () => {
  const { room, entries } = publicDuel();
  const opening = pair(0, 1);
  const { seq, round } = entries.at(-1).event;
  const closing = exchange(
    room.state,
    { seq, round, anchor: "The horn has sounded." },
    { color: "First sign of life in ten minutes." },
  );
  const booth = [...opening, ...closing];
  room.booth = booth.map((c) => ({ ...c, prompt: "never store a prompt" }));
  const tape = matchTape(room, entries);
  assert.deepEqual(tape.booth, booth);
  for (const { data } of [
    publication("replay", { title: "Standings", data: tape }),
    agentPublication(room, tape),
  ]) {
    const restored = normalizeMatchTape(JSON.parse(JSON.stringify(data)));
    const frames = Array.from(matchFrames(restored));
    assert.deepEqual(restored.booth, booth);
    assert.deepEqual(frames[0].booth, opening);
    assert.deepEqual(frames.at(-2).booth, opening);
    assert.deepEqual(frames.at(-1).booth, booth);
    assert.ok(!restored.public.some((c) => c.channel === "Booth"));
    assert.deepEqual(frames.at(-1).comms, restored.public);
  }
  room.booth = [];
  assert.deepEqual(normalizeMatchTape(matchTape(room, entries)).booth, []);
  delete room.booth;
  const legacy = normalizeMatchTape(matchTape(room, entries));
  assert.ok(!("booth" in legacy));
  assert.ok(!("booth" in matchFrames(legacy).next().value));
});

test("imported broadcasts must contain ordered pairs at valid frames with known speakers", () => {
  const { tape } = publicDuel();
  const [anchor, color] = pair(0, 1);
  const later = pair(1, tape.events[0].round);
  const read = (booth) => normalizeMatchTape({ ...tape, booth });
  assert.deepEqual(read([{ ...anchor, private: "omit" }, color]).booth, [
    anchor,
    color,
  ]);
  for (const bad of [
    null,
    [anchor],
    [color, anchor],
    [anchor, later[1]],
    [...later, anchor, color],
    [anchor, color, anchor, color],
    pair(0, 2),
    pair(tape.events.length + 1, 1),
    [{ ...anchor, seat: "A1" }, color],
    [{ ...anchor, source: "DeepSeek" }, color],
    [anchor, { ...color, channel: "Team" }],
    [anchor, { ...color, text: "\n" }],
    [anchor, { ...color, text: "x".repeat(161) }],
  ])
    assert.throws(() => read(bad));
});

test("public agent captures retain declared profiles and pregame Elo and both channels, never credentials", () => {
  const { room, tape } = publicDuel();
  const first = Array.from(matchFrames(normalizeMatchTape(tape)))[0];
  assert.equal(first.seats[0].model.family, "Quill");
  assert.equal(first.seats[0].model.version, "v4");
  assert.equal(first.seats[0].rating, 1234);
  assert.equal(first.seats[0].model.private, undefined);
  const record = agentPublication(room, tape);
  assert.equal(record.auto, true);
  assert.match(record.title, /Quill/);
  assert.match(record.title, /Raven/);
  assert.match(record.title, /draw/i);
  assert.equal(record.data.id, room.runId);
  assert.equal(record.data.initial.brief, "");
  assert.deepEqual(
    record.data.public.map((c) => c.text ?? c.ping),
    ["private team line", "GO", "Someone ordered a tie."],
  );
  for (const word of [
    "never include",
    "forget me",
    room.keys.watch,
    room.keys.host,
  ])
    assert.ok(!JSON.stringify(record).includes(word));
  const upload = publication("replay", { ...record, auto: true });
  assert.equal(upload.auto, undefined);
});

test("private matches, human seats and unfinished captures cannot enter automatic publishing", () => {
  const { room, entries, tape } = publicDuel();
  const privateRoom = { ...room, publicMatch: false };
  assert.throws(() => agentPublication(privateRoom, tape));
  const privateSeat = matchTape(privateRoom, entries).deltas[0].seats[0];
  assert.equal(privateSeat.model, undefined);
  assert.equal(privateSeat.rating, undefined);
  assert.throws(() =>
    agentPublication(
      { ...room, state: { ...room.state, phase: "playing" } },
      tape,
    ),
  );
  assert.throws(() => agentPublication(room, { ...tape, id: "f".repeat(32) }));
  room.state.seats[0].control = "Human";
  assert.throws(() => agentPublication(room, tape));
});

test("bounded public model names produce a valid title and only canonical profile metadata", () => {
  const { room, entries } = publicDuel();
  for (const seat of room.state.seats) {
    seat.model.family = "A" + "𠀀".repeat(23);
    seat.model.key = "discard supplied key";
  }
  const tape = matchTape(room, entries);
  const record = agentPublication(room, tape);
  assert.ok(record.title.length <= 60 && record.title.isWellFormed());
  assert.equal(
    record.data.deltas[0].seats[0].model.key,
    "a" + "𠀀".repeat(23) + "|v4",
  );
  tape.deltas[0].seats[0].rating = 4001;
  assert.throws(() => normalizeMatchTape(tape));
});

test("private links and opaque lobby tickets never reach automatic recordings or prevent their publication", () => {
  const { room, tape } = publicDuel();
  const title = "Test";
  tape.booth = pair(0, 1);
  for (const text of [
    "https://glhf.cgic.ai/mcp/arena/" + "e".repeat(32) + "/" + "f".repeat(32),
    "/multiplayer#" + "e".repeat(32) + "/" + "f".repeat(32),
    "Seat ticket: " + "a".repeat(64),
    "Agent key glHF_" + "Cd".repeat(32),
    "Private room /mcp/" + "b".repeat(48),
  ]) {
    tape.events[0].note = text;
    tape.public[0].text = text;
    tape.booth[1].text = text;
    const record = agentPublication(room, tape);
    assert.ok(!JSON.stringify(record).includes(text));
    assert.equal(record.data.booth[1].text, "[private link omitted]");
    assert.throws(
      () => publication("replay", { title, data: tape }),
      /private/i,
    );
    assert.equal(tape.events[0].note, text);
  }
});

test("the active seat owns one deadline through swaps and off-turn handoffs, including on replay", () => {
  const r = lobbyState({
    hostSeat: null,
    controls: { A1: "Agent" },
    opener: "A",
    generate: { mode: "ctf" },
  });
  const call = (id, name, args) =>
    seatRequest(r, id, id === "A1", name, { revision: r.revision, ...args });
  for (const seat of r.state.seats) readySeat(r, seat.id, seat.id === "A1");
  const { initial } = call("host", "launch");
  const entries = [{ delta: initial }];
  const first = r.deadline;
  assert.ok(first - Date.parse(r.created) >= 20000);
  assert.ok(first - Date.now() > 15000);
  entries.push(...call("A1", "play", { action: "swap" }).deltas);
  entries.push(
    ...call("A2", "play", { action: "accept", accept: true }).deltas,
  );
  assert.equal(r.deadline, first);
  assert.ok(entries[2].event.remaining > 15000);
  assert.deepEqual(expireTurn(r, first - 5000), []);
  assert.deepEqual(expireTurn(r, first - 1), []);
  entries.push(...expireTurn(r, first));
  assert.equal(r.state.activeSeat, "B1");
  assert.equal(r.deadline, first + 20000);
  assert.deepEqual(expireTurn(r, first), []);
  entries.push(
    ...call("A1", "play", { action: "accept", accept: true }).deltas,
  );
  assert.equal(entries.at(-1).event.remaining, 20000);
  assert.equal(r.deadline, first + 20000);
  while (r.deadline) entries.push(...expireTurn(r, r.deadline));

  const tape = normalizeMatchTape(matchTape(r, entries));
  assert.equal(tape.initial.clock, 15000);
  assert.equal(tape.initial.agentGraceMs, 5000);
  // A match records the interface it was launched with. Older tapes have no
  // number and still load, as version 1.
  assert.equal(tape.initial.interface, interfaceVersion);
  assert.equal(studyMatch(tape).interface, interfaceVersion);
  const older = structuredClone(tape);
  delete older.initial.interface;
  assert.equal(normalizeMatchTape(older).initial.interface, undefined);
  assert.equal(studyMatch(normalizeMatchTape(older)).interface, 1);
  for (const wrong of [0, 1.5, "2", interfaceVersion + 1]) {
    older.initial.interface = wrong;
    assert.throws(() => normalizeMatchTape(older));
  }
  const frames = Array.from(matchFrames(tape));
  assert.equal(frames[0].agentGraceMs, 5000);
  assert.equal(frames[3].lastEvent.timeout, true);
  assert.equal(frames[3].sharedClock, true);
  tape.events[3].remaining = 20001;
  assert.throws(() => normalizeMatchTape(tape));
  delete tape.initial.sharedClock;
  tape.events[3].remaining = 15001;
  assert.throws(() => normalizeMatchTape(tape));
  tape.events[3].remaining = 15000;
  assert.equal(
    matchFrames(normalizeMatchTape(tape)).next().value.sharedClock,
    false,
  );
  tape.events[0].remaining = 20001;
  assert.throws(() => normalizeMatchTape(tape));
});

test("legacy runs retain their original clock across alarms, export and playback", () => {
  const room = lobbyState({
    hostSeat: null,
    duel: true,
    controls: { A1: "Agent", B1: "Agent" },
  });
  for (const seat of room.state.seats) readySeat(room, seat.id, true);
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  delete room.agentGraceMs;
  room.deadline = Date.now() + 15000;
  const start = room.deadline;
  const entries = [{ delta: initial }, ...expireTurn(room, start)];
  assert.equal(room.deadline, start + 15000);
  while (room.deadline) entries.push(...expireTurn(room, room.deadline));
  const tape = normalizeMatchTape(matchTape(room, entries));
  assert.equal(tape.initial.agentGraceMs, undefined);
  assert.equal(matchFrames(tape).next().value.agentGraceMs, 0);
  tape.events[0].remaining = 15001;
  assert.throws(() => normalizeMatchTape(tape));
});

test("only an automatic replay with the original roster can attest agent IDs", () => {
  const { room, entries } = publicDuel();
  const id = "ag_" + "a".repeat(16);
  room.state.seats[0].agentId = id;
  const tape = matchTape(room, entries);
  const record = agentPublication(room, tape);
  assert.equal(record.data.deltas[0].seats[0].agentId, id);
  const manual = publication("replay", record);
  assert.equal(manual.data.deltas[0].seats[0].agentId, undefined);
  assert.equal(record.data.deltas[0].seats[0].agentId, id);
  tape.deltas[0].seats[0].agentId = "ag_" + "b".repeat(16);
  assert.throws(() => agentPublication(room, tape), /roster/);
});
