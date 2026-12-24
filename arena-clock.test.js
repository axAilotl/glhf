// Clock version 2: a Capture drawn from now on lasts 20 rounds. Boards from
// before keep their clock, their hash and their fields.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { privateLobby, publicLobby } from "./agent-games.js";
import { fixtureDigest, masterDigest } from "./agent-identity.js";
import { anyKit, seatKit } from "./any-kit.js";
import { boardForFormat, changeArena, presetArena } from "./arena-setup.js";
import { clockVersion, shortCapture } from "./arena-clock.js";
import { generator, makeArena, newMap, normalizeArena } from "./arenas.js";
import { convertMode } from "./foundry/convert.js";
import { presetMap, recipes } from "./foundry/recipes.js";
import { lobbyEntry } from "./lobby-protocol.js";
import { createMatch } from "./match.js";
import { foundryGeneration } from "./match-protocol.js";
import { lobbyState, seatRequest } from "./match-room.js";
import { normalizeMatchTape } from "./match-tape.js";
import { QueueStore } from "./matchmaking-store.js";
import { drawMap, publicMap } from "./open-lobby.js";
import { clockFor, priceArena } from "./route-budget.js";
import { memoryStorage } from "./test-storage.js";

const draw = (options) => makeArena(newMap(options));
const saved = (board) => JSON.parse(JSON.stringify(board));
const captures = Object.keys(recipes).filter((name) =>
  recipes[name].modes.includes("ctf"),
);
const isShort = (board) => {
  assert.equal(board.mode, "ctf");
  assert.equal(board.clockVersion, clockVersion);
  assert.equal(board.roundCap, shortCapture);
};
const isOld = (board) => {
  assert.ok(!("clockVersion" in board));
  const [leg] = board.price.legs;
  assert.equal(board.roundCap, Math.max(20, Math.ceil(1.75 * leg)));
};

test("a new Capture has 20 rounds on the tiles the seed always had", () => {
  let shorter = 0;
  for (const recipe of captures)
    for (const size of ["compact", "large", "grand"])
      for (const seed of [2, 7]) {
        const options = { mode: "ctf", recipe, size, seed };
        const now = draw(options);
        const before = makeArena({ ...options, generatorVersion: generator });
        isShort(now);
        isOld(before);
        shorter += before.roundCap - now.roundCap;
        // Every courier can still make a whole capture, with rounds to spare.
        for (const [out, back] of Object.values(priceArena(now).byBot).flat())
          assert.ok(out + back + 3 <= now.roundCap);
        const { hash, roundCap, clockVersion, ...tiles } = now;
        const { hash: old, roundCap: cap, ...rest } = before;
        assert.deepEqual(tiles, rest);
        assert.notEqual(hash, old);
        assert.deepEqual(normalizeArena(saved(now)), now);
        assert.equal(createMatch(now, seats).roundCap, shortCapture);
      }
  assert.ok(shorter > 50, shorter + " rounds");
});
const seats = ["A1", "B1", "A2", "B2"].map((id) => ({
  ...{ id, team: id[0], name: id, control: "Agent" },
  ...{ bot: "Dusty", weapon: "Slime", utility: "Bubble" },
}));

test("the routes a Capture may have are judged as before", () => {
  for (let leg = 0; leg <= 17; leg++) {
    assert.ok(clockFor("ctf", [leg]).roundCap <= 30);
    assert.equal(clockFor("ctf", [leg], 2).roundCap, 20);
  }
  for (const version of [undefined, 1, 2])
    assert.throws(() => clockFor("ctf", [18], version), /32 rounds/);
});

test("every place that starts a match draws the short clock", () => {
  for (const recipe of captures) isShort(presetArena("ctf", 2, recipe));
  const setup = presetArena("ctf", 2);
  isShort(changeArena(setup, "seed", 77));
  isShort(changeArena(presetArena("dom", 2, "merger"), "mode", "ctf"));
  const small = draw({ mode: "ctf", recipe: "duty", size: "compact" });
  isShort(boardForFormat(small, 3, false));
  for (const teamSize of [2, 3]) {
    const plan = drawMap("ctf", teamSize, () => 0.4);
    isShort(makeArena(publicMap(plan)));
    isShort(makeArena(publicMap({ mode: "ctf", teamSize, seed: 4021 })));
  }
  const room = lobbyState({
    hostSeat: null,
    generate: { mode: "ctf", seed: 9 },
  });
  isShort(room.state.board);
  const ask = (name, args) =>
    seatRequest(room, "host", false, name, {
      revision: room.revision,
      ...args,
    });
  ask("configure", { generate: { mode: "ctf", seed: 12 } });
  isShort(room.state.board);
  isShort(ask("edit_map", { generate: { seed: 13 } }).mapPreview);
});

// The board of the room that opens once every player has a kit.
function opened(q, tickets, now) {
  for (const id of tickets) q.checkIn(id, now);
  q.advance(now);
  for (const id of tickets)
    q.choose(id, seatKit(q.status(id, now).selfSeat), now);
  const [game] = q.advance(now);
  const { room } = publicLobby(game);
  q.started(game.id, now);
  assert.equal(room.state.roundCap, room.state.board.roundCap);
  return room.state.board;
}
const player = (name) =>
  lobbyEntry({
    name,
    model: { family: "Open", tier: "standard" },
    effort: "low",
    acceptPublic: true,
  });

test("the Foundry's preset is seed 1 as it always was, with the short clock", () => {
  for (const [recipe, { modes }] of Object.entries(recipes))
    for (const mode of modes) {
      const now = makeArena(presetMap(recipe, mode));
      const before = makeArena({ recipe, mode, seed: 1 });
      if (mode !== "ctf") {
        assert.equal(now.hash, before.hash);
        continue;
      }
      isShort(now);
      const { hash, roundCap, clockVersion, ...tiles } = now;
      const { hash: old, roundCap: cap, ...rest } = before;
      assert.deepEqual(tiles, rest);
    }
});

test("sessions, fixtures and private rooms open a Capture on the short clock", async (t) => {
  const q = new QueueStore(memoryStorage(t));
  const key = "g." + "7".repeat(64);
  const seated = async (invites) =>
    Promise.all(
      invites.map(async ({ invite }, i) =>
        q.join(player("P" + i), 2, undefined, await fixtureDigest(invite)),
      ),
    );
  const args = { acceptPublic: true, teamSize: 2 };
  const session = await q.fixtures.createSession(
    {
      ...{ ...args, name: "Ref", effort: "low", codes: "places" },
      rounds: [{ mode: "ctf", seed: 4021 }],
    },
    await masterDigest(key),
    undefined,
    1,
  );
  const board = opened(q, await seated(session.invites), 3);
  isShort(board);
  assert.equal(board.seed, 4021);
  const fixture = await q.fixtures.create(
    { ...args, mode: "ctf", seed: 77, seats: [] },
    1,
  );
  const fixed = opened(q, await seated(fixture.invites), 3);
  isShort(fixed);
  assert.equal(fixed.seed, 77);
  for (const seed of [undefined, 12])
    isShort(
      privateLobby({ ...player("Host"), ...anyKit, mode: "ctf", seed }).state
        .board,
    );
});

test("a seed from an older generator keeps the clock it was published with", () => {
  for (const generatorVersion of [2, 3, 4]) {
    const options = { mode: "ctf", seed: 9, size: "grand", generatorVersion };
    const board = makeArena(options);
    isOld(board);
    assert.equal(draw(options).hash, board.hash);
    const plan = { mode: "ctf", teamSize: 3, seed: 9 };
    const drawn = { ...plan, map: { recipe: "duty", generatorVersion } };
    isOld(makeArena(publicMap(drawn)));
    const room = lobbyState({ hostSeat: null, generate: options });
    assert.equal(room.state.board.hash, board.hash);
    // And it can be asked for by name, either way.
    isShort(draw({ ...options, clockVersion: 2 }));
  }
  isOld(draw({ mode: "ctf", seed: 9, clockVersion: 1 }));
  const { clockVersion } = foundryGeneration.properties;
  assert.deepEqual(clockVersion.enum, [1, 2]);
});

test("a saved map and a recording keep their clock", () => {
  const old = makeArena({ mode: "ctf", seed: 13, generatorVersion: generator });
  assert.ok(old.roundCap > shortCapture);
  assert.deepEqual(normalizeArena(saved(old)), old);
  const room = lobbyState({ hostSeat: null, board: saved(old) });
  assert.deepEqual(room.state.board, old);
  // A new coat of paint is still the same map. So is a reroll around a lock.
  isOld(changeArena(old, "theme", "space"));
  isOld(changeArena({ ...old, locks: [3] }, "seed", 14));
  const now = draw({ mode: "ctf", seed: 13 });
  isShort(changeArena(now, "theme", "space"));
  isShort(changeArena({ ...now, locks: [3] }, "seed", 14));
  const { tape } = JSON.parse(
    gunzipSync(
      readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
    ),
  ).ctf;
  const { board } = normalizeMatchTape(tape).initial;
  assert.deepEqual(board, tape.initial.board);
  isOld(board);
});

test("the version belongs to Capture alone and cannot be made up", () => {
  for (const mode of ["hill", "dom", "escort"]) {
    const board = draw({ mode, seed: 9 });
    assert.ok(!("clockVersion" in board));
    const { hash } = makeArena({ mode, seed: 9, generatorVersion: generator });
    assert.equal(board.hash, hash);
    const named = { ...saved(board), clockVersion: 2 };
    assert.deepEqual(normalizeArena(named), board);
  }
  const board = saved(draw({ mode: "ctf", seed: 9 }));
  for (const clockVersion of [0, 3, 1.5, "2", null])
    assert.throws(
      () => normalizeArena({ ...board, clockVersion }),
      /clock version/,
    );
  assert.throws(() => draw({ mode: "ctf", clockVersion: 3 }), /clock version/);
  // Neither can its rounds.
  assert.equal(normalizeArena({ ...board, roundCap: 99 }).roundCap, 20);
  // One is what a board without the field has, so it is not written down.
  isOld(normalizeArena({ ...board, clockVersion: 1 }));
});

test("a board converted to Capture gets the clock that is asked for", () => {
  const base = draw({ mode: "dom", recipe: "duty", seed: 9 });
  isOld(convertMode(base, "ctf"));
  isShort(convertMode(base, "ctf", clockVersion));
  const capture = draw({ mode: "ctf", recipe: "duty", seed: 9 });
  assert.ok(!("clockVersion" in convertMode(capture, "hill", clockVersion)));
});
