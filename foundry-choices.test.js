import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, normalizeArena } from "./arenas.js";
import { has } from "./board.js";
import { surveyor, trips } from "./foundry/survey.js";
import { courier } from "./match-movement.js";
import { createMatch, matchOptions, playMatch } from "./match.js";

// Map quality is judged by foundry/survey.js, which times trips with its own
// small model of a turn. Play the same trips out in the real engine, trying
// every command each round, and the two have to agree.
const directions = ["north", "east", "south", "west", "climb"];

function bare(options) {
  const board = makeArena({ generatorVersion: 3, size: "compact", ...options });
  const empty = { boosts: [], ammoAt: [], boxesAt: [], repairs: [] };
  return normalizeArena({ ...board, ...empty });
}
function solo(board, bot, utility, at) {
  const seats = ["A1", "B1"].map((id) => ({
    id,
    team: id[0],
    name: id,
    bot: id === "A1" ? bot : "Dusty",
    control: "Agent",
    weapon: "Glock",
    utility,
  }));
  const s = createMatch(board, seats, "A");
  courier(s, "A1").pos = at;
  courier(s, "B1").pos = board.pads.B[2];
  return s;
}
const playing = (s) => {
  const a = courier(s, "A1");
  return String([
    a.pos,
    a.movesLeft,
    a.sprintLeft,
    a.actionsLeft,
    a.jetCharges,
    JSON.stringify(a.cooldowns),
  ]);
};
const last = (s, cmd) => {
  try {
    return playMatch(s, cmd).at(-1);
  } catch {
    return;
  }
};
// Rounds until any sequence of legal commands stands on a goal tile.
function played(board, trip, { bot, gear }) {
  const there = (s) => has(trip.to, courier(s, "A1").pos);
  let starts = [solo(board, bot, gear ?? "Bubble", trip.from[0])];
  for (let round = 1; round < 9; round++) {
    const seen = new Set(),
      queue = [...starts];
    for (const s of queue) {
      if (there(s)) return round;
      // Spending the last step ends the turn.
      if (s.activeSeat !== "A1") continue;
      const next = directions.flatMap((dir) => [
        last(s, { action: "move_path", steps: [dir] }),
        last(s, { action: "move_path", steps: [dir], allowSprint: true }),
      ]);
      if (gear && courier(s, "A1").actionsLeft)
        for (const target of matchOptions(s).targets.use_utility ?? [])
          next.push(last(s, { action: "use_utility", target }));
      for (const t of next) {
        if (!t || !courier(t, "A1").hp) continue;
        const key = playing(t);
        if (!seen.has(key)) queue.push(t);
        seen.add(key);
      }
    }
    const rested = new Map();
    for (const s of queue) {
      const t = s.activeSeat === "A1" ? last(s, { action: "wait" }) : s;
      const back = last(t, { action: "wait" });
      rested.set(playing(back), back);
    }
    starts = [...rested.values()];
  }
  return Infinity;
}

for (const [options, bot] of [
  [{ recipe: "carousel", mode: "dom", seed: 4 }, "Otto"],
  [{ recipe: "merger", mode: "ctf", seed: 9 }, "Reboot"],
  [{ recipe: "duty", mode: "hill", seed: 6 }, "Tread"],
])
  test(`${options.recipe}'s trips take as many rounds in a match as in the survey`, () => {
    const board = bare(options);
    const survey = surveyor(board, { bot, team: "A" });
    const [first] = trips(board).filter((t) =>
      ["centre", "steal", "meeting 1"].includes(t.name),
    );
    const trip = { ...first, from: [board.pads.A[0]] };
    for (const gear of [undefined, "Grapple", "Jetpack", "Portal"])
      assert.equal(
        survey.rounds(trip, { gear, drops: true, belts: true }),
        played(board, trip, { bot, gear }),
        gear ?? "on foot",
      );
  });
