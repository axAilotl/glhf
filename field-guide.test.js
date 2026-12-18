import test from "node:test";
import assert from "node:assert/strict";
import { makeArena } from "./arenas.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { fieldGuide } from "./field-guide.js";
import { privateLobby } from "./agent-games.js";
import { seatRequest, seatView } from "./match-room.js";
import { domination, turnsLeft } from "./objective-status.js";
import { bots, utilities, weapons } from "./catalog.js";
import { random } from "./seed.js";
import { anyKit, readySeat } from "./any-kit.js";

function start(mode, opener = "A") {
  const ids = mode === "escort" ? ["A1", "A2"] : ["A1", "B1", "A2", "B2"];
  return createMatch(
    makeArena({ mode }),
    ids.map((id) => ({
      id,
      team: id[0],
      name: id,
      bot: "Dusty",
      control: "Agent",
      weapon: "Slime",
      utility: "Bubble",
    })),
    opener,
  );
}

function guide(s, id = s.activeSeat) {
  return fieldGuide(
    s,
    s.seats.find((a) => a.id === id),
    matchOptions(s, id),
    { deadline: 0, revision: 1 },
  );
}
const bus = (s) => guide(s).objectives.find((g) => g.kind === "bus");
const play = (s, action, extra = {}) =>
  playMatch(s, { action, ...extra }).at(-1);

test("an Escort leader pulls each follower over the stripe even after walking past it", () => {
  let s = start("escort");
  s.seats[0].pos = [23, 13];
  for (const [i, w] of s.workers.slice(0, 2).entries()) {
    w.pos = [22 - i, 13];
    w.leader = "A1";
    w.order = i + 1;
  }
  assert.equal(bus(s).walk, 0);
  assert.deepEqual(
    bus(s).followers.map((w) => w.walk),
    [1, 2],
  );
  // Step off the stripe to a non-bus tile. The queue must still use the
  // previous bus tile on the next step.
  s = play(s, "north");
  assert.deepEqual(s.seats[0].pos, [23, 12]);
  assert.equal(s.aboard, 1);
  assert.deepEqual(s.workers[1].queue, [23, 13]);
  const g = bus(s);
  assert.equal(g.boardNext, "W2");
  assert.deepEqual(g.followers, [{ id: "W2", leader: "A1", walk: 1 }]);
  const next = play(s, "move_path", g.route);
  assert.equal(next.aboard, 2);
  assert.equal(next.workers[1].aboard, true);
});

test("dispatch stays legal with a deadline warning and turns exclude already spent activations", () => {
  let s = start("escort", "B");
  const first = guide(s);
  assert.match(first.goal, /0\/4 workers aboard.*Not dispatched/);
  assert.deepEqual(turnsLeft(s), { A1: 30, A2: 30 });
  s = play(s, "wait");
  s.seats[0].pos = s.dock;
  s.seats[0].parcel = true;
  s.parcel = null;
  assert.match(guide(s).dispatchWarning, /R3/);
  assert.deepEqual(matchOptions(s).targets.dispatch, [s.dock]);
  s = play(s, "dispatch");
  assert.deepEqual(bus(s).turnsLeft, { A1: 3, A2: 2 });
  assert.equal(guide(s).dispatchWarning, undefined);
  s = play(s, "wait");
  assert.deepEqual(bus(s).turnsLeft, { A1: 2, A2: 2 });
  s.seats[0].hp = 0;
  assert.deepEqual(turnsLeft(s), { A1: 0, A2: 2 });
});

test("the dispatch warning stays on until every living worker is aboard and names who would be left behind", () => {
  let s = start("escort", "B");
  s = play(s, "wait");
  s.seats[0].pos = s.dock;
  s.seats[0].parcel = true;
  s.parcel = null;
  for (const w of s.workers.slice(0, 2)) {
    w.aboard = true;
    w.pos = null;
    s.aboard++;
  }
  const field = guide(s);
  const preview = matchOptions(s).dispatch;
  assert.equal(
    field.dispatchWarning,
    "Dispatch now fixes departure after R3. 2/4 aboard. The goal is all 4. Left behind unless aboard by then: Flo, Bo.",
  );
  assert.equal(preview.warning, field.dispatchWarning);
  assert.equal(preview.departure, 3);
  assert.deepEqual(
    preview.waiting.map((w) => w.name),
    ["Flo", "Bo"],
  );
  assert.match(field.goal, /^2\/4 workers aboard\. The goal is all 4 aboard/);
  // A disabled worker cannot be left behind. With every living one aboard
  // the warning is off and the goal reports the loss.
  s.workers[2].hp = 0;
  s.workers[3].aboard = true;
  s.workers[3].pos = null;
  s.aboard++;
  assert.equal(guide(s).dispatchWarning, undefined);
  assert.equal(matchOptions(s).dispatch.warning, null);
  assert.deepEqual(matchOptions(s).dispatch.waiting, []);
  assert.match(guide(s).goal, /^3\/4 workers aboard\. 1 lost\./);
  s = play(s, "dispatch");
  assert.equal(s.departure, 3);
  while (s.phase === "playing") s = play(s, "wait");
  assert.equal(s.round, 3);
  assert.equal(s.winner, "A");
  assert.equal(s.reason, "Dispatched R1 · 3/4 aboard.");
});

test("the Domination projection counts payouts, freezes contests and never mutates play", () => {
  const s = start("dom");
  s.round = 17;
  s.score = { A: 27, B: 17 };
  s.owners = ["A", "B", "B"];
  const middle = s.board.zones[1].tiles;
  s.seats[0].pos = middle[0];
  const before = structuredClone(s);
  const observed = guide(s);
  assert.deepEqual(observed.scoreIfClosedNow, { A: 29, B: 18 });
  assert.deepEqual(
    observed.objectives.map((g) => [
      g.owner,
      g.occupants,
      g.undefended,
      g.ownerIfClosedNow,
      g.paysIfClosedNow,
    ]),
    [
      ["A", [], true, "A", "A"],
      ["B", ["A1"], true, "A", "A"],
      ["B", [], true, "B", "B"],
    ],
  );
  assert.deepEqual(observed.domination, {
    pointsLeft: 12,
    afterRound: 9,
    clinchIfHeld: "A",
  });
  assert.deepEqual(s, before);
  s.seats[1].pos = middle[1];
  assert.equal(domination(s).clinchIfHeld, "A");
  s.score.A--;
  assert.equal(domination(s).clinchIfHeld, null);
  const closed = play(play(play(play(s, "wait"), "wait"), "wait"), "wait");
  assert.deepEqual(closed.score, { A: 27, B: 18 });
  assert.deepEqual(guide(s).scoreIfClosedNow, closed.score);
  const contested = guide(s).objectives[1];
  assert.deepEqual(contested.occupants, ["A1", "B1"]);
  assert.equal(contested.ownerIfClosedNow, "B");
  assert.equal(contested.paysIfClosedNow, null);
  assert.equal(contested.undefended, false);
  assert.equal(closed.phase, "playing");
});

test("next Hill budgets use partial turns, spent actions, stuns and seat order", () => {
  let s = start("hill");
  while (s.round < 5) s = play(s, "wait");
  const next = (s, id) =>
    guide(s, id).objectives.find((g) => g.kind === "next");
  const me = s.activeSeat;
  const { maxMoves } = s.seats.find((a) => a.id === me);
  assert.equal(next(s).movesBeforeStart, maxMoves);
  assert.equal(next(s).withSprint, maxMoves + 2);
  s.seats.find((a) => a.id === me).actionsLeft = 0;
  assert.equal(next(s).withSprint, maxMoves);
  s = play(s, "wait");
  assert.equal(next(s, me).withSprint, 0);
  s.seats.find((a) => a.id === s.activeSeat).stun = 1;
  assert.equal(next(s).movesBeforeStart, 0);
  assert.equal(guide(s).you.stun, 1);
});

test("only opted-in route comparisons report remaining floor-aware walk, aligned by route index", () => {
  const room = privateLobby({ ...anyKit, name: "Rider", mode: "escort" });
  readySeat(room, "A2", true);
  const { field: plain, boardHash, revision } = seatView(room, "A1");
  const {
    field: { objectives },
    options: { routes },
  } = seatView(room, "A1", { boardHash, revision, routeGoal: 0 });
  const parcel = objectives[0];
  assert.equal(plain.objectives[0].remainingByRoute, undefined);
  assert.equal(objectives[1].remainingByRoute, undefined);
  assert.equal(parcel.remainingByRoute.length, routes.length);
  const i = routes.findIndex((r) => String(r.to) === String(parcel.route.to));
  assert.equal(parcel.remainingByRoute[i] + routes[i].cost, parcel.walk);
  const { steps, allowSprint } = parcel.route;
  seatRequest(room, "A1", true, "play", {
    revision,
    action: "move_path",
    steps,
    allowSprint,
  });
  assert.equal(
    seatView(room, "A1").field.objectives[0].walk,
    parcel.remainingByRoute[i],
  );
});

test("CTF teammates show handoff consent and a dropped flag shows its return round", () => {
  let s = start("ctf");
  s = play(s, "accept", { seat: "A2", accept: true });
  s.flags.A.dropRound = 1;
  for (const id of ["A1", "B1"]) {
    const goals = guide(s, id).objectives;
    for (const kind of ["flag", "chute"]) {
      const pair = goals.filter((g) => g.kind === kind);
      assert.equal(pair.length, 2);
      assert.equal(pair.find((g) => g.relation === "own").team, id[0]);
      assert.notEqual(pair.find((g) => g.relation === "rival").team, id[0]);
    }
  }
  const field = guide(s);
  assert.equal(field.players.find((a) => a.id === "A2").accept, true);
  assert.equal(field.players.find((a) => a.id === "B1").accept, undefined);
  assert.equal(
    field.objectives.find((g) => g.kind === "flag" && g.team === "A")
      .returnRound,
    4,
  );
});

test("route and sprintRoute state their own price and never trade the action unasked", () => {
  const s = start("hill");
  s.seats[0].movesLeft = 2;
  const far = guide(s).objectives.find((g) => g.sprintRoute);
  assert.equal(far.route.allowSprint, false);
  assert.equal(far.route.spends, undefined);
  assert.equal(far.sprintRoute.spends, "action");
  const walked = play(s, "move_path", far.route);
  assert.equal(walked.seats[0].actionsLeft, 1);
  const ran = play(s, "move_path", far.sprintRoute);
  assert.equal(ran.seats[0].actionsLeft, 0);
  assert.ok(far.sprintRoute.steps.length > far.route.steps.length);
});

test("effects list what each legal action costs and changes, without playing it", () => {
  const s = start("hill");
  const [me, rival, mate] = s.seats;
  Object.assign(me, { pos: [10, 8], weapon: "Bass", gear: "Bass" });
  rival.pos = [11, 8];
  mate.pos = [10, 9];
  s.crates = [[9, 8]];
  s.crateHP = [2];
  s.board = { ...s.board, walls: [], voids: [] };
  const before = structuredClone(s);
  const { effects } = guide(s);
  assert.deepEqual(s, before);
  assert.deepEqual(Object.keys(effects).sort(), [
    "break",
    "shove",
    "use",
    "use_utility",
  ]);
  assert.deepEqual(effects.use, {
    gear: "Bass",
    spends: { action: 1, ammo: 1, cooldown: 2 },
    results: [{ at: [10, 8], hp: { B1: -2 }, out: ["B1"] }],
  });
  assert.deepEqual(effects.break.results, [
    { at: [9, 8], crates: [{ at: [9, 8], hp: 0 }] },
  ]);
  const push = effects.shove.results.find((r) => r.at[0] === 11);
  assert.deepEqual(push.moved, { B1: [12, 8] });
  assert.equal(guide(s, "B1").effects, undefined);
  // The same numbers come out of the real play.
  const next = play(s, "use", { target: [11, 8] });
  assert.equal(next.seats[1].hp, 0);
  assert.equal(next.seats[0].cooldowns.Bass, 2);
});

test("every seat's kit, status and hazards are in view for friend and rival", () => {
  const s = start("hill");
  Object.assign(s.seats[1], { shield: 2, ammo: 1, cooldowns: { Slime: 1 } });
  s.fires = [{ at: [4, 4], remaining: 3, burned: 1 }];
  s.crates = [
    [9, 8],
    [9, 9],
  ];
  s.crateHP = [3, 1];
  for (const id of ["A1", "B2"]) {
    const field = guide(s, id);
    const rival = field.players.find((a) => a.id === "B1");
    assert.deepEqual(
      [rival.bot, rival.weapon, rival.utility, rival.maxHP],
      ["Dusty", "Slime", "Bubble", 2],
    );
    assert.deepEqual(
      [rival.shield, rival.ammo, rival.cooldowns],
      [2, 1, { Slime: 1 }],
    );
    assert.deepEqual(field.hazards, [
      { kind: "fire", burnsThroughRound: 3, damage: 1, tiles: [[4, 4]] },
    ]);
    assert.deepEqual(field.crates, {
      hp: 3,
      damaged: [{ at: [9, 9], hp: 1 }],
    });
  }
});

test("a whole match with mixed kits reads cleanly and reading changes nothing", () => {
  const next = random(11);
  const pick = (list) => list[Math.floor(next() * list.length)];
  for (const mode of ["hill", "dom", "ctf", "escort"]) {
    let s = start(mode);
    const seats = s.seats.map(({ id, team }) => ({
      id,
      team,
      name: id,
      control: "Agent",
      bot: pick(bots),
      weapon: pick(weapons),
      utility: pick(utilities),
    }));
    s = createMatch(s.board, seats);
    for (let i = 0; i < 80 && s.phase === "playing"; i++) {
      const before = structuredClone(s);
      for (const { id } of s.seats) assert.ok(guide(s, id).key);
      assert.deepEqual(s, before);
      const { routes, targets } = matchOptions(s);
      const acts = Object.entries(targets).filter(
        ([name]) => !["wait", "accept", "swap"].includes(name),
      );
      if (acts.length && next() < 0.6) {
        const [name, tiles] = pick(acts);
        const at = pick(tiles);
        const told = guide(s).effects[name];
        const me = s.activeSeat;
        s = play(s, name, { target: at });
        assert.equal(told.spends.action, 1);
        const hit = told.results?.find((r) => r.at === at);
        // Still the same turn, so nothing else has touched the board.
        if (s.activeSeat === me && s.turnIndex === before.turnIndex)
          for (const u of s.seats)
            assert.equal(
              u.hp - before.seats.find((a) => a.id === u.id).hp,
              hit?.hp?.[u.id] ?? 0,
              name,
            );
      } else if (routes.length) s = play(s, "move_path", pick(routes));
      else s = play(s, "wait");
    }
  }
});

test("carried flag shows the same route length to either observer", () => {
  const s = start("ctf");
  const a = s.seats[0];
  a.flag = "B";
  s.flags.B.carrier = a.id;
  s.flags.B.at = null;
  const read = (id) =>
    guide(s, id).objectives.find((g) => g.carrier === a.id).carrierWalkToChute;
  assert.ok(read("A1") > 0);
  assert.equal(read("B1"), read("A1"));
  a.pos = s.board.chutes.A;
  assert.equal(read("B1"), 0);
});
