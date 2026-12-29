// Practice: a real room in the page, against the computer.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { presetArena } from "./arena-setup.js";
import { housePlay } from "./house-player.js";
import { applyFrame, matchFrames, normalizeMatchTape } from "./match-tape.js";
import {
  createPractice,
  playsProblem,
  resumePractice,
} from "./practice-room.js";
import { publication } from "./publication.js";
import { rosterFor } from "./roster.js";
import { random } from "./seed.js";
import { turnMs } from "./turn-clock.js";

const kit = { bot: "Biscuit", weapon: "Glock", utility: "Bubble" };
// The same dice every time, so a failure repeats.
const dice = (seed) => {
  const next = random(seed);
  return (sides) => 1 + Math.floor(next() * sides);
};
const all = (mode, teamSize, plays) =>
  rosterFor(mode, teamSize)
    .slice(1)
    .map((id) => ({ id, plays }));
const setupOf = (mode, teamSize, plays = "computer", more) => ({
  mode,
  teamSize,
  map: presetArena(mode, teamSize),
  kit,
  others: all(mode, teamSize, plays),
  ...more,
});
const begin = (setup, options) =>
  createPractice(setup, { roll: dice(5), ...options });

// Follows a match as the page does: a cursor, and each step laid on the last.
async function follow(practice) {
  const page = {
    state: await practice.request({ name: "observe" }),
    async send(name, args) {
      const { state: s } = page;
      const reply = await practice.request({
        revision: s.revision,
        since: s.seq,
        inbox: s.inbox,
        boardHash: s.board.hash,
        runId: s.runId,
        name,
        ...args,
      });
      const { changes = [], unchanged, ...rest } = reply;
      assert.equal(reply.deadline, null);
      let f = s;
      for (const { delta, event } of changes) {
        assert.equal(event.seq, f.seq + 1);
        f = applyFrame(f, delta, event);
      }
      if (!unchanged) {
        for (const [i, a] of rest.seats.entries()) {
          assert.deepEqual([a.id, a.pos], [f.seats[i].id, f.seats[i].pos]);
          assert.equal(a.hp, f.seats[i].hp);
        }
        page.state = { board: s.board, ...rest };
      }
      return reply;
    },
    // One look at another robot's turn, or one play of the player's own.
    async turn(play = (view) => housePlay(view, { options: view.options })) {
      const { state: s } = page;
      if (s.activeSeat !== "A1") {
        const { changes } = await page.send("observe");
        const own = changes.filter((f) => f.event.action !== "ride");
        assert.equal(new Set(own.map((f) => f.event.seat)).size, 1);
        return;
      }
      const reply = await page.send("play", play(s));
      assert.equal(reply.error, undefined);
    },
    async finish(play) {
      while (page.state.phase === "playing") await page.turn(play);
      return page.state;
    },
  };
  return page;
}
// A recording that a replay accepts, with every turn at its full clock.
async function film(practice) {
  const tape = normalizeMatchTape(await practice.request({ name: "replay" }));
  const budget = turnMs + tape.initial.agentGraceMs;
  assert.ok(budget >= 20_000);
  assert.ok(tape.events.every((e) => e.remaining === budget && !e.timeout));
  assert.ok(tape.events.every((e) => e.idleAtSpawn === undefined));
  return [...matchFrames(tape)];
}

const formats = [
  ["hill", 1],
  ["hill", 2],
  ["hill", 3],
  ["dom", 2],
  ["ctf", 2],
  ["flights", 2],
  ["escort", 2],
  ["drill", 4],
  ["overtime", 4],
  ["rumble", 2],
  ["rumble", 12],
];
const refused = mock.method(console, "error", () => {});
for (const [mode, size] of formats)
  for (const plays of ["computer", "still", "none"]) {
    const others = all(mode, size, plays);
    if (others.some(({ id }) => playsProblem(mode, others, id, plays)))
      continue;
    test(`${mode} ${size} runs to its end with others: ${plays}`, async () => {
      const practice = begin(setupOf(mode, size, plays));
      const page = await follow(practice);
      const last = await page.finish();
      const frames = await film(practice);
      assert.equal(frames.at(-1).winner, last.winner);
      assert.equal(frames.at(-1).lastEvent.seq, last.seq);
      assert.equal(refused.mock.callCount(), 0);
      const acted = new Set(frames.slice(1).map((s) => s.lastEvent.seat));
      if (plays === "none") {
        assert.deepEqual([...acted], ["A1"]);
        for (const s of frames) {
          for (const a of s.seats.slice(1))
            assert.deepEqual(
              [a.hp, a.pos, a.out, a.empty],
              [0, null, true, true],
            );
          assert.ok(!s.patrol.some((u) => u.pursuit === "A2"));
        }
      } else assert.equal(acted.size, frames[0].seats.length);
      if (plays === "still")
        for (const { lastEvent: e } of frames.slice(1))
          assert.ok(e.seat === "A1" || ["wait", "ride"].includes(e.action));
    });
  }

test("a setup mixes the three, and an empty seat never opens or gets a turn", async () => {
  const map = presetArena("rumble", 6);
  const plays = ["none", "computer", "none", "still", "none"];
  const others = all("rumble", 6).map((o, i) => ({ ...o, plays: plays[i] }));
  // An odd and an even seed: the map decides which side opens.
  for (const [mode, setup] of [
    ["rumble", { ...setupOf("rumble", 6), map, others }],
    [
      "ctf",
      setupOf("ctf", 2, "computer", { others: [{ id: "B1", plays: "none" }] }),
    ],
  ])
    for (let seed = 0; seed < 2; seed++) {
      const board = { ...setup.map, seed: 2 * 7 + seed };
      const practice = begin({ ...setup, map: board });
      const page = await follow(practice);
      const empty = page.state.seats.filter((a) => a.out).map((a) => a.id);
      assert.equal(empty.length, mode === "rumble" ? 3 : 1);
      assert.ok(!empty.includes(page.state.activeSeat));
      assert.ok(!page.state.nextSeats.some((id) => empty.includes(id)));
      await page.finish();
      for (const s of await film(practice))
        assert.ok(!empty.includes(s.activeSeat));
    }
});

test("a setup is refused with the reason", () => {
  const start =
    (...args) =>
    () =>
      begin(setupOf(...args));
  assert.throws(start("drill", 4, "none"), /two plates/i);
  assert.throws(start("drill", 4, "still"), /two plates/i);
  assert.throws(start("overtime", 4, "still"), /stands still can't help/);
  assert.throws(start("escort", 2, "still"), /stands still can't help/);
  assert.throws(start("rumble", 4, "none"), /at least one other robot/);
  assert.throws(start("hill", 2, "asleep"), /Choose Computer/);
  assert.throws(
    start("hill", 2, "still", { others: [{ id: "A1", plays: "still" }] }),
    /each other seat/,
  );
  assert.throws(start("dom", 2, "still", { mode: "ctf" }), /another mode/);
  assert.throws(start("dom", 2, "still", { teamSize: 1 }), /Duels use/);
  const healer = { ...kit, utility: "Health Pack" };
  assert.throws(start("rumble", 2, "still", { kit: healer }), /teammates/);
  assert.throws(
    start("hill", 2, "still", {
      others: [{ id: "A2", plays: "computer", kit }],
    }),
    /A team fields each chassis once/,
  );
});

test("hours over one turn change nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2027, 0, 1) });
  const practice = begin(setupOf("hill", 2, "still"));
  const page = await follow(practice);
  while (page.state.activeSeat !== "A1") await page.turn();
  const { turnIndex } = page.state;
  t.mock.timers.tick(3 * 60 * 60 * 1000);
  const [{ steps }] = page.state.options.routes;
  const reply = await page.send("play", {
    action: "move_path",
    steps: steps.slice(0, 1),
  });
  assert.equal(reply.moveResult.stop, "complete");
  assert.equal(reply.moveResult.turnEnded, false);
  assert.ok(reply.moveResult.msLeft >= 20_000);
  assert.equal(page.state.turnIndex, turnIndex);
  const stale = await practice.request({
    name: "play",
    revision: 1,
    action: "wait",
  });
  assert.match(stale.error, /It is your turn\.$/);
});

test("an observe plays one command, and only for a page that is up to date", async () => {
  const practice = begin(setupOf("rumble", 4));
  const page = await follow(practice);
  while (page.state.activeSeat !== "A1") await page.turn();
  await page.send("play", { action: "wait" });
  const { revision, seq } = page.state;
  for (const body of [{}, { revision: revision - 1 }]) {
    const reply = await practice.request({ name: "observe", ...body });
    assert.equal(reply.revision, revision);
  }
  await page.turn();
  assert.ok(page.state.seq > seq);
  // The seats of the others are not the player's to use.
  const other = await page.send("play", { action: "wait", seat: "B1" });
  assert.match(other.error, /seat|turn/);
  assert.match((await page.send("rematch")).error, /cannot play/);
});

test("undo goes to the start of this turn, then of the one before", async () => {
  const practice = begin(setupOf("dom", 2));
  const page = await follow(practice);
  const mine = async () => {
    while (page.state.activeSeat !== "A1") await page.turn();
  };
  const look = ({ seats, round, turnIndex, activeSeat, score }) => ({
    ...{ seats, round, turnIndex, activeSeat, score },
  });
  await mine();
  assert.equal(practice.canUndo, false);
  const first = page.state;
  assert.match((await practice.undo()).error, /start of your first turn/);
  await page.send("say", { channel: "All", text: "Hello" });
  assert.equal(practice.canUndo, false);
  await page.send("play", { action: "wait" });
  await mine();
  const second = page.state;
  const [{ steps }] = second.options.routes;
  await page.send("play", { action: "move_path", steps: steps.slice(0, 1) });

  let back = await practice.undo();
  assert.equal(back.error, undefined);
  assert.deepEqual(look(back), look(second));
  assert.ok(back.revision > page.state.revision);
  assert.notEqual(back.runId, second.runId);
  assert.equal(back.comms.length, 1);
  back = await practice.undo();
  assert.deepEqual(look(back), look(first));
  assert.equal(back.comms.length, 0);
  assert.equal(practice.canUndo, false);

  // While the others play, it takes back the turn just ended.
  page.state = back;
  await page.send("play", { action: "wait" });
  await page.turn();
  page.state = await practice.undo();
  assert.deepEqual(look(page.state), look(first));

  // It also works on the result, and the recording holds what was kept.
  const end = await page.finish();
  page.state = await practice.undo();
  assert.equal(page.state.phase, "playing");
  assert.ok(page.state.seq < end.seq);
  const last = await page.finish();
  assert.equal((await film(practice)).at(-1).lastEvent.seq, last.seq);
});

test("restart and a new kit keep the map and the others", async () => {
  const practice = begin(setupOf("ctf", 3));
  const page = await follow(practice);
  const kits = (s) => s.seats.map((a) => [a.id, a.bot, a.weapon, a.utility]);
  const opening = page.state;
  for (let i = 0; i < 9; i++) await page.turn();
  const again = await practice.restart();
  assert.deepEqual(kits(again), kits(opening));
  assert.equal(again.board.hash, opening.board.hash);
  assert.equal(again.activeSeat, opening.activeSeat);
  assert.deepEqual([again.seq, again.turnIndex], [0, 1]);
  assert.ok(again.revision > page.state.revision);
  assert.notEqual(again.runId, opening.runId);

  const wrong = await practice.changeKit({ ...kit, weapon: "Spoon" });
  assert.match(wrong.error, /Missing or unknown: weapon/);
  assert.equal(wrong.runId, again.runId);

  // A teammate's drawn kit makes way for the player's choice.
  const mate = again.seats.find((a) => a.id === "A2");
  const next = { bot: mate.bot, weapon: mate.weapon, utility: "Jetpack" };
  const changed = await practice.changeKit(next);
  assert.equal(changed.error, undefined);
  const now = Object.fromEntries(changed.seats.map((a) => [a.id, a]));
  assert.deepEqual(
    [now.A1.bot, now.A1.weapon, now.A1.utility],
    [next.bot, next.weapon, next.utility],
  );
  assert.notEqual(now.A2.bot, mate.bot);
  const rivals = (s) => kits(s).filter(([id]) => id[0] === "B");
  assert.deepEqual(rivals(changed), rivals(again));
  page.state = changed;
  await page.finish();
  await film(practice);
});

test("a custom build and chosen kits are what the match uses", async () => {
  const chosen = { bot: "Otto", weapon: "Boomer", utility: "Portal" };
  const custom = { ...kit, bot: "Custom:hover:small:none" };
  const practice = begin(
    setupOf("flights", 2, "computer", {
      kit: custom,
      others: [{ id: "B2", plays: "still", kit: chosen }],
    }),
  );
  const { seats } = await practice.request({ name: "observe" });
  const worn = (id) => {
    const { bot, weapon, utility } = seats.find((a) => a.id === id);
    return { bot, weapon, utility };
  };
  assert.deepEqual(worn("A1"), custom);
  assert.deepEqual(worn("B2"), chosen);
});

test("skip finishes the others' turns, and the match once the player is out", async () => {
  const practice = begin(setupOf("rumble", 4));
  const page = await follow(practice);
  page.state = await practice.skip();
  const { turnIndex } = page.state;
  await page.send("play", { action: "wait" });
  page.state = await practice.skip();
  assert.equal(page.state.activeSeat, "A1");
  assert.ok(page.state.turnIndex > turnIndex);
  // Nothing to skip on the player's own turn.
  const { revision } = page.state;
  assert.equal((await practice.skip()).revision, revision);
  while (page.state.phase === "playing") {
    await page.send("play", { action: "wait" });
    page.state = await practice.skip();
  }
  await film(practice);
});

test("requests wait for each other", async () => {
  const practice = begin(setupOf("hill", 2));
  const page = await follow(practice);
  while (page.state.activeSeat !== "A1") await page.turn();
  const mine = page.state;
  await page.send("play", { action: "wait" });
  const observe = { name: "observe", revision: page.state.revision };
  const [step, undone, late] = await Promise.all([
    practice.request(observe),
    practice.undo(),
    practice.request(observe),
  ]);
  assert.ok(step.seq > page.state.seq);
  assert.equal(undone.seq, mine.seq);
  assert.equal(undone.activeSeat, "A1");
  assert.equal(late.revision, undone.revision);
  const settled = await practice.request({ name: "observe" });
  assert.equal(settled.runId, undone.runId);
  assert.equal(settled.seq, mine.seq);
});

test("a saved match goes on after a reload", async () => {
  const saves = [];
  const practice = begin(setupOf("flights", 2), {
    store: (saved) => saves.push(JSON.stringify(saved)),
  });
  const page = await follow(practice);
  while (page.state.round < 4 || page.state.activeSeat !== "A1")
    await page.turn();
  assert.equal(saves.at(-1), JSON.stringify(practice.save()));
  const again = resumePractice(JSON.parse(saves.at(-1)), { roll: dice(9) });
  const { now, ...before } = await practice.request({ name: "observe" });
  const { now: later, ...after } = await again.request({ name: "observe" });
  assert.deepEqual(after, before);

  // Undo still reaches back past the reload.
  const back = await again.undo();
  assert.equal(back.round, 3);
  const resumed = await follow(again);
  await resumed.finish();
  await film(again);
  // A finished match can be opened again too.
  const done = resumePractice(again.save());
  assert.equal((await film(done)).at(-1).phase, "ended");
  assert.throws(
    () => resumePractice({ ...practice.save(), version: 0 }),
    /older version/,
  );
});

test("a save says whether the player made the change", async () => {
  const owns = [];
  const practice = begin(setupOf("hill", 1), {
    store: (_, own) => owns.push(own),
  });
  const page = await follow(practice);
  const act = async (run) => {
    owns.length = 0;
    await run();
    return owns.slice();
  };
  while (page.state.activeSeat !== "A1") await page.turn();
  // The play that ends the turn has already passed the seat on.
  const wait = () => page.turn(() => ({ action: "wait" }));
  assert.deepEqual(await act(wait), [true]);
  assert.equal(page.state.activeSeat, "B1");
  assert.deepEqual(await act(() => page.turn()), [false]);
  for (const run of [
    () => practice.undo(),
    () => practice.restart(),
    () => practice.changeKit({ ...kit, bot: "Dusty" }),
  ])
    assert.deepEqual(await act(run), [true]);
});

test("a practice recording says it had no clock and can't be published", async () => {
  const practice = begin(setupOf("hill", 1));
  await (await follow(practice)).finish();
  const tape = normalizeMatchTape(await practice.request({ name: "replay" }));
  assert.equal(tape.initial.untimed, true);
  assert.equal([...matchFrames(tape)][0].untimed, true);
  assert.throws(
    () => publication("replay", { title: "Mine", data: tape }),
    /practice match cannot be shared/,
  );
  const { untimed, ...initial } = tape.initial;
  assert.ok(publication("replay", { title: "x", data: { ...tape, initial } }));
  // Only such a recording can have empty seats.
  const alone = begin(setupOf("hill", 1, "none"));
  await (await follow(alone)).finish();
  const empty = await alone.request({ name: "replay" });
  assert.ok(normalizeMatchTape(empty));
  delete empty.initial.untimed;
  assert.throws(() => normalizeMatchTape(empty), /Invalid/);
});

test("a skip lets the page draw now and then, not after every command", async () => {
  const practice = begin(setupOf("rumble", 12));
  const page = await follow(practice);
  const rests = mock.method(globalThis, "setTimeout");
  let last = page.state;
  while (last.phase === "playing" && last.round < 4) {
    if (last.activeSeat === "A1")
      await practice.request({
        ...{ name: "play", action: "wait", revision: last.revision },
      });
    last = await practice.skip();
  }
  rests.mock.restore();
  assert.ok(last.seq > 40);
  assert.ok(rests.mock.callCount() < last.seq / 5);
});

test("a save that fails leaves the match alone", async () => {
  const practice = begin(setupOf("hill", 2), {
    store() {
      throw Error("The disk is full");
    },
  });
  const page = await follow(practice);
  for (let i = 0; i < 6; i++) await page.turn();
  const reasons = refused.mock.calls.map((c) => c.arguments[1].message);
  assert.deepEqual([...new Set(reasons)], ["The disk is full"]);
  refused.mock.resetCalls();
});

test("a refused computer play costs its turn and is reported", async () => {
  // A roller that breaks once makes the room refuse whatever needed it.
  let broken = false;
  const good = dice(5);
  const roll = (sides) => {
    if (broken) {
      broken = false;
      throw Error("Lost the dice");
    }
    return good(sides);
  };
  const others = all("rumble", 2, "computer").map((o) => ({
    ...o,
    kit: { bot: "Otto", weapon: "Glizzy", utility: "Bubble" },
  }));
  const practice = begin(setupOf("rumble", 2, "computer", { others }), {
    roll,
  });
  const page = await follow(practice);
  while (page.state.phase === "playing" && !refused.mock.callCount()) {
    broken = page.state.activeSeat === "B1";
    await page.turn(() => ({ action: "wait" }));
  }
  broken = false;
  assert.match(refused.mock.calls[0].arguments[1].message, /Lost the dice/);
  assert.equal(page.state.lastEvent.seat, "B1");
  assert.equal(page.state.lastEvent.action, "wait");
  refused.mock.resetCalls();
  await page.finish();
  assert.equal(refused.mock.callCount(), 0);
});

test("no reply hands out the room itself or the hidden gates", async () => {
  const practice = begin(setupOf("flights", 2));
  const a = await practice.request({ name: "observe" });
  assert.equal("flightPlan" in a, false);
  a.seats[0].hp = 0;
  const b = await practice.request({ name: "observe" });
  assert.ok(b.seats[0].hp > 0);
  assert.equal(b.invites, undefined);
  assert.equal(b.booth, undefined);
});

test("leaving in the middle of a skip stops the others and the saves", async () => {
  let saves = 0;
  const game = createPractice(
    {
      ...{ mode: "rumble", teamSize: 12 },
      map: presetArena("rumble", 12),
      kit: { bot: "Dusty", weapon: "Glock", utility: "Bubble" },
    },
    { store: () => saves++ },
  );
  const view = await game.skip();
  await game.request({
    ...{ name: "play", action: "wait", revision: view.revision },
  });
  const skip = game.skip();
  await new Promise((done) => setTimeout(done, 20));
  await game.stop();
  const { activeSeat, revision } = await skip;
  assert.notEqual(activeSeat, "A1");
  const before = saves;
  await game.request({ name: "observe", revision });
  assert.equal(game.save().room.revision, revision);
  assert.equal(saves, before);
});
