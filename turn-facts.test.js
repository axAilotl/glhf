import test from "node:test";
import assert from "node:assert/strict";
import { makeArena } from "./arenas.js";
import { privateLobby } from "./agent-games.js";
import { anyKit, readySeat } from "./any-kit.js";
import { distance, floorOf, has, offset } from "./board.js";
import { bots, utilities, weapons } from "./catalog.js";
import { gearFacts, noBreak, noTarget } from "./gear-facts.js";
import { noAction } from "./movement-budget.js";
import { kitStats } from "./match-kit.js";
import { courier } from "./match-movement.js";
import { seatRequest, seatView } from "./match-room.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { occupied, open } from "./match-world.js";
import { rosterFor } from "./roster.js";
import { random } from "./seed.js";
import { cardinal } from "./units.js";

const formats = [
  ["hill", 1],
  ["hill", 2],
  ["dom", 3],
  ["ctf", 2],
  ["escort", 2],
  ["flights", 2],
  ["drill", 4],
  ["overtime", 4],
];
const own = {
  Overhead: "jump",
  Faxwell: "grapple",
  Stampede: "trample",
  Reboot: "special",
};
// What the kit can do, written out apart from the engine's own list.
const kitActions = (a) => [
  "use",
  "use_utility",
  "break",
  ...(own[a.bot] ? [own[a.bot]] : []),
  ...(a.utility === "Forklift" ? ["throw"] : []),
];
const play = (s, action, extra) =>
  playMatch(s, { action, ...extra }, undefined, false, () => 1).at(-1);

// Real maps in every mode. Each turn the units are pulled together on open
// tiles and the active kit is worn down at random, then a legal play is made.
function* positions(turns = 26) {
  const next = random(29);
  const pick = (list) => list[Math.floor(next() * list.length)];
  for (const [mode, size] of formats)
    for (let game = 0; game < 4; game++) {
      const board = makeArena({ mode, seed: 1 + game });
      let s = createMatch(
        board,
        rosterFor(mode, size).map((id) => ({
          id,
          team: id[0],
          name: id,
          control: "Agent",
          bot: pick(bots),
          weapon: pick(weapons),
          utility: size === 1 && !game ? "Hotfix" : pick(utilities),
        })),
      );
      for (let i = 0; i < turns && s.phase === "playing"; i++) {
        const me = courier(s);
        if (i % 2 && !me.parcel && !me.flag && !me.carry)
          for (const u of [...s.seats, ...s.patrol]) {
            if (u === me || !u.hp || u.flag || u.parcel || u.carry) continue;
            const spots = [];
            for (let x = -4; x <= 4; x++)
              for (let y = -4; y <= 4; y++) {
                const p = [me.pos[0] + x, me.pos[1] + y];
                if (floorOf(me.pos)) p.push(1);
                if (Math.abs(x) + Math.abs(y) < 5 && open(s, p)) spots.push(p);
              }
            if (spots.length) u.pos = pick(spots);
          }
        if (me.utility === "Double") me.cooldowns = {};
        const wear = next();
        if (wear < 0.1) {
          // A pack on the way makes the weapon usable again.
          me.ammo = 0;
          const [x, y, ...z] = me.pos;
          s.ammoPacks = [[x + 1, y, ...z]].filter((p) => open(s, p));
        } else if (wear < 0.2) me.jetCharges = 0;
        else if (wear < 0.3) me.resetReady = false;
        else if (wear < 0.4) me.cooldowns[me.weapon] = 1;
        else if (wear < 0.5) me.cooldowns[me.utility] = 2;
        else if (wear < 0.6 && ["Overhead", "Stampede"].includes(me.bot))
          me.cooldowns[own[me.bot]] = 1;
        else if (wear < 0.7) me.actionsLeft = 0;
        else if (wear < 0.8) s = play(s, "swap");
        yield s;
        const { routes, targets } = matchOptions(s);
        const acts = Object.entries(targets).filter(
          ([name]) => !["wait", "accept", "swap"].includes(name),
        );
        const turn = s.turnIndex;
        if (acts.length && next() < 0.5) {
          const [name, tiles] = pick(acts);
          s = play(s, name, { target: pick(tiles) });
        } else if (routes.length) s = play(s, "move_path", pick(routes));
        if (s.phase === "playing" && s.turnIndex === turn) {
          yield s;
          s = play(s, "wait");
        }
      }
    }
}

test("every action of a kit is either a legal target or has a true reason, never both", (t) => {
  const seen = new Map();
  let checked = 0;
  for (const s of positions()) {
    const a = courier(s);
    const { targets, unavailable = {} } = matchOptions(s);
    const where = `${s.mode} R${s.round} ${a.id} ${a.bot} ${a.weapon} ${a.utility}`;
    const expected = kitActions(a);
    for (const action of expected)
      assert.equal(
        !!targets[action] + !!unavailable[action],
        1,
        `${where} ${action}`,
      );
    for (const [action, reason] of Object.entries(unavailable)) {
      assert.ok(expected.includes(action), `${where} ${action}`);
      checked++;
      seen.set(reason, (seen.get(reason) ?? 0) + 1);
      assert.throws(
        () => play(s, action, { target: a.pos }),
        (e) => e.message.includes(reason),
      );
      // Each reason is checked against the state, not against the engine.
      assert.equal(reason === noAction(a), !a.actionsLeft, where);
      if (reason === noAction(a)) continue;
      if (action === "break") {
        const harmless =
          a.gear !== a.weapon ||
          ["Mortar", "Treadfefer", "Grease Gun"].includes(a.gear);
        assert.equal(reason === noBreak(a.gear), harmless, where + reason);
        if (harmless) continue;
      }
      const gear = { use: a.gear, break: a.gear }[action] ?? a.utility;
      const key = Object.values(own).includes(action) ? action : gear;
      const left = /cooldown (\d+)$/.exec(reason)?.[1];
      assert.equal(Number(left ?? 0), a.cooldowns[key] ?? 0, where + reason);
      if (left || key === action) continue;
      const kit = kitStats[gear];
      assert.equal(reason === "No ammo", !!kit.ammo && !a.ammo, where);
      if (gear === "Jetpack")
        assert.equal(reason === "No charges", !a.jetCharges, where);
      if (reason.startsWith("Never")) {
        const { modes } = gearFacts[gear];
        assert.ok(modes ? !modes.includes(s.mode) : s.seats.length === 2);
      }
      if (reason === gearFacts.Glock.none)
        assert.ok(
          !s.seats.some(
            (u) => u.hp && u.team !== a.team && distance(u.pos, a.pos) === 1,
          ),
          where,
        );
      const beside = cardinal.map((d) => offset(a.pos, d));
      if (reason === noTarget.break)
        assert.ok(!s.crates.some((p) => has(beside, p)), where);
      if (reason === gearFacts.Forklift.none)
        assert.ok(
          !occupied(s).some(
            (u) =>
              ["worker", "picketer"].includes(u.kind) && has(beside, u.pos),
          ),
          where,
        );
      if (action === "throw" && !reason.startsWith("Never"))
        assert.equal(reason === noTarget.empty, !a.carry, where + reason);
    }
  }
  t.diagnostic(JSON.stringify({ checked, reasons: Object.fromEntries(seen) }));
  assert.ok(checked > 1000);
  for (const part of [
    ...["No ammo", "No charges", "Used this match", noAction({})],
    ...["No step walked", "decoy is still out", "in this mode", "in a duel"],
    ...["cooldown", "No foe", "No crate", "No unit beside", "No open"],
    ...["no break damage", "No worker or picketer", noTarget.empty],
  ])
    assert.ok(
      [...seen.keys()].some((reason) => reason.includes(part)),
      part,
    );
});

// The foes a weapon could aim at or hit, read from the public options after
// the route has really been walked.
function foesAfter(s, route) {
  const { id, team, weapon } = courier(s);
  let after = play(s, "move_path", route);
  if (after.phase !== "playing" || after.turnIndex !== s.turnIndex) return [];
  if (courier(after, id).gear !== weapon) after = play(after, "swap");
  const { targets, area } = matchOptions(after);
  if (!targets.use || weapon === "Mortar") return [];
  // An area reaches the ring of tiles around the one it is aimed at.
  if (kitStats[weapon].splash) {
    const near = (p, q) =>
      floorOf(p) === floorOf(q) &&
      Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) < 2;
    return occupied(after).filter(
      (u) =>
        u.hp &&
        u.team !== team &&
        u.kind !== "worker" &&
        targets.use.some((p) => near(p, u.pos)),
    );
  }
  const tiles = area ? (area.length ? area : Object.values(area).flat()) : null;
  const units = occupied(after).filter(
    (u) => u.team !== team && u.kind !== "worker",
  );
  if (!gearFacts[weapon].target.includes("rival")) {
    return units.filter((u) => has(tiles ?? targets.use, u.pos));
  }
  // A one-target weapon really lands on each of them.
  return units.filter((u) => {
    if (!has(targets.use, u.pos)) return false;
    const hit = play(after, "use", { target: u.pos });
    const left = [...hit.seats, ...hit.patrol, ...hit.doubles].find(
      (v) => v.id === u.id,
    );
    assert.ok(
      (left?.hp ?? 0) < u.hp ||
        (left.shieldHP ?? 0) < (u.shieldHP ?? 0) ||
        hit.turnIndex !== after.turnIndex,
    );
    return true;
  });
}

test("each route names exactly the foes the weapon could reach once it is walked", (t) => {
  let routes = 0,
    named = 0;
  const armed = new Set(),
    kinds = new Set();
  for (const s of positions(6)) {
    const before = structuredClone(s);
    for (const route of matchOptions(s).routes) {
      routes++;
      // Nothing after a slip is known, so such a route names nobody.
      if (route.slip || route.stomp?.slip) {
        assert.equal(route.foes, undefined);
        continue;
      }
      if (route.foes) {
        named++;
        assert.ok(route.actionsLeft > 0 && route.foes.length);
        armed.add(courier(s).weapon);
        for (const id of route.foes) kinds.add(id[0]);
      }
      assert.deepEqual(
        route.foes ?? [],
        foesAfter(s, route).map((u) => u.id),
        `${s.mode} ${courier(s).weapon} ${route.to}`,
      );
    }
    assert.deepEqual(s, before);
  }
  t.diagnostic(JSON.stringify({ routes, named, weapons: [...armed] }));
  assert.ok(named > 200, named);
  assert.deepEqual(
    [...armed].sort(),
    weapons.filter((w) => w !== "Mortar").sort(),
  );
  assert.ok(kinds.has("P") && kinds.has("B") && kinds.has("A"));
});

function room(args = {}) {
  const r = privateLobby({ ...anyKit, name: "Bell", mode: "hill", ...args });
  for (const seat of r.state.seats.slice(1)) readySeat(r, seat.id, true);
  return r;
}

test("every route names the objectives its end tile is part of, in both views", () => {
  for (const mode of ["hill", "dom", "ctf", "escort"]) {
    const r = room({ mode });
    const id = r.state.activeSeat;
    // Stand beside the first objective so some routes end in it.
    const [tile] = seatView(r, id).field.objectives[0].tiles;
    const spots = [];
    for (let x = -3; x <= 3; x++)
      for (let y = -3; y <= 3; y++) {
        const p = [tile[0] + x, tile[1] + y, ...tile.slice(2)];
        if (open(r.state, p)) spots.push(p);
      }
    courier(r.state).pos = spots[0];
    for (const compact of [false, true]) {
      const { field, options } = seatView(r, id, { compact });
      for (const route of options.routes) {
        const at = field.objectives.flatMap((g, i) =>
          has(g.tiles, route.to) ? [i] : [],
        );
        assert.deepEqual(route.in, at.length ? at : undefined, mode);
      }
      assert.ok(
        options.routes.some((x) => x.in),
        mode,
      );
    }
  }
});

test("without a gear change left, only the equipped weapon names foes", () => {
  const r = room({ weapon: "Glock" });
  const s = r.state;
  const me = courier(s);
  const rival = s.seats.find((a) => a.team !== me.team);
  rival.pos = [
    [2, 0],
    [0, 2],
    [-2, 0],
    [0, -2],
  ]
    .map(([x, y]) => [me.pos[0] + x, me.pos[1] + y])
    .find((p) => open(s, p));
  const named = () =>
    seatView(r, me.id).options.routes.filter((x) => x.foes).length;
  const all = named();
  assert.ok(all > 0);
  me.gear = me.utility;
  assert.equal(named(), all);
  r.swaps = 6;
  assert.equal(seatView(r, me.id).options.targets.swap, undefined);
  assert.equal(named(), 0);
  me.gear = me.weapon;
  assert.equal(named(), all);
});

test("a late or early play is told the revision and whose turn it is", () => {
  const r = room();
  const me = r.state.activeSeat;
  const other = r.state.seats.find((a) => a.id !== me).id;
  const send = (id, revision) => () =>
    seatRequest(r, id, true, "play", { revision, action: "wait" });
  r.deadline = Date.now() + 9000;
  const now = `The revision is now ${r.revision}.`;
  assert.throws(send(me, r.revision - 1), ({ message }) => {
    const left = /^State changed\. (.+) It is your turn, with (\d+) ms left\.$/;
    const [, told, ms] = left.exec(message);
    return told === now && ms > 8000 && ms <= 9000;
  });
  assert.throws(send(other, r.revision - 1), {
    message: `State changed. ${now} It is ${me}'s turn.`,
  });
  assert.throws(send(other, r.revision), {
    message: `Wait for your own turn. ${now} It is ${me}'s turn.`,
  });
  r.state = { ...r.state, phase: "ended", activeSeat: null };
  assert.throws(send(me, 0), {
    message: `State changed. ${now} The match is over.`,
  });
});

test("a respawn turn gives its own reason for having no action", () => {
  const r = room();
  const send = (action, more) =>
    seatRequest(r, r.state.activeSeat, true, "play", {
      revision: r.revision,
      action,
      ...more,
    });
  Object.assign(courier(r.state, "B1"), { hp: 0, pos: null });
  const { deltas } = send("wait");
  assert.equal(r.state.activeSeat, "B1");
  // The recording needs it to match what was played.
  assert.equal(deltas.at(-1).delta.seats[1].respawned, true);
  const reason = "No action on a respawn turn";
  const told = () => {
    const { options } = seatView(r, "B1");
    assert.equal(options.sprintReason, reason);
    assert.deepEqual(
      new Set(Object.values(options.unavailable)),
      new Set([reason]),
    );
    assert.throws(() => send("use", { target: [0, 0] }), {
      message: reason + ".",
    });
    return options.routes.find((x) => x.steps.length === 1 && !x.stop);
  };
  const { steps } = told();
  send("move_path", { steps });
  told();
  // Its next turn is an ordinary one again.
  do send("wait");
  while (r.state.activeSeat !== "B1");
  const { options, field } = seatView(r, "B1");
  assert.equal(field.you.actions, 1);
  assert.equal(options.sprintReason, null);
  assert.ok(!Object.values(options.unavailable).includes(reason));
  // Once it has acted, the ordinary reasons are back too.
  send("use_utility", { target: options.targets.use_utility[0] });
  assert.equal(r.state.activeSeat, "B1");
  const spent = seatView(r, "B1").options;
  assert.equal(spent.sprintReason, "Action spent");
  assert.equal(spent.unavailable.use, "No action left this turn");
});
