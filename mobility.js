import {
  offset,
  atFloor,
  floorOf,
  terrain,
  has,
  same,
  distance,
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
import { upgrades } from "./catalog.js";

export function walkable(s, p) {
  return openTile(s, p);
}
function canLand(s, p, crush) {
  if (walkable(s, p)) return true;
  return (
    crush &&
    s.bot === "Stampede" &&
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
function destinations(s, name) {
  if (name === "Portal") {
    const exits = [];
    for (const [x, y] of cardinal) {
      const landing = offset(s.pos, [2 * x, 2 * y]);
      if (has(s.walls, offset(s.pos, [x, y])) && walkable(s, landing))
        exits.push(landing);
    }
    const vertical = atFloor(s.pos, 1 - floorOf(s.pos));
    if (walkable(s, vertical)) exits.push(vertical);
    return exits;
  }
  if (name !== "Jetpack" && name !== "Grapple") return [];
  if (name === "Jetpack" && !s.jetCharges) return [];
  const exits = [];
  for (let z = 0; z < s.floors; z++) {
    if (name === "Grapple" && z === floorOf(s.pos)) continue;
    for (let dx = -3; dx <= 3; dx++)
      for (let dy = -3; dy <= 3; dy++) {
        const p = atFloor(offset(s.pos, [dx, dy]), z);
        if (
          !same(p, s.pos) &&
          distance(p, s.pos) <= 3 &&
          canLand(s, p, name === "Jetpack")
        )
          exits.push(p);
      }
  }
  return exits;
}
export function mobility(s) {
  s.shoveTargets = shoveTargets(s);
  s.exits = s.cooldown ? [] : destinations(s, s.gear);
  s.specialExits =
    s.bot === "Faxwell"
      ? destinations(s, "Grapple")
      : s.bot === "Stampede" && !s.specialCooldown
        ? cardinal.map((d) => offset(s.pos, d)).filter((p) => unitAt(s, p))
        : [];
  s.connector = s.floors === 2 ? crossing(s) : undefined;
  s.drops = floorOf(s.pos)
    ? cardinal
        .map((d) => stride(s, d))
        .filter((step) => step?.fall)
        .map((step) => step.to)
    : [];
  return s;
}
function jump(s, to, kind) {
  const piece = unitAt(s, to);
  if (piece) {
    if (s.bot !== "Stampede" || !["trample", "drop", "Jetpack"].includes(kind))
      throw Error("Landing occupied.");
    hit(s, to, piece.unit.hp);
  }
  s.jump = { from: s.pos, to, kind };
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
    : upgrades[s.bot]
      ? "Shock absorbers engaged."
      : "Fell to floor 0. Integrity −1.";
}
function select(exits, target) {
  const to = target
    ? exits.find((p) => same(p, target))
    : exits.length === 1
      ? exits[0]
      : null;
  if (!to)
    throw Error(
      exits.length
        ? "Choose a highlighted landing tile."
        : "No available landing.",
    );
  return to;
}
export function fly(s, target) {
  if (s.gear === "Jetpack" && !s.jetCharges) throw Error("Jetpack empty.");
  const to = select(destinations(s, s.gear), target);
  if (s.gear === "Jetpack") s.jetCharges--;
  const sameLevel = floorOf(to) === floorOf(s.pos);
  return jump(s, to, s.gear)
    ? "Air mail! Landed on a picketer."
    : s.gear === "Portal" && sameLevel
      ? "Portal · crossed one wall."
      : s.gear + " · landed on floor " + floorOf(to) + ".";
}
export function special(s, target) {
  if (!upgrades[s.bot]) throw Error("This chassis has no special move.");
  if (s.specialCooldown) throw Error("Special recharging.");
  s.used++;
  if (s.bot === "Reboot") {
    if (target || !s.resetReady)
      throw Error("Factory reset needs no target and works once per run.");
    s.resetReady = false;
    s.shield = 2;
    s.integrity = Math.min(s.maxHP, s.integrity + 3);
    return "Factory reset. Repaired and shielded.";
  }
  const to = select(mobility(s).specialExits, target);
  if (s.bot === "Faxwell") {
    jump(s, to, "Grapple");
    return "Fax sent to floor " + floorOf(to) + ".";
  }
  s.heading = [to[0] - s.pos[0], to[1] - s.pos[1]];
  const kind = jump(s, to, "trample");
  s.specialCooldown = 2;
  return kind === "picketer"
    ? "Trampled! One picketer on paid leave."
    : "Trampled! One " + kind + " flattened.";
}
