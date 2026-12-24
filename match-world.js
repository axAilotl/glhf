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
// What keeps a tile from being open floor, or nothing. Units do not count.
export function obstacle(s, p) {
  const b = s.board;
  if (!inside(b, p)) return "map edge";
  if (has(b.walls, p)) return "wall";
  if (has(b.voids, p)) return "gap";
  if (has(s.crates, p)) return "crate";
  if (!b.fence) return;
  if (has(b.fence, p)) return "fence";
  if (!s.mission.gateOpen && same(b.gate, p)) return "locked gate";
}
export const floorTile = (s, p) => !obstacle(s, p);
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

// A shield takes a hit first. If the hit is larger than what is left of the
// shield, the shield breaks and the chassis loses 1 HP, whatever the size.
export function damage(s, u, n) {
  if (!u?.hp || !u.shieldHP) return wound(s, u, n);
  const over = n > u.shieldHP;
  const left = Math.max(0, u.shieldHP - n);
  if (left) u.shieldHP = left;
  else dropShield(u);
  s.lastEvent.shieldHits ??= [];
  s.lastEvent.shieldHits.push({ id: u.id, remaining: left });
  return over ? wound(s, u, 1) : 0;
}
// A robot that never raised one has no shieldHP.
export function dropShield(u) {
  u.shield = 0;
  if (u.shieldHP) u.shieldHP = 0;
}
// Straight to the chassis: melee, a fall and the attention penalty. Returns
// the HP lost, as damage does.
export function wound(s, u, n) {
  if (!u?.hp) return 0;
  const loss = Math.min(u.hp, n);
  u.hp -= loss;
  if (!u.hp) disable(s, u);
  return loss;
}
function disable(s, u) {
  sever(s, u);
  if (u.team) {
    dropCargo(s, u);
    u.movesLeft = u.actionsLeft = u.sprintLeft = u.stun = 0;
    dropShield(u);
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

// Settle a whole domino push before moving the first piece: its moves, the
// farthest unit first, or the one fact that blocks it. Ordinary shoves cannot
// dislodge Stampede. Picketers additionally obey their rank restriction.
export function pushLine(s, at, d, tier = 3) {
  const moves = [];
  for (let u = unitAt(s, at); u; u = unitAt(s, at)) {
    if (!u.hp) return { blocked: `${u.id} is knocked out` };
    if (u.shield) return { blocked: `${u.id} has its shield up` };
    if (resistsPush(u.bot, tier))
      return { blocked: `${u.id} is ${u.bot} and holds its ground` };
    const p = offset(at, d),
      to = surface(s, p),
      fall = !same(p, to);
    const where = (fall ? "below the gap behind " : "behind ") + u.id;
    const what = obstacle(s, to);
    if (what) return { blocked: `There is a ${what} ${where}` };
    const below = fall && unitAt(s, to);
    if (below) return { blocked: `${below.id} is ${where}` };
    moves.unshift({ u, d, to, fall });
    if (fall) break;
    at = to;
  }
  return { moves };
}
export const pushPlan = (...push) => pushLine(...push).moves;
export function push(s, moves) {
  for (const move of moves) displace(s, move);
  if (moves.length === 1) glide(s, moves[0]);
}
export function displace(s, move) {
  const { u, to, fall, impact = 0 } = move;
  sever(s, u);
  if (u.team) dropCargo(s, u);
  u.pos = to;
  const loss = impact + (fall && !landsSafely(u.bot) ? 1 : 0);
  if (loss) damage(s, u, loss);
  // Anything on the landing tile comes after the fall.
  move.fatalFall = fall && !u.hp;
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
