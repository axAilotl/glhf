// How well the computer-run robots play, on the engine alone. Every row is one
// mode and size, against robots that pick at random and against each other.
// Run: node house-bench.mjs [matches a row] [first seed] [--only=drill,escort]
//      [--against=house|random] [--jobs=n] [--reasons] [--json]
import { fork } from "node:child_process";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { makeArena, newMap } from "./arenas.js";
import { distance, has } from "./board.js";
import { rollDie } from "./dice.js";
import { seatSight } from "./field-guide.js";
import { houseKit, housePlay } from "./house-player.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { objectiveHold } from "./modes/brief.js";
import { isCoop, isRumble, isScenario } from "./modes/scenarios.js";
import { footprintFor, rosterFor, sidesOf } from "./roster.js";
import { random } from "./seed.js";

const sizes = {
  hill: [1, 2, 3],
  ctf: [2, 3],
  dom: [2, 3],
  flights: [2, 3],
  escort: [2],
  drill: [4, 6],
  overtime: [4, 6],
  rumble: [2, 3, 5, 8, 12],
};
const recipes = ["merger", "duty", "ridge", "carousel"];
function boardFor(mode, size, seed) {
  const spec = { mode, seed };
  if (isRumble(mode)) spec.size = footprintFor(mode, size);
  else if (isScenario(mode) || size === 3)
    spec.size = ["large", "grand"][seed % 2];
  else if (size === 1)
    Object.assign(spec, { recipe: "packing", size: "compact" });
  else if (mode !== "escort") spec.recipe = recipes[seed % 4];
  return makeArena(newMap(spec));
}
function randomPlay({ targets, routes }, rng) {
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const actions = Object.keys(targets).filter(
    (key) => !["wait", "swap", "accept"].includes(key),
  );
  const chance = rng();
  if (actions.length && chance < 0.45) {
    const action = pick(actions);
    return { action, target: pick(targets[action]) };
  }
  if (!routes.length || chance > 0.92) return { action: "wait" };
  const { steps, allowSprint } = pick(routes);
  return { action: "move_path", steps, allowSprint };
}

function playOne({ mode, size, against }, seed, tally) {
  const add = (key, n = 1) => (tally[key] = (tally[key] ?? 0) + n);
  const rng = random(seed * 977 + 13);
  const seats = [];
  for (const id of rosterFor(mode, size)) {
    const mates = seats.filter((a) => a.team === id[0]);
    const kit = houseKit(mode, mates, { rng, alone: size === 1 });
    seats.push({ id, team: id[0], name: id, control: "Agent", ...kit });
  }
  const teams = sidesOf(mode, seats.length);
  const side = teams[seed % teams.length];
  const isHouse = (id) =>
    against === "house" || (!isCoop(mode) && id[0] === side);
  let s = createMatch(
    boardFor(mode, size, seed),
    seats,
    teams[(seed >> 1) % teams.length],
  );
  const step = (cmd) => playMatch(s, cmd, undefined, false, rollDie);
  let plays = 0,
    ms = 0,
    acted = false;
  while (s.phase === "playing") {
    const a = s.seats.find((u) => u.id === s.activeSeat);
    const view = seatSight(s, a.team);
    const started = performance.now();
    const options = matchOptions(view, a.id, { canSwap: false });
    const house = isHouse(a.id);
    const cmd = house
      ? housePlay(view, { options, salt: seed })
      : randomPlay(options, rng);
    ms += performance.now() - started;
    let frames;
    try {
      frames = step(cmd);
    } catch (e) {
      if (house) add("refused");
      if (house) console.error(mode, seed, JSON.stringify(cmd), e.message);
      frames = step({ action: "wait" });
    }
    const next = frames.at(-1);
    for (const f of frames)
      for (const id of f.lastEvent.closed ?? []) if (isHouse(id)) add("closed");
    if (house) {
      plays++;
      acted ||= cmd.action !== "wait";
      if (!["wait", "move_path", "accept"].includes(cmd.action)) {
        const gear = { use: a.gear, use_utility: a.utility }[cmd.action];
        (tally.used ??= {})[gear ?? cmd.action] =
          (tally.used[gear ?? cmd.action] ?? 0) + 1;
        // What the play itself cost this side, before the round closes.
        const [first] = frames;
        if (first.turnIndex === s.turnIndex && first.phase === "playing")
          for (const u of s.seats) {
            const after = first.seats.find((x) => x.id === u.id);
            if (u.team === a.team && after.hp < u.hp) {
              add("ownHP", u.hp - after.hp);
              (tally.ownBy ??= {})[gear ?? cmd.action] =
                (tally.ownBy[gear ?? cmd.action] ?? 0) + u.hp - after.hp;
            }
          }
      }
    }
    if (next.phase !== "playing" || next.turnIndex !== s.turnIndex) {
      if (house) {
        add("turns");
        add("ms", ms);
        tally.worst = Math.max(tally.worst ?? 0, ms);
        tally.most = Math.max(tally.most ?? 0, plays);
        const busy =
          a.stun ||
          !a.actionsLeft ||
          a.flag ||
          objectiveHold(s, a) ||
          s.board.zones?.some((z) => has(z.tiles, a.pos)) ||
          (s.dispatched && s.aboard >= 2) ||
          s.seats.some(
            (u) => u.team !== a.team && u.pos && distance(u.pos, a.pos) <= 2,
          );
        if (!acted && !busy) add("idle");
      }
      plays = ms = 0;
      acted = false;
    }
    if (plays > 40) throw Error("A turn that never ends: " + mode + " " + seed);
    s = next;
  }
  const place = s.seats.find((a) => a.team === side)?.place;
  const won = isCoop(mode)
    ? s.winner === "A"
    : isRumble(mode)
      ? place === 1
      : s.winner === side;
  add("games");
  add("rounds", s.round);
  if (won) add("won");
  if (s.winner === "draw") add("drawn");
  if (place) add("places", place);
  if (mode === "escort") add("aboard", s.aboard);
  if (mode === "overtime") add("waves", s.mission.cleared);
  const reason = s.reason.replace(/\d+/g, "#");
  (tally.reasons ??= {})[reason] = (tally.reasons[reason] ?? 0) + 1;
  if (!won && isCoop(mode)) (tally.lost ??= []).push(seed);
}

function merge(into, from) {
  for (const [key, value] of Object.entries(from))
    if (key === "worst" || key === "most")
      into[key] = Math.max(into[key] ?? 0, value);
    else if (Array.isArray(value)) into[key] = [...(into[key] ?? []), ...value];
    else if (typeof value === "object") merge((into[key] ??= {}), value);
    else into[key] = (into[key] ?? 0) + value;
}

async function bench() {
  const args = process.argv.slice(2);
  const flag = (name) =>
    args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const [matches = 24, first = 100] = args
    .filter((a) => !a.startsWith("--"))
    .map(Number);
  const only = flag("only")?.split(",");
  const rows = Object.entries(sizes)
    .filter(([mode]) => !only || only.includes(mode))
    .flatMap(([mode, list]) => list.map((size) => ({ mode, size })))
    .flatMap((row) =>
      // A random squad has never won a co-op match, so it says nothing.
      (isCoop(row.mode) ? ["house"] : ["random", "house"])
        .filter((against) => (flag("against") ?? against) === against)
        .map((against) => ({ ...row, against, tally: {} })),
    );
  const work = rows
    .flatMap((row) =>
      Array.from({ length: Math.ceil(matches / 4) }, (_, i) => ({
        row,
        seed: first + i * 4,
        count: Math.min(4, matches - i * 4),
      })),
    )
    // The longest matches first, so no worker is left with one at the end.
    .sort((a, z) => z.row.size - a.row.size);
  const started = performance.now();
  const jobs = Number(flag("jobs") ?? Math.max(1, availableParallelism() - 4));
  const self = fileURLToPath(import.meta.url);
  await Promise.all(
    Array.from({ length: Math.min(jobs, work.length) }, async () => {
      const worker = fork(self, ["--worker"]);
      for (let job; (job = work.shift());) {
        const { mode, size, against } = job.row;
        worker.send({ ...job, row: { mode, size, against } });
        merge(
          job.row.tally,
          await new Promise((done, fail) => {
            worker.once("message", done);
            worker.once("exit", () => fail(Error("A worker stopped.")));
          }),
        );
        worker.removeAllListeners("exit");
      }
      worker.disconnect();
    }),
  );
  const seconds = (performance.now() - started) / 1000;
  if (args.includes("--json")) {
    console.log(JSON.stringify({ matches, first, seconds, rows }, null, 2));
    return;
  }
  const share = (n = 0, of) => Math.round((100 * n) / of);
  const mean = (n = 0, of) => +(n / of).toFixed(1);
  console.table(
    rows.map(({ mode, size, against, tally: t }) => ({
      mode,
      size,
      against: isCoop(mode) ? "the game" : against,
      games: t.games,
      "won %": share(t.won, t.games),
      "drawn %": share(t.drawn, t.games),
      rounds: mean(t.rounds, t.games),
      ...(t.places && { place: mean(t.places, t.games) }),
      ...(t.aboard && { "aboard or waves": mean(t.aboard, t.games) }),
      ...(t.waves && { "aboard or waves": mean(t.waves, t.games) }),
      refused: t.refused ?? 0,
      "idle %": mean(100 * (t.idle ?? 0), t.turns),
      "most plays": t.most,
      "own HP": t.ownHP ?? 0,
      closed: t.closed ?? 0,
      "ms a turn": mean(t.ms, t.turns),
      "worst ms": Math.round(t.worst),
    })),
  );
  const total = {};
  for (const { tally } of rows) merge(total, tally);
  console.log("Used:", total.used);
  console.log("HP it cost its own side:", total.ownBy);
  if (args.includes("--reasons"))
    for (const { mode, size, against, tally } of rows)
      console.log(mode, size, against, tally.reasons, tally.lost ?? "");
  console.log(jobs + " workers, " + seconds.toFixed(1) + " s");
}

if (process.argv.includes("--worker"))
  process.on("message", ({ row, seed, count }) => {
    const tally = {};
    for (let i = 0; i < count; i++) playOne(row, seed + i, tally);
    process.send(tally);
  });
else await bench();
