// What the match screen and the result say in Royal Rumble, on matches that the
// real rules played to the end.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { presetArena } from "./arena-setup.js";
import { makeArena } from "./arenas.js";
import { utilities, weapons } from "./catalog.js";
import { customBots } from "./drives.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { createPractice } from "./practice-room.js";
import { footprintFor, rosterFor } from "./roster.js";
import { random } from "./seed.js";

registerHooks({
  load(url, context, next) {
    if (url.includes("node_modules")) return next(url, context);
    const source = url.endsWith(".css")
      ? ""
      : url.endsWith("/ui.js") &&
        `export const icon = () => "<svg></svg>", modal = {}, show = () => {},
          safe = (x) => String(x ?? "").replaceAll("<", "&lt;"),
          $ = () => null, toast = () => {};`;
    return source === false
      ? next(url, context)
      : { format: "module", source, shortCircuit: true };
  },
});
let html = "";
globalThis.location = { origin: "http://localhost" };
globalThis.document = {
  body: { append() {} },
  createElement: () => ({
    ...{ open: false, dataset: {}, setAttribute() {}, remove() {}, close() {} },
    querySelector: () => ({ focus() {} }),
    showModal() {},
    set innerHTML(value) {
      html = value;
    },
  }),
};
const hud = await import("./match-hud.js");
const { areaClue, areaNote } = await import("./rumble-hud.js");
const { createResults } = await import("./match-result.js");
const { matchOutcome, placeName, standings } =
  await import("./match-outcome.js");

function* rumble(n, seed) {
  const roll = random(seed);
  const pick = (list) => list[Math.floor(roll() * list.length)];
  const die = (sides) => 1 + Math.floor(roll() * sides);
  const size = footprintFor("rumble", n);
  let s = createMatch(
    makeArena({ mode: "rumble", size, seed }),
    rosterFor("rumble", n).map((id, i) => ({
      id,
      team: id[0],
      name: "Name" + id,
      control: "Agent",
      bot: customBots[(seed + i * 5) % customBots.length],
      weapon: weapons[i % weapons.length],
      utility: utilities[(i * 2) % 8],
    })),
  );
  // Fewer lives, so that some seats are out before the last round.
  for (const a of s.seats) a.redeploys = 1;
  yield s;
  while (s.phase === "playing") {
    const o = matchOptions(s, s.activeSeat);
    const route = pick(o.routes);
    const shot = o.targets.use?.length && roll() < 0.6;
    const command = shot
      ? { action: "use", target: pick(o.targets.use) }
      : route && roll() < 0.7
        ? { action: "move_path", steps: route.steps, allowSprint: route.sprint }
        : { action: "wait" };
    s = playMatch(s, command, undefined, false, die).at(-1);
    yield s;
  }
}
const sound = (text) => {
  assert.doesNotMatch(text, /undefined|NaN|\[object|null|Custom:/);
  return text;
};
const count = (text, part) => text.split(part).length - 1;

for (const [n, seed] of [
  [2, 3],
  [3, 5],
  [12, 7],
])
  test(`the screen follows a rumble of ${n} from the first turn to the places`, () => {
    let last,
      someoneOut = false;
    for (const s of rumble(n, seed)) {
      last = s;
      for (const selfSeat of [null, s.seats.at(-1).id]) {
        const view = { ...s, selfSeat };
        const title = sound(hud.titleBar(view));
        assert.equal(
          count(title, 'title="Name'),
          Math.min(n, selfSeat ? 2 : 3),
        );
        const roster = sound(hud.roster(view, null));
        for (const { id } of s.seats)
          assert.ok(roster.includes(`data-follow="${id}"`), id);
        sound(hud.activeLabel(view, null));
      }
      const pins = hud.objectives(s);
      assert.ok(pins.length && pins.every((pin) => pin.at));
      const clue = sound(hud.mission(s, pins));
      if (s.phase === "playing") {
        const { schedule } = s.board;
        const next = schedule.find(
          (row) => row.start > s.round && row.notice <= s.round,
        );
        if (next) assert.ok(clue.includes(`end of R${next.start}`));
        const order = [
          ...hud
            .titleBar(s)
            .split("seat-order")[1]
            .matchAll(/<\/span>(\w\d)<\/b>/g),
        ].map(([, id]) => id);
        assert.deepEqual(
          order,
          [s.activeSeat, ...s.nextSeats].slice(0, order.length),
        );
        for (const a of s.seats) {
          if (a.out) someoneOut = true;
          if (a.out) assert.ok(!order.includes(a.id));
        }
      }
      const rows = standings(s);
      for (const [i, row] of rows.entries())
        if (i) assert.ok(row.place >= rows[i - 1].place);
      assert.ok(
        rows.every(({ a, place }) => a.place == null || a.place === place),
      );
    }
    if (n > 3) assert.ok(someoneOut);

    const winner = last.seats.find((a) => a.team === last.winner);
    for (const selfSeat of [null, ...last.seats.map((a) => a.id)]) {
      const view = { ...last, selfSeat };
      createResults().settled(view, {});
      sound(html);
      assert.equal(count(html, 'class="result-place'), n);
      const { outcome, title } = matchOutcome(view);
      if (winner) assert.equal(title, winner.name + " wins");
      const me = last.seats.find((a) => a.id === selfSeat);
      if (!me) assert.match(outcome, /spectator|draw/);
      else {
        assert.equal(outcome === "defeat", me.place !== 1);
        assert.ok(html.includes(`${placeName(me.place)} of ${n}`));
      }
    }
  });

test("a tile says when its ground closes", () => {
  const board = makeArena({ mode: "rumble", size: "compact", seed: 4 });
  const [, inner] = board.schedule;
  const corner = [0, 0],
    middle = board.zones[0].tiles[0];
  assert.equal(areaNote({ board, round: 1 }, corner), "");
  assert.equal(
    areaNote({ board, round: inner.notice }, corner),
    `Closes at the end of R${inner.start}`,
  );
  assert.match(areaNote({ board, round: inner.start }, corner), /^Closed/);
  for (let round = 1; round <= board.roundCap; round++)
    assert.equal(areaNote({ board, round }, middle), "");
});

test("the panel says that closed floor knocks out in every round it does", () => {
  const board = makeArena({ mode: "rumble", size: "compact", seed: 4 });
  for (let round = 1; round <= board.roundCap; round++) {
    const lethal = areaNote({ board, round }, [0, 0]).startsWith("Closed");
    const warned = areaClue({ board, round, mode: "rumble" }).includes(
      `Robots on the closed floor are knocked out at the end of R${round}.`,
    );
    assert.equal(warned, lethal, "R" + round);
    assert.equal(lethal, round >= board.schedule[1].start);
  }
});

test("nobody is on the way back when the closing floor ends the match", () => {
  let s = createMatch(
    makeArena({ mode: "rumble", size: "compact", seed: 4 }),
    rosterFor("rumble", 2).map((id) => ({
      ...{ id, team: id[0], name: "Name" + id, control: "Agent" },
      ...{ bot: "Dusty", weapon: "Glock", utility: "Bubble" },
    })),
  );
  // Both wait at their starts until the floor there closes. One is on its last.
  s.seats[1].redeploys = 0;
  while (s.phase === "playing") {
    s = playMatch(s, { action: "wait" }).at(-1);
    if (s.phase === "playing" && s.seats[0].hp === 0)
      assert.match(hud.roster(s, null), /back on its next turn/);
  }
  const [last] = s.seats;
  assert.deepEqual([last.hp, last.out, s.winner], [0, false, "A"]);
  assert.match(hud.roster(s, null), /<span>Down<\/span>/);
  assert.doesNotMatch(hud.roster(s, null), /next turn/);
});

test("the board names a spot with who is on it, and the panel has the rest", () => {
  const s = {
    ...createMatch(
      makeArena({ mode: "rumble", size: "large", seed: 4 }),
      rosterFor("rumble", 5).map((id) => ({
        ...{ id, team: id[0], name: "Name" + id, control: "Agent" },
        ...{ bot: "Dusty", weapon: "Glock", utility: "Bubble" },
      })),
    ),
    round: 4,
  };
  const { tiles, name } = s.board.zones[1];
  const pin = (n) => {
    for (const [i, a] of s.seats.entries())
      a.pos = i < n ? tiles[i % tiles.length] : [0, i];
    return hud.objectives(s).find((p) => p.name === name);
  };
  assert.deepEqual(
    [0, 1, 3, 5].map((n) => pin(n).tag),
    [name, name + " · A", name + " · A B C", name + " · A B C +2"],
  );
  assert.equal(pin(3).label, name + " · contested · pays to R5");
});

test("places read as ordinals", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12].map(placeName), [
    ...["1st", "2nd", "3rd", "4th", "11th", "12th"],
  ]);
});

test("an empty seat is not on the screen", async () => {
  const start = (mode, teamSize) =>
    createPractice({
      ...{ mode, teamSize, map: presetArena(mode, teamSize) },
      kit: { bot: "Dusty", weapon: "Glock", utility: "Bubble" },
      others: rosterFor(mode, teamSize)
        .slice(2)
        .map((id) => ({ id, plays: "none" })),
    }).request({ name: "observe" });
  const duel = await start("hill", 3);
  assert.equal(count(hud.roster(duel, null), "data-follow"), 2);
  assert.doesNotMatch(hud.roster(duel, null), /Nobody|Disabled/);
  const rumble = await start("rumble", 6);
  assert.equal(count(hud.roster(rumble, null), "data-follow"), 2);
  assert.match(hud.titleBar(rumble), /1st of 2</);
  const alone = { ...duel, phase: "ended", winner: "A", reason: "" };
  createResults().show(alone, { exitLabel: "Back", tools: [] });
  assert.doesNotMatch(html, /Nobody/);
});

test("the replay of an untimed match shows no clock", async () => {
  const s = createMatch(
    makeArena({ mode: "rumble", size: "large", seed: 4 }),
    rosterFor("rumble", 2).map((id) => ({
      ...{ id, team: id[0], name: "Name" + id, control: "Agent" },
      ...{ bot: "Dusty", weapon: "Glock", utility: "Bubble" },
    })),
  );
  const clock = (more) =>
    hud.titleBar({ ...s, ...more }, { index: 0, start: 0 });
  assert.match(clock(), /Recorded turn clock">\d+s</);
  assert.match(clock({ untimed: true }), /Recorded turn clock">No limit</);
});
