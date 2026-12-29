// What an agent sends and reads for a custom chassis and in a Royal Rumble,
// through the real schemas and rooms.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { registration } from "./agent-games.js";
import { agentTools } from "./agent-protocol.js";
import { anyKit, readySeat } from "./any-kit.js";
import { makeArena } from "./arenas.js";
import { bots, weapons } from "./catalog.js";
import { eventWindow } from "./compact-view.js";
import { freeUtilities, requireFree } from "./crew-rules.js";
import {
  armors,
  buildProblem,
  chassisSizes,
  customBots,
  customKey,
  motions,
} from "./drives.js";
import { holder, scored } from "./frame-facts.js";
import { buildFacts, guideTables, requireKit } from "./gear-facts.js";
import { hostedModes, hostedSeats, hostedSizes } from "./hosted-format.js";
import { KitStep } from "./kit-step.js";
import { loadoutOptions } from "./loadout-options.js";
import { waitingView } from "./lobby-worker.js";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { agentClock } from "./match-effort.js";
import { QueueStore } from "./matchmaking-store.js";
import { playerTools } from "./player-protocol.js";
import { rosterFor } from "./roster.js";
import { memoryStorage } from "./test-storage.js";

const build = { motion: "quad", size: "medium", armor: "light" };
const key = customKey(build);
const gear = { weapon: "Glock", utility: "Bubble" };
const custom = { bot: "Custom", build, ...gear };

function rumble(n, kitOf = () => anyKit) {
  const ids = rosterFor("rumble", n);
  const room = lobbyState({
    hostSeat: null,
    opener: "A",
    teamSize: n,
    generate: { mode: "rumble", seed: 6 },
    controls: Object.fromEntries(ids.map((id) => [id, "Agent"])),
  });
  for (const [i, id] of ids.entries()) {
    seatRequest(room, id, true, "loadout", {
      revision: room.revision,
      ...kitOf(i),
    });
    readySeat(room, id, true);
  }
  seatRequest(room, "host", false, "launch", { revision: room.revision });
  return room;
}
const at = (view, id) => view.field.players.find((p) => p.id === id);

test("a build and its key are the same kit in every call that takes one", () => {
  assert.equal(requireKit(custom).bot, key);
  assert.equal(requireKit({ ...custom, bot: key, build: undefined }).bot, key);
  const entrant = {
    name: "Builder",
    model: { family: "Example", tier: "small" },
    effort: "low",
    acceptPublic: true,
  };
  assert.equal(registration({ ...entrant, ...custom }).bot, key);
  assert.throws(
    () => requireKit({ ...custom, bot: "Dusty" }),
    /Send build only with bot Custom/,
  );
  assert.throws(() => requireKit({ bot: "Custom", ...gear }), /motion/);
  // Every problem of a build is named at once.
  assert.throws(
    () =>
      requireKit({
        ...custom,
        build: { motion: "spider", size: "small", armor: "heavy" },
      }),
    /small[^]*spider|spider[^]*small/i,
  );
});

test("the schemas take builds and keys and refuse anything else", () => {
  const valid = (tools, name, args) =>
    new AjvJsonSchemaValidator().getValidator(
      tools.find((t) => t.name === name).inputSchema,
    )(args).valid;
  const ticket = "s." + "0".repeat(64);
  for (const tools of [agentTools, playerTools]) {
    const takes = (args) => valid(tools, "choose_kit", { ticket, ...args });
    assert.ok(takes(custom));
    for (const bot of [...bots, ...customBots]) assert.ok(takes({ bot }), bot);
    assert.ok(!takes({ bot: "Bucket" }));
    assert.ok(!takes({ bot: "Custom:wings:small:none" }));
    assert.ok(!takes({ ...custom, build: { ...build, motion: "wings" } }));
    assert.ok(!takes({ ...custom, build: { ...build, wings: 2 } }));
  }
  const room = { name: "Host", mode: "rumble", teamSize: 12, ...custom };
  assert.ok(valid(agentTools, "create_room", { ...room, humans: ["L1"] }));
  assert.ok(!valid(agentTools, "create_room", { ...room, teamSize: 13 }));
  assert.ok(hostedModes.includes("rumble"));
  assert.deepEqual([hostedSizes[0], hostedSizes.at(-1)], [1, 12]);
  assert.equal(hostedSeats.at(-1), "L1");
  assert.equal(new Set(hostedSeats).size, hostedSeats.length);
});

test("the guide names every part and marks exactly the refused builds", () => {
  const table = guideTables.custom();
  for (const part of [motions, chassisSizes, armors].flatMap(Object.keys))
    assert.match(table, new RegExp(`\\| ${part} \\|`), part);
  const all = Object.keys(motions).flatMap((motion) =>
    Object.keys(chassisSizes).flatMap((size) =>
      Object.keys(armors).map((armor) => ({ motion, size, armor })),
    ),
  );
  assert.equal(all.filter((b) => !buildProblem(b)).length, customBots.length);
  const matrix = table
    .split("\n")
    .filter((line) => / \/ \d+ \/ /.test(line))
    .join("\n");
  assert.equal(matrix.match(/ \/ \d+ \/ /g).length, customBots.length);
});

test("the loadout form offers one custom row and closes it once a teammate has one", () => {
  const seat = (id, bot, ready = false) => ({
    id,
    team: id[0],
    ready,
    bot,
    ...gear,
  });
  const row = (seats, mode) =>
    loadoutOptions(seats, seats[0], mode).bot.find((r) => r.value === "Custom");
  assert.ok(row([seat("A1", key)], "hill").selected);
  const mate = seat("A2", customBots[0], true);
  const closed = row([seat("A1", key), mate], "hill");
  assert.ok(closed.taken && !closed.selected);
  assert.match(closed.label, /A2 has one/);
  const rival = seat("B1", customBots[0], true);
  assert.ok(!row([seat("A1", key), rival], "rumble").taken);
});

test("a custom robot plays under its key and shows its walk", () => {
  const room = rumble(3, (i) => (i ? anyKit : custom));
  const view = seatView(room, "B1", { compact: true });
  assert.equal(at(view, "A1").bot, key);
  assert.equal(at(view, "A1").walk, 3);
  assert.equal(at(view, "C1").walk, undefined);
  assert.equal(seatView(room, "A1", { compact: true }).field.you.bot, key);
});

test("a rumble has All chat only and says why", () => {
  const room = rumble(4);
  const say = (args) => seatRequest(room, "A1", true, "say", args);
  assert.throws(() => say({ text: "Hello", channel: "Team" }), /teammates/);
  assert.throws(() => say({ ping: "GO", at: [2, 2] }), /teammates/);
  say({ text: "Good luck" });
  const heard = seatView(room, "C1", { compact: true, inbox: 0 }).comms;
  assert.deepEqual(
    heard.map(({ channel, text }) => [channel, text]),
    [["All", "Good luck"]],
  );
});

test("closing ground is a hazard for whoever stands on it, with a map hash too", () => {
  const room = rumble(4);
  const s = room.state;
  const read = (id = s.activeSeat) =>
    seatView(room, id, { compact: true, boardHash: s.board.hash }).field;
  const area = (id) =>
    read(id).hazards?.filter((h) => h.kind === "closing area") ?? [];
  assert.deepEqual(area(), []);
  s.round = s.board.schedule[1].notice;
  s.seats[0].pos = [0, 0];
  s.seats[1].pos = s.board.returns.B.at(-1)[0];
  const next = { fromRoundClose: s.board.schedule[1].start, knocksOut: true };
  const outside = s.board.schedule[1].keep;
  const entry = { kind: "closing area", ...next, outside };
  assert.deepEqual(area("A1"), [{ ...entry, you: true }]);
  assert.deepEqual(area("B1"), [entry]);
  // The closed area and the one announced after it are both listed.
  s.round = s.board.schedule[2].notice;
  assert.deepEqual(
    area("B1").map((h) => h.fromRoundClose),
    s.board.schedule.slice(1).map(({ start }) => start),
  );
});

test("the status of every robot tells who is out and where they finished", () => {
  const room = rumble(4);
  Object.assign(room.state.seats[3], {
    hp: 0,
    pos: null,
    redeploys: 0,
    knockouts: 4,
    out: true,
    place: 4,
  });
  const view = seatView(room, "A1", { compact: true });
  const { redeploys, knockouts, out, place } = at(view, "D1");
  assert.deepEqual([redeploys, knockouts, out, place], [0, 4, true, 4]);
  assert.equal(at(view, "B1").redeploys, 3);
  for (const mine of [view, seatView(room, "A1")])
    assert.equal(mine.field.you.redeploys, 3);
  assert.equal(at(view, "B1").out, undefined);
});

test("points for a third side count, and their holder is found", () => {
  const { state: before } = rumble(4);
  before.seats[2].pos = before.board.zones[0].tiles[0];
  const after = structuredClone(before);
  after.score.C++;
  assert.ok(scored(before, after));
  assert.ok(!scored(before, structuredClone(before)));
  assert.equal(holder(before, after, "C").id, "C1");
});

test("the event window grows with the seats and stays as it was up to six", () => {
  for (const n of [2, 4, 6])
    assert.deepEqual(eventWindow(n), { steps: 48, entries: 16 });
  assert.deepEqual(eventWindow(12), { steps: 96, entries: 24 });
});

test("twelve robots in the last open area still make a small compact turn", (t) => {
  const utilities = freeUtilities("rumble");
  const chassis = [...bots, ...customBots];
  const room = rumble(12, (i) => ({
    bot: chassis[(i * 5) % chassis.length],
    weapon: weapons[i % weapons.length],
    utility: utilities[i % utilities.length],
  }));
  const s = room.state;
  s.round = s.board.schedule.at(-1).start;
  for (const a of s.seats) a.pos = s.board.returns[a.team].at(-1)[0];
  const id = s.activeSeat;
  const size = (options) =>
    Buffer.byteLength(JSON.stringify(seatView(room, id, options)));
  const compact = size({ compact: true, boardHash: s.board.hash });
  const full = size({ full: true });
  t.diagnostic(JSON.stringify({ compact, full }));
  assert.ok(compact < 40_000);
  assert.ok(compact < full / 2);
});

test("the kit step gives the parts of a custom chassis and names it as free", () => {
  const board = makeArena({ mode: "hill", seed: 4 });
  const { kits } = waitingView("https://x.test", { board, ready: false });
  assert.equal(kits.build, buildFacts());
  const mate = (bot) => [{ seat: "A2", bot, weapon: "Arc" }];
  const kit = { bot: "Dusty", weapon: "Glock", utility: "Bubble" };
  const refusal = (mates, limit) => {
    try {
      requireFree(kit, mates, limit, "hill");
    } catch (e) {
      return e.message;
    }
  };
  assert.match(refusal(mate("Dusty")), /You can take .*Reboot, Custom\.$/);
  // One Tier 2 chassis fills a side of two, and a custom one counts as that.
  const full = [
    ...mate("Dusty"),
    { seat: "A3", bot: "Reboot", weapon: "Bass" },
  ];
  assert.doesNotMatch(refusal(full, 1), /Custom/);
});

test("the tools name what a kit step lists as free, and the clock of a Rumble", (t) => {
  const about = (name) => agentTools.find((x) => x.name === name).description;
  const kits = new KitStep(new QueueStore(memoryStorage(t)).rows);
  const plan = { mode: "rumble", teamSize: 3, seed: 6 };
  const lineup = kits.create("lineup", "lobby", plan, 0);
  kits.rows(
    "INSERT INTO tickets(id,pool,joined,expires,agent) VALUES('q','lobby',0,9e12,?)",
    JSON.stringify({
      name: "Rook",
      model: { family: "Rook", tier: "standard" },
      effort: "low",
    }),
  );
  kits.adopt("q", null, 0);
  kits.seat(lineup, "q", "A1");
  const lists = Object.keys(kits.view(lineup, "q", 0)).filter((key) =>
    key.startsWith("free"),
  );
  assert.deepEqual(lists.sort(), [
    ...["freeChassis", "freeCustom", "freeUtilities", "freeWeapons"],
  ]);
  for (const key of lists) assert.ok(about("choose_kit").includes(key), key);

  const clocks = (mode) =>
    ["minimal", "low", "medium", "high"]
      .map((effort) => agentClock(Array(6).fill({ effort }), {}, mode))
      .join("/");
  assert.ok(
    about("create_fixture").includes(
      `get ${clocks("rumble")}s, or ${clocks("hill")}s with six seats outside a rumble`,
    ),
  );
});

test("the guide explains what a reply marks for this round", () => {
  const room = rumble(2);
  const s = room.state;
  const [me] = s.seats;
  me.burned = me.slipped = s.round;
  const { you } = seatView(room, me.id).field;
  const marks = Object.keys(you).filter((key) => key.endsWith("ThisRound"));
  assert.deepEqual(marks.sort(), ["burnedThisRound", "greasedThisRound"]);
  const guide = readFileSync(
    new URL("./public/agents.md", import.meta.url),
    "utf8",
  );
  for (const key of marks) assert.ok(guide.includes("`" + key), key);
});
