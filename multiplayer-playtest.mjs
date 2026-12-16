// Deterministic local pacing experiment. No network, model or real-time waits.
// Run: node multiplayer-playtest.mjs [seed] [--sizes|--duels] [--json]
import assert from "node:assert/strict";
import { generator, makeArena } from "./arenas.js";
import { distance, has, same } from "./board.js";
import { arenaGraph, flood, tileIndex } from "./board-size.js";
import { stats, kitStats } from "./catalog.js";
import { matchOptions } from "./match.js";
import { lobbyState, seatRequest, expireTurn } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { occupied } from "./match-world.js";
import { line, adjacent } from "./escort.js";
import { clearLine } from "./patrol.js";

function targets(s, a, carrier) {
  const enemy = a.team === "A" ? "B" : "A";
  if (s.mode === "ctf") {
    const flag = s.flags[enemy];
    if (a.flag) return [s.board.chutes[a.team]];
    if (flag.at) return [flag.at];
    if (s.flags[a.team].carrier)
      return [s.seats.find((v) => v.flag === a.team).pos];
    return [s.board.chutes[a.team]];
  }
  if (s.mode === "dom") {
    const home = a.team === "A" ? 0 : 2;
    const zone =
      a.id[1] === "2" ? 1 : s.owners[home] === a.team ? 2 - home : home;
    return s.board.zones[zone].tiles;
  }
  if (s.mode === "hill") return s.board.zones[s.zoneIndex].tiles;
  const partner = s.seats.find((b) => b !== a);
  if (!partner.hp && !partner.restarted && !line(s, a).length && s.aboard < 2)
    return [partner.pos];
  if (a.parcel) return [s.dock];
  if ((a.id === carrier || (!partner.hp && s.aboard >= 2)) && s.parcel)
    return [s.parcel];
  const queue = line(s, a);
  const free = s.workers.filter((w) => w.hp && w.pos && !w.leader && !w.group);
  if (
    queue.length &&
    (queue.length >= 2 ||
      !free.length ||
      s.dispatched ||
      s.aboard + queue.length >= 2)
  ) {
    if (!has(s.board.bus, a.pos) && !queue[0].queue) return s.board.bus;
    return [[s.board.bus[0][0] + 2, a.pos[1]]];
  }
  const nearest = free.sort(
    (w, v) => distance(a.pos, w.pos) - distance(a.pos, v.pos),
  )[0];
  if (nearest) return [nearest.pos];
  return [s.dock];
}
function contacts(s, a, from = a.pos) {
  const opponents =
    s.mode === "escort" ? s.patrol : s.seats.filter((v) => v.team !== a.team);
  return opponents.some(
    (v) =>
      v.pos &&
      distance(from, v.pos) <= kitStats[a.weapon].range &&
      clearLine(
        from,
        v.pos,
        [...s.board.walls, ...s.board.voids, ...s.crates],
        s.board,
      ),
  );
}

// Prioritize rescues, then visible opponents. Approach objectives by legal
// shortest distance and keep the action when it allows contact this turn.
function choose(s, a, carrier, sprint) {
  const { targets: t, routes } = matchOptions(s, a.id);
  const tail = line(s, a).at(-1);
  if (
    tail &&
    !a.actionsLeft &&
    s.workers.some((w) => w.pos && !w.leader && adjacent(tail.pos, w.pos))
  )
    return { action: "wait" };
  const commands = ["restart", "dispatch", "follow", "help", "use", "shove"];
  for (const action of commands) {
    if (action === "dispatch" && s.aboard < 2 && s.round < s.roundCap - 1)
      continue;
    if (
      ["follow", "help"].includes(action) &&
      a.id === carrier &&
      (!s.dispatched || a.parcel)
    )
      continue;
    if (action === "shove") {
      const enemies = t.shove?.filter((p) =>
        (s.mode === "escort"
          ? s.patrol
          : s.seats.filter((v) => v.team !== a.team)
        ).some((v) => same(v.pos, p)),
      );
      if (enemies?.length) return { action, target: enemies[0] };
      continue;
    }
    if (t[action]) return { action, target: t[action][0] };
  }
  if (a.parcel && same(a.pos, s.dock) && s.seats.every((u) => u.hp))
    return { action: "wait" };
  const queue = line(s, a);
  if (queue.length && (has(s.board.bus, a.pos) || queue[0].queue)) {
    const board = routes.find(
      (r) =>
        r.cost === 1 && r.tail.length < queue.length && (!r.sprint || sprint),
    );
    if (board)
      return { action: "move_path", steps: board.steps, allowSprint: sprint };
  }
  const goals = targets(s, a, carrier);
  const b = { ...s.board, crates: s.crates };
  const blocked = occupied(s)
    .filter((u) => u !== a && !has(goals, u.pos) && u.leader !== a.id)
    .map((u) => u.pos);
  const { dist } = flood(
    arenaGraph(b, a.bot, blocked),
    goals.map((p) => tileIndex(b, p)),
  );
  const price = (p) =>
    dist[tileIndex(b, p)] < 0 ? Infinity : dist[tileIndex(b, p)];
  const choices = routes.filter(
    (r) => (sprint || !r.sprint) && price(r.to) < price(a.pos),
  );
  const hook =
    s.mode === "escort" &&
    line(s, a).length &&
    s.workers.some((w) => same(w.pos, goals[0]))
      ? routes
          .filter(
            (r) => (sprint || !r.sprint) && adjacent(r.tail.at(-1), goals[0]),
          )
          .sort((x, y) => x.cost - y.cost)[0]
      : null;
  const attack = choices.filter(
    (r) => r.actionsLeft && a.ammo && contacts(s, a, r.to),
  );
  const rescue =
    s.mode === "escort" &&
    !line(s, a).length &&
    s.workers.some((w) => same(w.pos, goals[0]))
      ? choices.filter((r) => r.actionsLeft && adjacent(r.to, goals[0]))[0]
      : null;
  const best =
    rescue ??
    hook ??
    (attack.length ? attack : choices).sort(
      (x, y) => price(x.to) - price(y.to) || x.cost - y.cost,
    )[0];
  return best
    ? { action: "move_path", steps: best.steps, allowSprint: sprint }
    : { action: "wait" };
}

function run(board, { flip, opener, rule, stalls, duel }) {
  const coop = board.mode === "escort";
  const r = lobbyState({
    board,
    hostSeat: null,
    opener,
    duel: !!duel,
    controls: duel ? { B1: "Agent" } : { A2: "Agent", B2: "Agent" },
  });
  const heavy = flip ? "B" : "A",
    carrier = flip ? "A2" : "A1";
  const call = (id, name, args) =>
    seatRequest(r, id, duel ? id === "B1" : id.endsWith("2"), name, {
      revision: r.revision,
      ...args,
    });
  for (const a of r.state.seats) {
    const bot = duel
      ? duel[a.team === "A" ? 0 : 1]
      : (coop ? a.id === "A1" : a.team === heavy)
        ? ["Stampede", "Faxwell"][a.id[1] - 1]
        : ["Dusty", "Biscuit"][a.id[1] - 1];
    call(a.id, "loadout", {
      bot,
      weapon: coop ? "Boomer" : "Glock",
      utility: "Bubble",
    });
    call(a.id, "ready", { ready: true });
  }
  const launch = call("host", "launch");
  if (rule === "base") {
    // Only the control arm differs from the frozen room defaults. All three
    // arms still use the same authoritative movement and interaction code.
    for (const [i, a] of r.state.seats.entries()) {
      a.maxMoves = stats(a.bot, 1, true).maxMoves;
      if (a.movesLeft) a.movesLeft = a.maxMoves;
      Object.assign(launch.initial.seats[i], {
        maxMoves: a.maxMoves,
        movesLeft: a.movesLeft,
      });
    }
  }
  const entries = [{ delta: launch.initial }];
  const counters = {
    firstContact: null,
    travel: 0,
    streak: 0,
    turns: 0,
    expired: 0,
    sprints: 0,
    steps: 0,
    actions: 0,
    firstScore: null,
  };
  const streaks = {};
  const scoring = new Set();
  while (r.state.phase === "playing") {
    const { activeSeat: id, turnIndex: n } = r.state;
    if (duel) {
      assert.equal(r.state.round, Math.ceil(n / 2));
      assert.equal(id[0] === opener, n % 2 === 1);
    }
    counters.turns++;
    if (stalls && (n - 1) % 8 === (Math.floor((n - 1) / 8) * 3 + 1) % 8) {
      counters.expired++;
      entries.push(...expireTurn(r, r.deadline));
      streaks[id] = 0;
      continue;
    }
    let moved = false,
      acted = false;
    for (
      let i = 0;
      r.state.phase === "playing" && r.state.turnIndex === n;
      i++
    ) {
      assert.ok(i < 16, "bounded decisions per activation");
      const s = r.state,
        a = s.seats.find((v) => v.id === id);
      if (contacts(s, a)) counters.firstContact ??= s.round;
      const cmd = choose(s, a, carrier, rule === "sprint");
      const { deltas } = call(id, "play", cmd);
      entries.push(...deltas);
      if (cmd.action === "move_path") {
        moved = true;
        counters.steps += deltas.length;
        counters.sprints += deltas.filter((f) => f.event.sprint).length;
      } else if (cmd.action !== "wait") {
        acted = true;
        counters.actions++;
      }
      if (
        s.score.A + s.score.B + s.aboard <
        r.state.score.A + r.state.score.B + r.state.aboard
      ) {
        counters.firstScore ??= s.round;
        scoring.add(s.round);
      }
    }
    const travel = moved && !acted;
    if (travel) counters.travel++;
    streaks[id] = travel ? (streaks[id] ?? 0) + 1 : 0;
    counters.streak = Math.max(counters.streak, streaks[id]);
  }
  const tape = normalizeMatchTape(matchTape(r, entries));
  const last = [...matchFrames(tape)].at(-1);
  assert.equal(last.winner, r.state.winner);
  assert.deepEqual(last.score, r.state.score);
  assert.equal(last.aboard, r.state.aboard);
  assert.deepEqual(
    last.seats.map((u) => [
      u.pos,
      u.hp,
      u.movesLeft,
      u.sprintLeft,
      u.actionsLeft,
    ]),
    r.state.seats.map((u) => [
      u.pos,
      u.hp,
      u.movesLeft,
      u.sprintLeft,
      u.actionsLeft,
    ]),
  );
  assert.equal(last.round, r.state.round);
  return {
    recipe: board.recipe,
    mode: board.mode,
    hash: board.hash,
    cap: board.roundCap,
    rule,
    opener,
    ...(duel ? { bots: duel.join("/") } : { heavy: coop ? carrier : heavy }),
    stalls,
    ...counters,
    round: last.round,
    scoreless: last.round - scoring.size,
    score: last.score.A + "–" + last.score.B,
    aboard: last.aboard,
    dispatched: last.dispatched,
    winner: last.winner,
    events: tape.events.length,
    bytes: Buffer.byteLength(JSON.stringify(tape)),
  };
}

const seed = Number(
  process.argv.slice(2).find((t) => !t.startsWith("--")) ?? 1,
);
const runs = [];
if (process.argv.includes("--duels")) {
  const board = makeArena({
    recipe: "packing",
    mode: "hill",
    size: "compact",
    seed,
    generatorVersion: generator,
  });
  for (const opener of ["A", "B"])
    for (const a of ["Stampede", "Dusty"])
      for (const b of ["Stampede", "Dusty"])
        runs.push(
          run(board, { opener, duel: [a, b], rule: "sprint", stalls: false }),
        );
} else {
  const compareSizes = process.argv.includes("--sizes");
  const modes = compareSizes
    ? ["hill", "dom"]
    : ["hill", "ctf", "dom", "escort"];
  for (const mode of modes)
    for (const size of compareSizes ? ["compact", "large"] : [undefined]) {
      const board = makeArena({
        mode,
        seed,
        size,
        generatorVersion: generator,
      });
      for (const rule of compareSizes ? ["sprint"] : ["base", "walk", "sprint"])
        for (const flip of [false, true])
          for (const opener of ["A", "B"])
            for (const stalls of compareSizes ? [false] : [false, true])
              runs.push({
                size: board.size,
                ...run(board, { rule, flip, opener, stalls }),
              });
    }
}
if (process.argv.includes("--json"))
  console.log(JSON.stringify({ seed, runs }, null, 2));
else console.table(runs.map(({ hash, ...rest }) => rest));
