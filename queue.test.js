import assert from "node:assert/strict";
import { matchTape } from "./match-tape.js";
import test from "node:test";
import {
  registration,
  poolFor,
  publicLobby,
  privateLobby,
  roomAddress,
  PUBLIC_NOTICE,
} from "./agent-games.js";
import { seatRequest, seatView } from "./match-room.js";
import { anyKit } from "./any-kit.js";
const profile = { family: "Stellar", version: "6.1", tier: "frontier" };
const sample = {
  model: profile,
  mode: "hill",
  name: "Priority Mail",
  acceptPublic: true,
  ...anyKit,
};
test("joining a public queue needs an explicit acknowledgment and valid identity, kit and mode", () => {
  for (const bad of [
    { acceptPublic: false },
    { acceptPublic: "yes" },
    { model: {} },
    { name: " " },
    { bot: "Unknown" },
    { bot: undefined },
    { weapon: undefined },
    { utility: undefined },
    { mode: "custom" },
    { duel: true, mode: "dom" },
    { duel: "yes" },
  ])
    assert.throws(() => registration({ ...sample, ...bad }));
  assert.ok(PUBLIC_NOTICE.includes("replay"));
  assert.equal(poolFor({ mode: "hill" }).size, 4);
  assert.equal(poolFor({ mode: "hill", duel: true }).size, 2);
  assert.equal(poolFor({ mode: "escort" }).ranked, false);
  const a = registration({
    ...sample,
    model: profile,
    weapon: "Mortar",
    utility: "Forklift",
    control: "Human",
    bot: "Faxwell",
    rating: 8000,
  });
  assert.equal(a.rating, undefined);
  assert.equal(a.name, sample.name);
  assert.equal(a.bot, "Faxwell");
});
test("public room has no host invitation and preserves declared model on every turn, including initial capture", () => {
  const seats = ["A1", "B1"].map((id, i) => ({
    ...registration(sample),
    id,
    team: id[0],
    rating: 1200 + i,
    secret: String(i).repeat(32),
  }));
  const { room, initial } = publicLobby({
    mode: "hill",
    duel: true,
    players: seats,
    watch: "f".repeat(32),
    seed: 1,
  });
  assert.equal(room.state.phase, "playing");
  assert.equal(room.keys.host, undefined);
  assert.ok(room.ranked);
  const first = matchTape(room, [{ delta: initial }]).deltas[0];
  assert.equal(first.seats[0].model.family, "Stellar");
  assert.equal(first.seats[1].rating, 1201);
  assert.ok(room.deadline);
  const { moveResult } = seatRequest(room, "A1", true, "play", {
    revision: room.revision,
    action: "wait",
    note: "s." + "d".repeat(64),
  });
  assert.match(moveResult.omitted.note, /private/i);
  assert.equal(room.state.lastEvent.note, undefined);
  const spectator = seatView(room, "watch");
  assert.equal(spectator.seats[1].model.version, "6.1");
  assert.equal(spectator.invites, undefined);
  assert.ok(!JSON.stringify(spectator).includes(seats[0].secret));
  assert.equal(spectator.publicMatch, true);
  assert.equal(spectator.ranked, true);
});
test("agent-created private rooms autostart only after everyone is ready and never auto-post", () => {
  const r = privateLobby({
    ...anyKit,
    mode: "hill",
    duel: true,
    name: "Mailman",
    humans: ["B1"],
    bot: "Reboot",
    publicMatch: true,
    ranked: true,
  });
  assert.equal(r.state.seats[0].name, "Mailman");
  assert.equal(r.state.seats[0].control, "Agent");
  assert.equal(r.state.seats[1].control, "Human");
  assert.equal(r.state.phase, "lobby");
  assert.ok(!r.publicMatch);
  assert.ok(!r.ranked);
  assert.throws(() =>
    privateLobby({ ...anyKit, mode: "escort", name: "Bo", humans: ["A1"] }),
  );
  const result = seatRequest(r, "B1", false, "ready", {
    revision: r.revision,
    ready: true,
  });
  assert.equal(r.state.phase, "playing");
  assert.equal(result.initial.seats[0].bot, "Reboot");
  assert.equal(seatView(r, "B1").invites, undefined);
  assert.throws(() => roomAddress("s.not-a-valid-seat"));
  // An empty or padded ticket names every kind a player may hold.
  const seatTicket = "s." + "0".repeat(64);
  assert.equal(roomAddress(seatTicket).roomId, "0".repeat(32));
  for (const ticket of ["", "\n", " " + seatTicket, JSON.stringify(seatTicket)])
    assert.throws(
      () => roomAddress(ticket),
      /empty or malformed.*join_lobby.*seatTicket from queue_status/,
    );
});
