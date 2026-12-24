import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { publicLobby } from "./agent-games.js";
import { anyKit } from "./any-kit.js";
import { drawMap, publicMap } from "./open-lobby.js";
import { rosterFor } from "./roster.js";
import { generator, makeArena, normalizeArena, recipes } from "./arenas.js";
import { LAYERS } from "./board.js";
import { arenaGraph, flood, tileIndex } from "./board-size.js";
import { chassis } from "./catalog.js";
import { convertMode } from "./foundry/convert.js";
import { toggleRoom } from "./foundry/paint.js";
import { lockAt, lockedRooms } from "./foundry/recipes.js";
import { surveyor, trips } from "./foundry/survey.js";
import { drafts, sweep } from "./foundry/sweep.js";
import { twin, twinHeading } from "./foundry/symmetry.js";
import { courierStats, jump } from "./match-kit.js";
import { lobbyState, seatRequest } from "./match-room.js";

// GLHF_SWEEP=1000 node --test foundry-draft.test.js runs the longer local pass.
const count = process.env.GLHF_SWEEP === "1000" ? 200 : 6;
const ceiling = { hill: 20, ctf: 30, dom: 25 };
const draft = (recipe, mode, size, seed, more) =>
  makeArena({
    recipe,
    mode,
    size,
    seed,
    generatorVersion: generator,
    ...more,
  });
const boards = (seeds) =>
  drafts.flatMap(([recipe, mode, size]) =>
    seeds.map((seed) => draft(recipe, mode, size, seed)),
  );
const sorted = (list) => list.map(String).sort();
const label = (b) => [b.recipe, b.mode, b.size, b.seed].join("/");

for (const version of [3, generator])
  for (const [recipe, mode, size] of drafts)
    test(`Foundry ${version} · ${recipe}/${mode}/${size} · ${count} fixed seeds`, (t) => {
      const result = sweep(recipe, mode, size, count, version);
      t.diagnostic(JSON.stringify(result));
      assert.equal(result.refused, 0);
      for (const cap of Object.keys(result.caps))
        assert.ok(Number(cap) <= ceiling[mode], cap + " rounds");
    });

// Published seeds are promises here too. See foundry-golden.test.js.
const golden = {
  3: {
    "packing/hill/compact": "dcff5d866f21231a",
    "packing/dom/large": "548b9ad5b3fda771",
    "merger/ctf/grand": "69876e2267e673af",
    "merger/dom/compact": "452452dde9a40bd9",
    "merger/hill/large": "65c80161f60a181d",
    "duty/dom/grand": "2b4216dcd881977c",
    "duty/ctf/compact": "f846e54bd8380fd3",
    "duty/hill/large": "bb275d01d20d517c",
    "ridge/hill/grand": "5df3773952a79d7d",
    "ridge/dom/compact": "7f4458d5acf2c197",
    "ridge/ctf/large": "e08fe1f58b998801",
    "carousel/dom/grand": "f78578243449800e",
    "carousel/hill/compact": "cc2339df84ba8448",
    "carousel/ctf/large": "8f1ceab9bb7f1d95",
  },
  4: {
    "packing/hill/compact": "0274df5bc366e36a",
    "packing/dom/large": "65afb70019a47c34",
    "merger/ctf/grand": "35573a3a1b103233",
    "merger/dom/compact": "f2695fb3fe36fd5d",
    "merger/hill/large": "b2edb38db8d7b47e",
    "duty/dom/grand": "8969f22a0b71d7fc",
    "duty/ctf/compact": "4e9bd1a268da560e",
    "duty/hill/large": "2feaf74343a55573",
    "ridge/hill/grand": "3121bbf965ebdf56",
    "ridge/dom/compact": "49ec9d9705e3097d",
    "ridge/ctf/large": "b511c7e483a9edc1",
    "carousel/dom/grand": "1fc179c9b7350614",
    "carousel/hill/compact": "b19fefb2009a9e7d",
    "carousel/ctf/large": "b1e211992c3b0234",
  },
  // The other sizes build the tiles of version 4. See grand-pace.test.js.
  5: {
    "merger/ctf/grand": "36ed59878272b6c9",
    "duty/dom/grand": "06edf6181bd354a7",
    "ridge/hill/grand": "5f1e116892417b37",
    "carousel/dom/grand": "f0c2cbf98bb924ce",
  },
};
for (const [version, digests] of Object.entries(golden))
  test(`version ${version} seeds still build the same boards`, () => {
    for (const [key, expected] of Object.entries(digests)) {
      const [recipe, mode, size] = key.split("/");
      const list = ["light", "normal", "dense"].flatMap((density) =>
        [2, 7, 0xffffffff].map((seed) =>
          draft(recipe, mode, size, seed, {
            density,
            generatorVersion: Number(version),
          }),
        ),
      );
      const digest = createHash("sha256")
        .update(JSON.stringify(list))
        .digest("hex")
        .slice(0, 16);
      assert.equal(digest, expected, version + " " + key);
    }
  });

test("a request names the generator it wants", () => {
  const o = { recipe: "packing", mode: "hill", seed: 7 };
  const original = makeArena(o);
  assert.equal(original.generatorVersion, 2);
  for (const generatorVersion of [0, 1, 2])
    assert.deepEqual(makeArena({ ...o, generatorVersion }), original);
  for (const generatorVersion of [3, generator])
    assert.equal(
      makeArena({ ...o, generatorVersion }).generatorVersion,
      generatorVersion,
    );
  for (const generatorVersion of [generator + 1, -1, "3"])
    assert.throws(() => makeArena({ ...o, generatorVersion }), /version/);
  // The presets and Last Bus have one generator each.
  for (const mode of ["hill", "dom", "ctf", "escort"])
    for (const seed of mode === "escort" ? [1, 5] : [1])
      assert.deepEqual(
        makeArena({ mode, seed, generatorVersion: generator }),
        makeArena({ mode, seed }),
      );
});

test("each half of a map is the other's twin, ground and objectives included", () => {
  for (const b of boards([2, 3])) {
    const at = label(b);
    for (const k of LAYERS.filter((k) => k !== "voids" || b.recipe !== "ridge"))
      assert.deepEqual(
        sorted(b[k]),
        sorted(b[k].map((p) => twin(b, p))),
        at + " " + k,
      );
    assert.deepEqual(
      sorted(b.rubble ?? []),
      sorted((b.rubble ?? []).map((p) => twin(b, p))),
      at,
    );
    const heading = ({ at, dir }) => String([at, dir]);
    assert.deepEqual(
      (b.belts ?? []).map(heading).sort(),
      (b.belts ?? [])
        .map((e) => heading({ at: twin(b, e.at), dir: twinHeading(b, e.dir) }))
        .sort(),
      at,
    );
    if (b.teamRamps)
      assert.deepEqual(
        sorted(b.teamRamps.A),
        sorted(b.teamRamps.B.map((p) => twin(b, p))),
        at,
      );
  }
});

test("every chassis can walk to every objective, as far as its rivals do", () => {
  for (const b of boards([4, 5]))
    for (const bot of Object.keys(chassis)) {
      const at = label(b) + " " + bot;
      const walk = (team) => {
        const graph = arenaGraph(b, bot, [], team);
        return b.pads[team].map((pad) => {
          const { dist } = flood(graph, [tileIndex(b, pad)]);
          const to = (tiles) => {
            const all = tiles.map((p) => dist[tileIndex(b, p)]);
            assert.ok(
              all.every((d) => d >= 0 || all.length > 1),
              at,
            );
            return Math.min(...all.filter((d) => d >= 0));
          };
          if (b.mode !== "ctf") return b.zones.map((z) => to(z.tiles));
          const other = team === "A" ? "B" : "A";
          return [to([b.flags[other]]), to([b.chutes[team]])];
        });
      };
      const A = walk("A"),
        B = walk("B");
      assert.ok([...A, ...B].flat().every(Number.isFinite), at);
      for (const [i, seat] of A.entries()) {
        // Branches and parcels swap sides. Everyone shares the first meeting.
        const theirs = b.mode === "dom" ? [...B[i]].reverse() : B[i];
        const legs = b.mode === "hill" ? 1 : seat.length;
        for (let k = 0; k < legs; k++)
          assert.ok(Math.abs(seat[k] - theirs[k]) <= 1, at + " seat " + i);
      }
    }
});

test("seeds share out the features instead of repeating one plan", (t) => {
  const list = boards([6, 7, 8]);
  const share = (test) => list.filter(test).length / list.length;
  const found = {
    turned: share((b) => b.symmetry === "turn"),
    rubble: share((b) => b.rubble?.length),
    belts: share((b) => b.belts?.length),
    teamRamps: share((b) => b.teamRamps),
    stairs: share((b) => b.stairs.length),
    ladders: share((b) => b.ladders.length),
  };
  t.diagnostic(JSON.stringify(found));
  for (const [name, part] of Object.entries(found))
    assert.ok(part > 0.15 && part < 0.85, name + " " + part);
  assert.ok(new Set(list.map((b) => b.theme)).size > 4);
});

test("a flight of its own pays somewhere on almost every current map", (t) => {
  // Rounds Overhead saves by jumping, best trip for either kind of map.
  const pays = (b) => {
    const { maxMoves: speed } = courierStats(jump.bot);
    const s = surveyor(b, { bot: jump.bot, speed, team: "A" });
    const on = { drops: true, belts: true };
    return trips(b)
      .filter((trip) => trip.team === "A")
      .some(
        (trip) => s.rounds(trip, { ...on, flight: jump }) < s.rounds(trip, on),
      );
  };
  const share = (generatorVersion) => {
    const list = drafts.flatMap(([recipe, mode, size]) =>
      [100, 101, 102, 103].map((seed) =>
        draft(recipe, mode, size, seed, { generatorVersion }),
      ),
    );
    return list.filter(pays).length / list.length;
  };
  const [before, now] = [3, generator].map(share);
  t.diagnostic(JSON.stringify({ before, now }));
  assert.ok(now > 0.93 && now > before);
});

test("a locked room on a turned map keeps its tiles and its twin's", () => {
  const base = [2, 3, 4, 5, 6, 7]
    .map((seed) => draft("duty", "dom", "large", seed))
    .find((b) => b.symmetry);
  toggleRoom(base, [2, 2]);
  assert.ok(lockedRooms(base).size > 1);
  const held = lockAt(base);
  const b = makeArena({ ...base, base, seed: base.seed + 1 });
  assert.equal(b.generatorVersion, generator);
  assert.equal(b.symmetry, "turn");
  for (const k of LAYERS)
    assert.deepEqual(sorted(b[k].filter(held)), sorted(base[k].filter(held)));
  assert.deepEqual(b.zones, base.zones);
  assert.notDeepEqual(b.walls, base.walls);
  assert.deepEqual(normalizeArena(b), b);
});

test("drafted terrain changes mode in place", () => {
  for (const [recipe, r] of Object.entries(recipes)) {
    if (!r.themes) continue;
    for (const from of r.modes)
      for (const to of ["hill", "dom", "ctf", "escort"]) {
        if (from === to) continue;
        const board = draft(recipe, from, "large", 4);
        const b = convertMode(board, to);
        const at = label(board) + " to " + to;
        assert.equal(b.mode, to, at);
        for (const k of ["walls", "crates", "voids", "elevators"])
          assert.deepEqual(b[k], board[k], at);
        // Last Bus has no teams to keep off a ramp.
        const ramps = Object.values(board.teamRamps ?? {}).flat();
        if (to === "escort")
          assert.deepEqual(
            sorted(b.ramps),
            sorted([...board.ramps, ...ramps]),
            at,
          );
        assert.deepEqual(normalizeArena(b), b, at);
      }
  }
});

test("the open lobby draws every recipe that plays its mode", () => {
  // Any fixed sequence will do. The draw only needs numbers from 0 to 1.
  let n = 7;
  const random = () => (n = (n * 48271) % 2147483647) / 2147483647;
  const draws = (mode, teamSize, count) =>
    Array.from({ length: count }, () => {
      const plan = drawMap(mode, teamSize, random);
      const board = makeArena(publicMap(plan));
      const { room } = publicLobby({
        ...plan,
        players: rosterFor(mode, teamSize).map((id) => ({
          id,
          team: id[0],
          name: id,
          rating: 1200,
          secret: "0".repeat(32),
          model: { family: "Example", version: "1", tier: "small" },
          ...anyKit,
        })),
        watch: "f".repeat(32),
      });
      // The kit step shows the board that is played.
      assert.equal(room.state.board.hash, board.hash);
      return board;
    });
  const teams = draws("hill", 2, 30);
  assert.equal(new Set(teams.map((b) => b.recipe)).size, 5);
  const duels = draws("hill", 1, 4);
  assert.ok(duels.every((b) => b.recipe === "packing"));
  for (const b of [...teams, ...duels])
    assert.deepEqual([b.generatorVersion, b.size], [generator, "compact"]);
  for (const mode of ["hill", "ctf", "dom"])
    for (const b of draws(mode, 3, 4)) assert.equal(b.size, "grand");
  assert.ok(draws("escort", 2, 3).every((b) => b.recipe === "bus"));
});

test("a host's new layout is current unless it asks for the original", () => {
  const r = lobbyState({ board: makeArena({ mode: "dom" }) });
  const roll = (generate) =>
    seatRequest(r, "host", false, "edit_map", {
      revision: r.revision,
      generate,
    }).mapPreview;
  assert.equal(roll({ seed: 42 }).generatorVersion, generator);
  assert.deepEqual(
    roll({ seed: 42, generatorVersion: 2 }),
    makeArena({ mode: "dom", seed: 42 }),
  );
});
