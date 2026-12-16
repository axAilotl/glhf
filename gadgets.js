import {
  offset,
  atFloor,
  floorOf,
  inBounds,
  terrain,
  same,
  has,
  distance,
  connectorAt,
} from "./board.js";
import { blastTiles, shell } from "./blast.js";
import { kitStats } from "./catalog.js";
import { clearLine } from "./patrol.js";
import {
  cardinal,
  hit,
  unitAt,
  openTile,
  surface,
  takeUnit,
  putUnit,
  setDown,
} from "./units.js";

export const gadgetNames = [
  "Flamer",
  "Mortar",
  "Arc",
  "Transpose",
  "Double",
  "Forklift",
];
export function newEffects(s) {
  return {
    drones: (s.dronesAt ?? []).map((pos, id) => ({ pos, id, hp: 3 })),
    carry: null,
    double: null,
    trail: [],
    fires: [],
    marks: [],
    burned: [],
    ...flashes(),
  };
}
export function flashes() {
  return { arcs: [], bolts: [], blasts: [], falls: [], impacts: [] };
}

function sauceTrail(s, to) {
  if (s.pos[0] !== to[0] && s.pos[1] !== to[1]) return [];
  const step = [Math.sign(to[0] - s.pos[0]), Math.sign(to[1] - s.pos[1])];
  const tiles = [];
  for (let p = offset(s.pos, step); ; p = offset(p, step)) {
    if (has(s.walls, p) || has(s.voids, p)) return [];
    tiles.push(p);
    if (same(p, to)) return tiles;
    if (has(s.crates, p)) return [];
  }
}
function valid(s, p) {
  const unit = unitAt(s, p);
  switch (s.gear) {
    case "Flamer":
      return sauceTrail(s, p).length > 0;
    case "Mortar":
      return !has(s.walls, p) && !has(s.voids, p);
    case "Arc":
      return unit && unit.kind !== "worker" && clearLine(s.pos, p, terrain(s));
    case "Transpose":
      return unit && clearLine(s.pos, p, terrain(s));
    case "Double":
      return (
        !s.double?.remaining &&
        s.trail?.length &&
        openTile(s, p) &&
        clearLine(s.pos, p, terrain(s))
      );
    case "Forklift":
      return s.carry
        ? openTile(s, surface(s, p))
        : unit && unit.kind !== "double";
  }
}
export function targets(s) {
  const gear = kitStats[s.gear];
  if (!gadgetNames.includes(s.gear) || s.cooldown || (gear.ammo && !s.ammo))
    return [];
  const tiles = [];
  for (let dx = -gear.range; dx <= gear.range; dx++)
    for (let dy = -gear.range; dy <= gear.range; dy++) {
      const p = offset(s.pos, [dx, dy]);
      if (
        inBounds(p) &&
        !same(p, s.pos) &&
        distance(p, s.pos) <= gear.range &&
        valid(s, p)
      )
        tiles.push(p);
    }
  return tiles.sort((a, b) => distance(s.pos, a) - distance(s.pos, b));
}

// Build the circuit before applying damage. A destroyed node still conducts,
// the courier is a valid return path, and cycles hit each robot just once.
function arc(s, to) {
  const chain = [to];
  s.arcs = [[s.pos, to]];
  for (const p of chain) {
    for (const d of cardinal) {
      const q = offset(p, d);
      if (
        has(chain, q) ||
        !["robot", "bot", "double"].includes(unitAt(s, q)?.kind)
      )
        continue;
      chain.push(q);
      s.arcs.push([p, q]);
    }
  }
  s.bolts = [s.pos, ...chain];
  for (const p of chain) hit(s, p, kitStats.Arc.damage);
  return (
    "Arc · " +
    chain.length +
    " contacts" +
    (has(chain, s.pos) ? " including you." : ".")
  );
}

// The caller validates before spending ammo. Positions and the actual
// occupants are resolved again on the server, never supplied by the client.
export function gadget(s, target) {
  const options = targets(s);
  const p = target
    ? options.find((t) => same(t, target))
    : options.length === 1
      ? options[0]
      : null;
  if (!p)
    throw Error(
      options.length
        ? "Choose a highlighted target."
        : s.gear === "Double" && !s.trail?.length
          ? "Move first to record a route."
          : "No valid target in range.",
    );
  switch (s.gear) {
    case "Flamer": {
      const tiles = sauceTrail(s, p);
      s.fires = s.fires.filter((f) => !has(tiles, f.at));
      for (const at of tiles) s.fires.push({ at, remaining: 3 });
      return "Hot sauce! " + tiles.length + " tiles lit for three rounds.";
    }
    case "Mortar":
      s.marks.push(shell(p));
      return "Marked " + p + ". Impact after your next turn.";
    case "Arc":
      return arc(s, p);
    case "Transpose": {
      const from = s.pos;
      const piece = takeUnit(s, unitAt(s, p));
      s.pos = p;
      putUnit(s, piece, from);
      s.jump = { from, to: p, kind: "Transpose" };
      return "Trade accepted. Consent pending.";
    }
    case "Double": {
      s.double = {
        pos: p,
        remaining: s.trail.length,
        moves: structuredClone(s.trail),
        hp: 1,
        fresh: true,
      };
      return "Performance review · " + s.trail.length + " moves copied.";
    }
    case "Forklift":
      if (s.carry) {
        setDown(s, s.carry, s.pos, p);
        s.carry = null;
        return s.falls.length
          ? "Express drop. Landing costs 1 HP."
          : "Cargo released.";
      }
      s.carry = takeUnit(s, unitAt(s, p));
      return "Loaded " + s.carry.kind + ". Use Forklift again to unload.";
  }
}

export function rememberMove(s, from) {
  if (same(from, s.pos)) return;
  const motion = {
    dx: s.pos[0] - from[0],
    dy: s.pos[1] - from[1],
    dz: floorOf(s.pos) - floorOf(from),
    kind: s.jump?.kind,
  };
  s.trail = [...(s.trail ?? []).slice(-2), motion];
}
function advanceDouble(s) {
  const echo = s.double;
  if (!echo) return;
  if (echo.fresh) {
    echo.fresh = false;
    return;
  }
  const { dx, dy, dz, kind } = echo.moves.shift();
  const z = floorOf(echo.pos) + dz;
  if (z >= 0 && z < s.floors) {
    const to = atFloor(offset(echo.pos, [dx, dy]), z);
    if (openTile(s, to) && (kind !== "climb" || connectorAt(s, echo.pos)))
      echo.pos = to;
  }
  echo.remaining--;
}

// Each victim takes at most one fire hit in a round, even if several
// movements, free gear swaps and a patrol phase happen on that tile.
export function burn(s) {
  for (const { at } of s.fires ?? []) {
    const piece = unitAt(s, at);
    const key = piece
      ? piece.kind +
        ":" +
        (piece.unit.id ?? (piece.kind === "worker" ? at : ""))
      : "crate:" + at;
    if (s.burned.includes(key)) continue;
    if (!piece && !has(s.crates, at)) continue;
    s.burned.push(key);
    hit(s, at, 1);
  }
}
export function beforePatrol(s) {
  advanceDouble(s);
  for (const mark of s.marks ?? []) {
    if (--mark.remaining > 0) continue;
    for (const { at, damage } of blastTiles(s, mark)) {
      s.blasts.push(at);
      hit(s, at, damage);
    }
  }
  s.marks = s.marks?.filter((m) => m.remaining > 0) ?? [];
  burn(s);
}

// Seeded by turn and unit id. Batch playback and a live co-op room see
// exactly the same wandering custodians even if nobody was watching.
export function afterPatrol(s) {
  for (const bot of s.drones ?? []) {
    if (bot.rest) {
      delete bot.rest;
      continue;
    }
    const n = Math.imul(s.turn * 13 + bot.id + 1, 0x9e3779b1) >>> 30;
    for (let i = 0; i < 4; i++) {
      const p = offset(bot.pos, cardinal[(n + i) % 4]);
      if (
        !openTile(s, p) ||
        same(p, s.dock) ||
        same(p, s.parcel) ||
        connectorAt(s, p)
      )
        continue;
      bot.pos = p;
      break;
    }
  }
  burn(s);
  s.burned = [];
  s.fires = s.fires?.filter((f) => --f.remaining > 0) ?? [];
}
