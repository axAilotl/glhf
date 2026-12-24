import test from "node:test";
import assert from "node:assert/strict";
import { createMatch, playMatch, matchOptions } from "./match.js";
import { LAYERS } from "./board.js";
import { makeArena } from "./arenas.js";

function fixture(
  mode = "hill",
  fields = {},
  bot = "Dusty",
  utility = "Forklift",
) {
  const board = {
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    width: 30,
    height: 22,
    floors: 2,
    mode,
    roundCap: 15,
    pads: {
      A: [
        [1, 1],
        [1, 2],
        [1, 3],
      ],
      B: [
        [28, 1],
        [28, 2],
        [28, 3],
      ],
    },
    zones: [
      {
        name: "A",
        tiles: [
          [8, 1],
          [8, 2],
        ],
      },
      {
        name: "B",
        tiles: [
          [9, 2],
          [10, 2],
        ],
      },
      {
        name: "C",
        tiles: [
          [11, 2],
          [12, 2],
        ],
      },
    ],
    schedule: [
      { start: 1, end: 5, notice: 1 },
      { start: 6, end: 10, notice: 4 },
      { start: 11, end: 15, notice: 9 },
    ],
    flags: { A: [2, 2], B: [6, 1] },
    chutes: { A: [2, 1], B: [26, 1] },
    packageAt: [4, 1],
    dock: [8, 1],
    workers:
      mode === "escort"
        ? [
            [1, 0],
            [2, 0],
            [9, 1],
            [7, 2],
          ]
        : [],
    bus: [[6, 1]],
    ...fields,
  };
  return createMatch(
    board,
    (mode === "escort" ? ["A1", "A2"] : ["A1", "B1", "A2", "B2"]).map(
      (id, i) => ({
        id,
        team: id[0],
        name: id,
        bot,
        weapon: "Glock",
        utility,
        control: i % 2 ? "Agent" : "Human",
      }),
    ),
  );
}
const command = (s, action, target) => playMatch(s, { action, target }).at(-1);
const path = (s, ...steps) =>
  playMatch(s, { action: "move_path", steps, allowSprint: true });
const east = (s, n) => path(s, ...Array(n).fill("east"));
function pass(s, n) {
  while (n--) s = command(s, "wait");
  return s;
}

test("a six-step sprint spends only at step five and passes once", () => {
  const s = fixture("hill", {}, "Biscuit"),
    before = structuredClone(s);
  const preview = matchOptions(s, "A1").routes.find(
    (r) => String(r.to) === "7,1",
  );
  assert.equal(preview.cost, 6);
  assert.equal(preview.sprint, true);
  const moves = east(s, 6);
  assert.deepEqual(
    moves.map((m) => m.lastEvent.sprint),
    [false, false, false, false, true, false],
  );
  assert.deepEqual(
    moves.map((m) => m.seats[0].pos),
    preview.path,
  );
  assert.equal(moves.at(-1).activeSeat, "B1");
  assert.equal(moves.at(-1).turnIndex, 2);
  assert.deepEqual(s, before);
  assert.throws(() =>
    playMatch(s, { action: "move_path", steps: preview.steps }),
  );
  assert.throws(() => playMatch(s, { seat: "B1", action: "east" }));
  assert.throws(() =>
    playMatch(s, { action: "move_path", steps: ["east", "swap"] }),
  );
  assert.equal(matchOptions(s, "B1").routes.length, 0);
});

test("Dusty walks six tiles in a match and Sprint makes all eight one command", () => {
  const s = fixture();
  const { maxHP, maxMoves } = s.seats[0];
  assert.deepEqual([maxHP, maxMoves], [2, 6]);
  const { routes } = matchOptions(s);
  assert.equal(Math.max(...routes.map((r) => r.steps.length)), 8);
  const preview = routes.find((r) => String(r.to) === "9,1");
  assert.deepEqual([preview.cost, preview.sprint], [8, true]);
  const moves = playMatch(s, {
    action: "move_path",
    steps: preview.steps,
    allowSprint: true,
  });
  assert.deepEqual(
    moves.map((m) => m.seats[0].pos),
    preview.path,
  );
  assert.equal(
    moves.findIndex((m) => m.lastEvent.sprint),
    6,
  );
  assert.equal(moves.at(-1).activeSeat, "B1");
  assert.throws(() => east(s, 9), /1–8/);
  assert.equal(routes.find((r) => String(r.to) === "7,1").sprint, false);
});

test("a blocked prefix, a pickup, a legal climb and a spent action respect step boundaries", () => {
  const blocked = east(fixture("hill", { walls: [[6, 1]] }, "Biscuit"), 6);
  assert.equal(blocked.length, 4);
  assert.equal(blocked.at(-1).seats[0].actionsLeft, 1);
  assert.match(blocked.at(-1).lastEvent.stop, /block/i);
  for (const [x, moves, actions] of [
    [4, 1, 1],
    [6, 0, 0],
  ]) {
    const states = east(
      fixture("escort", { packageAt: [x, 1], bus: [[11, 2]] }, "Biscuit"),
      6,
    );
    assert.equal(states.length, x - 1);
    const a = states.at(-1).seats[0];
    assert.equal(a.parcel, true);
    assert.deepEqual(
      [a.movesLeft, a.actionsLeft, a.sprintLeft],
      [moves, actions, 0],
    );
  }
  const stairs = fixture("hill", { stairs: [[2, 1]] });
  assert.equal(path(stairs, "east", "climb").length, 1);
  const lift = fixture("hill", { elevators: [[2, 1]] });
  assert.deepEqual(path(lift, "east", "climb").at(-1).seats[0].pos, [2, 1, 1]);
  const bubble = command(
    command(fixture("hill", {}, "Biscuit", "Bubble"), "swap"),
    "use",
  );
  assert.throws(() => east(bubble, 5));
});

test("rounds alternate the first pair and score a single meeting only after the last seat", () => {
  let s = fixture();
  s.seats[0].pos = [8, 1];
  s.seats[2].pos = [8, 2];
  let order = [];
  for (let i = 0; i < 8; i++) {
    order.push(s.activeSeat);
    s = pass(s, 1);
    assert.equal(s.score.A, Math.floor((i + 1) / 4));
  }
  assert.deepEqual(order, ["A1", "B1", "A2", "B2", "B1", "A1", "B2", "A2"]);
  s.seats[2].pos = [7, 2];
  s.seats[1].pos = [8, 2];
  s = pass(s, 4);
  assert.equal(s.round, 4);
  assert.equal(s.score.A, 2);
  assert.equal(s.nextZoneIndex, 1);
  s = pass(s, 8);
  assert.equal(s.zoneIndex, 1);
  assert.equal(s.nextZoneIndex, null);
  s = pass(s, 12);
  assert.equal(s.nextZoneIndex, 2);
  s = pass(s, 8);
  assert.equal(s.zoneIndex, 2);
});

test("domination keeps empty branches, freezes contested income and permits a six-point comeback", () => {
  let s = fixture("dom", { roundCap: 20 });
  s.seats[0].pos = [8, 1];
  s = pass(s, 4);
  assert.equal(s.owners[0], "A");
  s.seats[0].pos = [7, 1];
  s = pass(s, 4);
  assert.equal(s.score.A, 2);
  s.seats[0].pos = [8, 1];
  s.seats[1].pos = [8, 2];
  s = pass(s, 4);
  assert.equal(s.score.A, 2);
  s.round = 18;
  s.turnIndex = 69;
  for (const lead of [6, 7]) {
    s.score.A = lead;
    const next = pass(s, 4);
    assert.equal(next.winner, lead === 6 ? null : "A");
  }
});

test("a pickup consumes the sprint extension, a shove drops the flag and unclaimed flags return in two full rounds", () => {
  let s = east(fixture("ctf", {}, "Biscuit"), 6).at(-1);
  assert.equal(s.activeSeat, "B1");
  assert.equal(s.seats[0].flag, "B");
  assert.equal(s.flags.B.at, null);
  s.seats[1].pos = [6, 2];
  s = command(s, "shove", [6, 1]);
  assert.deepEqual(s.seats[0].pos, [6, 0]);
  assert.equal(s.seats[0].flag, null);
  assert.equal(s.flags.B.dropRound, 1);
  assert.deepEqual(s.flags.B.at, [6, 1]);
  // Move the loose flag off its home tile so an automatic return is visible.
  s.flags.B.at = [5, 1];
  s = pass(s, 7);
  assert.equal(s.round, 3);
  assert.deepEqual(s.flags.B.at, [5, 1]);
  s = pass(s, 4);
  assert.deepEqual(s.flags.B.at, [6, 1]);
  assert.equal(s.flags.B.dropRound, null);
});

test("setting a flag down starts its return clock and cannot bypass the relay scoring delay", () => {
  let s = fixture("ctf", {
    flags: { A: [26, 2], B: [2, 1] },
    chutes: { A: [3, 1], B: [26, 1] },
  });
  s.seats[2].pos = [2, 2];
  s = command(s, "east");
  assert.deepEqual(matchOptions(s).targets.drop, [[2, 1]]);
  s = command(s, "drop");
  assert.equal(s.seats[0].flag, null);
  assert.equal(s.flags.B.carrier, null);
  assert.deepEqual(s.flags.B.at, [2, 1]);
  assert.equal(s.flags.B.returnRound, 4);
  s = pass(command(s, "west"), 2);
  assert.equal(s.activeSeat, "A2");
  s = command(s, "north");
  assert.equal(s.flags.B.carrier, "A2");
  assert.equal(s.flags.B.returnRound, null);
  s = command(s, "east");
  assert.equal(s.score.A, 0);
  assert.equal(matchOptions(s).targets.handoff, undefined);
  s = pass(s, 5);
  assert.equal(s.activeSeat, "A2");
  assert.equal(s.score.A, 1);
});

test("Arc disarms a living flag carrier and a stationary hit cannot pick the flag back up", () => {
  let s = fixture(
    "ctf",
    {
      flags: { A: [26, 2], B: [2, 1] },
      chutes: { A: [3, 1], B: [26, 1] },
    },
    "Otto",
  );
  const [, rival, ally] = s.seats;
  rival.weapon = rival.gear = "Arc";
  rival.pos = [4, 1];
  ally.weapon = ally.gear = "Flamer";
  ally.pos = [2, 3];
  s = pass(command(s, "east"), 1);
  assert.equal(s.flags.B.carrier, "A1");
  s = command(s, "use", [2, 1]);
  assert.equal(s.seats[0].hp, 2);
  assert.deepEqual(s.flags.B.at, [2, 1]);
  assert.equal(s.flags.B.returnRound, 4);
  s = command(pass(s, 1), "use", [2, 1]);
  assert.equal(s.seats[0].hp, 1);
  assert.equal(s.seats[0].flag, null);
  assert.deepEqual(s.flags.B.at, [2, 1]);
});

test("Last Bus lets a player set down the parcel or lose it to a teammate's Arc", () => {
  let s = fixture("escort", { packageAt: [2, 1], spawns: [[3, 1]] }, "Otto");
  const partner = s.seats[1];
  partner.weapon = partner.gear = "Arc";
  partner.pos = [2, 2];
  s = command(s, "east");
  assert.ok(s.seats[0].parcel);
  const dropped = command(s, "drop");
  assert.deepEqual(dropped.parcel, [2, 1]);
  assert.equal(dropped.seats[0].parcel, false);
  assert.equal(dropped.dispatched, null);
  s = command(pass(s, 1), "use", [3, 1]);
  assert.equal(s.seats[0].hp, 2);
  assert.deepEqual(s.parcel, [2, 1]);
  assert.equal(s.seats[0].parcel, false);
  assert.match(s.lastEvent.message, /A1 dropped the parcel/);
});

test("Bass reaches workers and a teammate in Last Bus, sparing the user and distant workers", () => {
  const s = fixture("escort", {}, "Otto");
  s.seats[0].gear = s.seats[0].weapon = "Bass";
  const hit = command(s, "use");
  assert.equal(hit.seats[0].hp, s.seats[0].hp);
  assert.equal(hit.seats[1].hp, s.seats[1].hp - 2);
  assert.deepEqual(
    hit.workers.map((w) => w.hp),
    s.workers.map((w, i) => (i < 2 ? Math.max(0, w.hp - 2) : w.hp)),
  );
});

test("handoff pre-accept is off turn, once per parcel per round and scoring is deferred", () => {
  let s = fixture("ctf", {
    flags: { A: [26, 2], B: [2, 1] },
    chutes: { A: [2, 2], B: [26, 1] },
  });
  s.seats[2].pos = [2, 2];
  s = command(s, "east");
  assert.equal(matchOptions(s).targets.handoff, undefined);
  assert.equal(matchOptions(s).sprintReason, "Parcel aboard");
  s = playMatch(s, { seat: "A2", action: "accept", accept: true })[0];
  assert.equal(s.activeSeat, "A1");
  s = command(s, "handoff", [2, 2]);
  assert.equal(s.seats[2].flag, "B");
  assert.equal(s.score.A, 0);
  s = pass(s, 2);
  assert.equal(s.activeSeat, "A2");
  assert.equal(matchOptions(s).targets.handoff, undefined);
  assert.equal(s.score.A, 0);
  s = pass(s, 5);
  assert.equal(s.activeSeat, "A2");
  assert.equal(s.score.A, 1);
  assert.equal(s.phase, "playing");
  s = pass(s, 1);
  assert.equal(s.phase, "ended");
  assert.equal(s.winner, "A");
});

test("opposing flag couriers can answer each other before the round ends", () => {
  let s = fixture("ctf", {
    flags: { A: [27, 1], B: [2, 1] },
    chutes: { A: [3, 1], B: [26, 1] },
  });
  s = command(command(s, "east"), "east");
  assert.equal(s.score.A, 1);
  s = pass(s, 1);
  s = command(command(s, "west"), "west");
  assert.equal(s.score.B, 1);
  s = pass(s, 3);
  assert.equal(s.round, 2);
  assert.equal(s.phase, "playing");
  assert.equal(s.flags.A.carrier, null);
  assert.equal(s.flags.B.carrier, null);
  assert.deepEqual(s.flags.A.at, s.board.flags.A);
  assert.deepEqual(s.flags.B.at, s.board.flags.B);
});

test("an NPC passenger can board by Forklift and a disabling hit leaves a partner eligible for one restart", () => {
  let s = fixture("escort", { bus: [[2, 1]], packageAt: [8, 0] });
  s = command(command(s, "swap"), "use", [1, 0]);
  assert.equal(s.seats[0].carry.name, "Mo");
  assert.equal(s.workers[0].pos, null);
  assert.match(matchOptions(s).sprintReason, /Mo/);
  s = command(s, "east");
  assert.equal(s.aboard, 1);
  assert.equal(s.seats[0].carry, null);
  s.seats[0].hp = 1;
  s.fires.push({ at: [2, 2], remaining: 2 });
  s = command(s, "south");
  assert.equal(s.seats[0].hp, 0);
  assert.equal(s.activeSeat, "A2");
  s = command(s, "restart", [2, 2]);
  assert.equal(s.seats[0].hp, 1);
  assert.equal(s.seats[0].restarted, true);
  s.seats[0].hp = 0;
  s.seats[1].actionsLeft = 1;
  assert.equal(matchOptions(s).targets.restart, undefined);
});

for (const carried of [false, true]) {
  test(`a second knockout leaves a ${carried ? "carried" : "loose"} Last Bus parcel reachable`, () => {
    const packageAt = carried ? [2, 1] : [2, 2];
    let s = fixture("escort", { packageAt }, "Dusty", "Magnet");
    s.seats[0].hp = 1;
    s.seats[0].restarted = true;
    s.fires.push({ at: [2, 2], remaining: 2 });
    s = command(s, "east");
    assert.equal(s.seats[0].parcel, carried);
    s = command(s, "south");
    assert.equal(s.activeSeat, "A2");
    assert.equal(s.seats[0].hp, 0);
    assert.deepEqual(s.parcel, [2, 2]);
    const { routes, targets } = matchOptions(s);
    assert.equal(targets.restart, undefined);
    assert.ok(routes.some((r) => String(r.to) === "2,2"));
    assert.equal(command(s, "east").seats[1].parcel, true);
    assert.deepEqual(targets.use_utility, [[2, 2]]);
    assert.equal(command(s, "use_utility", [2, 2]).seats[1].parcel, true);
  });
}

test("linked workers turn a corner, split, follow and cross a lift one link at a time", () => {
  let s = fixture("escort", {
    elevators: [[2, 1]],
    packageAt: [8, 0],
    bus: [[9, 2]],
  });
  s = command(s, "help", [1, 0]);
  s = pass(s, 2);
  s = command(s, "help", [2, 0]);
  assert.equal(s.workers[1].leader, "A1");
  const preview = matchOptions(s).routes.find((r) => String(r.to) === "3,1,1");
  const pathStates = path(s, "east", "climb", "east");
  s = pathStates.at(-1);
  assert.deepEqual(
    s.workers.slice(0, 2).map((w) => w.pos),
    [
      [2, 1, 1],
      [2, 1],
    ],
  );
  assert.deepEqual(
    preview.tail,
    s.workers.slice(0, 2).map((w) => w.pos),
  );
  s = pass(s, 2);
  s = command(s, "stay", [2, 1, 1]);
  assert.deepEqual(
    s.workers.slice(0, 2).map((w) => w.group),
    ["W1", "W1"],
  );
  s = pass(s, 2);
  s = command(s, "follow", [2, 1, 1]);
  assert.deepEqual(
    s.workers.slice(0, 2).map((w) => w.leader),
    ["A1", "A1"],
  );
});

test("two walking followers board on successive steps without teleporting the tail", () => {
  let s = fixture("escort", { packageAt: [9, 0], bus: [[3, 1]] });
  s = command(s, "help", [1, 0]);
  s = pass(s, 2);
  s = command(s, "help", [2, 0]);
  s = pass(s, 2);
  s = east(s, 6).at(-1);
  assert.deepEqual(s.seats[0].pos, [4, 1]);
  assert.equal(s.aboard, 1);
  assert.deepEqual(s.workers[1].pos, [2, 1]);
  s = command(s, "east");
  assert.equal(s.aboard, 2);
  assert.ok(s.workers.slice(0, 2).every((w) => w.aboard && w.pos === null));
});

test("dispatch starts a bounded countdown. One rescue loses, two win, four end at round close", () => {
  for (const cap of [30, 45])
    for (const n of [1, 2, 4]) {
      let s = fixture("escort", {
        roundCap: cap,
        packageAt: [2, 1],
        dock: [3, 1],
      });
      s.round = cap - 1;
      s.turnIndex = 2 * (cap - 2) + 1;
      for (const w of s.workers.slice(0, n)) {
        w.aboard = true;
        w.pos = null;
        s.aboard++;
      }
      s = east(s, 3).at(-1);
      s = command(s, "east");
      assert.equal(s.dispatched, null);
      const close = n === 4 ? cap - 1 : cap;
      assert.equal(matchOptions(s).dispatch.departure, close);
      s = command(s, "dispatch");
      assert.equal(s.dispatched, cap - 1);
      assert.equal(s.departure, close);
      assert.ok(
        s.lastEvent.message.endsWith("Bus leaves after R" + close + "."),
      );
      s = pass(s, n === 4 ? 2 : 4);
      assert.equal(s.phase, "ended");
      assert.equal(s.round, n === 4 ? cap - 1 : cap);
      assert.equal(s.winner, n === 1 ? "loss" : "A");
      assert.equal(
        s.reason,
        {
          1: "The bus left with fewer than two workers.",
          2: `Dispatched R${cap - 1} · 2/4 aboard · 2 left behind.`,
          4: `Dispatched R${cap - 1} · 4/4 aboard · Everyone made the bus.`,
        }[n],
      );
    }
});

test("the last boarding moves a dispatched bus to this round's close", () => {
  let s = fixture("escort", { bus: [[2, 1]], packageAt: [8, 0] });
  for (const w of s.workers.slice(1)) {
    w.aboard = true;
    w.pos = null;
    s.aboard++;
  }
  s.round = 6;
  s.turnIndex = 11;
  s.dispatched = 5;
  s.departure = 7;
  s.parcel = null;
  s = command(command(s, "swap"), "use", [1, 0]);
  assert.equal(s.departure, 7);
  s = command(s, "east");
  assert.equal(s.aboard, 4);
  assert.equal(s.departure, 6);
  assert.equal(s.phase, "playing");
  s = pass(s, 2);
  assert.equal(s.winner, "A");
  assert.equal(s.round, 6);
});

test("an enemy can move and bump in the one patrol phase. A disabled PvP player respawns without an action", () => {
  let s = fixture("escort", {
    spawns: [[3, 1]],
    workers: [
      [8, 2],
      [9, 3],
      [8, 4],
      [8, 5],
    ],
  });
  s = command(s, "wait");
  assert.deepEqual(s.patrol[0].pos, [3, 1]);
  s = command(s, "wait");
  assert.deepEqual(s.patrol[0].pos, [2, 1]);
  assert.equal(s.seats[0].hp, 1);
  assert.deepEqual(s.seats[0].pos, [0, 1]);
  s = fixture();
  s.seats[1].pos = [2, 1];
  s.seats[1].hp = 1;
  s.seats[3].pos = [28, 1];
  s = command(s, "use", [2, 1]);
  assert.equal(s.seats[1].pos, null);
  s = command(s, "wait");
  assert.equal(s.activeSeat, "B1");
  assert.deepEqual(s.seats[1].pos, [28, 2]);
  assert.equal(s.seats[1].actionsLeft, 0);
  assert.equal(s.seats[1].movesLeft, 6);
  assert.throws(() => east(s, 7));
  assert.deepEqual(s.score, { A: 0, B: 0 });
});

test("large board geometry is local to each map, including jets, portals and line of sight", () => {
  for (const utility of ["Jetpack", "Portal"]) {
    let s = fixture("hill", { walls: [[23, 20]] }, "Otto", utility);
    s.seats[0].pos = [22, 20];
    s.seats[1].pos = [24, 20];
    assert.throws(() => command(s, "use", [24, 20]));
    s.seats[1].pos = [22, 21];
    const hit = command(s, "use", [22, 21]);
    assert.equal(hit.seats[1].hp, 2);
    s = command(s, "swap");
    if (utility === "Portal")
      assert.deepEqual(
        command(s, "use", [22, 20, 1]).seats[0].pos,
        [22, 20, 1],
      );
    else {
      assert.throws(() => command(s, "use", [22, 20, 1]));
      s.board.voids.push([22, 19, 1]);
      assert.deepEqual(
        command(s, "use", [22, 20, 1]).seats[0].pos,
        [22, 20, 1],
      );
    }
  }
});

test("prepaid steps stay visible, a charge only happens once and a boost retains the remaining budget", () => {
  const s = east(fixture("hill", {}, "Biscuit"), 5).at(-1);
  assert.equal(s.seats[0].sprintLeft, 1);
  assert.ok(matchOptions(s).routes.every((r) => r.sprint));
  const done = command(s, "east");
  assert.equal(done.activeSeat, "B1");
  assert.equal(done.lastEvent.sprint, false);
  const boosted = east(fixture("hill", { boosts: [[6, 1]] }, "Biscuit"), 6);
  assert.equal(boosted.length, 5);
  const a = boosted.at(-1).seats[0];
  assert.deepEqual([a.movesLeft, a.sprintLeft, a.actionsLeft], [2, 1, 0]);
  assert.equal(east(boosted.at(-1), 3).at(-1).activeSeat, "B1");
});

test("a carried picketer cannot sprint, a player cannot ride on the forks and Stampede cannot be shoved", () => {
  let s = fixture("escort", { spawns: [[2, 1]] }, "Biscuit");
  s = command(command(s, "swap"), "use", [2, 1]);
  assert.equal(s.seats[0].carry.id, "P0");
  assert.equal(s.seats[0].carry.tier, 1);
  assert.equal(s.patrol[0].pos, null);
  s = pass(s, 2);
  assert.throws(() => east(s, 5));
  const thrown = command(s, "throw", [4, 1]);
  assert.deepEqual(thrown.patrol[0].pos, [4, 1]);
  const versus = fixture();
  versus.seats[1].pos = [2, 1];
  versus.seats[1].bot = "Stampede";
  const forklift = command(versus, "swap");
  assert.throws(() => command(forklift, "use", [2, 1]));
  assert.throws(() => command(forklift, "shove", [2, 1]));
});

test("a jump parks the convoy. An impact in a boarding tile resolves before rescue", () => {
  let s = fixture("escort", {}, "Otto", "Portal");
  s = command(s, "help", [1, 0]);
  s = command(s, "swap");
  s = pass(s, 2);
  s = command(s, "use", [3, 1]);
  assert.deepEqual(s.workers[0].pos, [1, 0]);
  assert.equal(s.workers[0].group, "W1");
  s = fixture("escort", { bus: [[2, 1]] });
  s.workers[0].hp = 1;
  s = command(command(s, "swap"), "use", [1, 0]);
  s = pass(s, 2);
  s.fires.push({ at: [2, 1], remaining: 1 });
  s = command(s, "throw", [2, 1]);
  assert.equal(s.workers[0].hp, 0);
  assert.equal(s.aboard, 0);
});

test("a delayed marker only ticks at round close and item cooldowns count owner activations", () => {
  let s = fixture("hill", {}, "Reboot", "Bubble");
  s.seats[0].weapon = s.seats[0].gear = "Mortar";
  s.seats[1].pos = [3, 1];
  s = command(s, "use", [3, 1]);
  assert.equal(s.marks[0].remaining, 2);
  s = pass(s, 3);
  assert.equal(s.marks[0].remaining, 2);
  s = pass(s, 1);
  assert.equal(s.marks[0].remaining, 1);
  s = pass(s, 4);
  assert.equal(s.seats[1].hp, 3);
  assert.deepEqual(s.marks, []);
  s = command(command(s, "swap"), "use");
  assert.equal(s.seats[0].cooldowns.Bubble, 3);
  s = pass(s, 4);
  assert.equal(s.seats[0].cooldowns.Bubble, 3);
  s = pass(s, 1);
  assert.equal(s.seats[0].cooldowns.Bubble, 2);
});

test("each previewed destination can be played verbatim against either a large deck or a convoy", () => {
  for (const s of [
    fixture("hill", {
      elevators: [[2, 1]],
      voids: [[4, 1, 1]],
      boosts: [[5, 1]],
      crates: [[3, 1]],
    }),
    pass(command(fixture("escort"), "help", [1, 0]), 2),
  ]) {
    for (const r of matchOptions(s).routes) {
      const frames = playMatch(s, {
        action: "move_path",
        steps: r.steps,
        allowSprint: r.sprint,
      });
      assert.deepEqual(
        frames.map((f) => f.lastEvent.to),
        r.path,
      );
      assert.deepEqual(frames.at(-1).seats[0].pos, r.to);
      assert.equal(frames.at(-1).lastEvent.stop, r.stop);
    }
  }
});

test("a lookout follows the observed lift landing, without seeing through the ceiling", () => {
  let s = fixture("escort", {
    elevators: [[1, 1]],
    spawns: [[2, 1]],
    workers: [
      [18, 3],
      [18, 4],
      [18, 5],
      [18, 6],
    ],
  });
  s.patrol[0].tier = 2;
  s.seats[1].pos = [17, 18];
  s = command(s, "climb");
  assert.deepEqual(s.patrol[0].memory.target, [1, 1, 1]);
  s = command(s, "east");
  assert.deepEqual(s.patrol[0].memory.target, [1, 1, 1]);
  s = pass(s, 2);
  assert.deepEqual(s.patrol[0].pos, [1, 1]);
  s = pass(s, 2);
  assert.deepEqual(s.patrol[0].pos, [1, 1, 1]);
});

test("Packing Slip duels alternate fixed seats, score once per pair and finish by the thirtieth activation", () => {
  const board = makeArena({
    recipe: "packing",
    mode: "hill",
    size: "compact",
    seed: 1,
  });
  assert.equal(board.roundCap, 15);
  const seats = fixture().seats.filter((a) => a.id.endsWith("1"));
  for (const opener of ["A", "B"]) {
    let s = createMatch(board, seats, opener);
    const lead = opener + "1",
      response = opener === "A" ? "B1" : "A1";
    for (let i = 1; i <= 30; i++) {
      assert.equal(s.turnIndex, i);
      assert.equal(s.round, Math.ceil(i / 2));
      assert.equal(s.activeSeat, i % 2 ? lead : response);
      assert.deepEqual(s.nextSeats, i === 30 ? [] : [i % 2 ? response : lead]);
      s = command(s, "wait");
    }
    assert.equal(s.winner, "draw");
    assert.equal(s.phase, "ended");
    const contested = createMatch(board, seats, opener);
    contested.seats.find((a) => a.id === lead).pos = board.zones[0].tiles[0];
    const first = command(contested, "wait");
    assert.equal(first.score[opener], 0);
    assert.equal(command(first, "wait").score[opener], 1);
  }
});

test("agent lineup metadata follows the seat and private legacy games need none", () => {
  const game = fixture();
  const model = {
    family: "Qwen",
    version: "32B",
    tier: "standard",
    key: "qwen|32b",
  };
  const seats = game.seats.map((seat, i) =>
    i === 1 ? { ...seat, model, rating: 1234 } : seat,
  );
  const current = pass(createMatch(game.board, seats), 1);
  assert.deepEqual(current.seats[1].model, model);
  assert.equal(current.seats[1].rating, 1234);
  assert.ok(!Object.hasOwn(current.seats[0], "model"));
  assert.ok(!Object.hasOwn(current.seats[0], "rating"));
});

test("a tied zone score at the cap goes to final control, with contests counting for neither side", () => {
  const hill = fixture("hill", { roundCap: 1 });
  hill.score.B = 1;
  hill.seats[0].pos = [8, 1];
  const meeting = pass(hill, 4);
  assert.deepEqual(meeting.score, { A: 1, B: 1 });
  assert.equal(meeting.winner, "A");
  assert.match(meeting.reason, /meeting/i);
  hill.score.B = 2;
  assert.equal(pass(hill, 4).winner, "B");
  hill.score.B = 0;
  hill.seats[1].pos = [8, 2];
  assert.equal(pass(hill, 4).winner, "draw");
  const dom = fixture("dom", { roundCap: 1 });
  dom.owners = ["A", "B", "B"];
  dom.seats[0].pos = [8, 1];
  dom.seats[1].pos = [8, 2];
  dom.score.A = 2;
  const branches = pass(dom, 4);
  assert.deepEqual(branches.score, { A: 2, B: 2 });
  assert.equal(branches.winner, "B");
  assert.match(branches.reason, /branches/i);
});

test("CTF at equal captures rewards the closest carry over a legal route, with exact ties drawn", () => {
  const options = {
    roundCap: 1,
    flags: { A: [27, 1], B: [2, 1] },
    chutes: { A: [4, 1], B: [24, 1] },
  };
  const game = fixture("ctf", options);
  assert.equal(pass(game, 4).winner, "draw");
  const one = command(game, "east");
  assert.equal(pass(one, 4).winner, "A");
  assert.equal(
    pass(one, 4).reason,
    "No capture. Only Team A ended a turn carrying the parcel, 2 steps from the chute.",
  );
  const both = command(pass(one, 1), "west");
  const outcome = pass(both, 3);
  assert.equal(outcome.winner, "A");
  assert.equal(
    outcome.reason,
    "No capture. Team A carried the parcel closer: 2 steps from the chute, Team B 3.",
  );
  assert.deepEqual(outcome.score, { A: 0, B: 0 });
  const symmetric = fixture("ctf", {
    ...options,
    chutes: { A: [4, 1], B: [25, 1] },
  });
  const tie = command(pass(command(symmetric, "east"), 1), "west");
  assert.equal(pass(tie, 3).winner, "draw");
  assert.equal(
    pass(tie, 3).reason,
    "No capture. Both teams carried the parcel to 2 steps from the chute.",
  );
  const wall = fixture("ctf", { ...options, walls: [[3, 1]] });
  const longer = command(pass(command(wall, "east"), 1), "west");
  assert.equal(pass(longer, 3).winner, "B");
});

function pursuit(fields = {}, utility = "Bubble") {
  return fixture(
    "escort",
    {
      workers: [
        [18, 3],
        [18, 4],
        [18, 5],
        [18, 6],
      ],
      spawns: [
        [23, 13],
        [4, 1],
      ],
      ...fields,
    },
    "Dusty",
    utility,
  );
}

test("one Chaser walks twice after both turns, bumps once and can break a delivery", () => {
  const s = pursuit();
  s.seats[0].parcel = true;
  s.parcel = null;
  assert.equal(s.patrol.filter((u) => u.chaser).length, 1);
  assert.equal(s.patrol[1].pursuit, "A1");
  const halfway = pass(s, 1);
  assert.deepEqual(halfway.patrol, s.patrol);
  const after = pass(halfway, 1);
  assert.deepEqual(after.patrol[1].path, [
    [3, 1],
    [2, 1],
  ]);
  assert.equal(after.patrol[0].path.length, 1);
  assert.equal(after.seats[0].hp, 1);
  assert.deepEqual(after.seats[0].pos, [0, 1]);
  assert.deepEqual(after.parcel, [1, 1]);
  assert.match(after.patrolReport, /Chaser → A1 −1 HP/);
  assert.match(after.patrolReport, /A1 dropped the parcel/);
  assert.equal(after.lastEvent.announcement, after.patrolReport);
  assert.equal(pass(after, 1).patrolReport, after.patrolReport);
});

test("the Chaser follows a signal through a real landing and never walks through obstacles", () => {
  const s = pursuit({
    spawns: [
      [23, 13],
      [4, 1, 1],
    ],
    stairs: [[3, 1]],
    walls: [[2, 1]],
    crates: [[3, 0]],
    voids: [[4, 1]],
  });
  const down = pass(s, 2);
  assert.deepEqual(down.patrol[1].path, [
    [3, 1, 1],
    [3, 1],
  ]);
  assert.equal(down.seats[0].hp, 2);
  const around = pass(down, 2);
  assert.deepEqual(around.patrol[1].path, [
    [3, 2],
    [2, 2],
  ]);
  assert.equal(around.patrol[1].pursuit, "A2");
  assert.equal(around.seats[1].hp, 1);
  const noLink = pass(
    pursuit({
      spawns: [
        [23, 13, 1],
        [4, 1, 1],
      ],
    }),
    2,
  );
  assert.ok(noLink.patrol.every((u) => u.pos[2] === 1 && !u.pursuit));
});

test("boxes redirect the signal, shields stop the push and a Double can take the bump", () => {
  const s = pursuit();
  s.seats[0].boxes = 1;
  const hidden = pass(command(s, "box"), 2);
  assert.equal(hidden.patrol[1].pursuit, "A2");
  assert.equal(hidden.seats[0].hp, 2);
  const shielded = pass(command(command(s, "swap"), "use"), 2);
  assert.equal(shielded.seats[0].hp, 2);
  assert.deepEqual(shielded.seats[0].pos, [1, 1]);
  assert.match(shielded.patrolReport, /A1 blocked Chaser/);
  let echo = command(pursuit({}, "Double"), "east");
  echo = command(command(echo, "swap"), "use", [3, 2]);
  echo = pass(echo, 2);
  assert.equal(echo.patrol[1].pursuit, "DA1");
  assert.equal(echo.seats[0].hp, 2);
  assert.match(echo.patrolReport, /Chaser → Decoy/);
});

test("confusion, a forklift ride and contact on the first tile interrupt a chase", () => {
  const close = pursuit(
    {
      spawns: [
        [23, 13],
        [2, 1],
      ],
    },
    "Forklift",
  );
  const stunned = pass(command(close, "ask", [2, 1]), 4);
  assert.equal(stunned.seats[0].hp, 2);
  assert.equal(stunned.patrol[1].stun, 0);
  assert.equal(pass(stunned, 2).seats[0].hp, 1);
  const carried = pass(command(command(close, "swap"), "use", [2, 1]), 2);
  assert.equal(carried.patrol[1].pos, null);
  assert.equal(carried.seats[0].hp, 2);
  const hot = pursuit();
  hot.patrol[1].hp = 1;
  hot.fires = [{ at: [3, 1], remaining: 3 }];
  const stopped = pass(hot, 2);
  assert.deepEqual(stopped.patrol[1].path, [[3, 1]]);
  assert.equal(stopped.patrol[1].pos, null);
  assert.equal(stopped.seats[0].hp, 2);
});

test("a courier and a worker can be hit in the same patrol and both impacts survive", () => {
  const both = pass(
    pursuit({
      spawns: [
        [17, 3],
        [4, 1],
      ],
    }),
    2,
  );
  assert.equal(both.workers[0].hp, 1);
  assert.equal(both.seats[0].hp, 1);
  assert.match(both.patrolReport, /Mo −1 HP/);
  assert.match(both.patrolReport, /A1 −1 HP/);
  assert.equal(both.lastEvent.announcement, both.patrolReport);
});

test("a walk longer than the budget says why Sprint is not in it", () => {
  const s = fixture("ctf", {}, "Biscuit");
  const a = s.seats.find((u) => u.id === s.activeSeat);
  const walk = (allowSprint) => () =>
    playMatch(s, {
      action: "move_path",
      steps: Array(a.maxMoves + 1).fill("south"),
      allowSprint,
    });
  const budget = (n) =>
    `Path exceeds the available movement budget. ${a.maxMoves + 1} steps requested, ${n} moves available.`;
  assert.throws(walk(false), {
    message: budget(a.maxMoves) + " Sprint needs allowSprint:true.",
  });
  a.flag = "B";
  assert.throws(walk(true), {
    message: budget(a.maxMoves) + " No Sprint: Parcel aboard.",
  });
  a.flag = null;
  a.actionsLeft = 0;
  assert.throws(walk(true), {
    message: budget(a.maxMoves) + " No Sprint: Action spent.",
  });
});
