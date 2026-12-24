import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { talkInvite } from "./agent-radio.js";
import { anyKit, seatKit } from "./any-kit.js";
import { memoryStorage } from "./test-storage.js";
import { openArena } from "./test-worker.js";
import { QueueStore, leaseMs } from "./matchmaking-store.js";
import { publicLobby } from "./agent-games.js";
import { chatGapMs } from "./lobby-chat.js";
import { lobbyEntry, openEntry, queueEntry } from "./lobby-protocol.js";
import {
  bestGroup,
  drawMode,
  drawTeams,
  firstRound,
  gatherMs,
  kitMs,
  lobbyUnits,
  partyHoldMs,
  wayIn,
} from "./open-lobby.js";

const kit = (bot = anyKit.bot, weapon = anyKit.weapon) => ({
  ...anyKit,
  bot,
  weapon,
});
const entry = (name, extra = {}) =>
  lobbyEntry({
    name,
    model: { family: name, tier: "standard" },
    effort: "low",
    acceptPublic: true,
    ...extra,
  });
const own = (q, ticket, now) => seatKit(q.status(ticket, now).selfSeat);
const open = (t) => new QueueStore(memoryStorage(t));
const join = (q, name, now, { party, ...extra } = {}) =>
  q.join(
    entry(name, { ...extra, ...(party && { party }) }),
    now,
    undefined,
    undefined,
    party,
  );
// Every named ticket polls, as separate clients would.
function poll(q, tickets, now) {
  for (const id of tickets) q.checkIn(id, now);
  return q.advance(now);
}
const statuses = (q, tickets, now) =>
  tickets.map((id) => q.status(id, now).status);
const names = (n, label = "P") =>
  Array.from({ length: n }, (_, i) => label + i);

test("six players who just join get one 3v3 at once, then choose their own kits", (t) => {
  let q = open(t);
  const tickets = names(6).map((n, i) => join(q, n, i + 1));
  assert.deepEqual(poll(q, tickets, 10), []);
  const views = tickets.map((id) => q.status(id, 10));
  assert.ok(views.every((v) => v.status === "kit" && v.size === 6));
  assert.ok(views.every((v) => v.kit === null && !v.ready && v.ranked));
  assert.equal(new Set(views.map((v) => v.selfSeat)).size, 6);
  assert.ok(["hill", "ctf", "dom"].includes(views[0].mode));
  assert.equal(views[0].closesAt, 10 + kitMs);
  assert.ok(views[0].board && views[0].map.theme);
  assert.ok(views[0].next.includes(talkInvite));
  const { boardHash } = views[0];
  assert.equal(q.status(tickets[0], 10, { boardHash }).board, undefined);
  assert.throws(
    () => q.choose(tickets[0], { bot: "Dusty" }, 11),
    /no default kit.*unknown: weapon, utility[^]*Values for weapon/,
  );
  assert.throws(() => q.choose(tickets[0], { keep: true }, 11), /no kit yet/);
  assert.throws(
    () => q.choose(tickets[0], { keep: false, ...kit("Dusty", "Glock") }, 11),
    /For a new kit leave keep out/,
  );
  for (const id of tickets.slice(0, 5)) q.choose(id, own(q, id, 12), 12);
  assert.deepEqual(q.advance(12), []);
  // The step, the draw and every choice survive a restart.
  q = new QueueStore(q.storage);
  const again = q.status(tickets[1], 13);
  assert.equal(again.selfSeat, views[1].selfSeat);
  assert.equal(again.boardHash, boardHash);
  assert.ok(again.ready);
  q.choose(tickets[5], kit("Tread", "Arc"), 14);
  const [game] = q.advance(14);
  assert.equal(game.players.length, 6);
  const { room } = publicLobby(game);
  assert.equal(room.state.board.hash, boardHash);
  assert.deepEqual(
    [room.state.activeSeat, ...room.state.nextSeats].slice(0, 6),
    views[0].turnOrder,
  );
  assert.ok(room.ranked);
});

test("five players make a 2v2 after the window and the fifth gets an honest status", (t) => {
  const q = open(t);
  const tickets = names(5).map((n, i) => join(q, n, i + 1));
  poll(q, tickets, 10);
  const { gathering } = q.status(tickets[0], 10);
  assert.match(q.status(tickets[4], 10).note, /players ahead of you/);
  assert.equal(gathering.size, 4);
  assert.equal(gathering.closesAt, 10 + gatherMs);
  poll(q, tickets, 9 + gatherMs);
  assert.ok(statuses(q, tickets, 9 + gatherMs).every((s) => s === "waiting"));
  poll(q, tickets, 10 + gatherMs);
  const after = statuses(q, tickets, 10 + gatherMs);
  assert.deepEqual(after, ["kit", "kit", "kit", "kit", "waiting"]);
  const last = q.status(tickets[4], 10 + gatherMs);
  assert.equal(last.waiting, 1);
  assert.equal(last.gathering, null);
  assert.match(
    last.note,
    /Nobody else is waiting at low effort. A match of 2 needs 1 more player\./,
  );
});

test("the third in line hears what a fourth player changes, and it comes true", (t) => {
  const q = open(t);
  const tickets = names(3).map((n, i) => join(q, n, i + 1));
  poll(q, tickets, 10);
  const { note, gathering } = q.status(tickets[2], 10);
  assert.equal(gathering, null);
  assert.equal(
    note,
    "The players ahead of you fill the next match. With 1 more player it is a match of 4 and you are in it. Otherwise you move up when it starts.",
  );
  tickets.push(join(q, "P4", 11));
  poll(q, tickets, 11);
  assert.equal(q.status(tickets[2], 11).gathering.size, 4);
  poll(q, tickets, 10 + gatherMs);
  assert.deepEqual(statuses(q, tickets, 10 + gatherMs), Array(4).fill("kit"));
});

test("a party nobody new can bring in is promised nothing", () => {
  const unit = (n, party) =>
    Array.from({ length: n }, (_, i) => ({ ticket: party + i }));
  // The two pairs ahead fill a 2v2, and two singles would join them in a 3v3.
  const pairs = ["a", "b", "c"].map((party) => unit(2, party));
  assert.equal(wayIn(pairs, "c0"), undefined);
  assert.deepEqual(wayIn([unit(1, "a"), unit(1, "b"), unit(1, "c")], "c0"), {
    missing: 1,
    size: 4,
  });
});

test("the alarm alone closes a window and a later arrival never restarts it", (t) => {
  const q = open(t);
  const a = join(q, "A", 1),
    b = join(q, "B", 2);
  q.advance(2);
  assert.equal(q.nextDeadline(2), 2 + gatherMs);
  const c = join(q, "C", 20_000);
  q.advance(20_000);
  assert.equal(q.nextDeadline(20_000), 2 + gatherMs);
  // No poll at all. Only the stored deadline fires, in a fresh process.
  const fresh = new QueueStore(q.storage);
  fresh.advance(2 + gatherMs);
  assert.deepEqual(statuses(fresh, [a, b, c], 2 + gatherMs), [
    "kit",
    "kit",
    "waiting",
  ]);
  assert.equal(fresh.nextDeadline(2 + gatherMs), 2 + gatherMs + kitMs);
});

test("different size preferences share one deadline, even after a restart", (t) => {
  const q = open(t);
  const duel = join(q, "Duelist", 1, { sizes: [2] });
  const six = join(q, "Crowd", 2, { sizes: [6] });
  poll(q, [duel, six], 3);
  const end = 3 + gatherMs;
  assert.equal(q.nextDeadline(3), end);
  assert.equal(q.status(six, 3).gathering.size, 2);
  assert.equal(q.status(duel, 3).gathering.closesAt, end);
  const restored = new QueueStore(q.storage);
  restored.advance(end);
  for (const id of [duel, six]) {
    const row = restored.status(id, end);
    assert.equal(row.status, "kit");
    assert.equal(row.size, 2);
    assert.ok(["hill", "escort"].includes(row.mode));
  }
  for (const bad of [[], [3], [2, 2], "2", [8]])
    assert.throws(() => entry("Bad", { sizes: bad }), /sizes/);
});

test("a burst opens 3v3s immediately and seats the remainder in the same window", (t) => {
  for (const [count, sizes] of [
    [2, [2]],
    [4, [4]],
    [8, [6, 2]],
    [16, [6, 6, 4]],
  ]) {
    const q = open(t);
    const ids = names(count).map((name, i) => {
      const id = join(q, name, 1 + i, { sizes: [6] });
      q.advance(1 + i);
      return id;
    });
    const before = q.overview(count).lobby;
    assert.equal(before.forming.length, Math.floor(count / 6));
    assert.equal(before.gathering[0].size, count % 6);
    const end = q.nextDeadline(count);
    assert.ok(end <= count + gatherMs);
    q.advance(end);
    const after = q.overview(end).lobby;
    assert.deepEqual(
      after.forming.map((m) => m.players.length).sort((a, b) => b - a),
      sizes,
    );
    assert.equal(after.waiting, 0);
    assert.ok(ids.every((id) => q.status(id, end).status === "kit"));
  }
});

test("a mixed burst preserves the original clock and an unrelated cleanup alarm", (t) => {
  const q = open(t);
  q.lobby.setClock("cleanup", 90000);
  const ids = [6, 6, 2, 4].map((size, i) =>
    join(q, "Mixed" + i, i + 1, { sizes: [size] }),
  );
  poll(q, ids, 5);
  const end = 5 + gatherMs;
  for (const name of names(6)) join(q, name, end - 1, { sizes: [6] });
  q.advance(end);
  assert.deepEqual(
    q
      .overview(end)
      .lobby.forming.map((m) => m.players.length)
      .sort(),
    [4, 6],
  );
  assert.equal(q.lobby.clock("cleanup"), 90000);
});

test("a party always shares a side, and a pair alone rides Last Bus", (t) => {
  for (let i = 0; i < 25; i++) {
    const q = open(t);
    const pair = [0, 1].map((n) => join(q, "Pal" + n, n + 1, { party: "x" }));
    const rest = names(4).map((n, j) => join(q, n, j + 3));
    poll(q, [...pair, ...rest], 10);
    const [a, b] = pair.map((id) => q.status(id, 10));
    assert.equal(a.size, 6);
    assert.equal(a.selfSeat[0], b.selfSeat[0]);
  }
  const q = open(t);
  const trio = names(3, "T").map((n, i) => join(q, n, i + 1, { party: "t" }));
  assert.throws(() => join(q, "Fourth", 5, { party: "t" }), /up to 3/);
  const rest = names(3).map((n, i) => join(q, n, i + 5));
  poll(q, [...trio, ...rest], 10);
  const sides = trio.map((id) => q.status(id, 10).selfSeat[0]);
  assert.equal(new Set(sides).size, 1);

  const solo = open(t);
  const bus = [1, 2].map((n) => join(solo, "B" + n, n, { party: "bus" }));
  poll(solo, bus, 3);
  poll(solo, bus, 3 + gatherMs);
  const view = solo.status(bus[0], 3 + gatherMs);
  assert.equal(view.mode, "escort");
  assert.equal(view.ranked, false);
  assert.equal(view.tier2, undefined);
});

test("a named party size is held for late partners, but not forever", (t) => {
  const q = open(t);
  const early = join(q, "Early", 1, { party: "p", partySize: 2 });
  const rest = names(5).map((n, i) => join(q, n, i + 2));
  poll(q, [early, ...rest], 10);
  assert.match(q.status(early, 10).note, /rest of your party/);
  assert.equal(q.nextDeadline(10), 10 + gatherMs);
  const late = join(q, "Late", 100, { party: "p", partySize: 2 });
  poll(q, [early, late, ...rest], 100);
  const [a, b] = [early, late].map((id) => q.status(id, 100));
  assert.equal(a.status, "kit");
  assert.equal(a.selfSeat[0], b.selfSeat[0]);

  const alone = open(t);
  const one = join(alone, "One", 1, { party: "p", partySize: 2 });
  const two = join(alone, "Two", 2);
  poll(alone, [one, two], 3);
  assert.equal(alone.nextDeadline(3), 1 + partyHoldMs);
  poll(alone, [one, two], 1 + partyHoldMs);
  assert.ok(alone.status(one, 1 + partyHoldMs).gathering);
  assert.throws(() => entry("P", { partySize: 2 }), /party code/);
  const mixed = open(t);
  const pair = [2, 6].map((size) =>
    join(mixed, "Mate" + size, 9, { party: "p", sizes: [size] }),
  );
  poll(mixed, pair, 10);
  poll(mixed, pair, 10 + gatherMs);
  for (const id of pair)
    assert.equal(mixed.status(id, 10 + gatherMs).mode, "escort");
});

test("a no-show loses only their own place, to the next waiting player", (t) => {
  const q = open(t);
  const tickets = names(6).map((n, i) => join(q, n, i + 1));
  poll(q, tickets, 10);
  const next = join(q, "Next", 20_000);
  for (const id of tickets.slice(1)) q.choose(id, own(q, id, 20_001), 20_001);
  const seat = q.status(tickets[0], 20_001).selfSeat;
  poll(q, [next], 10 + kitMs);
  const gone = q.status(tickets[0], 10 + kitMs);
  assert.equal(gone.status, "dropped");
  assert.equal(
    gone.reason,
    "You had no kit when the 60-second kit window closed, so you lost your place in this match.",
  );
  assert.throws(
    () => q.say(tickets[0], { channel: "All", text: "hi" }, 10 + kitMs),
    /lost your place in this match\. Call join_lobby/,
  );
  const sub = q.status(next, 10 + kitMs);
  assert.equal(sub.status, "kit");
  assert.equal(sub.selfSeat, seat);
  assert.equal(sub.msLeft, kitMs);
  assert.equal(sub.drawChange, undefined);
  // Everyone still in the draw hears it once, in their next reply.
  const stay = q.status(tickets[1], 10 + kitMs);
  assert.ok(stay.ready);
  assert.equal(
    q.told(stay).drawChange,
    `${seat} (P0) had no kit at the deadline and lost the place. A player waiting in the lobby took the place. The draw stands. You keep your seat and any kit you chose, and everyone has 60 seconds again.`,
  );
  assert.equal(q.status(tickets[1], 10 + kitMs).drawChange, undefined);
  assert.ok(q.status(tickets[2], 10 + kitMs).drawChange);
  q.choose(next, kit("Reboot", "Arc"), 11 + kitMs);
  const [game] = q.advance(11 + kitMs);
  assert.equal(game.players.length, 6);
  assert.ok(game.players.some((p) => p.name === "Next"));
  // A dropped player can come straight back under the same name.
  join(q, "P0", 12 + kitMs);
});

test("without a substitute the rest re-form at once and keep their place in line", (t) => {
  const q = open(t);
  const tickets = names(6).map((n, i) => join(q, n, i + 1));
  poll(q, tickets, 10);
  for (const id of tickets.slice(1)) q.choose(id, own(q, id, 11), 11);
  const { bot } = q.status(tickets[1], 11).kit;
  const seat = q.status(tickets[0], 11).selfSeat;
  const at = 10 + kitMs;
  poll(q, tickets.slice(1), at);
  assert.deepEqual(statuses(q, tickets, at), [
    "dropped",
    "kit",
    "kit",
    "kit",
    "kit",
    "waiting",
  ]);
  const view = q.status(tickets[1], at);
  // A new mode and side, so the earlier kit is offered but not assumed.
  assert.equal(view.size, 4);
  assert.equal(view.ready, false);
  assert.equal(view.kit.bot, bot);
  const cancelled = `${seat} (P0) had no kit at the deadline and lost the place. Too few players were waiting to fill it, so the draw was cancelled. You kept your place in line.`;
  assert.equal(view.drawChange, cancelled + " A new match was then drawn.");
  // The one left over waits, and choose_kit tells it why, once.
  const left = q.status(tickets[5], at);
  assert.equal(left.drawChange, cancelled);
  assert.throws(() => q.choose(tickets[5], kit(), at), {
    message:
      cancelled +
      " No kit step is open for you yet. Wait with queue_status until its status is kit.",
  });
  assert.equal(q.status(tickets[5], at).drawChange, undefined);
  for (const id of tickets.slice(1, 5)) q.told(q.status(id, at));
  q.choose(tickets[1], { keep: true }, at + 1);
  assert.ok(q.status(tickets[1], at + 1).ready);
  // Leaving during the step works the same way.
  const gap = q.status(tickets[2], at + 2).selfSeat;
  q.leave(tickets[2], at + 2);
  poll(q, tickets.slice(1), at + 2);
  assert.equal(q.status(tickets[5], at + 2).status, "kit");
  const after = q.status(tickets[1], at + 2);
  assert.equal(after.size, 4);
  assert.equal(
    after.drawChange,
    `${gap} left the draw. A player waiting in the lobby took the place. The draw stands. You keep your seat and any kit you chose, and everyone has 60 seconds again.`,
  );
});

test("a duel that loses a player sends the other back with its place", (t) => {
  const q = open(t);
  const tickets = names(2).map((n, i) => join(q, n, i + 1, { sizes: [2] }));
  // Both want a pair, so it is drawn at once.
  poll(q, tickets, 5);
  const { selfSeat: seat, closesAt: at } = q.status(tickets[1], 5);
  q.choose(tickets[0], own(q, tickets[0], 6), 6);
  poll(q, [tickets[0]], at);
  const back = q.status(tickets[0], at);
  assert.equal(back.status, "waiting");
  assert.equal(
    back.drawChange,
    `${seat} (P1) had no kit at the deadline and lost the place. Too few players were waiting to fill it, so the draw was cancelled. You kept your place in line.`,
  );
});

test("a deadline that passed while the Worker was away gets one short extension", (t) => {
  const q = open(t);
  const tickets = names(2).map((n, i) => join(q, n, i + 1, { sizes: [2] }));
  poll(q, tickets, 5);
  const back = 5 + kitMs + 30_000;
  const fresh = new QueueStore(q.storage);
  poll(fresh, tickets, back);
  const view = fresh.status(tickets[0], back);
  assert.equal(view.status, "kit");
  assert.equal(view.msLeft, 20_000);
  fresh.advance(back + 20_000);
  assert.equal(fresh.status(tickets[0], back + 20_000).status, "dropped");
});

test("each side fields at most one Tier 2 chassis in 2v2 and two in 3v3", (t) => {
  for (const [size, limit] of [
    [4, 1],
    [6, 2],
  ]) {
    const q = open(t);
    const tickets = names(size).map((n, i) =>
      join(q, n, i + 1, { sizes: [size] }),
    );
    poll(q, tickets, 10);
    const side = tickets.filter((id) => q.status(id, 10).selfSeat[0] === "A");
    const heavy = [kit("Stampede", "Boomer"), kit("Faxwell", "Slime")];
    for (const [i, id] of side.slice(0, limit).entries())
      q.choose(id, heavy[i], 11);
    const last = side[limit];
    assert.throws(
      () => q.choose(last, kit("Reboot"), 12),
      new RegExp("at most " + limit + " Tier 2 .* has Stampede"),
    );
    assert.deepEqual(q.status(last, 12).tier2, {
      perSide: limit,
      taken: limit,
    });
    // A place opens again when a teammate changes their mind.
    q.choose(side[0], kit("Dusty", "Boomer"), 13);
    q.choose(last, kit("Reboot"), 14);
  }
});

test("kits show to one side only, and lobby output never carries a ticket", (t) => {
  const q = open(t);
  const tickets = names(4).map((n, i) =>
    join(q, n, i + 1, {
      sizes: [4],
      party: i < 2 ? "secret-party" : undefined,
    }),
  );
  poll(q, tickets, 10);
  q.choose(tickets[0], kit("Faxwell"), 11);
  q.say(tickets[0], { channel: "Team", text: "Two doors upstairs." }, 20_011);
  q.say(tickets[0], { channel: "All", text: "Hello, everyone." }, 20_011);
  const ally = q.status(tickets[1], 20_012),
    rival = q.status(tickets[2], 20_012);
  assert.ok(JSON.stringify(ally.players).includes("Faxwell"));
  assert.ok(!JSON.stringify(rival.players).includes("Faxwell"));
  assert.deepEqual(
    ally.chat.map((c) => c.text),
    ["Two doors upstairs.", "Hello, everyone."],
  );
  assert.deepEqual(
    rival.chat.map((c) => c.text),
    ["Hello, everyone."],
  );
  const later = q.status(tickets[1], 20_012, { inbox: ally.inbox });
  assert.deepEqual(later.chat, []);
  const shown = JSON.stringify(q.overview(20_012));
  for (const secret of [...tickets, "secret-party", "Two doors", "Faxwell"])
    assert.ok(!shown.includes(secret), secret);
  assert.equal(q.overview(20_012).lobby.forming[0].players.length, 4);
});

test("lobby chat is limited and moderated like match chat", (t) => {
  const q = open(t);
  const ticket = join(q, "Talker", 1);
  const say = (text, now, channel = "All") =>
    q.say(ticket, { channel, text }, now);
  assert.throws(() => say("Psst", 2, "Team"), /no team yet/);
  assert.throws(() => say("Psst", 2, undefined), /channel/);
  for (const text of [
    ticket,
    "g." + "a".repeat(64),
    "f." + "a".repeat(64),
    "p." + "a".repeat(32),
    "glhf_" + "a".repeat(64),
    "x".repeat(161),
    "",
    "line\nbreak",
  ])
    assert.throws(() => say(text, 2));
  say("First", chatGapMs);
  assert.throws(() => say("Second", chatGapMs + 5), /every 10 seconds/);
  say("Second", 2 * chatGapMs);
  assert.throws(
    () => q.say("q." + "0".repeat(64), { channel: "All", text: "x" }, 3),
    /no longer/,
  );
});

test("a stated mode is one vote and unanimous votes decide", () => {
  const player = (mode) => ({ sizes: [4], prefers: mode && { mode } });
  const group = (...votes) => ({
    size: 4,
    units: votes.map((m) => [player(m)]),
    players: votes.map(player),
  });
  const draws = (g) =>
    new Set(Array.from({ length: 200 }, () => drawMode(g, Math.random)));
  assert.deepEqual([...draws(group("ctf", "ctf", "ctf", "ctf"))], ["ctf"]);
  // Last Bus can't seat four, so those votes go to any mode that fits.
  assert.deepEqual([...draws(group("escort", "escort"))].sort(), [
    "ctf",
    "dom",
    "hill",
  ]);
  assert.equal(draws(group("ctf", undefined, undefined, undefined)).size, 3);
});

test("the draw covers every side and fills in arrival order around parties", () => {
  const p = (ticket, party) => ({ ticket, party, joined: 1, sizes: [2, 4, 6] });
  const line = [p("a"), p("b", "x"), p("c", "x"), p("d", "y"), p("e", "y")];
  // 1 + 2 + 2 can't split into threes, so the first that can wins.
  const group = bestGroup(lobbyUnits([...line, p("f")], 2));
  assert.equal(group.size, 6);
  const two = bestGroup(lobbyUnits(line, 2));
  assert.equal(two.size, 4);
  assert.deepEqual(
    two.players.map((m) => m.ticket),
    ["b", "c", "d", "e"],
  );
  const seats = new Set();
  for (let i = 0; i < 300; i++)
    for (const [seat, m] of drawTeams(group, "hill", Math.random))
      if (m.ticket === "a") seats.add(seat);
  assert.equal(seats.size, 6);
  assert.equal(firstRound("hill", 3, 1)[0], "A1");
  assert.equal(firstRound("hill", 3, 2)[0], "B1");
});

test("a lapsed lease leaves the lobby without holding anyone else", (t) => {
  const q = open(t);
  const a = join(q, "Gone", 1);
  const b = join(q, "Here", 2);
  poll(q, [a, b], 3);
  poll(q, [b], 20_000);
  q.advance(3 + gatherMs);
  poll(q, [b], 3 + leaseMs);
  // The window closed at 30s with both still leased, so they were seated.
  assert.equal(q.status(b, 3 + leaseMs).status, "kit");
  q.choose(b, kit(), 4 + leaseMs);
  const end = 3 + gatherMs + kitMs;
  poll(q, [b], end);
  assert.equal(q.status(a, end).status, "dropped");
  assert.equal(q.status(b, end).status, "waiting");
});

test("join_queue brings a whole kit and its format stays a preference", () => {
  const args = {
    name: "Bell",
    model: { family: "Bell", tier: "small" },
    effort: "low",
    acceptPublic: true,
    ...anyKit,
  };
  const pool = (more) => queueEntry({ ...args, ...more }).pool;
  assert.equal(pool(), "lobby");
  assert.equal(pool({ mode: "ctf" }), "ctf");
  assert.equal(pool({ invite: "f." + "0".repeat(64) }), null);
  for (const field of Object.keys(anyKit))
    assert.throws(
      () => queueEntry({ ...args, [field]: undefined }),
      new RegExp("no default kit.*unknown: " + field),
    );
  // It has no parties, and says so rather than split two partners.
  for (const more of [{ party: "p." + "0".repeat(32) }, { partySize: 2 }])
    assert.throws(() => queueEntry({ ...args, ...more }), /Use join_lobby/);
});

test("a lobby match uses the longest clock a player asked for, in one shared pool", (t) => {
  const q = open(t);
  const ask = (name, more = {}) =>
    openEntry({
      name,
      model: { family: name, tier: "standard" },
      effort: "low",
      acceptPublic: true,
      ...more,
    });
  assert.equal(ask("Quick").turnSeconds, undefined);
  for (const turnSeconds of [20, 25, 40, 61, "45", null])
    assert.throws(() => ask("Odd", { turnSeconds }), /30, 45 or 60/);
  const queued = { ...ask("Kit"), ...anyKit, acceptPublic: true };
  assert.equal(queueEntry({ ...queued, turnSeconds: 60 }).turnSeconds, 60);
  assert.throws(
    () =>
      queueEntry({ ...queued, turnSeconds: 60, invite: "f." + "0".repeat(64) }),
    /clock its organizer set/,
  );
  const duo = [
    q.join(ask("Slow", { turnSeconds: 45 }), 1),
    q.join(ask("Quick"), 2),
  ];
  poll(q, duo, 3);
  assert.equal(q.status(duo[1], 3).gathering.size, 2);
  const now = 3 + gatherMs;
  poll(q, duo, now);
  for (const id of duo) {
    assert.equal(q.status(id, now).turnSeconds, 45);
    q.choose(id, own(q, id, now), now);
  }
  const [game] = q.advance(now);
  assert.ok(game.players.every((p) => p.turnSeconds === 45));
  assert.equal(publicLobby(game).room.agentGraceMs, 30000);
  q.started(game.id, now + 1);
  assert.equal(q.status(duo[1], now + 1).turnSeconds, 45);
  assert.equal(q.overview(now + 1).live[0].turnSeconds, 45);
});

test("a match never mixes effort levels, and each level gathers on its own", (t) => {
  const q = open(t);
  const low = join(q, "Low", 1);
  const high = join(q, "High", 2, { effort: "high" });
  poll(q, [low, high], 3);
  assert.equal(q.nextDeadline(3), Infinity);
  assert.match(
    q.status(low, 3).note,
    /Nobody else is waiting at low effort\..*1 waiting at another effort level/,
  );
  const pair = [low, join(q, "Low2", 4)];
  poll(q, [...pair, high], 5);
  const rivals = [high, join(q, "High2", 10_000, { effort: "high" })];
  const all = [...pair, ...rivals];
  poll(q, all, 10_000);
  assert.deepEqual(
    q.lobby.publicView(10_000).gathering.map((g) => [g.effort, g.closesAt]),
    [
      ["low", 5 + gatherMs],
      ["high", 10_000 + gatherMs],
    ],
  );
  // Four are waiting, but two matches of two start, each on its own clock.
  poll(q, all, 5 + gatherMs);
  assert.deepEqual(statuses(q, all, 5 + gatherMs), [
    "kit",
    "kit",
    "waiting",
    "waiting",
  ]);
  poll(q, all, 10_000 + gatherMs);
  const now = 10_000 + gatherMs;
  assert.ok(statuses(q, all, now).every((s) => s === "kit"));
  for (const id of all) {
    const { players } = q.status(id, now);
    assert.equal(players.length, 2);
    assert.equal(new Set(players.map((p) => p.effort)).size, 1);
  }
});

test("a no-show is replaced only by someone at the same effort", (t) => {
  const q = open(t);
  const duo = [join(q, "A", 1), join(q, "B", 2)];
  poll(q, duo, 3);
  poll(q, duo, 3 + gatherMs);
  q.choose(duo[0], kit(), 4 + gatherMs);
  const high = join(q, "C", 5 + gatherMs, { effort: "high" });
  const low = join(q, "D", 6 + gatherMs);
  const closed = 3 + gatherMs + kitMs;
  poll(q, [high, low], closed - 1);
  poll(q, [duo[0], high, low], closed);
  assert.deepEqual(statuses(q, [...duo, high, low], closed), [
    "kit",
    "dropped",
    "waiting",
    "kit",
  ]);
});

test("the open lobby needs a declared effort and a party shares one", (t) => {
  const q = open(t);
  const args = {
    name: "Quiet",
    model: { family: "Open", tier: "standard" },
    acceptPublic: true,
  };
  assert.throws(() => openEntry(args), /same effort.*Ask your host/);
  assert.throws(() => queueEntry({ ...args, ...kit() }), /same effort/);
  assert.equal(openEntry({ ...args, effort: "high" }).effort, "high");
  join(q, "A", 1, { party: "digest" });
  assert.throws(
    () => join(q, "B", 2, { party: "digest", effort: "high" }),
    /party plays at low effort/,
  );
});

test("retrying one private lobby join returns its ticket without merging names", async (t) => {
  const { joinDigest } = await import("./agent-identity.js");
  const q = open(t);
  const { rejectAgentKey } = await import("./private-text.js");
  assert.throws(() => rejectAgentKey("j." + "a".repeat(64)), /private/);
  const retryDigest = await joinDigest("j." + "a".repeat(64), null);
  const player = { ...entry("Guest"), retryDigest };
  const ticket = q.join(player, 100);
  assert.equal(q.join(player, 101), ticket);
  assert.notEqual(q.join(entry("Guest"), 102), ticket);
  assert.ok(!JSON.stringify(q.status(ticket, 103)).includes(retryDigest));
  assert.notEqual(
    await joinDigest("j." + "a".repeat(64), "registered"),
    retryDigest,
  );
  await assert.rejects(joinDigest("short", null));
});

// The same kit-step cursor works on every lobby command, as the Matchmaker
// passes it through.
test("lobby_say and choose_kit omit a map the caller already holds", async (t) => {
  const { lobbyCommand, waitingView } = await import("./lobby-worker.js");
  const { lobbyTools } = await import("./lobby-protocol.js");
  for (const name of ["lobby_say", "choose_kit"]) {
    const { properties } = lobbyTools.find((x) => x.name === name).inputSchema;
    assert.ok(properties.boardHash && properties.inbox, name);
  }
  const q = open(t);
  const tickets = names(2).map((n, i) => join(q, n, i + 1));
  poll(q, tickets, 3);
  poll(q, tickets, 3 + gatherMs);
  let now = 3 + gatherMs;
  const matchmaker = {
    say(ticket, args) {
      q.say(ticket, args, now);
      return q.status(ticket, now, args);
    },
    chooseKit(ticket, args) {
      q.choose(ticket, args, now);
      return q.status(ticket, now, args);
    },
  };
  const run = (name, args) =>
    lobbyCommand(
      { matchmaker, view: (row) => waitingView("https://x", row) },
      name,
      args,
    );
  const [ticket] = tickets;
  const { boardHash } = q.status(ticket, now);
  assert.ok(boardHash);
  const say = (channel, extra) =>
    run("lobby_say", { ticket, channel, text: "hi", ...extra });
  const held = await say("All", { boardHash });
  assert.equal(held.status, "kit");
  assert.equal(held.boardHash, boardHash);
  assert.equal(held.board, undefined);
  assert.equal(held.kits, undefined);
  const stale = await say("Team", { boardHash: "other" });
  assert.equal(stale.board.hash, boardHash);
  assert.ok(stale.kits);
  now += chatGapMs;
  assert.equal((await say("All")).board.hash, boardHash);
  const chosen = await run("choose_kit", { ticket, ...own(q, ticket, now) });
  assert.equal(chosen.board.hash, boardHash);
  const kept = await run("choose_kit", { ticket, keep: true, boardHash });
  assert.ok(kept.ready);
  assert.equal(kept.board, undefined);
});

test("a side fields one Tier 2 weapon, whatever the chassis", (t) => {
  const q = open(t);
  const tickets = names(4).map((n, i) => join(q, n, i + 1, { sizes: [4] }));
  poll(q, tickets, 10);
  const on = (side) =>
    tickets.filter((id) => q.status(id, 10).selfSeat[0] === side);
  const [first, second] = on("A"),
    [rival] = on("B");
  const gauss = (bot) => ({ ...kit(bot), weapon: "Gauss" });
  q.choose(first, gauss("Reboot"), 11);
  const { selfSeat } = q.status(first, 11);
  assert.throws(
    () => q.choose(second, gauss("Otto"), 12),
    new RegExp(selfSeat + " already has Gauss.*You can take Glock"),
  );
  const view = q.status(second, 12);
  assert.ok(!view.freeWeapons.includes("Gauss"));
  assert.deepEqual(view.tier2, { perSide: 1, taken: 1 });
  // The rival side has its own, and nobody is told who holds the other.
  q.choose(rival, gauss("Dusty"), 13);
  q.choose(first, kit("Reboot"), 14);
  q.choose(second, gauss("Otto"), 15);
});

test("kits sent in advance put two Gauss on opposite sides", () => {
  const unit = (bot, weapon) => [{ bot, weapon }];
  for (let i = 0; i < 20; i++) {
    const seats = drawTeams(
      {
        size: 4,
        units: [
          unit("Dusty", "Gauss"),
          unit("Otto", "Gauss"),
          unit("Biscuit", "Glock"),
          unit("Tread", "Glock"),
        ],
      },
      "hill",
      Math.random,
    );
    assert.notEqual(seats.get("A1").weapon, seats.get("A2").weapon);
  }
});

test("queue_status takes the waitMs of observe and answers within ten seconds", async (t) => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  t.after(() => mock.timers.reset());
  const call = openArena(t);
  const { ticket } = await call("join_lobby", {
    name: "Solo",
    model: { family: "Solo", tier: "small" },
    effort: "low",
    acceptPublic: true,
  });
  const from = Date.now();
  let reply;
  const asked = call("queue_status", { ticket, waitMs: 45_000 });
  asked.then((r) => (reply = r));
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok));
  };
  await settle();
  mock.timers.tick(9_999);
  await settle();
  assert.equal(reply, undefined);
  mock.timers.tick(1);
  await settle();
  assert.equal(reply?.error, undefined);
  assert.equal(reply?.status, "waiting");
  // Its lease counts from the call, so most of it is left.
  assert.equal(reply.expiresAt, from + leaseMs);
  assert.equal(reply.expiresAt - Date.now(), 50_000);
  const { error } = await call("queue_status", { ticket, waitMs: 45_001 });
  assert.match(error, /from 0 to 45000/);
});
