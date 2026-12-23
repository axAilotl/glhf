import { same, has, offset, atFloor, floorOf, connectorAt } from "./board.js";
import { inside } from "./board-size.js";
import { drive, rampTeam } from "./ground.js";
import { cardinal } from "./units.js";
import { landsSafely, resistsPush } from "./catalog.js";
import { cargoAt, dropCargo } from "./modes/ctf.js";
import { blastTiles } from "./blast.js";
import { boardBus, disconnect, line, park } from "./escort.js";

export const occupied = (s) =>
  [...s.seats, ...s.patrol, ...s.workers, ...s.doubles].filter((u) => u.pos);
export const unitAt = (s, p) => occupied(s).find((u) => same(u.pos, p));
export const surface = (s, p) =>
  floorOf(p) && has(s.board.voids, p) ? atFloor(p, 0) : p;
export const floorTile = (s, p) =>
  inside(s.board, p) &&
  !has(s.board.walls, p) &&
  (!s.board.fence ||
    (!has(s.board.fence, p) &&
      (s.mission.gateOpen || !same(s.board.gate, p)))) &&
  !has(s.board.voids, p) &&
  !has(s.crates, p);
export const open = (s, p) => floorTile(s, p) && !unitAt(s, p);
export function sever(s, u) {
  if (u.kind === "worker") disconnect(s, u);
  if (u.team) park(s, line(s, u));
}
function excluded(s, p) {
  const b = s.board;
  return s.mode === "ctf"
    ? has(
        [
          ...Object.values(b.flags),
          ...Object.values(b.chutes),
          ...Object.values(s.flags).map((f) => f.at),
        ],
        p,
      )
    : b.zones.some((zone) => has(zone.tiles, p));
}
export function landing(s, points, { home = false, within } = {}) {
  const queue = [...points],
    seen = new Set(queue.map(String));
  for (const at of queue) {
    if (within && !within(at)) continue;
    if (open(s, at) && (!home || !excluded(s, at))) return at;
    for (const d of cardinal) {
      const next = offset(at, d);
      if (!seen.has(String(next)) && floorTile(s, next)) {
        seen.add(String(next));
        queue.push(next);
      }
    }
  }
}

export function load(s, a, u) {
  sever(s, u);
  a.carry = { id: u.id, name: u.name, kind: u.kind, hp: u.hp };
  if (u.tier) a.carry.tier = u.tier;
  u.pos = null;
  a.sprintLeft = 0;
}
export function unload(s, a, target, impact = 0) {
  const u = [...s.workers, ...s.patrol].find((u) => u.id === a.carry.id);
  a.carry = null;
  const to = surface(s, target);
  displace(s, { u, to, fall: !same(target, to), impact });
}

export function damage(s, u, n) {
  if (!u?.hp) return;
  u.hp = Math.max(0, u.hp - n);
  if (u.hp) return;
  sever(s, u);
  if (u.team) {
    dropCargo(s, u);
    u.movesLeft = u.actionsLeft = u.sprintLeft = u.shield = u.stun = 0;
    if (u.carry) {
      const p = landing(s, [u.pos]);
      if (p) unload(s, u, p);
    }
  }
  // Keep a downed courier on the board only while a partner can restart
  // them. A permanent wreck would block a loose parcel or the only dock.
  if (!u.team || s.mode !== "escort" || u.restarted) u.pos = null;
  s.lastEvent.disabled ??= [];
  s.lastEvent.disabled.push(u.id);
}
export function hitAt(s, p, n) {
  const i = s.crates.findIndex((v) => same(v, p));
  if (i < 0) return damage(s, unitAt(s, p), n);
  if ((s.crateHP[i] -= n) <= 0) {
    s.crateHP.splice(i, 1);
    s.crates.splice(i, 1);
  }
}
export function burn(s, u) {
  if (
    !u?.pos ||
    u.burned === s.round ||
    !s.fires.some((f) => same(f.at, u.pos))
  )
    return;
  u.burned = s.round;
  damage(s, u, 1);
  return true;
}
function supplies(s, a) {
  const take = (key) => {
    const i = s[key].findIndex((p) => same(a.pos, p));
    if (i < 0) return false;
    s[key].splice(i, 1);
    return true;
  };
  if (take("boosts")) {
    a.movesLeft += 2;
    return "Overdrive +2 moves";
  }
  if (a.hp < a.maxHP && take("repairs")) {
    a.hp = Math.min(a.hp + 2, a.maxHP);
    return "Repaired";
  }
  if (a.ammo < a.maxAmmo && take("ammoPacks")) {
    a.ammo = a.maxAmmo;
    return "Ammo refilled";
  }
  if (a.boxes < 2 && take("pickups")) {
    a.boxes++;
    return "Box acquired";
  }
}
// Every landing, including a throw or a swap, goes through the same contact
// pipeline. A worker must survive the landing before a bus extraction.
export function contact(s, u) {
  const hot = burn(s, u);
  if (!u.hp) return "Disabled";
  if (u.kind === "worker") boardBus(s, u);
  let reason;
  if (u.team) {
    if (u.carry?.kind === "worker" && has(s.board.bus, u.pos)) {
      const passenger = s.workers.find((w) => w.id === u.carry.id);
      passenger.pos = u.pos;
      u.carry = null;
      burn(s, passenger);
      boardBus(s, passenger);
      reason = "Bus stop";
    }
    reason = cargoAt(s, u) || reason;
    reason = supplies(s, u) || reason;
  }
  return hot ? "Hot sauce" : reason;
}

// Reject a blocked domino push before moving the first piece. Ordinary shoves
// cannot dislodge Stampede. Picketers additionally obey their rank restriction.
export function pushPlan(s, at, d, tier = 3) {
  const moves = [];
  for (let u = unitAt(s, at); u; u = unitAt(s, at)) {
    if (!u.hp || u.shield || resistsPush(u.bot, tier)) return;
    const p = offset(at, d),
      to = surface(s, p);
    if (!floorTile(s, to)) return;
    moves.unshift({ u, d, to, fall: !same(p, to) });
    if (!same(p, to)) return open(s, to) ? moves : undefined;
    at = to;
  }
  return moves;
}
export function push(s, moves) {
  for (const move of moves) displace(s, move);
  if (moves.length === 1) glide(s, moves[0]);
}
export function displace(s, { u, to, fall, impact = 0 }) {
  sever(s, u);
  if (u.team) dropCargo(s, u);
  u.pos = to;
  const loss = impact + (fall && !landsSafely(u.bot) ? 1 : 0);
  if (loss) damage(s, u, loss);
  if (u.hp) contact(s, u);
}
// Nothing under a hover drive grips the floor. Pushed on its own it keeps
// going a tile at a time, until something stands in the way or it drops over a
// ledge. The event keeps the path, for the board to draw.
function glide(s, { u, d, to, fall }) {
  const path = [to];
  for (let n = drive(u.bot)?.slide ?? 1; n > 1 && u.hp && !fall; n--) {
    const next = offset(to, d),
      at = surface(s, next);
    if (!open(s, at)) break;
    fall = !same(next, at);
    displace(s, { u, to: at, fall });
    path.push((to = at));
  }
  if (path.length < 2) return;
  s.lastEvent.slides ??= [];
  s.lastEvent.slides.push({ id: u.id, path });
}
// Settle who is in the area before anyone falls. A passenger dropped by one
// victim lands after the blast. The event keeps the hits for every replay.
function land(s, { at: center, splash }) {
  const struck = blastTiles(s.board, { at: center, splash }).map((tile) => ({
    ...tile,
    unit: unitAt(s, tile.at),
    crate: has(s.crates, tile.at),
  }));
  s.lastEvent.blasts ??= [];
  s.lastEvent.blasts.push({
    at: center,
    ...(splash && { splash }),
    hits: struck
      .filter(({ unit }) => unit?.hp)
      .map(({ at, damage, unit }) => ({ id: unit.id, at, damage })),
  });
  for (const { at, damage: n, unit, crate } of struck) {
    if (unit) damage(s, unit, n);
    else if (crate) hitAt(s, at, n);
  }
}
export function worldEffects(s) {
  const climbs = (echo) => {
    const team = rampTeam(s.board, echo.pos);
    return team ? team === echo.owner[0] : connectorAt(s.board, echo.pos);
  };
  for (const echo of s.doubles) {
    if (!echo.pos || echo.fresh === s.round) continue;
    const d = echo.steps.shift();
    const to =
      d === "climb"
        ? atFloor(echo.pos, 1 - floorOf(echo.pos))
        : offset(echo.pos, d);
    if (open(s, to) && (d !== "climb" || climbs(echo))) echo.pos = to;
  }
  for (const mark of s.marks) if (--mark.remaining === 0) land(s, mark);
  s.marks = s.marks.filter((m) => m.remaining > 0);
  for (const u of occupied(s)) burn(s, u);
  for (const f of s.fires)
    if (has(s.crates, f.at) && f.burned !== s.round) hitAt(s, f.at, 1);
}
export function expireEffects(s) {
  s.doubles = s.doubles.filter((d) => d.pos && d.steps.length);
  s.fires = s.fires.filter((f) => --f.remaining > 0);
}
