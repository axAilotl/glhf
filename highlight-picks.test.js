import test from "node:test";
import assert from "node:assert/strict";
import { dailyReel } from "./daily-reel.js";
import { featureClips } from "./feature-clips.js";
import {
  clipLabel,
  highlightRanks,
  highlights,
  isFeature,
  quoteClip,
  quoteClips,
  rankedPlays,
  reelFor,
} from "./highlight-picks.js";
import { playPoint } from "./highlight-camera.js";

// A small capture in the same delta format used for archived matches.
// No agent, board simulation, clock or model calls are involved here.
function tape(id, count = 12, mode = "hill") {
  const seats = Object.fromEntries(
    ["A1", "B1", "A2", "B2"].map((id, i) => [
      i,
      {
        id,
        team: id[0],
        name: "Player " + id,
        model: { tier: "standard" },
        pos: [i, 2],
      },
    ]),
  );
  const first = {
    seats,
    activeSeat: "A1",
    phase: "playing",
    score: { A: 0, B: 0 },
    aboard: 0,
    owners: [null],
  };
  return {
    id,
    initial: {
      board: {
        mode,
        zones: [{ name: "Terminal" }],
        chutes: { A: [20, 1], B: [20, 9] },
      },
    },
    deltas: [first, ...Array.from({ length: count }, () => ({}))],
    events: Array.from({ length: count }, (_, i) => ({
      seq: i + 1,
      round: 1,
      seat: "A1",
      action: "east",
    })),
    public: [],
  };
}

test("a reel uses captured results, objective changes and multiple different games", () => {
  const over = tape("upset");
  const seats = over.deltas[0].seats;
  seats[0].model.tier = "small";
  over.deltas[12] = { phase: "ended", winner: "A", score: { A: 3, B: 2 } };
  over.events[1].action = "trample";
  const bus = tape("bus", 11, "escort");
  bus.deltas[11] = { aboard: 4 };
  const flag = tape("flag", 7, "ctf");
  flag.deltas[7] = { score: { A: 1, B: 0 } };
  const dom = tape("takeover", 9, "dom");
  dom.deltas[0].owners = ["A"];
  dom.deltas[9] = { owners: ["B"] };
  const plays = [over, bus, flag, dom].map((tape) => ({
    tape,
    url: "/replay/" + tape.id,
  }));
  const original = structuredClone(plays);
  const reel = reelFor(plays, 4);
  assert.deepEqual(
    reel.map((p) => p.clip.category),
    ["Upset", "Capture", "Boarding", "Takeover"],
  );
  assert.equal(reel.at(-1).clip.title, "Team B takes Terminal");
  assert.deepEqual(plays, original);
  // An upset on air is about ratings. The sticker of this clip is about tiers,
  // and the stored code stays as it is, so old links keep working.
  assert.equal(clipLabel(reel[0].clip), "Lower tier wins");
  assert.equal(clipLabel(reel[1].clip), "Capture");
  delete seats[0].model;
  assert.equal(highlights(over)[0].category, "Photo finish");
});

test("clips include the exchange that set up a play and never grab a future reply", () => {
  const saved = tape("calls", 4);
  const call = (seat, seq, text) => ({ seat, seq, text, channel: "Team" });
  saved.public = [
    call("A2", 0, "Pass?"),
    call("A1", 2, "On it"),
    call("B1", 3, "Wrong channel"),
  ];
  saved.events[2].action = "handoff";
  saved.booth = [
    { seq: 4, channel: "Booth", host: "color", text: "A later play" },
  ];
  const [play] = highlights(saved);
  assert.equal(play.start, 0);
  assert.equal(play.end, 3);
  assert.equal(play.quote, "On it");
  assert.equal(play.speaker, "Player A1");
  assert.equal(play.category, "Relay");
  saved.events[2].action = "east";
  delete saved.booth;
  assert.equal(highlights(saved)[0].category, "On comms");
  saved.public = saved.public.slice(1);
  assert.deepEqual(highlights(saved), []);
});

test("recorded booth picks and multi-tag plays stay short and separate", () => {
  const saved = tape("tags", 18);
  saved.events[0].disabled = ["B1"];
  saved.events[1].disabled = ["B1", "B2"];
  saved.events[3].action = "throw";
  saved.booth = [
    { seq: 16, channel: "Booth", host: "color", text: "The box has a plan." },
  ];
  const list = highlights(saved);
  assert.equal(list.length, 2);
  assert.equal(list[0].title, "Player B1 + Player B2 out");
  assert.equal(list[1].quote, "The box has a plan.");
  assert.ok(list[1].start > list[0].end);
  assert.ok(
    list.every((p) => p.end <= saved.events.length && p.end - p.start <= 8),
  );
  assert.deepEqual(highlights(saved, 1), list.slice(0, 1));
  delete saved.booth;
  assert.deepEqual(highlights(saved), list.slice(0, 1));
});

test("of two equal plays the winner's goes first, and then the later one", () => {
  const game = tape("tie", 24);
  const twice = (seq, seat, disabled) =>
    Object.assign(game.events[seq - 1], { seat, disabled });
  twice(4, "A1", ["B1", "B2"]);
  twice(12, "B1", ["A1", "A2"]);
  const order = (winner) => {
    game.deltas[24] = { phase: "ended", winner };
    return rankedPlays(game).flatMap((p) => (p.end < 24 ? [p.end] : []));
  };
  assert.deepEqual(order("A"), [4, 12]);
  assert.deepEqual(order("B"), [12, 4]);
  assert.deepEqual(order("draw"), [12, 4]);
});

test("a quote among the clips leaves the winner's play ahead of its equal", () => {
  const game = tape("quoted", 24, "dom");
  Object.assign(game.deltas[0], { owners: ["A"], score: { A: 0, B: 1 } });
  game.deltas[4] = { score: { A: 5, B: 1 } };
  game.deltas[14] = { owners: ["B"] };
  game.deltas[24] = { phase: "ended", winner: "A" };
  game.public = [{ seq: 20, seat: "A1", channel: "All", text: "Good game!" }];
  const clips = featureClips(game, { channel: "All", index: 0 });
  assert.deepEqual(
    clips.map((c) => [c.category, c.score]),
    [
      ["Hot mic", 94],
      ["Lead change", 86],
      ["Takeover", 86],
    ],
  );
});

test("a play belongs to the team it pays, not to whoever ended the round", () => {
  const game = tape("payout", 24, "dom");
  game.deltas[0].owners = ["A"];
  game.initial.board.zones.push({ name: "Atrium" });
  game.deltas[0].owners = ["A", "B"];
  // On a step of team A each team takes a zone, and team B does so earlier.
  game.deltas[6] = { owners: ["B", "B"] };
  game.deltas[14] = { owners: ["A", "B"] };
  game.deltas[24] = { phase: "ended", winner: "B", score: { A: 4, B: 9 } };
  const [first, second] = rankedPlays(game);
  assert.equal(first.score, second.score);
  assert.equal(first.title, "Team B takes Terminal");
  assert.equal(second.title, "Team A takes Terminal");
});

test("every kind of payout is the play of the team that gains by it", () => {
  // Each is played on a step of the other team.
  const sides = (mode, change, { won, start = { A: 0, B: 0 } } = {}) =>
    ["A", "B"].map((side) => {
      const rival = side === "A" ? "B" : "A";
      const game = tape("sides", 12, mode);
      const { seats } = game.deltas[0];
      if (won === "Upset")
        for (const a of Object.values(seats))
          if (a.team === side) a.model = { tier: "small" };
      const on = ({ A, B }) => (side === "A" ? { A, B } : { A: B, B: A });
      game.deltas[0].score = on(start);
      game.deltas[8] = {
        score: on(change),
        ...(won && { phase: "ended", winner: side }),
      };
      for (const e of game.events) e.seat = rival + "1";
      const play = rankedPlays(game).find((p) => p.end === 8);
      assert.equal(play.side, side, play.category);
      return play.category;
    });
  const twice = (category) => [category, category];
  const paid = { A: 1, B: 0 };
  assert.deepEqual(sides("ctf", paid), twice("Capture"));
  assert.deepEqual(sides("flights", paid), twice("Departure"));
  assert.deepEqual(sides("hill", paid), twice("Lead change"));
  // The bell pays both of them, and one goes in front.
  assert.deepEqual(
    sides("dom", { A: 9, B: 8 }, { start: { A: 6, B: 7 } }),
    twice("Lead change"),
  );
  assert.deepEqual(
    sides("hill", { A: 3, B: 2 }, { won: "Photo finish" }),
    twice("Photo finish"),
  );
  assert.deepEqual(
    sides("hill", { A: 9, B: 2 }, { won: "Upset" }),
    twice("Upset"),
  );
});

test("the hosts signing off is no praise for the last play", () => {
  const game = tape("goodbye", 24, "dom");
  game.deltas[0].owners = ["A"];
  game.deltas[2] = { score: { A: 9, B: 4 } };
  game.deltas[24] = { phase: "ended", winner: "A", owners: ["B"] };
  const cheer = (seq) => {
    game.booth = [{ seq, channel: "Booth", host: "color", text: "And done." }];
    return rankedPlays(game);
  };
  const [last] = cheer(24);
  assert.equal(last.category, "Takeover");
  assert.equal(last.score, 86);
  // On any other step it still counts, by itself too.
  const [{ category, score }] = cheer(10).filter((p) => p.end === 10);
  assert.deepEqual([category, score], ["Booth pick", 60]);
  delete game.deltas[24].owners;
  assert.ok(cheer(24).every((p) => p.end !== 24));
});

test("timeouts and no-op turns alone cannot earn a highlight", () => {
  const saved = tape("quiet");
  for (const e of saved.events) e.action = "wait";
  saved.deltas[11] = { score: { A: 1, B: 0 } };
  saved.deltas[12] = { phase: "ended", winner: "A" };
  saved.events[11].timeout = true;
  assert.deepEqual(highlights(saved), []);
});

test("replays show the move's landing deck even when the next seat is upstairs", () => {
  const frame = {
    activeSeat: "B1",
    seats: [
      { id: "A1", pos: [4, 2] },
      { id: "B1", pos: [2, 1, 1] },
    ],
    lastEvent: { seat: "A1", from: [3, 2], to: [4, 2] },
  };
  assert.deepEqual(playPoint(frame), [4, 2]);
  assert.deepEqual(playPoint(frame, true), [2, 1, 1]);
  delete frame.lastEvent.to;
  assert.deepEqual(playPoint(frame), [4, 2]);
  frame.seats[0].pos = null;
  assert.deepEqual(playPoint(frame), [3, 2]);
});

test("daily show finds a play beyond the latest dozen without downloading the whole day", async () => {
  const records = Array.from({ length: 28 }, (_, i) => {
    const t = tape(String(i));
    t.events[3].action = "shove";
    t.events[3].disabled = ["B1", "B2"];
    if (i === 26) t.events[3].action = "handoff";
    if (i === 24) t.deltas[6] = { aboard: 4 };
    t.public.push({
      seq: 3,
      seat: "A1",
      channel: "All",
      text: "Broadcast my joke!",
    });
    return { tape: t, url: "/replay/" + i };
  });
  const rows = records.map(({ tape }) => ({
    id: tape.id,
    picks: highlightRanks(tape),
  }));
  assert.doesNotMatch(JSON.stringify(rows), /Broadcast|Player/);
  let reads = 0;
  const read = async (id) => {
    reads++;
    return records[id].tape;
  };
  const { reel, count } = await dailyReel(rows, read);
  assert.equal(count, 28);
  assert.deepEqual(reel, reelFor(records));
  assert.equal(reads, 5);
  assert.equal(reel[0].tape.id, "24");
  rows[26].picks = null;
  const fallback = await dailyReel(rows, async (id) => {
    if (id === "24") throw Error("Unlisted");
    return read(id);
  });
  assert.equal(fallback.missing, 1);
  assert.equal(fallback.reel[0].tape.id, "26");
  assert.equal(fallback.reel.length, 5);
});
test("templated calls stay in playback without earning a teamwork bonus", () => {
  const saved = tape("auto", 4);
  saved.public = ["A1", "A2"].map((seat) => ({
    seat,
    seq: 1,
    channel: "Team",
    messageSource: "templated",
    text: "Copy",
  }));
  assert.deepEqual(highlights(saved), []);
  saved.events[1].action = "handoff";
  assert.equal(highlights(saved)[0].score, 98);
});

test("a contested point is clipped when it clears, before the round pays out", () => {
  const game = tape("objective", 6);
  game.initial.board.zones[0].tiles = [
    [0, 2],
    [1, 2],
  ];
  game.deltas[0].zoneIndex = 0;
  for (const s of Object.values(game.deltas[0].seats)) s.hp = 3;
  game.events[1].action = "shove";
  game.deltas[2] = { seats: { 1: { pos: [1, 3] } } };
  game.deltas[5] = { score: { A: 1, B: 0 } };
  const [best] = highlights(game);
  assert.equal(best.category, "Point clear");
  assert.equal(best.end, 2);
  assert.match(best.title, /Player A1 clears Terminal for Team A/);
});

test("a routine pickup or repeated mission script stays out of the public reel", () => {
  const quiet = tape("routine", 8, "escort");
  quiet.events[3].action = "help";
  quiet.public = [
    {
      channel: "Team",
      seat: "A2",
      seq: 1,
      text: "Copy A1, I have Passport L1.",
    },
    { channel: "Team", seat: "A1", seq: 2, text: "En route." },
    {
      channel: "Team",
      seat: "A2",
      seq: 7,
      text: "Copy A3, I have Passport L1!",
    },
  ];
  assert.deepEqual(
    highlights(quiet).map((c) => c.category),
    ["Pickup"],
  );
  assert.deepEqual(highlightRanks(quiet).filter(isFeature), []);
  assert.deepEqual(reelFor([{ tape: quiet, url: "/replay/routine" }]), []);
});

function teamPlay(mode = "hill") {
  const game = tape("cover", 20, mode);
  game.initial.board.zones[0].tiles = [
    [0, 2],
    [1, 2],
  ];
  game.deltas[0].zoneIndex = 0;
  for (const s of Object.values(game.deltas[0].seats)) s.hp = 3;
  return game;
}

test("a teammate holding a contested point turns a clear into an assist", () => {
  const game = teamPlay();
  game.events[1] = {
    ...game.events[1],
    seat: "A2",
    action: "shove",
    target: [1, 2],
  };
  game.deltas[2] = { seats: { 1: { pos: [1, 3] } } };
  const [play] = highlights(game);
  assert.equal(play.category, "Assist");
  assert.match(play.title, /Player A2 clears Terminal · Player A1 holds/);
  assert.ok(isFeature(play));
  game.events[1].disabled = ["A2"];
  game.deltas[2].seats[2] = { hp: 0, pos: null };
  assert.match(
    highlights(game)[0].title,
    /Player A2 goes down · Player A1 holds Terminal/,
  );
  game.deltas[2].seats[0] = { pos: [0, 2, 1] };
  assert.deepEqual(highlights(game).filter(isFeature), []);
});

test("a last stand includes both the disable and a nearby teammate retaking that point", () => {
  const game = teamPlay();
  game.events[1] = {
    ...game.events[1],
    seat: "B1",
    action: "use",
    disabled: ["A1"],
  };
  game.deltas[2] = { seats: { 0: { hp: 0, pos: null } } };
  game.deltas[5] = { seats: { 1: { pos: [1, 3] } } };
  game.events[9].seat = "A2";
  game.deltas[10] = { seats: { 2: { pos: [1, 2] } } };
  const [play] = highlights(game);
  assert.equal(play.category, "Last stand");
  assert.deepEqual([play.start, play.end], [2, 10]);
  assert.match(play.title, /Player A1 goes down · Player A2 takes Terminal/);
  game.deltas[0].seats[0].pos = [0, 2, 1];
  assert.ok(!highlights(game).some((c) => c.category === "Last stand"));
  game.deltas[0].seats[0].pos = [0, 2];
  game.deltas[11] = game.deltas[10];
  game.deltas[10] = {};
  game.events[10].seat = "A2";
  assert.ok(!highlights(game).some((c) => c.category === "Last stand"));
});

test("only nearby losses count as cover on a flag run", () => {
  const game = teamPlay("ctf");
  game.deltas[0].seats[2].flag = "B";
  game.deltas[0].seats[0].pos = [2, 3];
  game.events[3] = {
    ...game.events[3],
    seat: "B1",
    action: "use",
    disabled: ["A1"],
  };
  game.deltas[4] = { seats: { 0: { hp: 0, pos: null } } };
  game.events[6].seat = "A2";
  game.deltas[7] = { score: { A: 1, B: 0 }, seats: { 2: { flag: null } } };
  assert.equal(highlights(game)[0].category, "Last stand");
  game.deltas[0].seats[0].pos = [2, 3, 1];
  assert.equal(highlights(game)[0].category, "Capture");
  game.deltas[0].seats[0].pos = [2, 2, 1];
  assert.equal(highlights(game)[0].category, "Capture");
  game.deltas[0].seats[0].flag = "B";
  game.deltas[0].seats[2].flag = null;
  game.deltas[7] = {};
  assert.equal(highlights(game)[0].category, "Carrier down");
});

test("booth and hot mic picks reference actual words by absolute track index", () => {
  const game = tape("lines");
  game.public = [
    { seq: 1, channel: "Team", seat: "A2", text: "Team only" },
    { seq: 2, channel: "Picket", seat: "P1", text: "Rally!" },
    {
      seq: 3,
      channel: "All",
      seat: "B2",
      messageSource: "templated",
      text: "Same speech",
    },
    { seq: 5, channel: "All", seat: "B1", text: "Race to [4,7]" },
    { seq: 6, channel: "All", seat: "B1", text: "Race to [3,20]" },
    {
      seq: 10,
      channel: "All",
      seat: "A1",
      text: "My cargo is mostly apologies.",
    },
  ];
  game.booth = [
    {
      seq: 4,
      channel: "Booth",
      host: "anchor",
      text: "A parcel or a peace offering?",
    },
    { seq: 4, channel: "Booth", host: "color", text: "Return to surrender!" },
  ];
  const quips = quoteClips(game, "All");
  assert.deepEqual(
    quips.map((item) => item.index),
    [5],
  );
  const [item] = quips;
  assert.deepEqual(quoteClip(game, "All", 5), item.clip);
  assert.equal(item.clip.speaker, "Player A1");
  assert.equal(item.clip.quote, game.public[5].text);
  assert.ok(isFeature(item.clip));
  assert.ok(
    item.clip.start <= 10 &&
      item.clip.end >= 10 &&
      item.clip.end <= game.events.length,
  );
  const hosts = quoteClips(game, "Booth");
  assert.deepEqual(
    hosts.map((item) => item.clip.speaker),
    ["Hal", "Pip"],
  );
  assert.equal(quoteClip(game, "Booth", 1).quote, game.booth[1].text);
  assert.equal(quoteClip(game, "Booth", 99), undefined);
  assert.equal(quoteClip(game, "All", 0), undefined);
  assert.equal(quoteClip(game, "Team", 0), undefined);
  assert.equal(quoteClip(game, "All", "5"), undefined);
  for (const e of game.events) e.action = "wait";
  assert.deepEqual(quoteClips(game, "All"), []);
  assert.deepEqual(quoteClips(game, "Booth"), []);
});
