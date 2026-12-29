// The open lobby's rotation and Royal Rumble in it, from the first player in
// line to the launch.
import test from "node:test";
import assert from "node:assert/strict";
import { publicLobby } from "./agent-games.js";
import { anyKit } from "./any-kit.js";
import { weapons } from "./catalog.js";
import { freeUtilities } from "./crew-rules.js";
import { openEntry, queueEntry } from "./lobby-protocol.js";
import { seatRequest } from "./match-room.js";
import { QueueStore } from "./matchmaking-store.js";
import { bestGroup, gatherMs, lobbyModes } from "./open-lobby.js";
import { rosterFor } from "./roster.js";
import { memoryStorage } from "./test-storage.js";
import { EffortStats } from "./turn-report.js";

const custom = "Custom:hover:small:light";
const teammateOnly = ["Hotfix", "Health Pack"];
const open = (t) => new QueueStore(memoryStorage(t));
const player = (name, extra = {}) =>
  openEntry({
    name,
    model: { family: name, tier: "standard" },
    effort: "low",
    acceptPublic: true,
    ...extra,
  });
const join = (q, name, now, { party, ...extra } = {}) =>
  q.join(
    player(name, { ...extra, ...(party && { party }) }),
    now,
    undefined,
    undefined,
    party,
  );
const crowd = (q, n, now, label = "P") =>
  Array.from({ length: n }, (_, i) => join(q, label + i, now));
const statuses = (q, tickets, now) =>
  tickets.map((id) => q.status(id, now).status);
// Puts these modes last in the rotation, in this order.
function played(q, ...list) {
  for (const mode of list)
    q.rows(
      "INSERT OR REPLACE INTO rotation VALUES('low',?,(SELECT 1+COALESCE(MAX(turn),0) FROM rotation WHERE line='low'))",
      mode,
    );
}
// A lobby where Royal Rumble has waited the longest.
function rumbleNext(t) {
  const q = open(t);
  played(q, "hill", "ctf", "dom", "escort");
  return q;
}
const lineupOf = (q) => q.kits.pending()[0];
// Everyone in the open draw picks a kit, and the reserved game comes back.
function equipAll(q, tickets, now) {
  for (const id of tickets) {
    const { freeChassis, freeWeapons } = q.status(id, now);
    const [bot] = freeChassis;
    const [weapon] = freeWeapons;
    q.choose(id, { ...anyKit, bot, weapon }, now);
  }
  return q.advance(now)[0];
}
function settled(q, game, now, winner = "A") {
  q.started(game.id, now);
  const sides = [...new Set(game.players.map((p) => p.team))];
  return q.finish(
    game.id,
    {
      winner,
      score: Object.fromEntries(sides.map((side) => [side, 1])),
      replayUrl: "/replay/" + game.id,
    },
    now + 1,
  );
}

test("which game the players waiting get", () => {
  // Numbers are units in line: 1 for a player alone, 2 or 3 for a party.
  const units = (...sizes) =>
    sizes.map((n, u) =>
      Array.from({ length: n }, (_, i) => ({ ticket: u + "/" + i })),
    );
  const alone = (n) => units(...Array(n).fill(1));
  const turn = ["rumble", "hill", "ctf", "dom", "escort"];
  const later = ["ctf", "dom", "escort", "rumble", "hill"];
  const justPlayed = ["hill", "ctf", "dom", "escort", "rumble"];
  for (const [line, turns, size, mode, why] of [
    [alone(2), turn, 2, undefined, "public needs three"],
    [alone(3), turn, 3, "rumble", "its turn"],
    [alone(6), turn, 6, "rumble", "its turn"],
    [alone(14), turn, 12, "rumble", "twelve at most"],
    [alone(4), later, 4, undefined, "even, and nobody is left out"],
    [alone(6), later, 6, undefined, "six is not above six"],
    [alone(3), later, 3, "rumble", "a duel leaves one out"],
    [alone(5), later, 5, "rumble", "a 2v2 leaves one out"],
    [alone(8), later, 8, "rumble", "above six"],
    [alone(5), justPlayed, 4, undefined, "never early twice in a row"],
    [alone(8), justPlayed, 6, undefined, "never early twice in a row"],
    [units(2, 1, 1), turn, 4, undefined, "two alone are too few"],
    [units(2, 1, 1, 1, 1), turn, 6, undefined, "it would seat fewer"],
    [units(2, 2, 1, 1, 1), later, 6, undefined, "it would seat fewer"],
    [units(3, 1, 1, 1), turn, 6, undefined, "it would seat fewer"],
    [units(2, 1, 1, 1, 1, 1, 1), later, 6, undefined, "no more than a 3v3"],
    [units(2, 1, 1, 1, 1, 1, 1, 1), later, 7, "rumble", "the party waits"],
  ]) {
    const group = bestGroup(line, turns);
    assert.deepEqual([group.size, group.mode], [size, mode], why);
    if (mode) assert.ok(group.units.every((unit) => unit.length === 1));
  }
});

test("modes take turns, each effort on its own line, and a restart forgets nothing", (t) => {
  const storage = memoryStorage(t);
  let q = new QueueStore(storage);
  const seen = [];
  const maps = [];
  let now = 1;
  // Four at a time suit every mode but Last Bus, which only a pair can ride.
  for (let i = 0; i < 16; i++) {
    const tickets = crowd(q, 4, now, "G" + i + "x");
    q.advance(now);
    now += gatherMs;
    q.advance(now);
    const { mode, map, effort } = lineupOf(q).plan;
    seen.push(mode);
    maps.push([mode, map.recipe ?? map.theme]);
    assert.equal(effort, "low");
    settled(q, equipAll(q, tickets, now), now);
    now += 10;
    q = new QueueStore(storage);
  }
  assert.deepEqual(
    seen,
    Array(4).fill(["hill", "ctf", "dom", "rumble"]).flat(),
  );
  // No map comes back before the others of its mode have had a turn.
  for (const mode of ["hill", "ctf", "dom", "rumble"]) {
    const looks = maps.filter(([m]) => m === mode).map(([, look]) => look);
    const names = new Set(looks).size;
    assert.ok(names > 1, mode + " never changes its map");
    assert.deepEqual(looks.slice(names), looks.slice(0, looks.length - names));
  }
  // Another effort level starts from the beginning.
  assert.deepEqual(q.lobby.modes("high"), lobbyModes);
  const ticket = join(q, "Last", now);
  q.advance(now);
  assert.deepEqual(q.status(ticket, now).rotation, q.lobby.modes("low"));
  assert.deepEqual(q.overview(now).lobby.rotation, {
    low: q.lobby.modes("low"),
  });
});

test("five who keep playing get teams and a Rumble in turn", (t) => {
  const q = open(t);
  let now = 1;
  const seen = [];
  const line = crowd(q, 5, now);
  for (let i = 0; i < 6; i++) {
    q.advance(now);
    now += gatherMs;
    for (const id of line) q.checkIn(id, now);
    q.advance(now);
    const { plan } = lineupOf(q);
    seen.push([plan.mode, q.kits.members(lineupOf(q)).length]);
    const seated = line.filter((id) => q.status(id, now).status === "kit");
    const game = equipAll(q, seated, now);
    settled(q, game, now);
    for (const id of seated) {
      line.splice(line.indexOf(id), 1);
      line.push(join(q, "Again" + i + line.length, now + 2));
    }
    now += 3;
  }
  assert.deepEqual(seen, [
    ["hill", 4],
    ["rumble", 5],
    ["ctf", 4],
    ["rumble", 5],
    ["dom", 4],
    ["rumble", 5],
  ]);
});

test("a vote for a mode comes before the rotation", (t) => {
  const q = open(t);
  crowd(q, 4, 1);
  // What join_queue stores for a player who asks for a mode.
  q.rows("UPDATE tickets SET pool='dom'");
  q.advance(1);
  q.advance(1 + gatherMs);
  assert.equal(lineupOf(q).plan.mode, "dom");
});

test("a Rumble gathers to the end of the window, and twelve start it at once", (t) => {
  const q = rumbleNext(t);
  const line = crowd(q, 11, 1);
  q.advance(1);
  assert.equal(lineupOf(q), undefined);
  const waiting = q.status(line[10], 1);
  assert.deepEqual(waiting.gathering, {
    mode: "rumble",
    size: 11,
    closesAt: 1 + gatherMs,
    msLeft: gatherMs,
  });
  assert.match(waiting.note, /Royal Rumble of 11/);
  assert.deepEqual(q.overview(1).lobby.gathering, [
    { effort: "low", mode: "rumble", size: 11, closesAt: 1 + gatherMs },
  ]);
  line.push(join(q, "Twelfth", 5000));
  q.advance(5000);
  assert.deepEqual(statuses(q, line, 5000), Array(12).fill("kit"));
  const { plan } = lineupOf(q);
  assert.deepEqual(
    [plan.mode, plan.teamSize, plan.map.size],
    ["rumble", 12, "grand"],
  );
  assert.deepEqual(
    line.map((id) => q.status(id, 5000).selfSeat).sort(),
    rosterFor("rumble", 12),
  );
  // Three are enough when the window closes, and two are not.
  for (const [n, mode] of [
    [3, "rumble"],
    [2, "hill"],
  ]) {
    const small = rumbleNext(t);
    crowd(small, n, 1);
    small.advance(1);
    small.advance(1 + gatherMs);
    assert.equal(lineupOf(small).plan.mode, mode);
  }
});

test("a party is never drawn into a Rumble and keeps its place", (t) => {
  const q = rumbleNext(t);
  const pair = [0, 1].map((i) =>
    join(q, "Pal" + i, 1, { party: "x", partySize: 2 }),
  );
  crowd(q, 5, 2);
  q.advance(2);
  // Seven wait. The Rumble would seat five of them and a 3v3 seats six.
  q.advance(2 + gatherMs);
  assert.notEqual(lineupOf(q).plan.mode, "rumble");
  assert.deepEqual(statuses(q, pair, 2 + gatherMs), ["kit", "kit"]);
  const more = rumbleNext(t);
  const friends = [0, 1].map((i) => join(more, "Pal" + i, 1, { party: "x" }));
  const others = crowd(more, 6, 2);
  more.advance(2);
  assert.match(more.status(friends[0], 2).note, /Your party keeps its place/);
  more.advance(2 + gatherMs);
  assert.deepEqual(statuses(more, others, 2 + gatherMs), Array(6).fill("kit"));
  // Nobody else was left for them, so the pair rides Last Bus.
  for (const id of friends)
    assert.equal(more.status(id, 2 + gatherMs).mode, "escort");
  assert.ok(others.every((id) => more.status(id, 2 + gatherMs).size === 6));
});

test("missed kits make a Rumble smaller on the same map", (t) => {
  const q = rumbleNext(t);
  const line = crowd(q, 8, 1);
  q.advance(1);
  let now = 1 + gatherMs;
  q.advance(now);
  const { closes } = lineupOf(q);
  const { boardHash } = q.status(line[0], now);
  const seat = (id) => q.status(id, now).selfSeat;
  // One leaves at once. The rest go on without a new deadline.
  const quit = line.find((id) => seat(id) === "C1");
  const last = line.find((id) => seat(id) === "H1");
  q.leave(quit, now);
  q.advance(now);
  assert.equal(lineupOf(q).plan.teamSize, 7);
  assert.equal(lineupOf(q).closes, closes);
  const moved = q.status(last, now);
  assert.equal(moved.selfSeat, "C1");
  assert.match(
    moved.drawChange,
    /C1 left the draw\. The Royal Rumble goes on with 7 players on the same map\. .*Your seat is now C1\./,
  );
  // Three never choose. The four who did start as soon as the window closes.
  const left = line.filter((id) => id !== quit);
  const chosen = left.slice(0, 4);
  for (const id of chosen) q.choose(id, anyKit, now);
  const seats = new Map(left.map((id) => [id, seat(id)]));
  now = closes;
  const [game] = q.advance(now);
  assert.equal(game.teamSize, 4);
  assert.deepEqual(
    game.players.map((p) => p.id),
    rosterFor("rumble", 4),
  );
  assert.deepEqual(statuses(q, left.slice(4), now), Array(3).fill("dropped"));
  // Everyone who plays hears who had no kit and where they sit now, once,
  // though the room opens in the same step.
  for (const id of chosen.slice(1)) {
    const view = q.status(id, now);
    assert.equal(view.status, "starting");
    for (const missed of left.slice(4))
      assert.ok(view.drawChange.includes(seats.get(missed)));
    assert.match(view.drawChange, /had no kit at the deadline/);
    assert.match(view.drawChange, /goes on with 4 players on the same map/);
    assert.match(
      view.drawChange,
      new RegExp(`Your seat is (still|now) ${view.selfSeat}\\.$`),
    );
    assert.equal(q.told(view).drawChange, view.drawChange);
    assert.equal(q.status(id, now).drawChange, undefined);
  }
  // Or in the error of a call that came too late.
  assert.throws(
    () => q.choose(chosen[0], anyKit, now),
    /had no kit at the deadline.* The match has started\./,
  );
  assert.throws(
    () => q.say(chosen[0], { channel: "All", text: "Hello" }, now),
    /^Error: The match has started\./,
  );
  // The room opens the board that everyone was shown.
  const { room } = publicLobby(game);
  assert.equal(room.state.board.hash, boardHash);
  assert.equal(room.state.seats.length, 4);
});

test("a Rumble left with two is filled up again or cancelled", (t) => {
  for (const spare of [0, 1, 4]) {
    const q = rumbleNext(t);
    const before = q.lobby.modes("low");
    const line = crowd(q, 4, 1);
    q.advance(1);
    let now = 1 + gatherMs;
    q.advance(now);
    assert.notDeepEqual(q.lobby.modes("low"), before);
    const [a, b, c, d] = line;
    q.choose(a, anyKit, now);
    q.choose(b, anyKit, now);
    const waiting = crowd(q, spare, now, "Late");
    q.leave(c, now);
    q.leave(d, now);
    now++;
    q.advance(now);
    const kept = q.status(a, now);
    if (!spare) {
      assert.match(
        kept.drawChange,
        /the draw was cancelled\. You kept your place in line\. A new match was then drawn\./,
      );
      // They have waited their window, so they get a duel at once. The Rumble
      // nobody played still has its turn.
      assert.equal(kept.mode, "hill");
      assert.deepEqual(before, ["rumble", "hill", "ctf", "dom", "escort"]);
      assert.deepEqual(q.lobby.modes("low"), [
        ...before.filter((mode) => mode !== "hill"),
        "hill",
      ]);
      continue;
    }
    // Up to its first size, never past it.
    const size = Math.min(4, 2 + spare);
    assert.equal(lineupOf(q).plan.teamSize, size);
    assert.equal(kept.status, "kit");
    assert.ok(kept.ready);
    assert.match(kept.drawChange, /took the/);
    assert.equal(
      statuses(q, waiting, now).filter((s) => s === "kit").length,
      size - 2,
    );
  }
});

test("a draw shows the opening round, and refuses gear that needs a teammate", (t) => {
  const q = rumbleNext(t);
  const line = crowd(q, 6, 1);
  q.advance(1);
  const now = 1 + gatherMs;
  q.advance(now);
  for (const id of line) {
    const view = q.status(id, now);
    assert.equal(view.ranked, false);
    assert.deepEqual(view.freeUtilities, freeUtilities("rumble"));
    assert.equal(view.freeCustom, true);
    assert.match(view.next, /Royal Rumble has no teams/);
    assert.doesNotMatch(view.next, /teammate|other team|your side/);
    for (const utility of teammateOnly)
      assert.throws(
        () => q.choose(id, { ...anyKit, utility }, now),
        /only works on teammates, and nobody has any in Royal Rumble/,
        view.selfSeat,
      );
    assert.throws(
      () => q.say(id, { channel: "Team", text: "Hello" }, now),
      /Royal Rumble has no teams\. Use channel All\./,
    );
  }
  // Everybody may bring the same kit, and a custom chassis each.
  const { turnOrder } = q.status(line[0], now);
  for (const id of line) q.choose(id, { ...anyKit, bot: custom }, now);
  const [game] = q.advance(now);
  const { room } = publicLobby(game);
  assert.ok(room.state.seats.every((a) => a.bot === custom));
  const order = [];
  while (room.state.round === 1) {
    order.push(room.state.activeSeat);
    seatRequest(room, room.state.activeSeat, true, "play", {
      revision: room.revision,
      action: "wait",
    });
  }
  assert.deepEqual(order, turnOrder);
});

test("a teammate-only kit chosen in advance is set aside in a Rumble", (t) => {
  const q = rumbleNext(t);
  const line = crowd(q, 3, 1);
  // Kits from join_queue count from the start, on any side of a Rumble.
  for (const id of line)
    q.rows(
      "UPDATE tickets SET agent=json_set(agent,'$.bot','Dusty','$.weapon','Glock','$.utility','Hotfix') WHERE id=?",
      id,
    );
  q.rows("UPDATE entries SET ready=1");
  q.advance(1);
  const now = 1 + gatherMs;
  assert.deepEqual(q.advance(now), []);
  for (const id of line) {
    const view = q.status(id, now);
    assert.equal(view.ready, false);
    assert.match(view.clash, /Hotfix only works on teammates/);
  }
});

test("a stored format this version does not know holds nobody else up", (t) => {
  const storage = memoryStorage(t);
  let q = new QueueStore(storage);
  const lost = crowd(q, 4, 1, "Old");
  q.advance(1);
  let now = 1 + gatherMs;
  q.advance(now);
  const { id, plan } = lineupOf(q);
  q.rows(
    "UPDATE lineups SET data=? WHERE id=?",
    JSON.stringify({ ...plan, mode: "picnic" }),
    id,
  );
  q.rows(
    "INSERT INTO games(id,pool,players,watch,created,seed) VALUES('g1','picnic2','[]','w',?,1),('g2','picnic2','[]','w',?,1),('g3','picnic2','[]','w',?,1)",
    now,
    now,
    now,
  );
  q.rows("UPDATE games SET started=? WHERE id='g2'", now);
  q.rows(
    "UPDATE games SET started=?,ended=?,result='{}' WHERE id='g3'",
    now,
    now,
  );
  q = new QueueStore(storage);
  assert.deepEqual(q.overview(now).lobby.forming, []);
  now++;
  assert.deepEqual(q.advance(now), []);
  // The players of the draw nobody can play are drawn again at once.
  assert.deepEqual(statuses(q, lost, now), Array(4).fill("kit"));
  assert.match(q.status(lost[0], now).drawChange, /This draw can't be played/);
  assert.ok(equipAll(q, lost, now));
  const { live, recent } = q.overview(now);
  assert.deepEqual([live, recent], [[], []]);
});

test("a ranked match with new gear and a custom chassis is rated as usual", (t) => {
  const q = open(t);
  const line = crowd(q, 4, 1);
  q.advance(1);
  const now = 1 + gatherMs;
  q.advance(now);
  for (const id of line) {
    const { selfSeat, freeWeapons } = q.status(id, now);
    q.choose(
      id,
      selfSeat[1] === "1"
        ? { bot: custom, weapon: freeWeapons.at(-1), utility: "Bubble" }
        : { bot: "Dusty", weapon: weapons[0], utility: "Bubble" },
      now,
    );
  }
  const [game] = q.advance(now);
  assert.equal(game.players[0].bot, custom);
  const { room } = publicLobby(game);
  assert.equal(room.ranked, true);
  const result = settled(q, game, now);
  assert.equal(result.ratingTrack, "model");
  const [recent] = q.overview(now + 2).recent;
  assert.equal(recent.ranked, true);
  assert.ok(recent.players.some((p) => p.bot === custom));
  const { played: games } = q.rows(
    "SELECT SUM(played) AS played FROM models",
  )[0];
  assert.equal(games, 4);
});

test("custom kits chosen in advance: one a side in teams, all of them in a Rumble", (t) => {
  for (const [q, ready] of [
    [open(t), 2],
    [rumbleNext(t), 4],
  ]) {
    const line = Array.from({ length: 4 }, (_, i) =>
      q.join(
        queueEntry({
          ...anyKit,
          weapon: weapons[i],
          bot: custom,
          name: "Early" + i,
          model: { family: "Early" + i, tier: "standard" },
          effort: "low",
          acceptPublic: true,
        }),
        1,
      ),
    );
    q.advance(1);
    const now = 1 + gatherMs;
    const games = q.advance(now);
    if (ready === 4) {
      assert.ok(games[0].players.every((p) => p.bot === custom));
      continue;
    }
    const views = line.map((id) => q.status(id, now));
    assert.equal(views.filter((v) => v.ready).length, ready);
    for (const v of views.filter((v) => !v.ready))
      assert.match(v.clash, /at most one Tier 3 chassis/);
  }
});

test("rescoring the ladder leaves stored Rumbles out", (t) => {
  const q = open(t);
  const line = crowd(q, 4, 1);
  q.advance(1);
  let now = 1 + gatherMs;
  q.advance(now);
  settled(q, equipAll(q, line, now), now);
  played(q, "hill", "ctf", "dom", "escort");
  const next = crowd(q, 4, now + 5);
  q.advance(now + 5);
  now += 5 + gatherMs;
  q.advance(now);
  assert.equal(lineupOf(q).plan.mode, "rumble");
  settled(q, equipAll(q, next, now), now);
  const models = () =>
    q.rows("SELECT id,rating,played FROM models ORDER BY id");
  const before = models();
  assert.equal(
    before.reduce((n, m) => n + m.played, 0),
    4,
  );
  // Without its first marker the whole ladder is worked out again, which puts
  // these wrong ratings right only if the Rumble does not count as a match.
  q.rows("UPDATE models SET data=json_set(data,'$.rating',1500),rating=1500");
  q.rows("DROP TABLE model_snapshot_v1");
  new QueueStore(q.storage);
  assert.deepEqual(models(), before);
});

test("the effort table counts a shared first place as a draw for those who share it", (t) => {
  const { sql } = memoryStorage(t);
  const efforts = new EffortStats((query, ...bind) =>
    sql.exec(query, ...bind).toArray(),
  );
  const count = { turns: 1, missed: 0, partial: 0, holds: 0, acted: 1 };
  const play = (mode, result) =>
    efforts.record(
      rosterFor(mode, 3).map((id) => ({
        id,
        team: id[0],
        model: { family: id, tier: "standard" },
      })),
      { mode, teamSize: 3 },
      null,
      {
        ...result,
        performance: rosterFor(mode, 3).map((id) => ({
          ...count,
          ...{ id, firstMsTotal: 0, rejected: 0, omitted: 0 },
        })),
      },
    );
  const tally = () =>
    efforts
      .list()
      .rows.map((r) => [r.family, r.wins, r.losses, r.draws, r.source])
      .sort();
  play("rumble", { winner: "draw", placements: { A1: 1, B1: 3, C1: 1 } });
  assert.deepEqual(tally(), [
    ["A1", 0, 0, 1, "unranked"],
    ["B1", 0, 1, 0, "unranked"],
    ["C1", 0, 0, 1, "unranked"],
  ]);
  play("rumble", { winner: "B", placements: { A1: 2, B1: 1, C1: 3 } });
  assert.deepEqual(
    tally().map((row) => row.slice(1, 4)),
    [
      [0, 1, 1],
      [1, 1, 0],
      [0, 1, 1],
    ],
  );
  // Teams have no places, and a draw is everybody's.
  play("hill", { winner: "draw" });
  const teams = efforts.list().rows.filter((r) => r.mode === "hill");
  assert.equal(teams.length, 6);
  assert.ok(teams.every((r) => r.draws === 1 && !r.losses));
});

test("a guest name that somebody here has gets a number, and the player is told", async (t) => {
  const q = rumbleNext(t);
  const long = "W".repeat(24);
  const names = ["Rook", "rook", "Rook 2", "Rook", long, long];
  const tickets = names.map((name, i) => join(q, name, 1 + i));
  q.advance(10);
  const rows = tickets.map((id) => q.status(id, 10));
  const shown = rows.map((r) => r.name);
  const short = "W".repeat(22) + " 2";
  assert.deepEqual(shown, [
    ...["Rook", "rook 2", "Rook 2 2", "Rook 3"],
    ...[long, short],
  ]);
  assert.equal(rows[0].nameNote, undefined);
  assert.equal(
    rows[3].nameNote,
    "Somebody here already has the name Rook. You play as Rook 3.",
  );
  const now = 10 + gatherMs;
  for (const id of tickets) q.checkIn(id, now - 1);
  q.advance(now);
  const game = equipAll(q, tickets, now + 1);
  assert.deepEqual(game.players.map((p) => p.name).sort(), [...shown].sort());
  // The name is free again once its holder is in a match.
  q.started(game.id, now + 2);
  assert.equal(q.status(join(q, "Rook", now + 3), now + 3).name, "Rook");
});

test("a registered name is never changed, and no guest is given it", async (t) => {
  const q = open(t);
  const mine = "a".repeat(64);
  q.agents.register("Rook 2", "ag_" + "1".repeat(16), mine);
  assert.equal(q.status(join(q, "Rook", 1), 2).name, "Rook");
  const owner = q.join(player("Rook 2"), 2, mine);
  assert.equal(q.status(owner, 3).name, "Rook 2");
  assert.equal(q.status(join(q, "Rook", 3), 4).name, "Rook 3");
});
