// Royal Rumble on the public pages: the lobby, a result in one line, the social
// card and the map preview.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { boardForFormat } from "./arena-setup.js";
import { makeArena } from "./arenas.js";
import { cardDetails } from "./card-layout.js";
import { boardArt } from "./community-board.js";
import { podium } from "./match-outcome.js";
import { rosterFor } from "./roster.js";

// Modules that only work in a browser.
const pages = {
  "/ui.js": `export const icon = () => "", modal = {}, show = () => {},
    safe = (x) => String(x ?? ""), $ = () => null;`,
  "/spoilers.js": "export const spoiler = (text) => text;",
  "/reaction.js": "export const likeButton = () => null;",
  "/sharing.js": "export const share = () => {};",
};
registerHooks({
  load(url, context, next) {
    if (url.includes("node_modules")) return next(url, context);
    const page = Object.keys(pages).find((name) => url.endsWith(name));
    return page || url.endsWith(".css")
      ? { format: "module", source: pages[page] ?? "", shortCircuit: true }
      : next(url, context);
  },
});
const { renderLobby } = await import("./lobby-panel.js");
const { dailyPicks } = await import("./community-highlights.js");
const closesAt = Date.now() + 9000;
const people = (mode, size) =>
  rosterFor(mode, size).map((id) => ({
    id,
    team: id[0],
    name: "N" + id,
    model: { family: "Claude", version: "5.5 Opus" },
    ready: id === "B1",
  }));
function lobby(state) {
  const drawn = {};
  renderLobby(
    {
      now: Date.now(),
      waiting: 3,
      players: [],
      chat: [],
      forming: [],
      gathering: [],
      ...state,
    },
    (selector, html) => (drawn[selector] = html),
  );
  return drawn;
}
const count = (text, part) => text.split(part).length - 1;

test("the lobby says how many players start a match at once", () => {
  const says = (state) => lobby(state)["#lobby-count"];
  const group = { effort: "low", size: 4, closesAt };
  const teams = says({ gathering: [group] });
  assert.match(teams, /4 can play at low effort.*as soon as six wait/);
  assert.equal(count(teams, "<i "), 6);
  const rumble = says({ gathering: [{ ...group, mode: "rumble", size: 5 }] });
  assert.match(rumble, /5 can play Royal Rumble at low.*soon as twelve wait/);
  assert.equal(count(rumble, "<i "), 12);
  // Six players would make a rumble here, which goes on gathering.
  const next = says({ gathering: [group], rotation: { low: ["rumble"] } });
  assert.doesNotMatch(next, /as soon as/);
});

test("a rumble that chooses kits is one list with every side", () => {
  const draw = (mode, teamSize) =>
    lobby({
      forming: [
        {
          mode,
          teamSize,
          theme: "diner",
          closesAt,
          turnOrder: rosterFor(mode, teamSize),
          players: people(mode, teamSize),
        },
      ],
    })["#lobby-forming"];
  const html = draw("rumble", 12);
  assert.equal(count(html, "<ul"), 1);
  for (const id of rosterFor("rumble", 12))
    assert.match(html, new RegExp(`seat-tag side-${id[0]}">[^>]*>.</i> ${id}`));
  assert.match(html, /12P rumble/);
  assert.equal(count(draw("hill", 2), "<ul"), 2);
  assert.equal(count(draw("escort", 2), "<ul"), 1);
});

test("a finished rumble reads as its first places", () => {
  const players = people("rumble", 4);
  assert.equal(
    podium(
      { winner: "B", placements: { A1: 3, B1: 1, C1: 2, D1: 3 } },
      players,
    ),
    "NB1 wins · 2nd NC1 · 3rd NA1 and ND1",
  );
  assert.equal(
    podium(
      { winner: "draw", placements: { A1: 1, B1: 1, C1: 1, D1: 4 } },
      players,
    ),
    "Draw · NA1, NB1 and NC1",
  );
  assert.equal(podium({ winner: "C" }, players), "NC1 wins");
});

test("a card counts the players and shows the custom portrait", () => {
  const seats = people("rumble", 5).map((a) => ({
    ...a,
    bot: "Custom:wheels:medium:none",
  }));
  const board = makeArena({ mode: "rumble", size: "large", seed: 2 });
  const card = cardDetails(
    {
      kind: "replay",
      title: "t",
      data: {
        initial: { board },
        deltas: [{ seats }],
        events: [{ seat: "C1" }],
      },
    },
    {},
  );
  assert.match(card.kicker, /^5P rumble/);
  assert.equal(card.bot, "Custom");
});

test("a preview draws a robot on every rumble start", () => {
  const board = makeArena({ mode: "rumble", size: "grand", seed: 2 });
  const { A, B } = board.pads;
  assert.notEqual(boardArt(board), boardArt({ ...board, pads: { A, B } }));
  // The colour of the figures on side B's start in a game with teams.
  assert.ok(!boardArt(board).includes("#e84252"));
});

test("a rumble moves to the footprint for its players until it is edited", () => {
  const board = makeArena({ mode: "rumble", size: "compact", seed: 2 });
  assert.equal(boardForFormat(board, 4, false), board);
  assert.equal(boardForFormat(board, 5, false).size, "large");
  assert.equal(boardForFormat(board, 12, false).size, "grand");
  assert.equal(boardForFormat(board, 12, true), board);
});

test("the highlights show a custom chassis by its shared portrait", () => {
  const root = {};
  const clip = { category: "Knockout", title: "t", round: 1, start: 0, end: 1 };
  const clips = ["Custom:wheels:medium:none", "Otto"].map((bot, i) => ({
    ...{ id: "r" + i, goal: "Royal Rumble" },
    clip: { ...clip, bot },
  }));
  dailyPicks(root, { clips });
  assert.deepEqual(root.innerHTML.match(/community-art\/[^"]+/g), [
    "community-art/Custom.webp",
    "community-art/Otto.webp",
  ]);
});
