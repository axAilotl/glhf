import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeArena } from "./arenas.js";
import { generateMission } from "./mission-generator.js";

// Published seeds are promises. These digests were recorded before grand and
// ridge arrived and cover complete boards, not just the board's own hash.
// A change here means someone's shared seed now builds a different map.
const digest = (boards) =>
  createHash("sha256")
    .update(JSON.stringify(boards))
    .digest("hex")
    .slice(0, 16);
const densities = ["light", "normal", "dense"];

const arenas = {
  "packing/hill/compact": "9d3d9c3c0994397b",
  "packing/hill/large": "df2728a8cac4d912",
  "packing/dom/compact": "50c99ac8cb3913a8",
  "packing/dom/large": "6770fdd9756f3d8b",
  "merger/ctf/compact": "429c16cd97939089",
  "merger/ctf/large": "685a3d4f0ddc032e",
  "merger/dom/compact": "39d4834635425997",
  "merger/dom/large": "0c1a05eff050c8eb",
  "merger/hill/compact": "740ae22519cc5142",
  "merger/hill/large": "8de01efefc3aaf77",
  "duty/dom/compact": "79d9088f824536c4",
  "duty/dom/large": "9bf192151f82139e",
  "duty/ctf/compact": "54e91427988bc2d3",
  "duty/ctf/large": "7e17a72e51a5762b",
  "duty/hill/compact": "b6750c2a59193366",
  "duty/hill/large": "b424c2ceb5d66662",
  "bus/escort/compact": "57af05a777ad83d4",
  "bus/escort/large": "c167ab351f25111c",
};
const missions = {
  "warehouse/1": "d238b82c0b33b658",
  "warehouse/2": "bb3a4e260441a566",
  "server/1": "681c08c4b0acf070",
  "server/2": "e7c40041c8de0d92",
  "diner/1": "17fcdc04c1328db6",
  "diner/2": "28eb5df2206204b7",
  "desert/1": "ec1070a9c0dfbcf2",
  "desert/2": "10e56da78e5f2c71",
  "office/1": "3cb0b6f563a88872",
  "office/2": "c5b21d26a6182d83",
  "city/1": "74817344220986f7",
  "city/2": "c990ab4fc9e4cfc3",
};

for (const [key, expected] of Object.entries(arenas))
  test("existing seeds still build the same " + key, () => {
    const [recipe, mode, size] = key.split("/");
    const boards = densities.flatMap((density) =>
      [0, 1, 7, 0xffffffff].map((seed) =>
        makeArena({ recipe, mode, size, density, seed }),
      ),
    );
    const base = boards[2];
    boards.push(makeArena({ ...base, base, seed: 107, locks: [3] }));
    assert.equal(digest(boards), expected);
  });

for (const [key, expected] of Object.entries(missions))
  test("existing solo seeds still build the same " + key, () => {
    const [theme, floors] = key.split("/");
    const boards = densities.flatMap((density) =>
      [0, 1, 7, 0xffffffff].map((seed) =>
        generateMission({ theme, floors: Number(floors), density, seed }),
      ),
    );
    assert.equal(digest(boards), expected);
  });
