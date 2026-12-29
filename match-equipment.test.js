import test from "node:test";
import assert from "node:assert/strict";
import { privateLobby } from "./agent-games.js";
import { isFullTurn, utilities } from "./catalog.js";
import { launch, step } from "./game.js";
import { seatRequest, seatView } from "./match-room.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { makeArena } from "./arenas.js";
import { LAYERS, offset } from "./board.js";
import { cardinal } from "./units.js";
import { open } from "./match-world.js";
import { anyKit, readySeat } from "./any-kit.js";

function room(utility, mode = "hill", bot = "Dusty") {
  const r = privateLobby({
    ...anyKit,
    mode,
    duel: mode === "hill",
    name: "Courier",
    bot,
    weapon: "Slime",
    utility,
  });
  const peer = r.state.seats[1].id;
  seatRequest(r, peer, true, "loadout", {
    revision: r.revision,
    bot: "Biscuit",
    weapon: "Glock",
    utility: "Bubble",
  });
  readySeat(r, peer, true);
  return r;
}
const play = (s, action, target) => playMatch(s, { action, target }).at(-1);
const act = (r, action, target) =>
  seatRequest(r, r.state.activeSeat, true, "play", {
    action,
    target,
    revision: r.revision,
  });

const repairs = ["Hotfix", "Health Pack"];
test("direct utilities have the same targets and effects as swap, use, swap with an empty weapon", () => {
  // Gear that ends the turn leaves no time to swap back.
  for (const utility of utilities.filter((name) => !isFullTurn(name))) {
    const escort = ["Forklift", "Magnet", ...repairs].includes(utility);
    let s = room(utility, escort ? "escort" : "hill").state;
    if (escort) {
      s.parcel = [6, 9];
      s.workers[0].pos = [7, 11];
      if (repairs.includes(utility))
        Object.assign(s.seats[1], { pos: [6, 11], hp: 1 });
    } else s.seats[1].pos = [5, 5];
    if (utility === "Double") s = play(s, "north");
    const me = s.seats[0];
    me.ammo = 0;
    const targets = matchOptions(s).targets;
    assert.equal(targets.use, undefined, utility);
    assert.ok(targets.use_utility?.length, utility);
    const swapped = play(s, "swap");
    assert.equal(swapped.seats[0].actionsLeft, 1);
    assert.deepEqual(matchOptions(swapped).targets.use, targets.use_utility);
    const at = targets.use_utility[0];
    const direct = play(s, "use_utility", at);
    const manual = play(play(swapped, "use", at), "swap");
    assert.deepEqual(
      direct,
      { ...manual, lastEvent: direct.lastEvent },
      utility,
    );
    assert.equal(direct.lastEvent.action, "use_utility");
    assert.equal(direct.seats[0].gear, "Slime");
    assert.equal(direct.seats[0].ammo, 0);
    assert.equal(direct.seats[0].actionsLeft, 0);
    assert.equal(
      direct.seats[0].movesLeft,
      me.movesLeft + (utility === "Hyper Capacitor" ? 3 : 0),
    );
    assert.equal(matchOptions(direct).targets.use_utility, undefined);
    assert.throws(
      () => play(direct, "use_utility", at),
      /^Error: No action left this turn\.$/,
    );
  }
});

test("a failed direct flight spends nothing, even after six swaps, and the last charge cannot be reused", () => {
  const r = room("Jetpack");
  r.state.seats[0].jetCharges = 1;
  for (let i = 0; i < 6; i++) act(r, "swap");
  const before = structuredClone(r);
  const { targets } = seatView(r, "A1").options;
  assert.equal(targets.swap, undefined);
  assert.throws(() => act(r, "swap"), /Six gear changes/);
  assert.throws(() => act(r, "use_utility", [7, 5]), /No use_utility target/);
  assert.deepEqual(r, before);
  act(r, "use_utility", targets.use_utility[0]);
  assert.equal(r.state.seats[0].jetCharges, 0);
  assert.equal(r.state.seats[0].ammo, 6);
  act(r, "wait");
  act(r, "wait");
  assert.equal(r.state.activeSeat, "A1");
  assert.equal(seatView(r, "A1").options.targets.use_utility, undefined);
  act(r, "swap");
  assert.equal(seatView(r, "A1").options.targets.use, undefined);
});

test("a direct Forklift lift leaves Throw available next round with the weapon still selected", () => {
  let s = room("Forklift", "escort").state;
  s.workers[0].pos = [7, 11];
  s.workers[1].pos = [9, 11];
  s = play(s, "use_utility", [7, 11]);
  assert.equal(s.seats[0].carry.id, "W1");
  assert.equal(matchOptions(s).targets.throw, undefined);
  s = play(play(s, "wait"), "wait");
  assert.equal(s.seats[0].gear, "Slime");
  assert.deepEqual(
    matchOptions(s).targets.throw,
    matchOptions(play(s, "swap")).targets.throw,
  );
  s = play(s, "throw", [9, 11]);
  assert.equal(s.seats[0].carry, null);
  assert.deepEqual(s.workers[0].pos, [9, 11]);
  assert.deepEqual(s.workers[1].pos, [10, 11]);
  assert.equal(s.seats[0].ammo, 6);
});

test("a direct Portal previews and parks the Escort line", () => {
  let s = room("Portal", "escort").state;
  s.workers[0].pos = [7, 11];
  s = play(s, "help", [7, 11]);
  s = play(play(s, "wait"), "wait");
  assert.deepEqual(matchOptions(s).splits, { use_utility: ["Mo"] });
  s = play(s, "use_utility", [6, 11, 1]);
  assert.deepEqual(s.seats[0].pos, [6, 11, 1]);
  assert.equal(s.workers[0].leader, null);
  assert.equal(s.workers[0].group, "W1");
  assert.deepEqual(s.workers[0].pos, [7, 11]);
});

test("Arena Slime roots for one activation, allows a same-revision retry and recharges after two turns", () => {
  const r = room("Bubble");
  r.state.seats[1].pos = [5, 5];
  act(r, "use", [5, 5]);
  assert.equal(r.state.seats[0].cooldowns.Slime, 2);
  assert.equal(r.state.seats[0].ammo, 5);
  assert.equal(r.state.seats[1].hp, 2);
  act(r, "wait");
  const stuck = seatView(r, "B1");
  assert.equal(stuck.field.you.stun, 1);
  assert.equal(stuck.field.you.actions, 1);
  assert.deepEqual(stuck.options.routes, []);
  assert.throws(() => act(r, "north"), /slime.*1 turn.*use_utility/i);
  assert.equal(r.revision, stuck.revision);
  act(r, "use_utility", stuck.options.targets.use_utility[0]);
  assert.equal(r.state.seats[1].shield, 2);
  assert.equal(r.state.activeSeat, "A1");
  assert.equal(r.state.seats[0].cooldowns.Slime, 1);
  assert.equal(seatView(r, "A1").options.targets.use, undefined);
  assert.throws(() => act(r, "use", [5, 5]), /Slime cooldown 1\./);
  act(r, "wait");
  const free = seatView(r, "B1");
  assert.equal(free.field.you.stun, 0);
  assert.ok(free.options.routes.length);
  assert.equal(free.options.targets.use_utility, undefined);
  assert.throws(() => act(r, "use_utility"), /Bubble cooldown 2\./);
  act(r, "swap");
  assert.throws(() => act(r, "use"), /Bubble cooldown 2\./);
  act(r, "wait");
  assert.equal(r.state.round, 3);
  act(r, "use", [5, 5]);
  assert.equal(r.state.seats[0].ammo, 4);
});

test("Solo Slime still holds a picketer for two patrol phases with no cooldown", () => {
  const s = launch({ weapon: "Slime", liveAI: false });
  s.visitors[0] = [1, 10];
  const hit = step(s, "use", s.visitors[0]);
  assert.equal(hit.patrol[0].stun, 2);
  assert.equal(hit.cooldowns.Slime, 0);
  assert.equal(hit.ammo, 5);
});

test("two-step ledge previews agree with actual damage and disabling across chassis", () => {
  for (const [bot, hp, cost] of [
    ["Dusty", 1, 1],
    ["Biscuit", 2, 1],
    ["Otto", 1, 1],
    ["Tread", 2, 1],
    ["Faxwell", 1, 0],
    ["Stampede", 1, 0],
    ["Reboot", 1, 0],
    ["Overhead", 1, 0],
  ]) {
    const r = room("Bubble", "hill", bot);
    r.state.seats[0].pos = [6, 7, 1];
    r.state.seats[0].hp = hp;
    const { routes } = seatView(r, "A1").options;
    const route = routes.find((x) => x.steps.join() === "north,north");
    assert.equal(route.stop, "fall");
    assert.equal(route.fallDamage, cost, bot);
    assert.equal(route.wouldDisable, hp === cost, bot);
    const result = seatRequest(r, "A1", true, "play", {
      revision: r.revision,
      action: "move_path",
      steps: route.steps,
      allowSprint: route.sprint,
    });
    assert.equal(result.moveResult.stop, "fall");
    const after = r.state.seats[0];
    assert.equal(hp - after.hp, route.fallDamage, bot);
    assert.equal(!after.hp, route.wouldDisable, bot);
  }
});

test("a rooted seat gets actionable guidance after exhausting free swaps", () => {
  const r = room("Bubble");
  r.state.seats[1].pos = [5, 5];
  act(r, "use", [5, 5]);
  act(r, "wait");
  for (let i = 0; i < 6; i++) act(r, "swap");
  assert.equal(seatView(r, "B1").options.targets.swap, undefined);
  assert.throws(
    () => act(r, "north"),
    (err) => {
      assert.doesNotMatch(err.message, /swap/);
      assert.match(err.message, /use_utility/);
      return true;
    },
  );
});

test("Hotfix mends a hurt living teammate in clear sight on its own floor and nobody else", () => {
  const board = makeArena({ mode: "hill", seed: 1, size: "large" });
  const bare = Object.fromEntries(LAYERS.map((k) => [k, []]));
  const start = (change) => {
    const s = createMatch(
      { ...board, ...bare },
      ["A1", "B1", "A2", "B2"].map((id) => ({
        id,
        team: id[0],
        name: id,
        bot: "Tread",
        weapon: "Glock",
        utility: "Hotfix",
      })),
    );
    const at = { A1: [10, 10], A2: [12, 10], B1: [10, 11], B2: [20, 20] };
    for (const a of s.seats) Object.assign(a, { pos: at[a.id], hp: 1 });
    change?.(s, s.seats[2]);
    return s;
  };
  const targets = (s) => matchOptions(s).targets.use_utility;
  assert.deepEqual(targets(start()), [[12, 10]]);
  for (const [why, change] of Object.entries({
    healthy: (s, a) => (a.hp = a.maxHP),
    disabled: (s, a) => Object.assign(a, { hp: 0, pos: null }),
    wrecked: (s, a) => (a.hp = 0),
    far: (s, a) => (a.pos = [13, 10]),
    upstairs: (s, a) => (a.pos = [11, 10, 1]),
    crate: (s) => Object.assign(s, { crates: [[11, 10]], crateHP: [3] }),
    wall: (s) => (s.board.walls = [[11, 10]]),
  }))
    assert.equal(targets(start(change)), undefined, why);

  let s = play(start(), "use_utility", [12, 10]);
  assert.equal(s.seats[2].hp, 4);
  assert.equal(s.seats[0].hp, 1);
  assert.equal(s.seats[0].actionsLeft, 0);
  assert.equal(s.lastEvent.message, "A1 · Hotfix restored 3 HP to A2.");
  // Never past the maximum, and the log says what it really gave.
  const topped = play(
    start((_, a) => (a.hp = 4)),
    "use_utility",
    [12, 10],
  );
  assert.equal(topped.seats[2].hp, 5);
  assert.match(topped.lastEvent.message, /restored 1 HP/);
  // Cooldown 3 skips two of its own turns.
  const ready = [];
  for (let turn = 0; turn < 3; turn++) {
    do s = play(s, "wait");
    while (s.activeSeat !== "A1");
    s.seats[2].hp = 1;
    ready.push(!!targets(s));
  }
  assert.deepEqual(ready, [false, false, true]);
});

test("a walk into fire that knocks you out says so, on objective routes too", () => {
  const r = room("Bubble");
  const me = r.state.seats[0];
  me.hp = 1;
  r.state.fires = cardinal.map((d) => ({
    at: offset(me.pos, d),
    remaining: 3,
    burned: 0,
  }));
  const marks = (compact) => {
    const { field, options } = seatView(r, "A1", { compact });
    const ways = field.objectives.flatMap((g) => (g.route ? [g.route] : []));
    assert.ok(options.routes.length && ways.length);
    for (const { stop } of ways) assert.equal(stop, "damage");
    return [...options.routes, ...ways].map((x) => !!x.wouldDisable);
  };
  for (const compact of [true, false]) {
    assert.ok(marks(compact).every(Boolean));
    // A shield takes the burn, so the same walk is safe.
    Object.assign(me, { shield: 2, shieldHP: 2 });
    assert.ok(!marks(compact).some(Boolean));
    Object.assign(me, { shield: 0, shieldHP: 0 });
  }
  const [{ steps }] = seatView(r, "A1").options.routes;
  act(r, steps[0]);
  assert.equal(r.state.seats[0].hp, 0);
});

test("a flight says what it landed on, as a walk does", () => {
  const board = makeArena({ mode: "ctf", seed: 1 });
  const s = createMatch(
    board,
    ["A1", "B1"].map((id) => ({
      id,
      team: id[0],
      name: id,
      bot: "Dusty",
      control: "Agent",
      weapon: "Glock",
      utility: "Jetpack",
    })),
  );
  const me = s.seats[0],
    chute = board.chutes.A;
  me.pos = cardinal.map((d) => offset(chute, d)).find((p) => open(s, p));
  me.flag = "B";
  Object.assign(s.flags.B, { at: null, carrier: "A1" });
  const { score, lastEvent } = play(s, "use_utility", chute);
  assert.equal(score.A, 1);
  assert.match(lastEvent.message, /Jetpack at .*\. Capture\.$/);
  // A plain landing adds nothing.
  me.flag = null;
  Object.assign(s.flags.B, { at: board.flags.B, carrier: null });
  assert.match(
    play(s, "use_utility", chute).lastEvent.message,
    /Jetpack at [\d,]+\.$/,
  );
});
