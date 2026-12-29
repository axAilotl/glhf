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
import { blastTiles, greasy, markOf } from "./blast.js";
import { greaseRounds, kitStats, slipTiles } from "./catalog.js";
import { drive } from "./ground.js";
import { cast } from "./dice.js";
import { directedTiles, isCone } from "./match-area.js";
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
  pushLine,
  applyPush,
  fall,
} from "./units.js";

export const gadgetNames = [
  "Flamer",
  "Mortar",
  "Treadfefer",
  "Grease Gun",
  "Glizzy",
  "Powerfist",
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
    ...flashes(s),
  };
}
// What one step leaves for the board to draw. A run that never saw grease has
// no list of slips.
export function flashes({ slips }) {
  return {
    arcs: [],
    bolts: [],
    blasts: [],
    falls: [],
    impacts: [],
    ...(slips && { slips: [] }),
  };
}

// Weapons aimed by naming the tile beside you to the north, east, south or
// west. Boinger is one in a match only. Here it hits a single target.
export const isAimedAlong = (gear) => gear === "Powerfist" || isCone(gear);
export const aimedLine = (s, p) =>
  directedTiles({ board: s, crates: s.crates }, s.gear, s.pos, [
    Math.sign(p[0] - s.pos[0]),
    Math.sign(p[1] - s.pos[1]),
  ]);
// What such a weapon covers each way, as one list of tiles for every target.
export const aimedLines = (s) =>
  isAimedAlong(s.gear) ? s.targets.map((p) => aimedLine(s, p)) : [];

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
    case "Treadfefer":
    case "Grease Gun":
      return (
        !has(s.walls, p) && !has(s.voids, p) && clearLine(s.pos, p, terrain(s))
      );
    case "Glizzy":
    case "Powerfist":
      return distance(s.pos, p) === 1 && aimedLine(s, p).length > 0;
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

// Damage to everyone and every crate in the area of a mark.
function blast(s, mark) {
  for (const { at, damage } of blastTiles(s, mark)) {
    s.blasts.push(at);
    hit(s, at, damage);
  }
}
const labels = { bot: "service bot", double: "decoy" };
const inLine = (s, tiles) =>
  tiles.flatMap((at) => {
    const piece = unitAt(s, at);
    return piece ? [{ at, name: labels[piece.kind] ?? piece.kind }] : [];
  });
// Everyone in the cone is hit once, for damage rolled for them alone.
function spray(s, p, roll) {
  const hits = inLine(s, aimedLine(s, p)).map(({ at, name }) => {
    const damage = cast(roll, kitStats.Glizzy.damage);
    hit(s, at, damage);
    return name + " −" + damage;
  });
  return "Glizzy · " + (hits.join(", ") || "nobody there") + ".";
}
// Everyone on the line is hit first. Then each one still there is pushed one
// tile, the far one first. Whoever has no room, or somebody behind, stays.
function punch(s, p) {
  const struck = inLine(s, aimedLine(s, p));
  for (const { at } of struck) hit(s, at, kitStats.Powerfist.damage);
  let pushed = 0;
  for (const { at } of struck.toReversed()) {
    const moves = pushLine(s, at, s.heading);
    if (moves?.length !== 1) continue;
    applyPush(s, moves, s.heading);
    pushed++;
  }
  if (!struck.length) return "Powerfist · nobody there.";
  return (
    `Powerfist · ${kitStats.Powerfist.damage} damage × ${struck.length}.` +
    (pushed ? ` Pushed ${pushed}.` : "") +
    (s.falls.length ? " Landing costs 1 HP." : "")
  );
}

// The caller validates before spending ammo. Positions and the actual
// occupants are resolved again on the server, never supplied by the client.
export function gadget(s, target, roll) {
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
  if (isAimedAlong(s.gear)) s.heading = [p[0] - s.pos[0], p[1] - s.pos[1]];
  switch (s.gear) {
    case "Flamer": {
      const tiles = sauceTrail(s, p);
      s.fires = s.fires.filter((f) => !has(tiles, f.at));
      for (const at of tiles) s.fires.push({ at, remaining: 3 });
      return "Hot sauce! " + tiles.length + " tiles lit for three rounds.";
    }
    case "Mortar":
      s.marks.push(markOf(s.gear, p));
      return "Marked " + p + ". Impact after your next turn.";
    case "Treadfefer":
      blast(s, markOf(s.gear, p));
      return "Rocket away!";
    // Whoever is in it slips as the action settles, like everyone after them.
    case "Grease Gun":
      s.grease = [...(s.grease ?? []), { at: p, remaining: greaseRounds }];
      return "Greased the floor for " + greaseRounds + " rounds.";
    case "Glizzy":
      return spray(s, p, roll);
    case "Powerfist":
      return punch(s, p);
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
const keyOf = (at, piece) =>
  piece
    ? piece.kind + ":" + (piece.unit.id ?? (piece.kind === "worker" ? at : ""))
    : "crate:" + at;
export function burn(s) {
  for (const { at } of s.fires ?? []) {
    const piece = unitAt(s, at);
    const key = keyOf(at, piece);
    if (s.burned.includes(key)) continue;
    if (!piece && !has(s.crates, at)) continue;
    s.burned.push(key);
    hit(s, at, 1);
  }
}
// One tile of a slip. Only a drop over a ledge ends below. A worker has no id,
// so what already reached it this round has to move along with it.
function slide(s, from, d) {
  const next = offset(from, d),
    to = surface(s, next);
  if (!openTile(s, to)) return;
  const piece = unitAt(s, from);
  if (piece.kind === "robot") {
    s.pos = to;
    if (!same(next, to)) fall(s, from, to);
  } else setDown(s, takeUnit(s, piece), from, next);
  if (piece.kind === "worker")
    for (const list of [s.burned, s.slipped])
      list.splice(
        0,
        list.length,
        ...list.map((key) =>
          key === keyOf(from, piece) ? keyOf(to, piece) : key,
        ),
      );
  return to;
}
// Grease reaches each unit in it once a round, at the same moments as fire, and
// then they slip. Everybody loses their HP before the first of them moves, so
// who is hurt never hangs on a roll. Picketers, workers, service bots, the decoy
// and the courier all count. A hover drive has no grip to lose, and a delivery
// is over before the slip. Returns whether the courier moved.
export function slick(s, roll) {
  if (!s.grease?.length) return false;
  s.slipped ??= [];
  s.slips ??= [];
  const due = [];
  for (const at of [
    s.pos,
    ...s.visitors,
    ...s.workers,
    ...(s.drones ?? []).map((bot) => bot.pos),
    ...(s.double?.remaining > 0 ? [s.double.pos] : []),
  ]) {
    const piece = unitAt(s, at);
    const key = keyOf(at, piece);
    if (!greasy(s, at) || s.slipped.includes(key)) continue;
    s.slipped.push(key);
    const { kind, unit } = piece;
    const slip = {
      kind,
      ...(unit.id != null && { id: unit.id }),
      at,
      path: [],
    };
    s.slips.push(slip);
    hit(s, at, kitStats["Grease Gun"].damage);
    const me = kind === "robot";
    const stays =
      me && (drive(s.bot).floats || (!s.parcel && same(at, s.dock)));
    if (unitAt(s, at)?.kind === kind && !(me && !s.integrity) && !stays)
      due.push(slip);
  }
  const start = s.pos;
  for (const { kind, at, path } of due) {
    const d = cardinal[cast(roll, cardinal.length) - 1];
    for (let from = at; path.length < slipTiles;) {
      const to = slide(s, from, d);
      if (!to) break;
      path.push(to);
      burn(s);
      const lives = unitAt(s, to)?.kind === kind && s.integrity > 0;
      if (!lives || floorOf(to) !== floorOf(from)) break;
      from = to;
    }
  }
  if (same(start, s.pos)) return false;
  // As after a shove, the parcel stays where the courier lost its footing.
  s.parcel ??= start;
  return s.integrity > 0;
}
export function beforePatrol(s, roll) {
  advanceDouble(s);
  for (const mark of s.marks ?? []) {
    if (--mark.remaining > 0) continue;
    blast(s, mark);
  }
  s.marks = s.marks?.filter((m) => m.remaining > 0) ?? [];
  burn(s);
  return slick(s, roll);
}

// Seeded by turn and unit id. Batch playback and a live co-op room see
// exactly the same wandering custodians even if nobody was watching.
export function afterPatrol(s, roll) {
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
  const slid = slick(s, roll);
  s.burned = [];
  s.fires = s.fires?.filter((f) => --f.remaining > 0) ?? [];
  if (s.grease) {
    s.slipped = [];
    s.grease = s.grease.filter((patch) => --patch.remaining > 0);
  }
  return slid;
}
