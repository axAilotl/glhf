import {
  atFloor,
  floorOf,
  inBounds,
  offset,
  has,
  same,
  terrain,
} from "./board.js";
import { landsSafely } from "./catalog.js";

export const cardinal = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
export const byTile = (list, p) => list.findIndex((q) => same(q, p));
export function loosePositions(s) {
  const list = (s.drones ?? []).map((u) => u.pos);
  if (s.double?.remaining > 0) list.push(s.double.pos);
  return list;
}
export function unitAt(s, p) {
  if (same(s.pos, p)) return { kind: "robot", unit: { hp: s.integrity } };
  const i = byTile(s.visitors, p);
  if (i >= 0) return { kind: "picketer", index: i, unit: s.patrol[i] };
  const w = byTile(s.workers, p);
  if (w >= 0) return { kind: "worker", index: w, unit: { hp: s.workerHP[w] } };
  const d = s.drones?.findIndex((u) => same(u.pos, p));
  if (d >= 0) return { kind: "bot", index: d, unit: s.drones[d] };
  if (s.double?.remaining > 0 && same(s.double?.pos, p))
    return { kind: "double", unit: s.double };
}
export function openTile(s, p) {
  return (
    inBounds(p) &&
    floorOf(p) < (s.floors ?? 1) &&
    !has(terrain(s), p) &&
    !unitAt(s, p)
  );
}
// All forced movement and walking use the same upper ledges. There is no
// landing outside the board, in a wall, or in a second gap.
export function surface(s, p) {
  return floorOf(p) && has(s.voids, p) ? atFloor(p, 0) : p;
}
export function takeUnit(s, { kind, index, unit }) {
  if (kind === "picketer") {
    s.patrol.splice(index, 1);
    s.visitors.splice(index, 1);
  } else if (kind === "worker") {
    s.workers.splice(index, 1);
    s.workerHP.splice(index, 1);
  } else if (kind === "bot") s.drones.splice(index, 1);
  else if (kind === "double") s.double = null;
  return { kind, unit };
}
export function putUnit(s, { kind, unit }, p) {
  if (kind === "picketer") {
    delete unit.memory;
    unit.stun = Math.max(unit.stun, 1);
    unit.pressure = 0;
    const idx = s.patrol.findIndex((v) => v.id > unit.id);
    const i = idx < 0 ? s.patrol.length : idx;
    s.patrol.splice(i, 0, unit);
    s.visitors.splice(i, 0, p);
  } else if (kind === "worker") {
    s.workers.push(p);
    s.workerHP.push(unit.hp);
  } else if (kind === "bot") s.drones.push({ ...unit, pos: p, rest: true });
  else if (kind === "double") s.double = { ...unit, pos: p };
}
export function hit(s, p, amount) {
  const piece = unitAt(s, p);
  if (!piece) {
    const i = byTile(s.crates, p);
    if (i !== -1 && (s.crateHP[i] -= amount) <= 0) {
      s.crateHP.splice(i, 1);
      s.crates.splice(i, 1);
    }
    return;
  }
  const { kind, unit, index } = piece;
  if (kind === "robot") {
    s.integrity = Math.max(0, s.integrity - amount);
    return;
  }
  if (kind === "worker") s.workerHP[index] -= amount;
  unit.hp -= amount;
  if (unit.hp > 0) return;
  takeUnit(s, piece);
  if (kind === "worker") s.workersLost++;
  if (kind === "picketer") s.cleared++;
}
export function fall(s, from, to) {
  const piece = unitAt(s, to);
  if (!piece) return;
  (s.falls ??= []).push({ from, to, kind: piece.kind, id: piece.unit.id });
  if (piece.kind !== "robot" || !landsSafely(s.bot)) hit(s, to, 1);
}
export function setDown(s, piece, from, p) {
  const to = surface(s, p);
  if (!openTile(s, to)) throw Error("No room to land.");
  putUnit(s, piece, to);
  if (!same(p, to)) fall(s, from, to);
}
// Work out the whole push first. Then move from the far end so occupancy
// never overlaps and a blocked line cannot consume part of an action.
export function pushLine(s, first, d) {
  const moves = [];
  for (let at = first; unitAt(s, at);) {
    const next = offset(at, d);
    const to = surface(s, next);
    if (!inBounds(to) || has(terrain(s), to)) return;
    moves.unshift({ at, next });
    if (!same(to, next)) return openTile(s, to) ? moves : undefined;
    at = to;
  }
  return moves.length ? moves : undefined;
}
export function applyPush(s, moves, d) {
  for (const { at, next } of moves)
    setDown(s, takeUnit(s, unitAt(s, at)), at, next);
  s.heading = [...d];
}

function shoveOptions(s) {
  return cardinal.flatMap((d) => {
    const at = offset(s.pos, d);
    const moves = pushLine(s, at, d);
    return moves ? [{ at, d, moves }] : [];
  });
}

export function shoveTargets(s) {
  return shoveOptions(s).map(({ at }) => at);
}
export function shove(s, target) {
  const options = shoveOptions(s);
  const push = target ? options.find(({ at }) => same(target, at)) : options[0];
  if (!push) throw Error("Choose an adjacent unit with room behind it.");
  applyPush(s, push.moves, push.d);
  return s.falls.length
    ? "Over the edge! Landing costs 1 HP."
    : push.moves.length > 1
      ? "Domino delivery · " + push.moves.length + " units pushed."
      : "Shoved one tile.";
}

// A toss travels horizontally until contact. A gap is an optional landing
// on the floor below, so an obstruction down there cannot block a longer arc.
function throwOptions(s) {
  if (s.gear !== "Forklift" || !s.carry || s.cooldown) return [];
  const options = [];
  for (const d of cardinal) {
    let at = s.pos;
    for (let range = 1; range <= 3; range++) {
      at = offset(at, d);
      if (!inBounds(at) || has(s.walls, at) || has(s.crates, at)) break;
      const landing = surface(s, at);
      if (unitAt(s, landing)) {
        const moves = pushLine(s, landing, d);
        if (moves) options.push({ at, d, moves });
        if (same(landing, at)) break;
      } else if (openTile(s, landing)) options.push({ at, d, moves: [] });
    }
  }
  return options;
}

export function throwTargets(s) {
  return throwOptions(s).map(({ at }) => at);
}

export function toss(s, target) {
  if (s.gear !== "Forklift" || !s.carry)
    throw Error("Equip Forklift and lift a passenger first.");
  const options = throwOptions(s);
  const plan = target
    ? options.find(({ at }) => same(at, target))
    : options.length === 1
      ? options[0]
      : null;
  if (!plan)
    throw Error("Choose a clear throw up to three tiles in a straight line.");
  applyPush(s, plan.moves, plan.d);
  setDown(s, s.carry, s.pos, plan.at);
  // Push plans run farthest first. Resolve the hits at the actual landing
  // tiles, including when either unit has just fallen through a gap.
  const struck = plan.moves.at(-1);
  let message = "Special delivery!";
  if (s.throwDamage) {
    hit(s, surface(s, plan.at), s.throwDamage);
    message += ` Passenger −${s.throwDamage} HP.`;
    if (struck) {
      hit(s, surface(s, struck.next), s.throwDamage);
      message += ` First unit hit −${s.throwDamage} HP.`;
    }
  }
  s.carry = null;
  s.used++;
  const sent = plan.moves.length;
  return (
    message +
    (sent ? " Pushed " + sent + (sent === 1 ? " unit." : " units.") : "") +
    (s.falls.length ? " Landing costs 1 HP." : "")
  );
}
