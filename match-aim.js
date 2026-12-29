// What stands between gear and a tile it cannot be used on. The refusal of a
// play and options.unavailable both read it from here.
import { distance, floorOf, same } from "./board.js";
import { inside } from "./board-size.js";
import { gearFacts } from "./gear-facts.js";
import { kitStats } from "./match-kit.js";
import { obstacle, surface, unitAt } from "./match-world.js";
import { clearLine } from "./patrol.js";

export const tileText = (p) => JSON.stringify(p);
const cover = ({ board, crates }) => [
  ...board.walls,
  ...board.voids,
  ...crates,
];

// The nearest wall, gap or crate that closes the line between two tiles.
function lineBlocker(s, from, to) {
  const [at] = cover(s)
    .filter(
      (p) =>
        distance(from, p) <= distance(from, to) &&
        !clearLine(from, to, [p], s.board),
    )
    .sort((p, q) => distance(from, p) - distance(from, q));
  return at && `${obstacle(s, at)} at ${tileText(at)}`;
}

// The rivals in range that only cover saves, after "No foe in sight".
export function coverNote(s, a, gear, foes) {
  if (!gearFacts[gear].target.includes("rival")) return "";
  const { range } = kitStats[gear];
  return foes
    .filter(
      (u) =>
        floorOf(u.pos) === floorOf(a.pos) && distance(a.pos, u.pos) <= range,
    )
    .map((u) => [u, lineBlocker(s, a.pos, u.pos)])
    .filter(([, what]) => what)
    .map(([u, what]) => `. A ${what} blocks the line to ${u.id}`)
    .join("");
}

// Why gear that is ready cannot be used on this one tile, if that is known.
export function aimRefusal(s, a, gear, p) {
  const { target, floor, sight, shape } = gearFacts[gear];
  const { range } = kitStats[gear];
  if (!inside(s.board, p)) return "It is not a tile of this map";
  if (target.length === 1 && target[0] === "self")
    return `${gear} is used from your own tile. Leave target out`;
  if (floor !== "same") return;
  if (same(p, a.pos))
    return target.includes("self")
      ? "You are stuck in slime and cannot walk"
      : "It is your own tile";
  if (floorOf(p) !== floorOf(a.pos))
    return `It is on L${floorOf(p)}. You are on L${floorOf(a.pos)}, and ${gear} stays on your floor`;
  if (distance(p, a.pos) > range)
    return `It is ${distance(p, a.pos)} away. ${gear} reaches ${range}`;
  if (shape === "line" && p[0] !== a.pos[0] && p[1] !== a.pos[1])
    return `${gear} reaches only straight north, east, south or west`;
  const what = obstacle(s, p);
  // A loaded Forklift sets down through a gap, so only the landing can stop it.
  if (what === "gap" && gear === "Forklift" && a.carry) {
    const below = surface(s, p);
    const unit = unitAt(s, below);
    if (unit) return `${unit.id} is below the gap`;
    return `There is a ${obstacle(s, below)} below the gap`;
  }
  if (what && what !== "crate") return `There is a ${what}`;
  const blocker = sight && lineBlocker(s, a.pos, p);
  if (blocker) return `A ${blocker} blocks the line`;
  if (what) return `There is a ${what}`;
  if (target.includes("rival")) {
    const unit = unitAt(s, p);
    return unit?.hp
      ? `${unit.id} is no target for ${gear}`
      : "Nobody stands there";
  }
}
