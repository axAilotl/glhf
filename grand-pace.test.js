// Movement version 2: grand boards give every robot one more move a turn, and
// their Hill and Dom boards bring knocked-out robots back nearer the
// objectives. Boards made before keep the old rules.
import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { drawMap, publicMap } from "./open-lobby.js";
import { readySeat } from "./any-kit.js";
import { generator, makeArena, normalizeArena, recipes } from "./arenas.js";
import { distance, has, same } from "./board.js";
import { arenaGraph, flood, inside, tileIndex } from "./board-size.js";
import { bots } from "./catalog.js";
import { convertMode } from "./foundry/convert.js";
import { trips } from "./foundry/survey.js";
import { waitingView } from "./lobby-worker.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { courierStats, kitStats } from "./match-kit.js";
import { returnTiles } from "./match-return.js";
import { expireTurn, lobbyState, seatRequest, seatView } from "./match-room.js";
import { matchFrames, matchTape } from "./match-tape.js";
import { grandPace, longestPath } from "./movement-budget.js";
import { clearLine } from "./patrol.js";
import { publication } from "./publication.js";
import { priceArena } from "./route-budget.js";
import { foundryGeneration } from "./match-protocol.js";

const roll = (mode, seed, more) =>
  makeArena({
    mode,
    seed,
    size: "grand",
    generatorVersion: generator,
    ...more,
  });
const older = (mode, seed, more) =>
  roll(mode, seed, { generatorVersion: 4, ...more });
const ids = ["A1", "B1", "A2", "B2", "A3", "B3"];
const lineUp = (kits = {}) =>
  ids.map((id, i) => ({
    id,
    team: id[0],
    name: id,
    control: "Agent",
    bot: bots[i],
    weapon: "Chainsword",
    utility: "Bubble",
    ...kits[id],
  }));
const seat = (s, id) => s.seats.find((a) => a.id === id);
const pass = (s) => playMatch(s, { action: "wait" }).at(-1);
const until = (s, id) => {
  while (s.activeSeat !== id) s = pass(s);
  return s;
};
// B1 cuts a rival down with a real hit. Its next turn is the one it comes back
// on.
function knockOut(board, round = 1, block = () => [], id = "A1") {
  let s = createMatch(board, lineUp({ B1: { bot: "Dusty" } }));
  while (s.round < round) s = pass(s);
  s = structuredClone(until(s, "B1"));
  const { pads } = board;
  seat(s, "B2").pos = pads.A[1];
  seat(s, "A2").pos = pads.A[2];
  Object.assign(seat(s, id), { pos: pads.B[1], hp: 1 });
  s = playMatch(s, { action: "use" }).at(-1);
  assert.deepEqual(s.lastEvent.disabled, [id]);
  s = structuredClone(s);
  for (const [other, at] of block(s)) seat(s, other).pos = at;
  s = until(s, id);
  assert.equal(seat(s, id).hp, seat(s, id).maxHP);
  return s;
}
// Every recipe, so mirrored and turned boards, stairs, rubble and team ramps
// all have their say.
const everyRecipe = (mode, seeds) =>
  Object.keys(recipes)
    .filter((name) => recipes[name].modes.includes(mode))
    .flatMap((recipe) => seeds.map((seed) => roll(mode, seed, { recipe })));
const controlBoards = ["hill", "dom"].flatMap((mode) =>
  everyRecipe(mode, [2, 3, 4, 5]),
);

test("a new grand board gives every robot one more move, an older one does not", () => {
  for (const mode of ["hill", "dom", "ctf"])
    for (const [board, extra] of [
      [roll(mode, 9), grandPace],
      [older(mode, 9), 0],
      [roll(mode, 9, { size: "large" }), 0],
    ]) {
      assert.equal(board.movementVersion, extra ? 2 : 1);
      for (const bot of bots) {
        const s = until(createMatch(board, lineUp({ B2: { bot } })), "B2");
        const { maxMoves } = courierStats(bot);
        assert.equal(seat(s, "B2").maxMoves, maxMoves + extra, bot);
        assert.equal(seat(s, "B2").movesLeft, maxMoves + extra, bot);
      }
    }
});

test("the longest walk of a new grand board fits one path, and no longer one does", () => {
  const board = roll("ctf", 9);
  let s = createMatch(board, lineUp({ A1: { bot: "Dusty" } }));
  const { routes } = matchOptions(s);
  const longest = routes.reduce((a, r) => (r.cost > a.cost ? r : a));
  assert.equal(longest.cost, longestPath);
  const { to, steps, allowSprint } = routes.find(
    (r) => r.steps.length === longestPath,
  );
  assert.throws(
    () =>
      playMatch(s, {
        action: "move_path",
        steps: [...steps, "north"],
        allowSprint: true,
      }),
    { message: /1–9/ },
  );
  s = playMatch(s, { action: "move_path", steps, allowSprint }).at(-1);
  assert.deepEqual(seat(s, "A1").pos, to);
  const before = matchOptions(
    createMatch(older("ctf", 9), lineUp({ A1: { bot: "Dusty" } })),
  ).routes;
  assert.equal(Math.max(...before.map((r) => r.steps.length)), 8);
});

test("the round cap follows the new pace and stays with an older board", () => {
  for (const mode of ["hill", "dom", "ctf"]) {
    let shorter = 0;
    for (const seed of [2, 3, 4, 5]) {
      const slow = older(mode, seed);
      const saved = normalizeArena(JSON.parse(JSON.stringify(slow)));
      assert.equal(saved.roundCap, slow.roundCap);
      assert.equal(saved.hash, slow.hash);
      // The same tiles, priced for robots that walk one step further.
      const fast = priceArena({ ...slow, movementVersion: 2 });
      fast.price.legs.forEach((leg, i) =>
        assert.ok(leg <= slow.price.legs[i], [mode, seed, i].join(" ")),
      );
      assert.ok(fast.roundCap <= slow.roundCap);
      shorter += slow.roundCap - fast.roundCap;
    }
    assert.ok(shorter > 0, mode);
  }
});

test("nobody reaches a first objective before the other team has had a turn", () => {
  const first = { hill: "meeting 1", dom: "centre", ctf: "steal" };
  for (const board of [...controlBoards, ...everyRecipe("ctf", [2, 3])])
    for (const { name, team, from, to } of trips(board)) {
      if (name !== first[board.mode]) continue;
      for (const bot of bots) {
        const { dist } = flood(
          arenaGraph(board, bot, [], team),
          from.map((p) => tileIndex(board, p)),
        );
        const walk = Math.min(...to.map((p) => dist[tileIndex(board, p)]));
        assert.ok(walk > courierStats(bot, board).maxMoves + 2, bot);
      }
    }
});

// The objectives a set of return tiles belongs to.
const goalsOf = (board, set) => (board.mode === "hill" ? [set] : [0, 1, 2]);
// A Hill set comes into use in the last round of the meeting before its own,
// so that meeting still pays too.
const payingBy = (board, set) =>
  board.mode === "hill" && set ? [set - 1, set] : goalsOf(board, set);
const movedSets = (board) =>
  board.returns.A.keys().filter(
    (set) => !same(board.returns.A[set][0], board.pads.A[0]),
  );

test("both sides come back on even, legal tiles that the objective cannot see", () => {
  let forward = 0;
  for (const board of controlBoards) {
    const at = [board.recipe, board.mode, board.seed].join(" ");
    const range = Math.max(...Object.values(kitStats).map((k) => k.range));
    const solid = [...board.walls, ...board.voids];
    const sets = board.returns.A.length;
    assert.equal(sets, board.mode === "hill" ? 3 : 1);
    for (let set = 0; set < sets; set++) {
      const tiles = { A: board.returns.A[set], B: board.returns.B[set] };
      assert.equal(new Set([...tiles.A, ...tiles.B].map(String)).size, 6);
      if (same(tiles.A[0], board.pads.A[0])) {
        assert.deepEqual(tiles, board.pads);
        continue;
      }
      forward++;
      const goals = goalsOf(board, set);
      const steps = (bot, team, p) => {
        const graph = arenaGraph(board, bot, [], team);
        const zones =
          team === "B" && board.mode === "dom"
            ? [...board.zones].reverse()
            : board.zones;
        const from = (tiles) =>
          flood(
            graph,
            tiles.map((q) => tileIndex(board, q)),
            undefined,
            true,
          ).dist[tileIndex(board, p)];
        return {
          goals: goals.map((k) => from(zones[k].tiles)),
          home: from(board.pads[team]),
          away: from(board.pads[team === "A" ? "B" : "A"]),
        };
      };
      for (const n of [0, 1, 2]) {
        for (const bot of ["Dusty", "Biscuit", "Otto", "Overhead"]) {
          const a = steps(bot, "A", tiles.A[n]).goals,
            b = steps(bot, "B", tiles.B[n]).goals;
          a.forEach((d, i) => assert.ok(Math.abs(d - b[i]) < 2, at));
        }
        const near = ["A", "B"].map((team) => {
          const { goals, home, away } = steps("Dusty", team, tiles[team][n]);
          assert.ok(home < away, at + " own side");
          return Math.min(...goals);
        });
        assert.equal(near[0], near[1], at);
        const pad = board.pads.A.map((p) => steps("Dusty", "A", p).goals);
        assert.ok(near[0] < Math.min(...pad.flat()), at + " nearer than home");
      }
      for (const p of [...tiles.A, ...tiles.B]) {
        assert.ok(inside(board, p));
        assert.ok(!has([...solid, ...board.crates], p), at);
        assert.ok(!board.zones.some((z) => has(z.tiles, p)), at);
        for (const k of payingBy(board, set))
          for (const q of board.zones[k].tiles)
            assert.ok(
              distance(p, q) > range || !clearLine(p, q, solid, board),
              at + " in sight",
            );
      }
    }
  }
  assert.ok(forward > controlBoards.length, forward + " sets");
});

test("a knocked-out robot comes back on its own return tile without its action", () => {
  for (const board of controlBoards.slice(0, 8)) {
    const s = knockOut(board);
    const a = seat(s, "A1");
    assert.deepEqual(a.pos, board.returns.A[0][0]);
    assert.equal(s.lastEvent.respawn, "A1");
    assert.equal(a.movesLeft, a.maxMoves);
    assert.equal(a.actionsLeft, 0);
  }
});

test("a rival on the tile sends the robot to the next one, then beside them", () => {
  const board = controlBoards.find(
    (b) => b.mode === "dom" && !same(b.returns.A[0][0], b.pads.A[0]),
  );
  const [tiles] = board.returns.A;
  const one = knockOut(board, 1, () => [["B3", tiles[0]]]);
  assert.deepEqual(seat(one, "A1").pos, tiles[1]);
  const all = knockOut(board, 1, () => [
    ["B1", tiles[0]],
    ["B2", tiles[1]],
    ["B3", tiles[2]],
  ]);
  const { pos } = seat(all, "A1");
  assert.ok(!has(tiles, pos));
  assert.equal(Math.min(...tiles.map((p) => distance(p, pos))), 1);
  assert.ok(!all.seats.some((b) => b.id !== "A1" && b.pos && same(b.pos, pos)));
});

test("Hill brings robots back near the meeting they can still reach", () => {
  const board = controlBoards.find(
    (b) =>
      b.mode === "hill" &&
      b.returns.A.every((set) => !same(set[0], b.pads.A[0])),
  );
  board.schedule.forEach(({ start, end }, i) => {
    const last = i === board.schedule.length - 1;
    for (const round of [start, end - 1])
      assert.deepEqual(returnTiles({ board, round }, "A"), board.returns.A[i]);
    // A robot returning in the last round goes to the next meeting.
    assert.deepEqual(
      returnTiles({ board, round: end }, "A"),
      board.returns.A[last ? i : i + 1],
    );
  });
  const { end } = board.schedule[0];
  const s = knockOut(board, end);
  const set = board.returns.A[1];
  assert.deepEqual(seat(s, "A1").pos, set[0]);
});

test("no chassis reaches a paying objective in the turn it comes back", () => {
  let checked = 0;
  // The last one has a way onto its hill over a ledge.
  const ledge = roll("hill", 10, { recipe: "merger" });
  for (const board of [...controlBoards, ledge]) {
    const start = createMatch(board, lineUp());
    for (const set of movedSets(board))
      for (const team of ["A", "B"])
        for (const pos of board.returns[team][set])
          for (const bot of bots) {
            const s = until(start, team + "1");
            const { maxHP, maxMoves } = courierStats(bot, board);
            const back = {
              ...s,
              seats: s.seats.map((a) =>
                a.id === s.activeSeat
                  ? { ...a, bot, pos, hp: maxHP, maxHP, maxMoves }
                  : a,
              ),
            };
            Object.assign(seat(back, s.activeSeat), {
              movesLeft: maxMoves,
              actionsLeft: 0,
            });
            const paying = payingBy(board, set).flatMap(
              (k) => board.zones[k].tiles,
            );
            const hit = matchOptions(back).routes.find((r) =>
              has(paying, r.to),
            );
            assert.equal(
              hit,
              undefined,
              [board.recipe, board.mode, board.seed, set, bot].join(" "),
            );
            checked++;
          }
  }
  assert.ok(checked > 2000, checked + " returns");
});

test("a robot knocked out in a meeting's last round cannot return to it", () => {
  let same = 0;
  for (const board of controlBoards) {
    if (board.mode !== "hill") continue;
    for (const set of movedSets(board)) {
      if (!set) continue;
      const { end } = board.schedule[set - 1];
      const s = knockOut(board, end, undefined, "A3");
      if (s.round !== end) continue;
      same++;
      assert.deepEqual(seat(s, "A3").pos, board.returns.A[set][2]);
      assert.ok(
        !matchOptions(s).routes.some((r) =>
          has(board.zones[set - 1].tiles, r.to),
        ),
      );
    }
  }
  assert.ok(same > 10, same + " returns in the last round");
});

test("a rebalance leaves the return tiles of a saved board where they are", () => {
  // A copy of the game in which a gun shoots further and Dusty walks faster.
  const script = `
    import { registerHooks } from "node:module";
    registerHooks({
      load(url, context, next) {
        const loaded = next(url, context);
        if (!url.endsWith("/match-kit.js")) return loaded;
        let source = String(loaded.source);
        for (const [was, now] of [["damage: 2, range: 5", "damage: 2, range: 14"], ["Dusty: 6", "Dusty: 7"]]) {
          if (!source.includes(was)) throw Error("Nothing to change: " + was);
          source = source.replace(was, now);
        }
        return { ...loaded, source };
      },
    });
    const { normalizeArena } = await import("./arenas.js");
    const { kitStats, courierStats } = await import("./match-kit.js");
    const saved = JSON.parse(await new Response(process.stdin).text());
    console.log(JSON.stringify({
      changed: [kitStats.Glock.range, courierStats("Dusty").maxMoves],
      boards: saved.map(normalizeArena),
    }));`;
  const saved = controlBoards.filter((b) => b.seed < 4);
  const { changed, boards } = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: import.meta.dirname,
      input: JSON.stringify(saved),
      maxBuffer: 1 << 26,
    }),
  );
  assert.deepEqual(changed, [14, 7]);
  for (const [i, board] of boards.entries()) {
    assert.deepEqual(board.returns, saved[i].returns);
    assert.equal(board.hash, saved[i].hash);
  }
});

test("CTF, smaller and older boards still bring robots back home", () => {
  for (const board of [
    roll("ctf", 9),
    roll("hill", 9, { size: "large" }),
    older("hill", 9),
    older("dom", 9),
  ]) {
    assert.equal(board.returns, undefined);
    assert.deepEqual(seat(knockOut(board), "A1").pos, board.pads.A[0]);
  }
});

test("the version travels with a board and cannot be made up", () => {
  const board = roll("hill", 9);
  const copy = (more) =>
    normalizeArena({ ...JSON.parse(JSON.stringify(board)), ...more });
  assert.deepEqual(copy(), board);
  assert.deepEqual(copy({ returns: board.pads }), board);
  assert.throws(() => copy({ movementVersion: 3 }), /movement version/);
  // A saved board from before the field holds the old rules.
  const plain = copy({ movementVersion: undefined });
  assert.equal(plain.movementVersion, 1);
  assert.equal(plain.returns, undefined);
  const small = roll("hill", 9, { size: "large" });
  assert.deepEqual(normalizeArena({ ...small, movementVersion: 2 }), small);
  // A locked reroll and a change of mode stay with the pace of their map.
  const base = older("dom", 9);
  assert.equal(roll("dom", 10, { base, locks: [3] }).movementVersion, 1);
  assert.equal(convertMode(base, "hill").movementVersion, 1);
  const next = convertMode(board, "dom");
  assert.equal(next.movementVersion, 2);
  assert.equal(next.returns.A.length, 1);
});

test("a converted board is planned at the pace of its map, and stays the same", () => {
  for (const [from, to, hash] of [
    ["dom", "hill", "89d99087f25dca76"],
    ["ctf", "hill", "632f4a98796f3d0b"],
    ["hill", "ctf", "63f2098fa81067ea"],
    ["dom", "ctf", "6a56a3df172838e6"],
  ])
    assert.equal(convertMode(roll(from, 3), to).hash, hash, from + " " + to);
});

test("travel times per chassis count the extra move", () => {
  for (const mode of ["hill", "dom", "ctf"]) {
    const { byBot, price } = priceArena(roll(mode, 2));
    // Otto walks the same three in the arena as in the clock's own table.
    assert.deepEqual(byBot.Otto, price.byBot.Otto);
    assert.deepEqual(byBot.Biscuit, price.byBot.Biscuit);
  }
});

test("a grand Last Bus or hosted map can be built again from its own versions", () => {
  const { generatorVersion, movementVersion } = foundryGeneration.properties;
  for (const mode of ["escort", "drill", "flights", "overtime"])
    for (const make of [roll, older]) {
      const b = make(mode, 7);
      assert.ok(movementVersion.enum.includes(b.movementVersion));
      const again = {
        mode,
        size: "grand",
        seed: 7,
        generatorVersion: Math.max(
          b.generatorVersion,
          generatorVersion.enum[0],
        ),
        movementVersion: b.movementVersion,
      };
      assert.equal(makeArena(again).hash, b.hash, mode);
    }
});

test("an agent rebuilds a map in a room with the versions it shows", () => {
  const room = lobbyState({ hostSeat: null, teamSize: 2 });
  const { mapPreview } = seatRequest(room, "host", false, "edit_map", {
    revision: room.revision,
    generate: { mode: "escort", size: "grand", seed: 7, movementVersion: 2 },
  });
  assert.equal(mapPreview.hash, roll("escort", 7).hash);
});

test("other sizes get the same tiles from the new generator", () => {
  for (const mode of ["hill", "dom", "ctf"])
    for (const size of ["compact", "large"]) {
      const [now, before] = [roll, older].map((make) => {
        const { hash, generatorVersion, ...rest } = make(mode, 7, { size });
        return rest;
      });
      assert.deepEqual(now, before);
    }
});

test("co-op on a grand board gets the pace and its own rules for a knock-out", () => {
  for (const mode of ["escort", "drill", "flights", "overtime"]) {
    const [now, before] = [roll, older].map((make) => make(mode, 9));
    assert.deepEqual([now.movementVersion, before.movementVersion], [2, 1]);
    for (const b of [now, before]) {
      assert.equal(b.returns, undefined);
      assert.deepEqual(normalizeArena(JSON.parse(JSON.stringify(b))), b);
    }
  }
});

test("public 3v3 rooms get the new rules, and a draw made before them does not", () => {
  const plan = drawMap("hill", 3, () => 0.4);
  assert.equal(makeArena(publicMap(plan)).movementVersion, 2);
  const drawn = { ...plan, map: { ...plan.map, generatorVersion: 4 } };
  assert.equal(makeArena(publicMap(drawn)).movementVersion, 1);
});

test("agents read the pace and the return tiles, and the replay keeps both", () => {
  const board = roll("hill", 9);
  const room = lobbyState({ hostSeat: null, board, teamSize: 3, opener: "A" });
  for (const { id } of room.state.seats) readySeat(room, id, false);
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  for (const a of room.state.seats) a.control = "Agent";
  const id = room.state.activeSeat;
  const me = seat(room.state, id);
  const { field } = seatView(room, id, { compact: true });
  assert.equal(field.you.moves, courierStats(me.bot).maxMoves + grandPace);
  assert.deepEqual(field.returns, {
    A: board.returns.A[0],
    B: board.returns.B[0],
  });
  // Later in the match, once the next meeting is announced.
  const later = structuredClone(room);
  const [, { notice, start }] = board.schedule;
  while (later.state.round < notice) expireTurn(later, later.deadline);
  const { round, activeSeat } = later.state;
  const next = seatView(later, activeSeat, {
    compact: true,
  }).field.objectives.find((g) => g.kind === "next");
  assert.equal(
    next.movesBeforeStart,
    (start - round) * seat(later.state, activeSeat).maxMoves,
  );
  // The tiles agents are told change with the meeting, as the engine's do.
  const told = structuredClone(room);
  for (const [i, meeting] of board.schedule.entries())
    for (const at of [meeting.start, meeting.end]) {
      while (told.state.round < at) expireTurn(told, told.deadline);
      const set = Math.min(i + Number(at === meeting.end), 2);
      assert.deepEqual(
        seatView(told, told.state.activeSeat, { compact: true }).field.returns,
        { A: board.returns.A[set], B: board.returns.B[set] },
      );
    }
  // The kit step names the walk that holds on its map.
  for (const [map, extra] of [
    [board, grandPace],
    [older("hill", 9), 0],
  ]) {
    const { kits } = waitingView("https://example.test", { board: map });
    for (const [i, line] of kits.bot.split("\n").entries())
      assert.ok(
        line.includes(`walk ${courierStats(bots[i]).maxMoves + extra},`),
        line,
      );
  }

  const entries = [{ delta: initial }];
  while (room.deadline) entries.push(...expireTurn(room, room.deadline));
  const { data } = publication("replay", {
    title: "Quick march",
    data: matchTape(room, entries),
  });
  assert.deepEqual(data.initial.board, board);
  const frames = [...matchFrames(data)];
  assert.equal(frames.at(-1).round, room.state.round);
  assert.deepEqual(
    frames.at(-1).seats.map((a) => a.maxMoves),
    room.state.seats.map((a) => a.maxMoves),
  );
});

test("idle turns on a return tile are not idle turns at spawn", () => {
  const idle = (board) => {
    const room = lobbyState({
      hostSeat: null,
      board,
      teamSize: 3,
      opener: "A",
      controls: Object.fromEntries(ids.map((id) => [id, "Agent"])),
    });
    for (const id of ids) readySeat(room, id, true);
    seatRequest(room, "host", false, "launch", { revision: room.revision });
    Object.assign(seat(room.state, "B1"), { hp: 0, pos: null });
    const events = [];
    while (room.state.round < 5)
      events.push(...expireTurn(room, room.deadline).map((d) => d.event));
    return events.filter((e) => e.seat === "B1").map((e) => e.idleAtSpawn);
  };
  const board = controlBoards.find(
    (b) => b.mode === "hill" && !same(b.returns.B[0][0], b.pads.B[0]),
  );
  assert.deepEqual(idle(board), [undefined, undefined, undefined, undefined]);
  // Home is spawn, also for a robot that comes back there.
  assert.deepEqual(idle(older("hill", 9)), [undefined, 1, 2, 3]);
});
