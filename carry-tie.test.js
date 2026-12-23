// How a Capture without a lead ends: the team that carried the rival parcel
// closest to its own chute wins. Every match here runs through the engine.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readySeat } from "./any-kit.js";
import { offset } from "./board.js";
import { localBooth } from "./broadcast.js";
import { buildRoomPayload } from "./compact-view.js";
import { moment, playOfMatch, rankedPlays } from "./highlight-picks.js";
import { matchFacts } from "./match-facts.js";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { createMatch, playMatch } from "./match.js";
import { carryLead, decidingCarry } from "./modes/ctf.js";
import { draftDecider } from "./parcel-segment.js";
import { playCalls } from "./play-calls.js";
import { storyLines, storyNames } from "./story-lines.js";
import { storylines } from "./storylines.js";
import { board, give, ids, other, recorded, seat } from "./test-carry.js";

const start = (fields = {}) => ({
  ...createMatch(
    board,
    ids.map((id) => ({
      ...{ id, team: id[0], name: id, control: "Agent" },
      ...{ bot: "Dusty", weapon: "Glock", utility: "Bubble" },
    })),
  ),
  ...fields,
});
const play = (s, action, more) => playMatch(s, { action, ...more }).at(-1);
const walk = (s, ...steps) => play(s, "move_path", { steps });
function pass(s, n = 1) {
  while (n--) s = play(s, "wait");
  return s;
}
const turnOf = (s, id) => {
  while (s.activeSeat !== id) s = pass(s);
  return s;
};
const finish = (s) => {
  while (s.phase === "playing") s = pass(s);
  return s;
};
// The parcel goes back without anybody touching it again.
function lose(s, id) {
  const next = structuredClone(s);
  const a = seat(next, id);
  next.flags[a.flag].carrier = null;
  next.flags[a.flag].at = board.flags[a.flag];
  Object.assign(a, { flag: null, pos: board.pads[a.team][Number(id[1]) - 1] });
  return next;
}
const none = { A: null, B: null };

test("the walk counts where a turn ends, not where it passed", () => {
  let s = give(start(), "A1", 6);
  const near = walk(s, "south", "south", "south");
  assert.equal(near.turnIndex, 1);
  assert.deepEqual(near.bestCarry, none, "the turn is still open");
  s = pass(walk(near, "north", "north"));
  assert.equal(s.turnIndex, 2);
  assert.deepEqual(s.bestCarry, { A: 5, B: null });
  // Everybody who carries is measured whenever any turn ends.
  s = pass(give(s, "B2", 4));
  assert.deepEqual(s.bestCarry, { A: 5, B: 4 });
  // Farther away again changes nothing.
  s = pass(give(s, "B2", 7));
  assert.deepEqual(s.bestCarry, { A: 5, B: 4 });
});

test("a turn that runs its robot out of moves is measured as well", () => {
  let s = give(start(), "A1", 8);
  seat(s, "A1").actionsLeft = 0;
  s = walk(s, ...Array(6).fill("south"));
  assert.equal(s.turnIndex, 2);
  assert.equal(s.bestCarry.A, 2);
});

test("a dropped parcel and a knocked-out carrier leave the record standing", () => {
  let s = pass(give(start(), "A1", 4));
  seat(s, "B1").pos = offset(seat(s, "A1").pos, [1, 0]);
  seat(s, "A1").hp = 1;
  s = play(s, "use", { target: seat(s, "A1").pos });
  assert.deepEqual(s.lastEvent.disabled, ["A1"]);
  assert.equal(s.flags.B.carrier, null);
  const down = finish(s);
  assert.deepEqual(down.bestCarry, { A: 4, B: null });
  assert.equal(down.winner, "A");
  s = turnOf(pass(give(start(), "A1", 3)), "A1");
  assert.equal(finish(play(s, "drop")).winner, "A");
});

for (const team of ["A", "B"]) {
  const rival = other[team];
  // Both teams had the parcel once and hold nothing at the end.
  const ended = (mine, theirs) => {
    let s = start({ roundCap: 2 });
    for (const [id, steps] of [
      [team + "1", mine],
      [rival + "1", theirs],
    ])
      if (steps !== null) s = lose(pass(give(s, id, steps)), id);
    return finish(s);
  };
  const best = (mine, theirs) => ({ [team]: mine, [rival]: theirs });

  test(`Team ${team} wins a tie with the closer or the only carry`, () => {
    const closer = ended(4, 11);
    assert.equal(closer.round, 2);
    assert.deepEqual({ ...closer.bestCarry }, { ...none, ...best(4, 11) });
    assert.equal(closer.winner, team);
    assert.equal(
      closer.reason,
      `No capture. Team ${team} carried the parcel closer: 4 steps from the chute, Team ${rival} 11.`,
    );
    const only = ended(1, null);
    assert.equal(only.winner, team);
    assert.equal(
      only.reason,
      `No capture. Only Team ${team} ended a turn carrying the parcel, 1 step from the chute.`,
    );
    // The last carrier on the floor has no claim of its own.
    let s = lose(pass(give(start({ roundCap: 2 }), team + "1", 4)), team + "1");
    s = finish(give(s, rival + "1", 9));
    assert.equal(seat(s, rival + "1").flag, team);
    assert.equal(s.winner, team);
  });
}

test("equal carries draw, and so does a match without one", () => {
  let s = pass(give(start({ roundCap: 1 }), "A1", 6));
  s = finish(give(s, "B1", 6));
  assert.equal(s.winner, "draw");
  assert.equal(
    s.reason,
    "No capture. Both teams carried the parcel to 6 steps from the chute.",
  );
  s = finish(start());
  assert.equal(s.round, 20);
  assert.equal(s.winner, "draw");
  assert.equal(s.reason, "No capture and no parcel carry to compare.");
});

test("a lead still wins, however close the other team got", () => {
  let s = turnOf(pass(give(start(), "B1", 1)), "A1");
  s = finish(walk(give(lose(s, "B1"), "A1", 2), "south", "south"));
  assert.deepEqual(s.score, { A: 1, B: 0 });
  assert.equal(s.winner, "A");
  assert.equal(s.reason, "Unanswered capture.");
});

// One capture each in the first round, and a carry of A before them.
function doubled(cap) {
  let s = pass(give(start({ roundCap: cap }), "A2", 5));
  assert.equal(s.bestCarry.A, 5);
  s = pass(walk(give(lose(s, "A2"), "B1", 1), "south"));
  s = pass(walk(give(s, "A2", 1), "south"));
  assert.deepEqual(s.score, { A: 1, B: 1 });
  assert.equal(s.bestCarry.A, 5, "until the round closes");
  return pass(s);
}

test("a double capture starts both records afresh", () => {
  let s = doubled(3);
  assert.equal(s.round, 2);
  assert.deepEqual(s.bestCarry, none);
  assert.equal(finish(s).winner, "draw");
  s = finish(give(s, "B1", 9));
  assert.equal(s.winner, "B");
  assert.equal(
    s.reason,
    "Equal captures. Only Team B ended a turn carrying the parcel, 9 steps from the chute.",
  );
});

test("a double capture in the last round leaves nothing to compare", () => {
  const s = doubled(1);
  assert.deepEqual(s.bestCarry, none);
  assert.equal(s.winner, "draw");
  assert.equal(s.reason, "Equal captures and no parcel carry to compare.");
});

test("a match under way without a record is measured from its next carry", () => {
  const under = start({ roundCap: 2 });
  delete under.bestCarry;
  assert.equal(finish(under).winner, "draw");
  assert.ok(!("bestCarry" in pass(under)));
  const s = pass(give(under, "A1", 7));
  assert.deepEqual(s.bestCarry, { A: 7, B: null });
  assert.equal(finish(s).winner, "A");
});

test("a carrier with no walk to its chute has no distance to record", () => {
  let s = give(start(), "A1", 5);
  s.crates = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ].map((d) => offset(seat(s, "A1").pos, d));
  s = pass(s);
  assert.deepEqual(s.bestCarry, none);
});

test("players read both records on every reply, also in short ones", async () => {
  const { room } = recorded();
  const id = room.state.activeSeat;
  const boardHash = board.hash;
  for (const who of ids)
    for (const args of [{ full: true }, { compact: true, boardHash }]) {
      const { field } = seatView(room, who, args);
      assert.deepEqual(field.bestCarry, { A: 4, B: 11 });
    }
  // The state's own copy would only repeat it.
  assert.ok(!("bestCarry" in seatView(room, id, { compact: true })));
  const args = { revision: room.revision, action: "wait", boardHash };
  const { deltas, moveResult } = seatRequest(room, id, true, "play", args);
  const { payload } = await buildRoomPayload({
    ...{ r: room, who: id, mcp: true, name: "play", args, seatView },
    result: { deltas, moveResult },
  });
  assert.equal(payload.moveResult.next, "observe");
  assert.deepEqual(payload.field.bestCarry, { A: 4, B: 11 });
  // A room from before the rule says there is none yet.
  const before = structuredClone(room);
  delete before.state.bestCarry;
  assert.deepEqual(seatView(before, id).field.bestCarry, none);
  const hill = lobbyState({
    hostSeat: null,
    generate: { mode: "hill" },
    controls: { A1: "Agent" },
  });
  for (const { id, control } of hill.state.seats)
    readySeat(hill, id, control === "Agent");
  seatRequest(hill, "host", false, "launch", { revision: hill.revision });
  assert.ok(!("bestCarry" in hill.state));
  assert.ok(!("bestCarry" in seatView(hill, "A1").field));
});

test("the turn with the winning carry is found, also after a double capture", () => {
  const s = start({ roundCap: 4 });
  const again = doubled(4);
  // Five steps before the double capture, and five again after it.
  const frames = [s, pass(give(s, "A2", 5)), again];
  frames.push(pass(give(again, "A2", 5)));
  frames.push(finish(lose(frames[3], "A2")));
  const { carrier, ...carry } = decidingCarry(frames);
  assert.deepEqual(carry, { seq: 3, round: 2, steps: 5, rival: null });
  assert.equal(carrier.id, "A2");
  assert.equal(decidingCarry(frames.slice(0, -1)), undefined, "not over yet");
  // No turn of a recording made the carry that it starts with.
  const made = frames.map((f) => ({ ...f, bestCarry: { A: 5, B: null } }));
  assert.equal(decidingCarry(made), undefined);
});

test("the result card shows the carry that won, and any other match its best play", () => {
  const card = (tape) =>
    playOfMatch([...matchFrames(tape)], rankedPlays(tape))?.title;
  const won = normalizeMatchTape(recorded().end());
  assert.equal(card(won), "A1 gets the parcel to 4 steps from the chute");
  const level = normalizeMatchTape(recorded({ far: 4 }).end());
  assert.equal(card(level), rankedPlays(level)[0]?.title);
});

test("Parcel Center shows the carry that won and says what it was", () => {
  const tape = normalizeMatchTape(recorded().end());
  const facts = matchFacts(tape, 0);
  assert.deepEqual(facts.carry, { seq: 1, round: 1, steps: 4, rival: 11 });
  const cut = draftDecider(tape, facts, 0);
  assert.equal(cut.clip.keySeq, 1);
  assert.equal(cut.star.seat, "A1");
  const told = (f, turn) => {
    const [story] = storylines([f], []);
    assert.equal(story.kind, "tiebreak");
    return storyLines(story, storyNames(story, f), turn);
  };
  const alone = { ...facts, carry: { ...facts.carry, rival: null } };
  for (let turn = 0; turn < 4; turn++) {
    for (const f of [facts, alone]) {
      const { tease, setup, call } = told(f, turn);
      assert.match(tease, /^A1 and A2 won a tie with the closest carry$/);
      assert.match(setup, /clos/);
      assert.match(call, /4 steps from the chute/);
      assert.match(call, /A1 and A2/);
      assert.doesNotMatch(tease + setup + call, /tiebreak|null|undefined/);
      const rival = f === facts ? /no closer than 11\./ : /had no carry/;
      assert.match(call, turn === 2 ? /nobody got closer/ : rival);
    }
    // Without a record there is only the word for it.
    const { carry, ...old } = facts;
    const { setup, call } = told(old, turn);
    assert.doesNotMatch(setup + call, /carr|steps/);
  }
  const old = normalizeMatchTape(recorded({ far: 4 }).end());
  assert.ok(!("carry" in matchFacts(old, 0)));
});

test("the hosts open with the tie rule only where it holds", () => {
  const opens = (tape) => localBooth([...matchFrames(tape)])[0].text;
  const now = opens(normalizeMatchTape(recorded().end()));
  assert.match(now, /capture wins, and the closest carry .* settles a tie\.$/);
  const before = normalizeMatchTape(recorded({ record: false }).end());
  assert.match(opens(before), /First unanswered capture wins\.$/);
});

test("a recording keeps the record and refuses a made-up one", () => {
  const raw = recorded().end();
  const tape = normalizeMatchTape(raw);
  assert.deepEqual(tape, raw);
  const frames = [...matchFrames(tape)];
  assert.deepEqual(frames[0].bestCarry, none);
  assert.deepEqual(frames.at(-1).bestCarry, { A: 4, B: 11 });
  assert.equal(frames.at(-1).winner, "A");
  for (const bad of [
    null,
    4,
    [],
    {},
    { A: 4 },
    { A: -1, B: null },
    { A: 1.5, B: null },
    { A: "4", B: 11 },
    { A: 9999, B: 11 },
  ]) {
    const forged = structuredClone(raw);
    forged.deltas[2].bestCarry = bad;
    assert.throws(() => normalizeMatchTape(forged), /Invalid/);
  }
  // A match that was under way when the rule came has none at first.
  const late = normalizeMatchTape(recorded({ record: false }).end());
  assert.ok(!("bestCarry" in [...matchFrames(late)][0]));
  assert.equal([...matchFrames(late)].at(-1).winner, "A");
});

registerHooks({
  load(url, context, next) {
    const source = url.endsWith(".css")
      ? ""
      : url.endsWith("/ui.js")
        ? `export const $ = () => null, icon = () => "", show = () => {}, toast = () => {},
           safe = (x) => String(x ?? ""), modal = {};`
        : undefined;
    return source === undefined
      ? next(url, context)
      : { format: "module", shortCircuit: true, source };
  },
});
const { mission } = await import("./match-hud.js");
const clue = (s) => mission(s, []).match(/match-clue">([^<]*)</)[1];

test("spectators read who is closer while it runs, and why it ended", () => {
  const frames = [...matchFrames(normalizeMatchTape(recorded().end()))];
  assert.match(
    clue(frames[1]),
    /The closest carry wins a tie: Team A 4 steps, Team B 11 steps\.$/,
  );
  assert.match(clue(frames[0]), /Team A none, Team B none\.$/);
  assert.match(clue(frames.at(-1)), /^No capture\. Team A carried .* 11\./);
  const { bestCarry, ...old } = frames[1];
  assert.match(clue(old), /Both teams get a reply\.$/);
});

test("Hal signs off on the carry that won", () => {
  const frames = [...matchFrames(normalizeMatchTape(recorded().end()))];
  const { text } = localBooth(frames).findLast((c) => c.host === "anchor");
  assert.equal(
    text,
    "Team A wins, 0 to 0, with the closer carry: 4 steps from the chute.",
  );
});

// The end of a match in which a carrier goes down with `left` rounds to go.
function lateStop(bestCarry, left, round) {
  const calm = pass(give(start(), "A1", 6), 1);
  seat(calm, "B1").pos = offset(seat(calm, "A1").pos, [1, 0]);
  seat(calm, "A1").hp = 1;
  Object.assign(calm, { round, roundCap: round + left, bestCarry });
  // Enough quiet steps for Hal to get a word in.
  const quiet = Array.from({ length: 40 }, () => ({
    ...calm,
    lastEvent: { seat: "B1", action: "accept", sprint: false },
  }));
  const shot = play(calm, "use", { target: seat(calm, "A1").pos });
  return [...quiet, shot].map((s, seq) => ({ ...s, seq }));
}

test("Hal sets the last chances up with the carry, not with a level score", () => {
  const heard = new Set();
  const stake = /closer|chute\. \d/;
  for (let round = 8; round < 24; round++)
    for (const left of [0, 1, 3])
      for (const [bestCarry, lead] of [
        [{ A: 4, B: 11 }, "A"],
        [{ A: null, B: 1 }, "B"],
        [{ A: 5, B: 5 }, null],
        [undefined, null],
      ]) {
        const frames = lateStop(bestCarry, left, round);
        assert.equal(carryLead(frames[0]), lead);
        const calls = playCalls(frames, []).filter((c) => c.seq < 40);
        assert.equal(calls.length, 1);
        const [{ text }] = calls;
        assert.ok(text.length <= 70, text);
        assert.equal(stake.test(text), lead !== null, text);
        if (!lead) continue;
        assert.doesNotMatch(text, /all square|nothing between/i);
        assert.equal(/last round|this round/i.test(text), !left, text);
        const named = /Team ([AB]) has this round/.exec(text)?.[1];
        assert.ok(text.includes("Team " + (named ? other[lead] : lead)), text);
        const steps = /(\d+) steps?\b/.exec(text)?.[0];
        if (steps) assert.equal(steps, lead === "A" ? "4 steps" : "1 step");
        const rounds = /(\d+) rounds?\b/.exec(text)?.[1];
        if (rounds) assert.equal(Number(rounds), left, text);
        heard.add(text.replace(/\d+ (round|step)s?|Team [AB]/g, "$1"));
      }
  assert.equal(heard.size, 8, [...heard].join("\n"));
});

test("only carries that were close make a tie a photo finish", () => {
  const last = (far) => {
    const tape = normalizeMatchTape(recorded({ far }).end());
    assert.equal(matchFacts(tape, 0).finish, far === 4 ? "draw" : "tiebreak");
    const [before, after] = [...matchFrames(tape)].slice(-2);
    return moment(after, before)?.slice(1);
  };
  assert.deepEqual(last(6), [
    "Photo finish",
    "Team A carried it closer · 4 steps to 6",
  ]);
  assert.equal(last(11), undefined);
  assert.equal(last(4), undefined);
});
