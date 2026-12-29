// Deterministic local pacing experiment. No network, model or real-time waits.
// Run: node multiplayer-playtest.mjs [seed] [--sizes|--duels] [--json]
import assert from "node:assert/strict";
import { makeArena, newMap } from "./arenas.js";
import { stats } from "./catalog.js";
import { housePlay } from "./house-player.js";
import { weaponFoes } from "./match-actions.js";
import { matchOptions } from "./match.js";
import { lobbyState, seatRequest, expireTurn } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";

function run(board, { flip, opener, rule, stalls, duel }) {
  const coop = board.mode === "escort";
  const r = lobbyState({
    board,
    hostSeat: null,
    opener,
    duel: !!duel,
    controls: duel ? { B1: "Agent" } : { A2: "Agent", B2: "Agent" },
  });
  // Two heavy chassis on one side. In co-op one of the pair is heavy.
  const heavy = coop ? (flip ? "A2" : "A1") : flip ? "B" : "A";
  const call = (id, name, args) =>
    seatRequest(r, id, duel ? id === "B1" : id.endsWith("2"), name, {
      revision: r.revision,
      ...args,
    });
  for (const a of r.state.seats) {
    const bot = duel
      ? duel[a.team === "A" ? 0 : 1]
      : (coop ? a.id : a.team) === heavy
        ? ["Stampede", "Faxwell"][a.id[1] - 1]
        : ["Dusty", "Biscuit"][a.id[1] - 1];
    call(a.id, "loadout", {
      bot,
      weapon: coop === (a.id[1] === "1") ? "Boomer" : "Glock",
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
      if (weaponFoes(s, a).length) counters.firstContact ??= s.round;
      const options = matchOptions(s, id);
      if (rule !== "sprint")
        options.routes = options.routes.filter((route) => !route.sprint);
      const cmd = housePlay(s, { options });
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
    ...(duel ? { bots: duel.join("/") } : { heavy }),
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
  const board = makeArena(
    newMap({ recipe: "packing", mode: "hill", size: "compact", seed }),
  );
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
      const board = makeArena(newMap({ mode, seed, size }));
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
