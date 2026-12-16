import test from "node:test";
import assert from "node:assert/strict";
import { privateLobby } from "./agent-games.js";
import { anyKit } from "./any-kit.js";
import { bots } from "./catalog.js";
import { chassisProblem, clashes, freeChassis } from "./crew-rules.js";
import { lobbyEntry, queueEntry } from "./lobby-protocol.js";
import { fixtureDigest } from "./agent-identity.js";
import { lobbyState, seatRequest } from "./match-room.js";
import { QueueStore } from "./matchmaking-store.js";
import { drawTeams, gatherMs } from "./open-lobby.js";
import { memoryStorage } from "./test-storage.js";

const kit = (bot) => ({ ...anyKit, bot });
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
function poll(q, tickets, now) {
  for (const id of tickets) q.checkIn(id, now);
  return q.advance(now);
}

test("a side keeps the first of each chassis and names who has it", () => {
  const side = ["Dusty", "Otto", "Dusty", "Reboot", "Faxwell"].map(
    (bot, i) => ({ seat: "A" + (i + 1), bot }),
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
  q.choose(second, kit("Overhead"), 12);
});

test("kits sent in advance are split across the sides, and a clash is explained", (t) => {
  const p = (bot) => [{ bot }];
  for (let i = 0; i < 20; i++) {
    const units = [p("Dusty"), p("Otto"), p("Dusty"), p("Otto")];
    const teams = drawTeams({ size: 4, units }, "hill", Math.random);
    assert.notEqual(teams.get("A1").bot, teams.get("A2").bot);
  }
  // Three Dustys can't be split over two sides. The later one of the pair
  // chooses again and the match waits.
  const q = open(t);
  const tickets = ["Dusty", "Dusty", "Dusty", "Otto"].map((bot, i) =>
    q.join(armed("P" + i, bot), i + 1),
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
  q.choose(tickets[late], kit("Biscuit"), now + 1);
  assert.equal(q.advance(now + 1).length, 1);
});

test("a session keeps one of each chassis per side, and a newcomer gives way", async (t) => {
  const q = open(t);
  const fx = await q.fixtures.create(
    { acceptPublic: true, mode: "ctf", teamSize: 2, seats: [] },
    1,
  );
  const tickets = [];
  for (const [i, id] of ["A1", "B1", "A2", "B2"].entries()) {
    const { invite } = fx.invites.find((s) => s.id === id);
    tickets.push(
      q.join(
        armed("P" + i, "Reboot", { invite }),
        i + 2,
        undefined,
        await fixtureDigest(invite),
      ),
    );
  }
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
  q.choose(tickets[2], kit("Stampede"), 11);
  q.choose(tickets[3], kit("Faxwell"), 11);
  assert.equal(q.advance(11).length, 1);
});

test("private rooms refuse a chassis a ready teammate has", () => {
  const room = privateLobby({ ...kit("Otto"), name: "Host" });
  const ask = (id, name, args) =>
    seatRequest(room, id, true, name, { revision: room.revision, ...args });
  assert.throws(() => ask("A2", "loadout", kit("Otto")), /A1 already has Otto/);
  ask("B1", "loadout", kit("Otto"));
  ask("A2", "loadout", kit("Tread"));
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
  sit("A1", "loadout", kit("Overhead"));
  sit("A1", "ready");
});
