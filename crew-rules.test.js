import test from "node:test";
import assert from "node:assert/strict";
import { privateLobby, publicLobby } from "./agent-games.js";
import { anyKit } from "./any-kit.js";
import { bots, weapons } from "./catalog.js";
import {
  chassisProblem,
  clashes,
  freeChassis,
  freeWeapons,
  weaponProblem,
} from "./crew-rules.js";
import { loadoutOptions } from "./loadout-options.js";
import { lobbyEntry, queueEntry } from "./lobby-protocol.js";
import { fixtureDigest } from "./agent-identity.js";
import { lobbyState, seatRequest } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { QueueStore } from "./matchmaking-store.js";
import { drawTeams, gatherMs, kitMs } from "./open-lobby.js";
import { memoryStorage } from "./test-storage.js";

const kit = (bot, weapon = anyKit.weapon) => ({ ...anyKit, bot, weapon });
const open = (t) => new QueueStore(memoryStorage(t));
const player = (name) => ({
  name,
  model: { family: name, tier: "standard" },
  effort: "low",
  acceptPublic: true,
});
const entry = (name) => lobbyEntry(player(name));
const armed = (name, bot, extra) =>
  queueEntry({ ...player(name), ...kit(bot), ...extra });
// Every place of a fixture, taken in this order with a kit chosen in advance.
async function seated(q, { mode, teamSize }, kits) {
  const fx = await q.fixtures.create(
    { acceptPublic: true, mode, teamSize, seats: [] },
    1,
  );
  const tickets = {};
  for (const [i, [id, choice]] of Object.entries(kits).entries()) {
    const { invite } = fx.invites.find((s) => s.id === id);
    tickets[id] = q.join(
      armed("P" + i, choice.bot, { ...choice, invite }),
      i + 2,
      undefined,
      await fixtureDigest(invite),
    );
  }
  return tickets;
}
// A kit stored before a team fielded each weapon once.
const rearm = (q, ticket, weapon) =>
  q.rows(
    "UPDATE tickets SET agent=json_set(agent,'$.weapon',?) WHERE id=?",
    weapon,
    ticket,
  );
function poll(q, tickets, now) {
  for (const id of tickets) q.checkIn(id, now);
  return q.advance(now);
}

test("a side keeps the first of each chassis and names who has it", () => {
  const side = ["Dusty", "Otto", "Dusty", "Reboot", "Faxwell"].map(
    (bot, i) => ({ seat: "A" + (i + 1), bot, weapon: weapons[i] }),
  );
  assert.deepEqual(
    clashes(side, null).map((p) => p.seat),
    ["A3"],
  );
  assert.deepEqual(
    clashes(side, 1).map((p) => p.seat),
    ["A3", "A5"],
  );
  assert.match(chassisProblem("Otto", side), /^A2 already has Otto/);
  assert.equal(chassisProblem("Tread", side), null);
  assert.deepEqual(freeChassis(side.slice(0, 1)), bots.slice(1));
});

test("a side keeps the first of each weapon and names who has it", () => {
  const side = ["Glock", "Arc", "Glock", "Gauss", "Arc"].map((weapon, i) => ({
    seat: "A" + (i + 1),
    bot: bots[i],
    weapon,
  }));
  assert.deepEqual(
    clashes(side, null).map((p) => p.seat),
    ["A3", "A5"],
  );
  assert.equal(
    weaponProblem("Arc", side),
    "A2 already has Arc. A team fields each weapon once.",
  );
  assert.equal(weaponProblem("Boomer", side), null);
  assert.deepEqual(
    freeWeapons(side),
    // Gauss takes the side's one Tier 2 place too.
    weapons.filter(
      (w) => !["Glock", "Arc", "Gauss", "Treadfefer", "Powerfist"].includes(w),
    ),
  );
});

test("the loadout form names who has a choice and offers the next free one", () => {
  const room = lobbyState();
  const call = (who, name, args) =>
    seatRequest(room, who, false, name, { revision: room.revision, ...args });
  const offer = () => {
    const { seats } = room.state;
    return loadoutOptions(
      seats,
      seats.find((a) => a.id === "A2"),
    );
  };
  const row = (key, value) => offer()[key].find((r) => r.value === value);
  const gauss = { bot: "Dusty", weapon: "Gauss", utility: "Bubble" };
  // An untouched form shows the kit its seat starts with.
  assert.equal(row("weapon", "Chainsword").selected, true);
  call("host", "loadout", { ...gauss, weapon: "Chainsword" });
  call("host", "ready", { ready: true });
  assert.equal(row("weapon", "Chainsword").label, "Chainsword · A1 has it");
  assert.equal(row("weapon", "Glock").selected, true);
  call("host", "loadout", gauss);
  call("B1", "loadout", gauss);
  call("B1", "ready", { ready: true });
  // Not ready yet, and a rival never counts.
  assert.ok(
    !Object.values(offer())
      .flat()
      .some((r) => r.taken),
  );
  room.state.seats.find((a) => a.id === "A2").weapon = "Gauss";
  assert.equal(row("weapon", "Gauss").selected, true);
  call("host", "ready", { ready: true });
  assert.deepEqual(row("weapon", "Gauss"), {
    value: "Gauss",
    taken: true,
    label: "Gauss · A1 has it",
    selected: false,
  });
  assert.equal(row("bot", "Dusty").label, "Dusty · A1 has it");
  for (const rows of Object.values(offer())) {
    assert.equal(rows.filter((r) => r.selected).length, 1);
    assert.ok(!rows.some((r) => r.selected && r.taken));
  }
  // What the form leaves open is what the room accepts.
  for (const { value, taken } of offer().weapon) {
    const kit = { bot: "Otto", weapon: value, utility: "Bubble" };
    if (taken) assert.throws(() => call("A2", "loadout", kit), /already has/);
    else call("A2", "loadout", kit);
  }
});

test("one custom chassis a side, and it takes a Tier 2 place", (t) => {
  const q = open(t);
  const tickets = [0, 1, 2, 3, 4, 5].map((i) => q.join(entry("P" + i), i + 1));
  poll(q, tickets, 10);
  const view = (id) => q.status(id, 11);
  const side = (team) => tickets.filter((id) => view(id).selfSeat[0] === team);
  const [first, second, third] = side("A");
  assert.deepEqual(view(first).tier2, { perSide: 2, taken: 0 });
  q.choose(first, kit("Custom:hover:small:light"), 11);
  assert.equal(view(first).kit.bot, "Custom:hover:small:light");
  assert.equal(view(second).tier2.taken, 1);
  assert.throws(() => q.choose(second, kit("Custom:quad:small:none"), 11), {
    message:
      /already has a custom chassis\. Each side fields at most one Tier 3 chassis\. You can take Dusty/,
  });
  assert.throws(() => q.choose(second, kit("Custom:quad:small:heavy"), 11), {
    message: /A small chassis cannot take heavy armor/,
  });
  q.choose(second, kit("Faxwell", "Arc"), 11);
  assert.equal(view(third).tier2.taken, 2);
  assert.throws(() => q.choose(third, kit("Reboot", "Boomer"), 11), {
    message:
      /has Custom and .* has Faxwell\. A custom chassis counts as one|has Faxwell and .* has Custom\. A custom chassis counts as one/,
  });
  // The other side has its own.
  q.choose(side("B")[0], kit("Custom:quad:small:none"), 11);
});

test("teammates choose different chassis, rivals may match them", (t) => {
  const q = open(t);
  const tickets = [0, 1, 2, 3, 4, 5].map((i) => q.join(entry("P" + i), i + 1));
  poll(q, tickets, 10);
  const view = (id) => q.status(id, 11);
  const side = (team) => tickets.filter((id) => view(id).selfSeat[0] === team);
  const [first, second] = side("A");
  assert.deepEqual(view(second).freeChassis, bots);
  q.choose(first, kit("Overhead"), 11);
  assert.ok(!view(second).freeChassis.includes("Overhead"));
  assert.ok(view(first).freeChassis.includes("Overhead"), "its own is free");
  assert.throws(
    () => q.choose(second, kit("Overhead"), 11),
    ({ message }) =>
      message.startsWith(view(first).selfSeat + " already has Overhead") &&
      /You can take Dusty/.test(message),
  );
  // The other side learns nothing and isn't limited by it.
  const [rival] = side("B");
  assert.deepEqual(view(rival).freeChassis, bots);
  q.choose(rival, kit("Overhead"), 11);
  // It is free again once its holder moves on.
  q.choose(first, kit("Tread"), 12);
  q.choose(second, kit("Overhead", "Arc"), 12);
});

test("teammates choose different weapons, rivals may match them", (t) => {
  const q = open(t);
  const tickets = [0, 1, 2, 3, 4, 5].map((i) => q.join(entry("P" + i), i + 1));
  poll(q, tickets, 10);
  const view = (id) => q.status(id, 11);
  const side = (team) => tickets.filter((id) => view(id).selfSeat[0] === team);
  const [first, second, third] = side("A");
  const [rival] = side("B");
  assert.deepEqual(view(second).freeWeapons, weapons);
  q.choose(first, kit("Dusty", "Arc"), 11);
  assert.deepEqual(
    view(second).freeWeapons,
    weapons.filter((w) => w !== "Arc"),
  );
  assert.ok(view(first).freeWeapons.includes("Arc"), "its own is free");
  assert.throws(() => q.choose(second, kit("Otto", "Arc"), 11), {
    message: `${view(first).selfSeat} already has Arc. A team fields each weapon once. You can take ${view(second).freeWeapons.join(", ")}.`,
  });
  assert.deepEqual(view(rival).freeWeapons, weapons);
  q.choose(rival, kit("Dusty", "Arc"), 11);
  // A kit that breaks both rules is told both, with what is left of each.
  assert.throws(
    () => q.choose(third, kit("Dusty", "Arc"), 11),
    /already has Dusty\..*You can take Biscuit,.* already has Arc\..*You can take Glock,/,
  );
  q.choose(first, kit("Dusty", "Glock"), 12);
  q.choose(second, kit("Otto", "Arc"), 12);
});

test("kits sent in advance are split across the sides, and a clash is explained", (t) => {
  const p = (bot, weapon) => [{ bot, weapon }];
  const [a, b, c, d] = weapons;
  for (let i = 0; i < 20; i++) {
    for (const [field, units] of [
      ["bot", [p("Dusty", a), p("Otto", b), p("Dusty", c), p("Otto", d)]],
      ["weapon", [p("Dusty", a), p("Otto", b), p("Biscuit", a), p("Tread", b)]],
    ]) {
      const teams = drawTeams({ size: 4, units }, "hill", Math.random);
      assert.notEqual(teams.get("A1")[field], teams.get("A2")[field]);
    }
  }
  // Three Dustys can't be split over two sides. The later one of the pair
  // chooses again and the match waits.
  const q = open(t);
  const tickets = ["Dusty", "Dusty", "Dusty", "Otto"].map((bot, i) =>
    q.join(armed("P" + i, bot, { weapon: weapons[i] }), i + 1),
  );
  poll(q, tickets, 10);
  const now = 10 + gatherMs;
  assert.deepEqual(poll(q, tickets, now), []);
  const views = tickets.map((id) => q.status(id, now));
  const late = views.findIndex((v) => !v.ready);
  assert.equal(views.filter((v) => v.ready).length, 3);
  const { selfSeat, clash } = views[late];
  const holder = views.findIndex(
    (v) => v.selfSeat[0] === selfSeat[0] && v.selfSeat !== selfSeat,
  );
  assert.ok(holder < late);
  assert.equal(
    clash,
    views[holder].selfSeat +
      " already has Dusty. A team fields each chassis once.",
  );
  assert.equal(views[holder].clash, undefined);
  q.choose(tickets[late], kit("Biscuit", weapons[late]), now + 1);
  assert.equal(q.advance(now + 1).length, 1);
});

test("four Glocks sent in advance leave one a side, and a new weapon is enough", (t) => {
  for (const answers of [true, false]) {
    const q = open(t);
    const tickets = bots
      .slice(0, 4)
      .map((bot, i) => q.join(armed("P" + i, bot), i + 1));
    poll(q, tickets, 10);
    const now = 10 + gatherMs;
    assert.deepEqual(poll(q, tickets, now), []);
    const views = tickets.map((id) => q.status(id, now));
    // The earliest arrival on each side keeps the kit it came with.
    for (const team of ["A", "B"]) {
      const [kept, late] = views.filter((v) => v.selfSeat[0] === team);
      assert.equal(kept.ready, true);
      assert.equal(kept.clash, undefined);
      assert.equal(late.status, "kit");
      assert.equal(late.ready, false);
      assert.equal(
        late.clash,
        kept.selfSeat + " already has Glock. A team fields each weapon once.",
      );
      assert.ok(late.next.startsWith(late.clash + " Call choose_kit"));
      assert.deepEqual(
        late.freeWeapons,
        weapons.filter((w) => w !== "Glock"),
      );
      assert.ok(late.freeChassis.includes(late.kit.bot), "its own bot is free");
      if (!answers) continue;
      // All three choices are sent every time. The weapon alone has to differ.
      assert.throws(
        () => q.choose(late.ticket, { weapon: "Arc" }, now + 1),
        /unknown: bot, utility/,
      );
      q.choose(late.ticket, { ...late.kit, weapon: "Arc" }, now + 1);
    }
    if (answers) {
      const [game] = q.advance(now + 1);
      for (const [i, { selfSeat, ready }] of views.entries()) {
        const { bot, weapon } = game.players.find((p) => p.id === selfSeat);
        assert.deepEqual([bot, weapon], [bots[i], ready ? "Glock" : "Arc"]);
      }
      continue;
    }
    // Without an answer the place is lost. The two others are drawn again.
    const at = now + kitMs;
    poll(q, tickets, at);
    for (const [i, id] of tickets.entries()) {
      const { status } = q.status(id, at);
      if (views[i].ready) assert.match(status, /^(starting|kit)$/);
      else assert.equal(status, "dropped");
    }
  }
});

// Four couriers who all send a Glock. The two later ones are asked again. The
// dice are fixed, so two players always draw a duel.
function fourGlocks(t) {
  const q = new QueueStore(memoryStorage(t), () => 0.3);
  const tickets = bots
    .slice(0, 4)
    .map((bot, i) => q.join(armed("P" + i, bot), i + 1));
  poll(q, tickets, 10);
  const now = 10 + gatherMs;
  poll(q, tickets, now);
  const views = tickets.map((id) => q.status(id, now));
  const late = views.find((v) => !v.ready);
  const holder = views.find(
    (v) => v.ready && v.selfSeat[0] === late.selfSeat[0],
  );
  assert.match(late.clash, /already has Glock/);
  return { q, tickets, now, late: late.ticket, holder };
}
const counts = (q, ticket, now) => {
  const { ready, clash, kit: held } = q.status(ticket, now);
  assert.deepEqual([ready, clash, held.weapon], [true, undefined, "Glock"]);
};

test("a kit set aside counts again once the teammate who had the weapon changes it", (t) => {
  const { q, late, holder, now } = fourGlocks(t);
  // A change that frees nothing leaves it aside.
  q.choose(holder.ticket, { keep: true }, now + 1);
  assert.equal(q.status(late, now + 1).ready, false);
  q.choose(holder.ticket, { ...holder.kit, weapon: "Arc" }, now + 1);
  counts(q, late, now + 1);
  // It is a kit like any other now: nobody else gets the weapon.
  assert.throws(
    () => q.choose(holder.ticket, holder.kit, now + 2),
    /already has Glock/,
  );
});

test("a kit set aside counts again in the next draw and beside a new teammate", (t) => {
  for (const substitute of [false, true]) {
    const { q, tickets, late, holder, now } = fourGlocks(t);
    const others = tickets.filter((id) => id !== holder.ticket);
    if (substitute)
      others.push(q.join(armed("New", "Overhead", { weapon: "Arc" }), now + 1));
    q.leave(holder.ticket, now + 2);
    const [game] = poll(q, others, now + 2);
    if (substitute) {
      counts(q, late, now + 2);
      continue;
    }
    // Three are left. The first two play a duel with the kits they brought.
    assert.deepEqual(
      game.players.map((p) => p.weapon),
      ["Glock", "Glock"],
    );
    assert.equal(q.status(late, now + 2).status, "starting");
  }
});

test("a cancelled draw asks again who chose a kit in it, also when it was set aside", (t) => {
  const q = new QueueStore(memoryStorage(t), () => 0.3);
  const tickets = [0, 1, 2, 3].map((i) => q.join(entry("P" + i), i + 1));
  let now = 10 + gatherMs;
  poll(q, tickets, 10);
  poll(q, tickets, now);
  const side = Object.groupBy(tickets, (id) => q.status(id, now).selfSeat[0]);
  const [[first, second], [third, away]] = [side.A, side.B];
  q.choose(first, kit("Dusty"), now);
  q.choose(second, kit("Otto", "Arc"), now);
  q.choose(third, kit("Dusty"), now);
  rearm(q, second, "Glock");
  // Somebody else comes for the empty place, so the kits are compared again.
  const spare = q.join(entry("Spare"), now + 1);
  now += kitMs;
  poll(q, [first, second, third, spare], now);
  assert.equal(q.status(away, now).status, "dropped");
  assert.match(q.status(second, now).clash, /already has Glock/);
  // Then that place is empty too, and nobody is left to take it.
  q.leave(spare, now + 1);
  q.leave(third, now + 1);
  poll(q, [first, second], now + 1);
  for (const id of [first, second]) {
    const { status, ready, mode } = q.status(id, now + 1);
    assert.deepEqual([status, ready], ["kit", false], mode);
  }
});

test("a kit set aside in a fixture counts again when the teammate leaves", async (t) => {
  const q = open(t);
  const { A1, A2 } = await seated(
    q,
    { mode: "escort", teamSize: 2 },
    { A1: kit("Dusty"), A2: kit("Otto") },
  );
  poll(q, [A1, A2], 10);
  assert.equal(q.status(A2, 10).ready, false);
  q.leave(A1, 11);
  poll(q, [A2], 11);
  counts(q, A2, 11);
  // So the place is kept past the deadline.
  poll(q, [A2], 10 + kitMs);
  counts(q, A2, 10 + kitMs);
});

test("a kit set aside in a session counts again when the teammate is replaced", async (t) => {
  const q = open(t);
  const { invites } = await q.fixtures.createSession(
    {
      ...{ name: "Ref", acceptPublic: true, teamSize: 2, effort: "low" },
      rounds: [{ mode: "hill" }],
    },
    "gm",
    undefined,
    1,
  );
  const [a, b] = await Promise.all(invites.map((s) => fixtureDigest(s.invite)));
  const [holder, late, ...rivals] = [a, a, b, b].map((code, i) =>
    q.join(armed("P" + i, bots[i]), i + 2, undefined, code),
  );
  poll(q, [holder, late, ...rivals], 10);
  assert.match(q.status(late, 10).clash, /already has Glock/);
  q.fixtures.command("gm", { action: "replace", place: "A1" }, 11);
  assert.equal(q.status(holder, 11).status, "replaced");
  poll(q, [late, ...rivals], 11);
  counts(q, late, 11);
});

test("a kit that clashes twice is told both, and again what still doesn't fit", async (t) => {
  const q = open(t);
  const tickets = await seated(
    q,
    { mode: "ctf", teamSize: 2 },
    {
      A1: kit("Otto"),
      B1: kit("Otto"),
      A2: kit("Otto"),
      B2: kit("Biscuit", "Boomer"),
    },
  );
  assert.deepEqual(poll(q, Object.values(tickets), 10), []);
  const { clash, next } = q.status(tickets.A2, 10);
  assert.equal(
    clash,
    "A1 already has Otto. A team fields each chassis once. A1 already has Glock. A team fields each weapon once.",
  );
  assert.ok(next.startsWith(clash));
  assert.throws(
    () => q.choose(tickets.A2, kit("Tread"), 11),
    /^Error: A1 already has Glock\. A team fields each weapon once\. You can take Chainsword,/,
  );
  assert.throws(
    () => q.choose(tickets.A2, kit("Otto", "Arc"), 11),
    /^Error: A1 already has Otto\. A team fields each chassis once\. You can take Dusty,/,
  );
  q.choose(tickets.A2, kit("Tread", "Arc"), 11);
  assert.equal(q.advance(11).length, 1);
});

test("a fixture gives a place away when a clash isn't settled in time", async (t) => {
  const q = open(t);
  const tickets = await seated(
    q,
    { mode: "escort", teamSize: 2 },
    { A1: kit("Dusty"), A2: kit("Otto") },
  );
  const all = Object.values(tickets);
  poll(q, all, 10);
  assert.match(q.status(tickets.A2, 10).clash, /^A1 already has Glock/);
  poll(q, all, 10 + kitMs);
  assert.equal(q.status(tickets.A2, 10 + kitMs).status, "dropped");
  const { status, ready } = q.status(tickets.A1, 10 + kitMs);
  assert.deepEqual([status, ready], ["waiting", undefined]);
});

test("a squad of six fields six weapons", async (t) => {
  const q = open(t);
  const tickets = await seated(
    q,
    { mode: "drill", teamSize: 6 },
    Object.fromEntries(
      bots.slice(0, 6).map((bot, i) => ["A" + (i + 1), kit(bot)]),
    ),
  );
  const all = Object.values(tickets);
  poll(q, all, 10);
  assert.deepEqual(
    all.map((id) => q.status(id, 10).ready),
    [true, false, false, false, false, false],
  );
  for (const id of all.slice(1)) {
    const view = q.status(id, 11);
    q.choose(id, { ...view.kit, weapon: view.freeWeapons[0] }, 11);
  }
  const [game] = q.advance(11);
  assert.equal(new Set(game.players.map((p) => p.weapon)).size, 6);
});

test("a lineup that was ready with two Glocks still starts, and the next round settles them", async (t) => {
  let q = open(t);
  const { invites } = await q.fixtures.createSession(
    {
      ...{ name: "Ref", acceptPublic: true, teamSize: 2, effort: "low" },
      rounds: [{ mode: "hill" }, { mode: "dom" }],
    },
    "gm",
    undefined,
    1,
  );
  const [a, b] = await Promise.all(invites.map((s) => fixtureDigest(s.invite)));
  const tickets = [a, a, b, b].map((code, i) =>
    q.join(entry("P" + i), i + 2, undefined, code),
  );
  poll(q, tickets, 10);
  const [first, second, third, fourth] = tickets;
  q.choose(first, kit("Dusty"), 11);
  q.choose(second, kit("Otto", "Arc"), 11);
  q.choose(third, kit("Dusty"), 11);
  rearm(q, second, "Glock");
  q = new QueueStore(q.storage);
  q.choose(fourth, kit("Otto", "Arc"), 12);
  const [game] = q.advance(12);
  const { room } = publicLobby(game);
  const mine = ({ team, weapon }) => team === "A" && weapon === "Glock";
  assert.equal(room.state.phase, "playing");
  assert.equal(room.state.seats.filter(mine).length, 2);
  q.started(game.id, 13);
  const score = { A: 1, B: 0 };
  q.finish(game.id, { winner: "A", score, replayUrl: "/replay/one" }, 14);
  // Both still show the kit they played with. Whoever confirms first keeps it.
  poll(q, tickets, 15);
  for (const id of [first, second]) {
    const { ready, clash, kit: held } = q.status(id, 15);
    assert.deepEqual([ready, clash, held.weapon], [false, undefined, "Glock"]);
  }
  q.choose(second, { keep: true }, 16);
  const late = q.status(first, 16);
  assert.match(
    late.clash,
    /already has Glock\. A team fields each weapon once/,
  );
  assert.throws(
    () => q.choose(first, { keep: true }, 17),
    /already has Glock.*You can take Chainsword/,
  );
  // A missed window costs nothing here. The round waits for the choice.
  const closed = late.closesAt;
  assert.deepEqual(poll(q, tickets, closed), []);
  assert.equal(q.status(first, closed).overdue, true);
  q.choose(first, { ...late.kit, weapon: "Slime" }, closed + 1);
  for (const id of [third, fourth]) q.choose(id, { keep: true }, closed + 1);
  assert.equal(q.advance(closed + 1).length, 1);
});

test("a session keeps one of each chassis per side, and a newcomer gives way", async (t) => {
  const q = open(t);
  const reboot = kit("Reboot");
  const tickets = Object.values(
    await seated(
      q,
      { mode: "ctf", teamSize: 2 },
      { A1: reboot, B1: reboot, A2: reboot, B2: reboot },
    ),
  );
  assert.deepEqual(poll(q, tickets, 10), []);
  const views = tickets.map((id) => q.status(id, 10));
  assert.deepEqual(
    views.map((v) => v.ready),
    [true, true, false, false],
  );
  assert.match(views[2].clash, /^A1 already has Reboot/);
  assert.equal(views[2].tier2, undefined);
  assert.throws(() => q.choose(tickets[2], { keep: true }, 11), /A1 already/);
  // Any number of Tier 2 chassis is fine here, as long as they differ.
  q.choose(tickets[2], kit("Stampede", "Arc"), 11);
  q.choose(tickets[3], kit("Faxwell", "Arc"), 11);
  assert.equal(q.advance(11).length, 1);
});

test("private rooms refuse a chassis or a weapon a ready teammate has", () => {
  const room = privateLobby({ ...kit("Otto"), name: "Host" });
  const ask = (id, name, args) =>
    seatRequest(room, id, true, name, { revision: room.revision, ...args });
  assert.throws(() => ask("A2", "loadout", kit("Otto")), /A1 already has Otto/);
  ask("B1", "loadout", kit("Otto"));
  assert.throws(
    () => ask("A2", "loadout", kit("Tread")),
    /^Error: A1 already has Glock.*You can take Chainsword/,
  );
  ask("A2", "loadout", kit("Tread", "Arc"));
  ask("A2", "ready");
  // Placeholders nobody has confirmed take nothing. The first to be ready does.
  const humans = lobbyState({ hostSeat: null, generate: { mode: "hill" } });
  const sit = (id, name, args) =>
    seatRequest(humans, id, false, name, {
      revision: humans.revision,
      ...args,
    });
  sit("A2", "loadout", kit("Dusty"));
  sit("A2", "ready");
  assert.throws(() => sit("A1", "ready"), /A2 already has Dusty/);
  sit("A1", "loadout", kit("Overhead", "Arc"));
  sit("A1", "ready");
});

test("people can ready up on the kits their seats start with, in every format", () => {
  for (const [mode, teamSize] of [
    ["hill", 1],
    ["hill", 2],
    ["dom", 3],
    ["escort", 2],
    ["flights", 3],
    ["drill", 6],
  ]) {
    const room = lobbyState({ hostSeat: null, generate: { mode }, teamSize });
    for (const { id } of room.state.seats)
      seatRequest(room, id, false, "ready", { revision: room.revision });
    seatRequest(room, "host", false, "launch", { revision: room.revision });
    const kits = room.state.seats.map((a) => a.team + a.weapon);
    assert.equal(new Set(kits).size, kits.length, mode);
  }
});

test("a match from before the rule plays, records and is sorted out in the rematch", () => {
  const room = lobbyState({ hostSeat: null, generate: { mode: "hill" } });
  const ask = (id, name, args) =>
    seatRequest(room, id, false, name, { revision: room.revision, ...args });
  for (const seat of room.state.seats)
    Object.assign(seat, { weapon: "Glock", ready: true });
  const { initial } = ask("host", "launch");
  const entries = [{ delta: initial }];
  while (room.state.phase === "playing")
    entries.push(
      ...ask(room.state.activeSeat, "play", { action: "wait" }).deltas,
    );
  for (const { seats } of matchFrames(
    normalizeMatchTape(matchTape(room, entries)),
  ))
    assert.ok(seats.every((a) => a.weapon === "Glock"));
  ask("host", "rematch");
  ask("A1", "ready");
  assert.throws(
    () => ask("A2", "ready"),
    /^Error: A1 already has Glock.*You can take Chainsword/,
  );
  const { seats } = room.state;
  const offered = loadoutOptions(
    seats,
    seats.find((a) => a.id === "A2"),
  );
  const picked = (key) => offered[key].find((r) => r.selected).value;
  assert.deepEqual(
    [picked("bot"), picked("weapon")],
    ["Stampede", "Chainsword"],
  );
  ask("A2", "loadout", kit(picked("bot"), picked("weapon")));
  ask("A2", "ready");
});
