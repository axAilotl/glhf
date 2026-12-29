// The setup of a practice match, and the link that opens one.
import test from "node:test";
import assert from "node:assert/strict";
import { matchModes } from "./arenas.js";
import { changeArena, presetArena } from "./arena-setup.js";
import { createPractice } from "./practice-room.js";
import {
  changeSetup,
  checkSetup,
  firstSetup,
  kitSeats,
  linkQuery,
  readLink,
  roomSetup,
} from "./practice-setup.js";
import { rosterFor, sizesFor } from "./roster.js";
import "./test-worker.js";

const { routeArena } = await import("./arena-worker.js");
const link = (text) => readLink(new URLSearchParams(text));
const inMode = (mode, teamSize, setup = firstSetup()) =>
  changeSetup(setup, { board: presetArena(mode, teamSize), teamSize });
const jobs = ({ others }) => others.map((o) => o.plays);

test("the first setup and every mode and size start without another choice", () => {
  assert.equal(firstSetup().others.length, 1);
  for (const mode of Object.keys(matchModes))
    for (const n of sizesFor(mode)) {
      const setup = inMode(mode, n);
      const { room } = createPractice(roomSetup(setup)).save();
      assert.equal(room.state.phase, "playing", mode + n);
      assert.equal(room.state.seats.length, setup.others.length + 1);
    }
});

test("a link opens the same setup in every mode and size", () => {
  const kit = {
    bot: "Custom:hover:small:none",
    weapon: "Gauss",
    utility: "Portal",
  };
  for (const mode of Object.keys(matchModes))
    for (const n of sizesFor(mode)) {
      const rolled = inMode(mode, n);
      const seeded = changeArena(rolled.board, "seed", 777);
      const board = changeArena(seeded, "theme", "space");
      const setup = changeSetup(rolled, { board, kit });
      const back = link(linkQuery(setup).toString());
      assert.equal(back.board.hash, setup.board.hash, mode + n);
      for (const key of ["teamSize", "kit", "others"])
        assert.deepEqual(back[key], setup[key]);
    }
  const crew = firstSetup();
  const theirs = { bot: "Otto", weapon: "Boomer", utility: "Magnet" };
  crew.others = [{ id: "B1", plays: "still", kit: theirs }];
  assert.deepEqual(link(linkQuery(crew).toString()).others, crew.others);
});

test("a short link keeps the defaults, and other addresses are no link", () => {
  const { board, teamSize, others } = link("mode=dom&others=still&B2=none");
  assert.deepEqual([board.mode, teamSize], ["dom", 2]);
  assert.deepEqual(
    others.map((o) => o.id + " " + o.plays),
    ["B1 still", "A2 still", "B2 none"],
  );
  for (const [text, size] of [
    ["recipe=merger", 2],
    ["mode=hill&size=large", 2],
    ["seed=9", 1],
    ["mode=escort", 2],
  ])
    assert.equal(link(text).teamSize, size, text);
  assert.throws(() => link("size=large&players=2"), /Duels/);
  assert.equal(link(""), null);
  assert.equal(link("utm_source=x"), null);
});

test("a link with a bad value is refused in one short line", () => {
  for (const bad of [
    "mode=chess",
    "mode=toString",
    "mode=hill&players=5",
    "mode=rumble&players=13",
    "players=x",
    "mode=dom&recipe=constructor",
    "mode=dom&theme=moon",
    "mode=dom&size=huge",
    "seed=-1",
    "seed=1.5",
    "seed=",
    "kit=Dusty,Banana,Bubble",
    "kit=Dusty",
    "kit=Custom:spider:small:heavy,Glock,Bubble",
    "mode=rumble&kit=Dusty,Glock,Hotfix",
    "others=dance",
    "others=toString",
    "C1=still",
    "mode=rumble&others=none",
    "mode=drill&A2=none",
    "mode=escort&others=still",
    "mode=dom&A2=computer,Dusty,Glock,Bubble&kit=Dusty,Boomer,Bubble",
  ])
    assert.throws(
      () => link(bad),
      (e) => e.message.length < 200 && !e.message.includes("\n"),
      bad,
    );
});

test("a refused number of robots or seed says what a link can have", () => {
  for (const [bad, reason] of [
    ["players=99", "Standing Meeting takes 2, 4 or 6 players."],
    ["mode=rumble&players=99", "Royal Rumble takes 2 to 12 players."],
    ["mode=escort&players=5", "Last Bus takes 2 players."],
    ["seed=abc", "The map seed must be a whole number from 0 to 4294967295."],
    ["seed=1e99", "The map seed must be a whole number from 0 to 4294967295."],
  ])
    assert.throws(() => link(bad), { message: reason });
});

test("a painted map has no link but survives being saved here", () => {
  const setup = firstSetup();
  const board = structuredClone(setup.board);
  board.title = "My loading dock";
  board.repairs = [];
  const painted = checkSetup({ ...setup, board, customBoard: true });
  assert.equal(linkQuery(painted), null);
  const back = checkSetup(JSON.parse(JSON.stringify(painted)));
  assert.equal(back.board.hash, painted.board.hash);
  assert.equal(back.customBoard, true);
});

test("a change of mode or size keeps what still fits", () => {
  const still = inMode("hill", 2);
  still.others = still.others.map((o) => ({ ...o, plays: "still" }));
  assert.deepEqual([...new Set(jobs(inMode("dom", 3, still)))], ["still"]);
  assert.deepEqual(jobs(inMode("escort", 2, still)), ["computer"]);
  const others = still.others.map((o) => ({ ...o, plays: "none" }));
  const rumble = inMode("rumble", 4, { ...still, others });
  assert.ok(jobs(rumble).every((p) => p === "computer"));
  const healer = { bot: "Dusty", weapon: "Glock", utility: "Hotfix" };
  const { kit } = inMode("rumble", 4, { ...still, kit: healer });
  assert.notEqual(kit.utility, "Hotfix");
  assert.equal(kit.weapon, "Glock");
});

test("the player's kit comes before a kit chosen for a teammate", () => {
  const kit = { bot: "Otto", weapon: "Boomer", utility: "Magnet" };
  const setup = inMode("hill", 2);
  const others = setup.others.map((o) => ({ ...o, kit }));
  const next = changeSetup(setup, { others, kit: { ...kit, bot: "Dusty" } });
  assert.deepEqual(rosterFor("hill", 2), ["A1", "B1", "A2", "B2"]);
  assert.deepEqual(
    kitSeats(next).map((a) => a.ready),
    [true, true, false, false],
  );
});

test("the Practice page is served like Multiplayer", async () => {
  const env = { ASSETS: { fetch: async () => new Response("<main>") } };
  const get = (path) => {
    const url = new URL(path, "http://glhf.test");
    return routeArena(new Request(url), env, url);
  };
  for (const path of ["/practice", "/practice/", "/practice?highlights"]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.equal(await response.text(), "<main>");
  }
  assert.equal((await get("/multiplayer?highlights")).status, 302);
  assert.equal(await get("/practices"), undefined);
});
