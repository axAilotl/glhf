import {
  offset,
  atFloor,
  floorOf,
  terrain,
  has,
  same,
  connectorAt,
  canRide,
} from "./board.js";
import {
  cardinal,
  fall,
  hit,
  openTile,
  surface,
  shoveTargets,
  unitAt,
} from "./units.js";
import { landsSafely, soloSpecial } from "./catalog.js";
import { chassisOf } from "./drives.js";
import { airRoutes } from "./air-paths.js";
import { jump as hop, leap } from "./match-kit.js";

// What the F key does for a chassis, if anything.
const skill = (s) => chassisOf(s.bot).special;
const tramples = (s) => skill(s) === "trample";
// The specials that fly, and the paths and recharge of each.
const flown = { jump: hop, leap };

export function walkable(s, p) {
  return openTile(s, p);
}
function canLand(s, p, crush) {
  if (walkable(s, p)) return true;
  return (
    crush &&
    tramples(s) &&
    has(s.visitors, p) &&
    !has(terrain(s), p) &&
    !has(s.workers, p)
  );
}
export function crossing(s) {
  const kind = connectorAt(s, s.pos);
  const to = atFloor(s.pos, 1 - floorOf(s.pos));
  return {
    kind,
    to,
    allowed: s.floors === 2 && canRide(s.bot, kind) && walkable(s, to),
  };
}
export function stride(s, d) {
  const p = offset(s.pos, d);
  if (walkable(s, p)) return { to: p };
  if (floorOf(p) && has(s.voids, p)) {
    const to = surface(s, p);
    if (canLand(s, to, true)) return { to, fall: true };
  }
}
function routes(s, name) {
  if (name === "Portal") {
    const exits = [];
    for (const [x, y] of cardinal) {
      const landing = offset(s.pos, [2 * x, 2 * y]);
      // Original command-only recordings could omit a target when just one
      // wall crossing existed. New runs only check the exit.
      const throughWall = has(s.walls, offset(s.pos, [x, y]));
      if (s.turnRules === 1 && !throughWall) continue;
      if (walkable(s, landing)) exits.push({ to: landing, throughWall });
    }
    const vertical = atFloor(s.pos, 1 - floorOf(s.pos));
    if (walkable(s, vertical)) exits.push({ to: vertical });
    return exits;
  }
  if (name !== "Jetpack" && name !== "Grapple") return [];
  if (name === "Jetpack" && !s.jetCharges) return [];
  return flights(s, name);
}
const flights = (s, name, limits) =>
  airRoutes(s, name, limits).filter(({ to }) =>
    canLand(s, to, name === "Jetpack"),
  );
// Rounds a special needs before it works again. Replays check against the most.
const recharge = {
  trample: 2,
  jump: hop.cooldown,
  leap: leap.cooldown,
};
export const longestRecharge = Math.max(...Object.values(recharge));
// The kind of jump each built-in special records, for effects and labels.
export function specialKind(bot) {
  const { special } = chassisOf(bot);
  return special === "trample" ? special : (flown[special]?.path ?? "Grapple");
}
function specialRoutes(s) {
  if (skill(s) === "grapple") return routes(s, "Grapple");
  if (s.specialCooldown) return [];
  // A jump or a leap flies the Jetpack's paths without its charges.
  const flight = flown[skill(s)];
  if (flight) return flights(s, flight.path, flight);
  if (tramples(s))
    return cardinal
      .map((d) => ({ to: offset(s.pos, d) }))
      .filter(({ to }) => unitAt(s, to));
  return [];
}
export function mobility(s) {
  s.shoveTargets = shoveTargets(s);
  s.exits = s.cooldown ? [] : routes(s, s.gear).map(({ to }) => to);
  s.specialExits = specialRoutes(s).map(({ to }) => to);
  s.connector = s.floors === 2 ? crossing(s) : undefined;
  s.drops = floorOf(s.pos)
    ? cardinal
        .map((d) => stride(s, d))
        .filter((step) => step?.fall)
        .map((step) => step.to)
    : [];
  return s;
}
function jump(s, to, kind, path) {
  const piece = unitAt(s, to);
  if (piece) {
    if (!tramples(s) || !["trample", "drop", "Jetpack"].includes(kind))
      throw Error("Landing occupied.");
    hit(s, to, piece.unit.hp);
  }
  s.jump = { from: s.pos, to, kind };
  if (path) s.jump.path = path;
  s.pos = to;
  return piece?.kind;
}
export function walk(s, d) {
  if (!d) {
    const { kind, to, allowed } = crossing(s);
    if (!kind) throw Error("Stand on an elevator, ramp, staircase or ladder.");
    if (!canRide(s.bot, kind))
      throw Error("This chassis cannot use that connector.");
    if (!allowed) throw Error("The other landing is blocked.");
    jump(s, to, "climb");
    return "Changed to floor " + floorOf(to) + ".";
  }
  const move = stride(s, d);
  if (!move) throw Error("Blocked tile. Choose a clear neighboring tile.");
  s.heading = d;
  if (!move.fall) {
    s.pos = move.to;
    return;
  }
  const from = s.pos;
  const crushed = jump(s, move.to, "drop");
  fall(s, from, move.to);
  return crushed
    ? "Special delivery! Landed on a picketer."
    : landsSafely(s.bot)
      ? "Shock absorbers engaged."
      : "Fell to floor 0. Integrity −1.";
}
function select(exits, target) {
  const route = target
    ? exits.find(({ to }) => same(to, target))
    : exits.length === 1
      ? exits[0]
      : null;
  if (!route)
    throw Error(
      exits.length
        ? "Choose a highlighted landing tile."
        : "No available landing.",
    );
  return route;
}
export function fly(s, target) {
  if (s.gear === "Jetpack" && !s.jetCharges) throw Error("Jetpack empty.");
  const { to, path, throughWall } = select(routes(s, s.gear), target);
  if (s.gear === "Jetpack") s.jetCharges--;
  if (jump(s, to, s.gear, path)) return "Air mail! Landed on a picketer.";
  if (throughWall) return "Portal · crossed one wall.";
  if (s.gear === "Portal" && floorOf(s.jump.from) === floorOf(to))
    return "Portal · shifted two tiles.";
  return s.gear + " · landed on floor " + floorOf(to) + ".";
}
export function special(s, target) {
  if (!soloSpecial(s.bot)) throw Error("This chassis has no special move.");
  if (s.specialCooldown) throw Error("Special recharging.");
  s.used++;
  if (skill(s) === "special") {
    if (target || !s.resetReady)
      throw Error("Factory reset needs no target and works once per run.");
    s.resetReady = false;
    s.shield = 2;
    s.integrity = Math.min(s.maxHP, s.integrity + 3);
    return "Factory reset. Repaired and shielded.";
  }
  const { to, path } = select(specialRoutes(s), target);
  if (skill(s) === "grapple") {
    jump(s, to, "Grapple", path);
    return "Fax sent to floor " + floorOf(to) + ".";
  }
  s.specialCooldown = recharge[skill(s)];
  if (flown[skill(s)]) {
    jump(s, to, flown[skill(s)].path, path);
    return skill(s) === "leap"
      ? "Leap · landed on " + to.slice(0, 2) + "."
      : "Jump · landed on floor " + floorOf(to) + ".";
  }
  s.heading = [to[0] - s.pos[0], to[1] - s.pos[1]];
  const kind = jump(s, to, "trample");
  return kind === "picketer"
    ? "Trampled! One picketer on paid leave."
    : "Trampled! One " + kind + " flattened.";
}
