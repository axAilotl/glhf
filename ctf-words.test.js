import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { welcome } from "./agent-protocol.js";
import { readySeat } from "./any-kit.js";
import { makeArena, normalizeArena } from "./arenas.js";
import { LAYERS } from "./board.js";
import { reactionTo } from "./booth-reactions.js";
import { localBooth } from "./broadcast.js";
import { cardDetails } from "./card-layout.js";
import { clipLink } from "./clip-link.js";
import { paint, palette } from "./foundry/paint.js";
import { highlights } from "./highlight-picks.js";
import { boothLine } from "./match-booth.js";
import { instructions, matchTools } from "./match-protocol.js";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { studyMatch } from "./match-study.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { playerTools, playerWelcome } from "./player-protocol.js";
import { scriptParcelSegment, segmentCueCard } from "./parcel-ai.js";
import { draftSegment } from "./parcel-segment.js";
import { metadata, selectedLink } from "./share-page.js";

// A real recording from when the parcel was called a flag.
const old = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
).ctf;
// What the build that said flag made of it. Only the parcel run is another one:
// of equal plays, that of the winner now goes first.
const picks = [
  ["Capture", 113, 273, 277],
  ["Photo finish", 95, 279, 283],
  ["Flag run", 63, 190, 194],
];
const plays = {
  45: "Flag run",
  63: "Flag run",
  139: "Capture",
  144: "Capture",
  194: "Flag run",
  206: "Flag run",
  277: "Capture",
  283: "Photo finish",
};
const clipsOf = (tape) =>
  highlights(tape, 20).map((c) => [c.category, c.score, c.start, c.end]);
function reactionsOf(tape) {
  const frames = [...matchFrames(tape)];
  const found = frames.flatMap((frame, i) => {
    const cue = i && reactionTo(frames[i - 1], frame);
    return cue ? [[i, cue.play]] : [];
  });
  return Object.fromEntries(found);
}

test("an old CTF recording keeps its words, its highlights and its booth reactions", () => {
  const tape = normalizeMatchTape(old.tape);
  assert.equal(tape.events[44].message, "A1 moved east. Flag aboard.");
  assert.equal(tape.events[276].announcement, "A1 banked a parcel for A.");
  assert.deepEqual(clipsOf(tape), picks);
  assert.deepEqual(reactionsOf(tape), plays);
  // Told again in the new words, the same match gives the same show.
  const told = structuredClone(tape);
  for (const e of told.events) {
    e.message = e.message.replace("Flag aboard", "Parcel aboard");
    e.announcement &&= e.announcement.replace("banked a", "captured the");
  }
  assert.notDeepEqual(told.events, tape.events);
  assert.deepEqual(clipsOf(told), picks);
  assert.deepEqual(reactionsOf(told), plays);
  assert.deepEqual(draftSegment(told, null, 0), draftSegment(tape, null, 0));
  // A call that was recorded is played as it was spoken.
  const [call, reply] = localBooth([...matchFrames(tape)]);
  assert.equal(
    call.text,
    "Two parcels on the floor. First unanswered capture wins.",
  );
  const spoken = [{ ...call, text: "Two flags on the floor." }, reply];
  const { booth } = normalizeMatchTape({ ...tape, booth: spoken });
  assert.equal(booth[0].text, "Two flags on the floor.");
});

test("a clip saved under its old key is shown to people as a parcel run", () => {
  const data = normalizeMatchTape(old.tape);
  const run = highlights(data).find((c) => c.category === "Flag run");
  assert.equal(run.title, "A1 grabs the parcel");
  const record = { kind: "replay", title: "Friendly", data };
  const link = clipLink("https://example.org/replay/" + data.id, run);
  const selected = selectedLink(link, record);
  const preview = { title: "Friendly", description: "A match" };
  const page = metadata("replay", preview, selected);
  assert.match(page, /Parcel run · Round/);
  const card = cardDetails(record, selected);
  assert.match(card.kicker, /Parcel run$/);
  assert.match(card.result, /Capture the Parcel$/);
  assert.doesNotMatch(page + JSON.stringify(card), /flag/i);
});

test("Parcel Center shows, says and prompts a parcel run, stored under its old key", async () => {
  const data = normalizeMatchTape(old.tape);
  // The first pickup of B1, before any capture, with talk and a booth line.
  const end = 63;
  data.events.length = end;
  data.deltas.length = end + 1;
  const say = (seat, seq, text) => ({
    channel: "Team",
    seat,
    round: data.events[seq - 1].round,
    seq,
    text,
  });
  data.public = [
    say("B2", 61, "I cover the ramp for you."),
    say("B1", 62, "Going in now."),
  ];
  data.booth = [
    {
      ...say("Booth", end, "My tracking page has questions."),
      channel: "Booth",
      host: "color",
      source: "Local",
    },
  ];
  const segment = draftSegment(data, null, 0);
  assert.equal(segment.category, "Flag run");
  assert.equal(segment.score, 89);
  assert.equal(segment.graphics.spark.text, "PARCEL RUN");
  const { lines, headline, graphics } = segment;
  const prompts = [];
  await scriptParcelSegment(segmentCueCard(segment, data), async (_, input) => {
    prompts.push(input.messages);
  });
  assert.match(prompts[0][1].content, /Highlight: Parcel run\./);
  assert.deepEqual(flagText([lines, headline, graphics, prompts]), []);
});

// The CTF object keeps the names flag and flags where code reads them: as
// field names and as the kind of an objective.
function flagText(value, at = "") {
  if (typeof value === "string")
    return /\bflags?\b/i.test(value) && !(at === "kind" && value === "flag")
      ? [at + ": " + value]
      : [];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) => flagText(v, key));
}

test("no seat, spectator or tool reads flag in a whole CTF match", () => {
  const room = structuredClone(old.lobby);
  const ids = room.state.seats.map((a) => a.id);
  const heard = [];
  const names = new Set();
  let read = "";
  const look = (args) => {
    for (const who of [...ids, "watch"]) {
      const view = seatView(room, who, args);
      heard.push(...flagText(view));
      if (args) read += JSON.stringify(view);
      for (const g of view.field?.objectives ?? []) names.add(g.name);
    }
  };
  seatRequest(room, "host", false, "launch", { revision: room.revision });
  look({ compact: true });
  look({ compact: false });
  // The recorded commands suit the pace of their day.
  for (const a of room.state.seats)
    if (a.bot === "Dusty") {
      a.maxMoves = 4;
      if (a.movesLeft) a.movesLeft = 4;
    }
  // Without what the players said, which is theirs.
  for (const { seat, action, steps, target, allowSprint } of old.commands) {
    seatRequest(room, seat, true, "play", {
      action,
      steps,
      target,
      allowSprint,
      revision: room.revision,
    });
    look();
    if (room.state.lastEvent.stop === "pickup") {
      look({ compact: true });
      look({ compact: false });
    }
  }
  assert.ok(read.includes("The rival parcel on your own chute scores 1."));
  assert.ok(read.includes('"sprintReason":"Parcel aboard"'));
  assert.equal(room.state.phase, "ended");
  assert.deepEqual(room.state.score, { A: 2, B: 1 });
  assert.deepEqual([...new Set(heard)], []);
  assert.deepEqual([...names].sort(), [
    "A chute",
    "B chute",
    "Team A parcel",
    "Team B parcel",
  ]);
  const told = [instructions, welcome, playerWelcome, matchTools, playerTools];
  assert.deepEqual(flagText([told, palette(room.state.board)]), []);
});

// The team plays the recorded match lacks, on open floor with the parcels two
// steps from the chutes: a handoff, a drop, a shove that shakes the parcel
// loose, a capture for each side and two shots at the carrier's side.
function teamPlays() {
  const board = normalizeArena({
    ...makeArena({ mode: "ctf", seed: 5, size: "large" }),
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    elevators: [
      [12, 4],
      [17, 4],
    ],
    props: [],
    landmarks: [],
    flags: { A: [19, 9], B: [10, 9] },
    chutes: { A: [10, 11], B: [19, 11] },
  });
  const room = lobbyState({ hostSeat: null, board, opener: "A" });
  for (const { id } of room.state.seats) readySeat(room, id, false);
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  const at = { A1: [9, 9], B1: [10, 14], A2: [10, 10], B2: [19, 8] };
  for (const seats of [room.state.seats, Object.values(initial.seats)])
    for (const a of seats) {
      a.pos = at[a.id];
      if (a.team === "A") a.hp = 1;
    }
  const entries = [{ delta: initial }];
  const views = [];
  const ends = {};
  const act = (seat, action, more) => {
    const { deltas } = seatRequest(room, seat, false, "play", {
      revision: room.revision,
      action,
      ...more,
    });
    entries.push(...deltas);
    for (const who of [...Object.keys(at), "watch"])
      views.push(seatView(room, who));
    return room.state.lastEvent.message;
  };
  const walk = (seat, ...steps) => act(seat, "move_path", { steps });
  const pass = (...seats) => seats.forEach((seat) => act(seat, "wait"));
  walk("A1", "east");
  act("A2", "accept", { accept: true });
  act("A1", "handoff", { target: [10, 10] });
  ends.Relay = entries.length - 1;
  pass("A1", "B1");
  assert.equal(act("A2", "drop"), "A2 · Set down the parcel at 10,10.");
  walk("A2", "east");
  pass("A2", "B2", "B1");
  walk("A1", "south");
  pass("A1", "B2");
  act("A2", "shove", { target: [10, 10] });
  pass("A2");
  walk("A1", "east");
  assert.match(walk("A1", "south"), /Capture\.$/);
  pass("A1", "B1", "A2");
  walk("B2", "south");
  assert.match(walk("B2", "south", "south"), /Capture\.$/);
  ends.Capture = entries.length - 1;
  pass("B2", "B1");
  walk("A1", "north", "north");
  walk("A1", "south");
  pass("A1", "B2", "A2", "A1");
  act("B1", "use", { target: [11, 10] });
  pass("B1", "A2");
  walk("B2", "north", "north");
  pass("B2", "B1");
  assert.match(walk("A1", "south"), /Capture\.$/);
  ends["Last stand"] = entries.length - 1;
  pass("A1");
  walk("B2", "south", "south");
  pass("B2", "A2");
  walk("A1", "north", "north");
  pass("A1");
  act("B1", "use", { target: [10, 9] });
  while (room.state.phase === "playing") pass(room.state.activeSeat);
  const recorded = JSON.parse(JSON.stringify(matchTape(room, entries)));
  return { tape: normalizeMatchTape(recorded), views, ends };
}

test("handoffs, drops and lost parcels are told without flag by every host and page", () => {
  const { tape, views, ends } = teamPlays();
  assert.deepEqual(flagText(views), []);
  const frames = [...matchFrames(tape)];
  const calls = frames
    .slice(1)
    .flatMap((frame, i) => boothLine(frame, frames[i]) ?? []);
  const said = new Set(calls.map((c) => c.text));
  for (const text of [
    "A1 has the parcel. No sprinting with that paperwork.",
    "A1 hands off the parcel.",
    "A2 sets down the parcel.",
    "A1 dropped the parcel. It's back in play.",
    "B2 banks the parcel. The score is 1 to 1.",
  ])
    assert.ok(said.has(text), text);
  const clips = highlights(tape, 20);
  assert.deepEqual(clips.map((c) => c.title).slice(0, 2), [
    "A2 goes down · A1 banks the parcel",
    "A1 banks the parcel · 1–0",
  ]);
  const { moments } = studyMatch(tape);
  assert.ok(moments.some((m) => m.title === "A1 handed off the parcel"));
  assert.deepEqual(flagText([calls, clips.map((c) => c.title), moments]), []);
  // Parcel Center without a recorded call writes its own. Its banter goes by
  // the id of the recording.
  const written = (category, id) => {
    const end = ends[category];
    const segment = draftSegment(
      {
        ...tape,
        id,
        events: tape.events.slice(0, end),
        deltas: tape.deltas.slice(0, end + 1),
        booth: [],
      },
      null,
      0,
    );
    assert.equal(segment.category, category);
    const { lines, headline, graphics } = segment;
    return JSON.stringify({ lines, headline, graphics });
  };
  const told = Object.keys(ends).map((category) =>
    Array.from({ length: 12 }, (_, i) => written(category, "tape" + i)).join(),
  );
  assert.deepEqual(flagText(told), []);
  const [relay, capture] = told;
  assert.match(relay, /PARCEL RELAY/);
  assert.match(capture, /B2 brings the parcel home! It is 1 to 1\./);
});

test("a Map Foundry error names the CTF pieces as their brushes do", () => {
  const base = makeArena({ mode: "ctf", seed: 5 });
  const names = palette(base);
  const refused = (key, at) => {
    const board = structuredClone(base);
    paint(board, at, key);
    try {
      normalizeArena(board);
    } catch (e) {
      return e.message;
    }
  };
  for (const team of ["A", "B"])
    for (const piece of ["flag", "chute"]) {
      const at = base[piece + "s"][team];
      const name = names[piece + team];
      for (const [key, text] of [
        ["walls", name + " overlaps walls"],
        ["rubble", "rubble overlaps " + name],
        ["teamRampB", "Team B ramp overlaps " + name],
      ]) {
        const message = refused(key, at);
        assert.ok(message.startsWith(text + " · L"), message);
      }
    }
  assert.match(
    refused("flagA", base.flags.B),
    /^Team B parcel overlaps Team A/,
  );
});
