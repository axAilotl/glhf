import test from "node:test";
import assert from "node:assert/strict";
import { nextMatch, withNext } from "./next-match.js";
import { composeShow } from "./parcel-show.js";
import {
  checkStoryLine,
  scriptStory,
  storyCueCard,
  storyScript,
} from "./story-ai.js";
import { courierLines, desk, storyLines, storyNames } from "./story-lines.js";
import { courierOfTheDay, pickStories, storylines } from "./storylines.js";
import { playReasons, topPlays, weighPlay } from "./top-plays.js";

const noon = Date.parse("2026-12-18T12:00:00Z");
const day = 86400000;
let serial = 0;
// One finished hill duel in the shape match-facts.js writes. `a` and `b` are
// the model each side declared.
function match(a, b, winner, extra = {}) {
  const id = (++serial).toString(16).padStart(32, "0");
  const seat = (team, key, more) => ({
    id: team + 1,
    team,
    name: "Callsign " + key + serial,
    bot: "Dusty",
    weapon: "Stapler",
    model: { key, label: "Model " + key },
    kos: 0,
    downs: 0,
    captures: 0,
    held: 0,
    rescues: 0,
    ...more,
  });
  const { seatA, seatB, ...rest } = extra;
  return {
    id,
    at: noon + serial * 1000,
    mode: "hill",
    modeLabel: "Standing Meeting",
    venue: "Packing Slip",
    round: 9,
    cap: 17,
    winner,
    score: winner === "A" ? [4, 2] : [2, 4],
    coop: false,
    finish: "early",
    line: [[2, 1, 0]],
    changes: 0,
    rated: true,
    steps: 90,
    seats: [seat("A", a, seatA), seat("B", b, seatB)],
    ...rest,
  };
}
const kinds = (today, past = [], whole = true) =>
  storylines(today, past, whole).map((s) => s.kind);
const earlier = (games) => games.map((g) => ({ ...g, at: g.at - day }));

test("a comeback needs a real deficit and names the round it turned", () => {
  const decider = { seq: 80, round: 17, from: [5, 5], to: [6, 5] };
  const back = (by) =>
    match("x", "y", "A", {
      score: [6, 5],
      round: 17,
      finish: "distance",
      decider,
      hole: { by, A: 5 - by, B: 5, round: 13 },
    });
  const [story] = storylines([back(3)], []);
  assert.equal(story.kind, "comeback");
  assert.deepEqual(story.n.down, [2, 5]);
  assert.equal(story.n.left, 4);
  assert.deepEqual(story.proof[0].seqs, [65, 80]);
  // One point behind is not a comeback. The last round still is a story.
  assert.deepEqual(kinds([back(1)]), ["buzzer"]);
  assert.deepEqual(
    kinds([match("x", "y", "A", { decider: { ...decider, round: 9 } })]),
    [],
  );
});

test("an upset rests on ratings at kick-off in a rated match", () => {
  const rated = (w, l, more) =>
    match("x", "y", "A", {
      seatA: { rating: w },
      seatB: { rating: l },
      ...more,
    });
  const [story] = storylines([rated(1177, 1337)], []);
  assert.equal(story.kind, "upset");
  assert.equal(story.n.chance, 28);
  assert.deepEqual(kinds([rated(1337, 1177)]), []);
  assert.deepEqual(kinds([rated(1290, 1337)]), []);
  assert.deepEqual(kinds([rated(1177, 1337, { rated: false })]), []);
  assert.deepEqual(kinds([match("x", "y", "A")]), [], "no ratings, no claim");
});

test("runs are counted by identity, told once and dropped when broken", () => {
  const past = earlier([match("x", "y", "A"), match("z", "x", "B")]);
  const won = match("x", "w", "A");
  const [streak] = storylines([won], past);
  assert.equal(streak.kind, "streak");
  assert.equal(streak.n.run, 3);
  assert.equal(streak.proof.length, 3);
  const lost = match("v", "x", "A");
  assert.deepEqual(kinds([won, lost], past), ["run-ends"]);
  // Two seats on one name are not one player. A mirror match has no result.
  assert.deepEqual(kinds([match("x", "x", "A")], past), []);
  assert.deepEqual(kinds([won], null), [], "no runs across a gap");
});

test("a first win needs the whole record", () => {
  const tries = earlier([1, 2, 3].map(() => match("n", "p", "D")));
  const lost = tries.map((f) => ({ ...f, winner: "B" }));
  const won = match("n", "q", "A");
  assert.deepEqual(kinds([won], lost, true), ["first-win"]);
  assert.deepEqual(kinds([won], lost, false), []);
  assert.deepEqual(kinds([won], lost.slice(1), true), []);
});

test("an arranged series makes no run and no rematch, but can be a story", () => {
  const show = { series: { id: "s1", teamA: "One", teamB: "Two" } };
  const past = earlier([match("x", "y", "A"), match("x", "z", "A")]);
  // It adds no win to a run, and doesn't break one either.
  assert.deepEqual(kinds([match("x", "w", "A", show)], past), []);
  assert.deepEqual(kinds([match("x", "w", "B", show)], past), []);
  const lost = earlier([match("x", "v", "B", show)]);
  const [streak] = storylines([match("x", "w", "A")], [...past, ...lost]);
  assert.equal(streak.kind, "streak");
  assert.equal(streak.n.run, 3);
  assert.ok(streak.proof.every((p) => p.match !== lost[0].id));
  // Nor is it a meeting in a series, on either side of the count.
  const met = earlier([match("x", "y", "B", show)]);
  assert.deepEqual(kinds([match("x", "y", "A")], met), []);
  assert.deepEqual(kinds([match("x", "y", "A", show)], past.slice(0, 1)), []);
  // What happened inside the match is still news.
  assert.deepEqual(kinds([match("p", "q", "A", { ...show, score: [8, 0] })]), [
    "shutout",
  ]);
  // "A first win on our record" is about every match on record.
  const tries = earlier([1, 2, 3].map(() => match("n", "p", "B")));
  const won = earlier([match("n", "p", "A", show)]);
  assert.deepEqual(kinds([match("n", "q", "A")], tries), ["first-win"]);
  assert.deepEqual(kinds([match("n", "q", "A")], [...tries, ...won]), []);
});

test("rematches keep a series score, and a build needs a past", () => {
  const first = earlier([match("x", "y", "B")]);
  const [again] = storylines([match("y", "x", "B")], first);
  assert.equal(again.kind, "revenge");
  assert.deepEqual(again.n.series, [1, 1]);

  const kit = { seatA: { bot: "Otto", weapon: "Mortar" } };
  const losses = earlier(["a", "b", "c"].map((k) => match(k, k + 1, "B", kit)));
  const wins = ["d", "e", "f"].map((k) => match(k, k + 1, "A", kit));
  const build = storylines(wins, losses).find((s) => s.kind === "build");
  assert.deepEqual(build.n, { today: [3, 3], before: [0, 3] });
  assert.ok(!kinds(wins, []).includes("build"), "nothing to compare with");
});

test("no day leads with the same kind twice unless it is clearly better", () => {
  const story = (kind, weight, m) => ({
    kind,
    weight,
    match: m,
    key: kind + m,
  });
  const pool = [
    story("comeback", 120, "1"),
    story("upset", 110, "2"),
    story("upset", 109, "3"),
  ];
  const lead = (lastLead) =>
    pickStories(pool, [], { lastLead }).map((s) => s.key);
  assert.deepEqual(lead(), ["comeback1", "upset2"]);
  assert.deepEqual(lead("comeback"), ["upset2", "comeback1"]);
});

test("every play in a countdown has its own true reason", () => {
  const facts = match("x", "y", "A", {
    round: 17,
    score: [6, 5],
    line: [
      [13, 2, 5],
      [16, 5, 5],
      [17, 6, 5],
    ],
    decider: { seq: 80, round: 17, from: [5, 5], to: [6, 5] },
  });
  const clip = { start: 76, end: 80, round: 17, score: 90, category: "Assist" };
  const [[code, , text]] = playReasons({ ...clip, team: "A" }, facts);
  assert.equal(code, "won-it");
  assert.match(text, /last round. 6 to 5/);
  // The same step by a beaten side is no winning point.
  assert.equal(playReasons({ ...clip, team: "B" }, facts)[0][0], "in-vain");
  assert.deepEqual(weighPlay(clip, null), clip);
  const picks = topPlays(
    ["1", "2"].map((url) => ({
      url,
      clip: weighPlay({ ...clip, team: "A", kos: 2 }, facts),
    })),
  );
  assert.equal(new Set(picks.map((p) => p.clip.reason)).size, 2);
  // A shared bus and a level finish have reasons of their own.
  const bus = { ...facts, mode: "escort", coop: true, aboard: 2 };
  assert.match(playReasons(clip, bus)[0][2], /with 2 of 4 aboard/);
  assert.deepEqual(playReasons(clip, { ...bus, winner: "B" }), []);
  const level = { ...facts, winner: "draw", score: [3, 3], decider: undefined };
  assert.match(playReasons(clip, level)[0][2], /level at 3 each/);
});

test("a day of single deliveries never gives two plays the same reason", () => {
  const delivery = (url, round) => {
    const facts = match(url, "y", "A", {
      mode: "ctf",
      finish: "capture",
      round,
      score: [1, 0],
      line: [[round, 1, 0]],
      decider: { seq: 80, round, from: [0, 0], to: [1, 0] },
    });
    const clip = { start: 76, end: 80, round, score: 113, team: "A" };
    return {
      url,
      clip: weighPlay({ ...clip, category: "Capture" }, facts),
      cap: facts.cap,
    };
  };
  const day = [7, 8, 9, 10, 11].map((round, i) => delivery("m" + i, round));
  const said = topPlays(day).map((p) => p.clip.reason.replace(/\d+/g, "#"));
  assert.equal(new Set(said).size, 5, said.join(" / "));
  // The one that came in the last round is worth the most, and says so.
  const last = delivery("last", day[0].cap);
  const [top] = topPlays([...day, last]);
  assert.equal(top.url, "last");
  assert.match(top.clip.reason, /last round/);
});

test("a show shrinks with the day and never repeats a line", () => {
  const at = "2026-12-18";
  const show = (facts, history = []) =>
    composeShow({ day: at, facts, history, whole: true }).beats;
  assert.deepEqual(
    show([]).map((b) => b.kind),
    ["open", "sign-off"],
  );
  const plain = show([match("x", "y", "A")]);
  assert.deepEqual(
    plain.map((b) => b.kind),
    ["open", "story", "sign-off"],
  );
  assert.equal(plain[1].story.kind, "result");
  assert.doesNotMatch(plain[0].lines[0].text, /Still to come/);
  const busy = show(
    [
      match("x", "y", "A", {
        seatA: { rating: 1100, kos: 4 },
        seatB: { rating: 1300 },
      }),
      match("p", "q", "A", { score: [8, 0] }),
    ],
    earlier([match("r", "s", "A")]),
  );
  assert.deepEqual(
    busy.map((b) => b.story?.kind ?? b.kind),
    ["open", "upset", "shutout", "courier", "sign-off"],
  );
  const lines = busy.flatMap((b) => Object.values(b.lines)).map((l) => l.text);
  assert.equal(new Set(lines).size, lines.length);
});

test("two days in a row use different words for the same kind of story", () => {
  const f = match("x", "y", "A", { score: [8, 0] });
  const [story] = storylines([f], []);
  const names = storyNames(story, f);
  const [one, two] = [10, 11].map((turn) => storyLines(story, names, turn));
  for (const part of ["setup", "reply", "call", "close"])
    assert.notEqual(one[part], two[part]);
});

test("every part of a story has four versions, and no two stories share one", () => {
  // Every number is one of a kind, so a wrong one shows.
  const n = {
    ...{ final: [61, 52], by: 13, at: 14, left: 15, down: [16, 29] },
    ...{ turned: 18, cap: 19, round: 20, before: [21, 22], level: 23 },
    ...{ ratings: [1177, 1337], gap: 160, chance: 28, run: 24, tries: 25 },
    ...{ meeting: 26, series: [27, 30], today: [31, 32] },
  };
  const base = { who: "Rook", build: { bot: "Otto", weapon: "Mortar" } };
  const names = { win: "Nova", lose: "Ash" };
  const cases = Object.keys(desk).map((kind) => [{ ...base, kind, n }, names]);
  cases.find(([s]) => s.kind === "full-bus")[0].n = { ...n, aboard: 4 };
  cases.push(
    [{ ...base, kind: "result", n: { ...n, aboard: 3 } }, names],
    [
      { ...base, kind: "result", n },
      { win: null, lose: null },
    ],
  );
  const heard = new Map();
  for (const [story, called] of cases) {
    const shows = [0, 1, 2, 3].map((turn) => storyLines(story, called, turn));
    const known = JSON.stringify(story.n).match(/\d+/g);
    for (const part of ["setup", "reply", "call", "close"]) {
      const lines = shows.map((show) => show[part]);
      assert.equal(new Set(lines).size, 4, `${story.kind} ${part}`);
      for (const line of lines) {
        assert.doesNotMatch(line, /undefined|null|NaN|\bflag/i);
        // Hal has the record. Pip never claims a number.
        const hal = ["setup", "call"].includes(part);
        for (const x of line.match(/\d+/g) ?? [])
          assert.ok(
            hal && (known.includes(x) || (x === "4" && story.n.aboard)),
            line,
          );
        assert.equal(heard.get(line) ?? story.kind, story.kind, line);
        heard.set(line, story.kind);
      }
    }
  }
  for (const won of [true, false]) {
    const story = { ...base, n: { kos: 4, captures: 1, rescues: 0, won } };
    const shows = [0, 1, 2, 3].map((turn) => courierLines(story, turn));
    for (const part of ["setup", "reply"])
      assert.equal(new Set(shows.map((s) => s[part])).size, 4);
    for (const { setup } of shows)
      assert.match(setup, /4 knockouts and 1 delivery/);
  }
});

test("the scriptwriter sees tokens and numbers, never a name", async () => {
  const f = match("secretmodel", "y", "A", {
    venue: "Secret Venue",
    seatA: { rating: 1100, name: "SecretCallsign" },
    seatB: { rating: 1300 },
  });
  const [story] = storylines([f], []);
  const sent = [];
  const replies = [
    "WINNERS were given 24 percent. LOSERS noticed.",
    "That spreadsheet needs a hug, Hal.",
  ];
  const written = await scriptStory(storyCueCard(story), async (_, input) => {
    sent.push(input);
    return { choices: [{ message: { content: replies[sent.length - 1] } }] };
  });
  assert.doesNotMatch(JSON.stringify(sent), /secret/i);
  const script = storyScript(story, f, written);
  assert.match(
    script.lines.setup.text,
    /^SecretCallsign were given 24 percent/,
  );
  assert.equal(script.lines.reply.source, "DeepSeek");

  const { facts } = storyCueCard(story);
  assert.equal(checkStoryLine("WINNERS won 99 times.", facts, 20), undefined);
  assert.equal(
    checkStoryLine("WINNERS won three times.", facts, 20),
    undefined,
  );
  assert.equal(checkStoryLine("SUBJECT did it.", facts, 20), undefined);
  assert.equal(storyScript(story, f, null), null);
});

test("the courier of the day is one seat in one match", () => {
  const f = match("x", "y", "A", { seatB: { kos: 7, downs: 1 } });
  const best = courierOfTheDay([f, match("x", "y", "A")]);
  assert.equal(best.match, f.id);
  assert.equal(best.seat, "B1");
  assert.equal(best.n.won, false);
  assert.equal(courierOfTheDay([match("x", "y", "A")]), null);
});

test("the look ahead follows the arena and sits before the sign-off", () => {
  const lobby = { waiting: 0, players: [], forming: [] };
  assert.equal(nextMatch({ lobby }).state, "open");
  const player = (effort) => ({ name: "P", effort });
  const waiting = nextMatch({
    lobby: {
      ...lobby,
      waiting: 3,
      players: ["low", "high", "high"].map(player),
    },
  });
  assert.equal(waiting.state, "waiting");
  assert.equal(waiting.effort, "high");
  assert.match(waiting.hal, /^2 agents/);
  const live = nextMatch({
    lobby,
    live: [{ mode: "ctf", teamSize: 2, watchUrl: "/multiplayer#x/y" }],
  });
  assert.equal(live.state, "live");
  const beats = [{ kind: "open" }, { kind: "sign-off" }];
  assert.deepEqual(
    withNext(beats, live).map((b) => b.kind),
    ["open", "next", "sign-off"],
  );
  assert.equal(withNext(beats, null), beats);
});

// A recorded play of a match, as the index keeps it.
const playOf = (f, extra) => ({
  matchId: f.id,
  clip: { start: 40, end: 48 },
  category: "Capture",
  score: 100,
  round: 5,
  star: { name: "Callsign", team: "A" },
  knockouts: 2,
  modeLabel: f.modeLabel,
  layout: f.venue,
  headline: "A play",
  lines: { reaction: { host: "color", text: "Well!" } },
  ...extra,
});
const countdown = (facts, segments) =>
  composeShow({ day: "2026-12-18", facts, history: [], segments }).beats.filter(
    (b) => b.kind === "play",
  );

test("equal plays rank newest first, however the rows arrive", () => {
  const facts = ["a", "b", "c", "d"].map((x) => match(x, x + "2", "A"));
  // The plain result of the newest match opens the show with its own play.
  const segments = facts.map((f) => playOf(f));
  const order = countdown(facts, segments).map((b) => b.matchId);
  assert.equal(order.length, 3);
  // The countdown ends on number 1, the newest of the equals.
  assert.deepEqual(order, order.toSorted());
  assert.deepEqual(
    countdown(facts, segments.toReversed()).map((b) => b.matchId),
    order,
  );
});

test("a countdown is 5, 3 or 1 plays, each with a reason of its own", () => {
  const hollow = /Their side won it|It was not enough|It ended level/;
  // How a match ended is the only thing to say about these.
  const plain = [
    match("a", "b", "A"),
    match("c", "d", "B"),
    match("e", "f", "draw", { score: [3, 3] }),
  ];
  const results = plain.map((f) => playOf(f, { knockouts: 0 }));
  assert.deepEqual(countdown(plain, results), []);
  for (const [good, shown] of [
    [1, 1],
    [2, 1],
    [3, 3],
    [4, 3],
    [5, 5],
    [6, 5],
  ]) {
    // The story of this day has another play, so it takes none from the list.
    const lead = match("g", "h", "A", { score: [9, 0] });
    const facts = Array.from({ length: good }, (_, i) =>
      match("p" + i, "q" + i, "A", {
        finish: "capture",
        line: [[i + 2, 1, 0]],
        decider: { seq: 44, round: i + 2, from: [0, 0], to: [1, 0] },
      }),
    );
    const segments = facts.map((f) => playOf(f, { knockouts: 0 }));
    const beats = countdown(
      [lead, ...plain, ...facts],
      [...results, ...segments],
    );
    assert.equal(beats.length, shown, `${good} plays with a reason`);
    const reasons = beats.map((b) => b.reason);
    assert.equal(new Set(reasons).size, shown);
    for (const [n, reason] of reasons.entries()) {
      assert.doesNotMatch(reason, hollow);
      assert.equal(beats[n].lines.call.text, reason);
    }
  }
});

test("a series names the models it follows, and a level score its tiebreak", () => {
  const [first] = earlier([match("x", "y", "B")]);
  const again = match("x", "y", "B", { score: [0, 0], finish: "tiebreak" });
  const story = storylines([again], [first]).find((s) => s.kind === "rematch");
  const lines = Object.values(storyLines(story, storyNames(story, again))).join(
    " ",
  );
  assert.match(lines, /Model y won the last one/);
  assert.match(lines, /did it again, on the tiebreak/);
  // Both callsigns were new today, so neither can have won the last one.
  assert.doesNotMatch(lines, /Callsign|0 to 0/);
});

test("a side that drew level and won on the tiebreak does not stop the show", () => {
  const facts = {
    version: 1,
    id: "level",
    at: Date.parse("2026-12-23T10:00:00Z"),
    mode: "hill",
    modeLabel: "Standing Meeting",
    format: "Duel",
    venue: "Lab",
    round: 12,
    cap: 12,
    winner: "A",
    score: [4, 4],
    coop: false,
    finish: "tiebreak",
    line: [
      [3, 0, 2],
      [9, 4, 4],
    ],
    changes: 0,
    hole: { by: 2, A: 0, B: 2, round: 3 },
    rated: false,
    steps: 60,
    seats: ["A1", "B1"].map((id) => ({
      id,
      team: id[0],
      name: id,
      bot: "Dusty",
      weapon: "Glock",
      utility: "Bubble",
      kos: 0,
      downs: 0,
      captures: 0,
      held: 0,
      rescues: 0,
    })),
  };
  const { beats } = composeShow({
    day: "2026-12-23",
    facts: [facts],
    history: [],
  });
  assert.ok(beats.some((b) => b.kind === "story"));
});
