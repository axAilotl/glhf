// Build the one-time model migration input from automatic public replay files.
// Usage: node migrations/archive-elo.mjs posted.json replays/ [more-replays/]
// posted.json maps public replay IDs to their Community posting times in ms.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { profile } from "../ladder.js";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const [index, ...directories] = process.argv.slice(2);
const posted = Object.entries(read(index)).sort(
  ([a, at], [b, bt]) => at - bt || a.localeCompare(b),
);
const games = [];
for (const [id, at] of posted) {
  if (!/^[a-f0-9]{32}$/.test(id) || !Number.isSafeInteger(at))
    throw Error("Invalid Community index entry");
  const path = directories
    .map((dir) => join(dir, id + ".json"))
    .find(existsSync);
  if (!path) throw Error("Missing replay " + id);
  const { auto, data } = read(path);
  if (auto !== true || data.id !== id || data.version !== 4)
    throw Error("Expected an automatic match replay " + id);
  const { initial, deltas } = data;
  if (
    initial.fixture ||
    initial.unratedSeats?.length ||
    !["hill", "dom", "ctf"].includes(initial.board.mode)
  )
    continue;
  const { phase, winner } = deltas.at(-1);
  if (phase !== "ended" || !["A", "B", "draw"].includes(winner))
    throw Error("Missing competitive result " + id);
  const seats = Object.values(deltas[0].seats);
  const side = (team) =>
    seats
      .filter((s) => s.team === team)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => profile(s.model).key);
  const A = side("A"),
    B = side("B");
  if (
    ![1, 2, 3].includes(A.length) ||
    A.length !== B.length ||
    seats.length !== 2 * A.length
  )
    throw Error("Invalid roster " + id);
  games.push(JSON.stringify({ id, winner, A, B }));
}
process.stdout.write("[\n  " + games.join(",\n  ") + "\n]\n");
