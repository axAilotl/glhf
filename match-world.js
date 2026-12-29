import { same, has, offset, atFloor, floorOf, connectorAt } from "./board.js";
import { inside } from "./board-size.js";
import { drive, headings, rampTeam } from "./ground.js";
import { cardinal } from "./units.js";
import {
  greaseRounds,
  isProjectile,
  kitStats,
  landsSafely,
  resistsPush,
  slipTiles,
} from "./catalog.js";
import { cast } from "./dice.js";
import { chassisLabel } from "./drives.js";
import { cargoAt, dropCargo } from "./modes/ctf.js";
import { insideArea } from "./modes/rumble.js";
import { isRumble } from "./modes/scenarios.js";
import { blastTiles, gearOf, greasy, inArea, patchTiles } from "./blast.js";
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
export function unload(s, a, target, impact = 0, roll) {
  const u = [...s.workers, ...s.patrol].find((u) => u.id === a.carry.id);
  a.carry = null;
  const to = surface(s, target);
  displace(s, { u, to, fall: !same(target, to), impact }, roll);
}

// A shield takes a hit first. If the hit is larger than what is left of the
// shield, the shield breaks and the chassis loses 1 HP, whatever the size.
export function damage(s, u, n, roll) {
  if (!u?.hp || !u.shieldHP) return wound(s, u, n, roll);
  const over = n > u.shieldHP;
  const left = Math.max(0, u.shieldHP - n);
  if (left) u.shieldHP = left;
  else dropShield(u);
  s.lastEvent.shieldHits ??= [];
  s.lastEvent.shieldHits.push({ id: u.id, remaining: left });
  return over ? wound(s, u, 1, roll) : 0;
}
// A robot that never raised one has no shieldHP.
export function dropShield(u) {
  u.shield = 0;
  if (u.shieldHP) u.shieldHP = 0;
}
// Straight to the chassis: melee, a fall and the attention penalty. Returns
// the HP lost, as damage does.
export function wound(s, u, n, roll) {
  if (!u?.hp) return 0;
  const loss = Math.min(u.hp, n);
  u.hp -= loss;
  if (!u.hp) disable(s, u, roll);
  return loss;
}
// Whose Point Defense covers a unit now, if anybody's. Only robots of the same
// side count, whoever fired. Walls and crates make no difference.
const guardOver = (s, u) =>
  u.team &&
  [u, ...s.seats].find(
    (a) =>
      a.guard && a.hp && a.pos && a.team === u.team && inArea(a.pos, u.pos),
  );
// Whether Point Defense stops this gear for this unit. Every projectile asks
// here for each unit it reaches, at the moment it does, so a shell is stopped
// by whoever is there as it lands. The event keeps each one.
export function intercepted(s, u, gear) {
  const by = u?.hp && isProjectile(gear) && guardOver(s, u);
  if (!by) return false;
  (s.lastEvent.intercepts ??= []).push({
    id: u.id,
    at: u.pos,
    by: by.id,
    gear,
  });
  return true;
}
export const interceptNote = ({ lastEvent: { intercepts } }) =>
  intercepts
    ? ` Point Defense covered ${intercepts.map(({ id }) => id).join(", ")}.`
    : "";
// `how` is the list on the event that names this unit.
function disable(s, u, roll, how = "disabled") {
  sever(s, u);
  if (u.team) {
    dropCargo(s, u);
    u.movesLeft = u.actionsLeft = u.sprintLeft = u.stun = 0;
    dropShield(u);
    if (u.guard) u.guard = 0;
    if (u.boost) u.boost = 0;
    if (isRumble(s.mode)) {
      u.knockouts++;
      u.out = !u.redeploys;
    }
    if (u.carry) {
      const p = landing(s, [u.pos]);
      if (p) unload(s, u, p, 0, roll);
    }
  }
  // Keep a downed courier on the board only while a partner can restart
  // them. A permanent wreck would block a loose parcel or the only dock.
  if (!u.team || s.mode !== "escort" || u.restarted) u.pos = null;
  s.lastEvent[how] ??= [];
  s.lastEvent[how].push(u.id);
}
// The round closes on the ground a rumble has shut. No shield helps, and nobody
// gets the credit, so the event lists these robots apart.
export function closeArea(s, roll) {
  for (const a of s.seats) {
    if (!a.hp || insideArea(s.board, s.round, a.pos)) continue;
    a.hp = 0;
    disable(s, a, roll, "closed");
  }
}
export function hitAt(s, p, n, roll) {
  const i = s.crates.findIndex((v) => same(v, p));
  if (i < 0) return damage(s, unitAt(s, p), n, roll);
  if ((s.crateHP[i] -= n) <= 0) {
    s.crateHP.splice(i, 1);
    s.crates.splice(i, 1);
  }
}
export function burn(s, u, roll) {
  if (
    !u?.pos ||
    u.burned === s.round ||
    !s.fires.some((f) => same(f.at, u.pos))
  )
    return;
  u.burned = s.round;
  damage(s, u, 1, roll);
  return true;
}
// Grease hurts whoever comes onto it or stands in it, once a round like fire,
// and then they slip. Nobody slips before everything that was planned with them
// has landed, so this only puts them on the event. settleSlips does the rest.
export function grease(s, u, roll) {
  if (!u?.pos || !u.hp || u.slipped === s.round || !greasy(s, u.pos)) return;
  u.slipped = s.round;
  if (intercepted(s, u, "Grease Gun")) return;
  const at = u.pos;
  damage(s, u, kitStats["Grease Gun"].damage, roll);
  // A hover drive has no grip to lose.
  if (u.hp && !drive(u.bot)?.floats)
    (s.lastEvent.slips ??= []).push({ id: u.id, at });
  return true;
}
// Rolls and plays every slip that is still due, in the order they came up. In
// a preview they stay due, without a direction or a path.
export function settleSlips(s, roll) {
  const { slips } = s.lastEvent;
  if (!roll || !slips) return;
  const done = [];
  // A slip can knock out a carrier, and the passenger may land in grease.
  for (const slip of slips) {
    if (slip.dir) continue;
    const u = occupied(s).find((v) => v.id === slip.id);
    if (!u?.hp) continue;
    const n = cast(roll, cardinal.length) - 1;
    slip.at = u.pos;
    slip.dir = headings[n];
    slip.path = coast(s, u, cardinal[n], slipTiles, roll);
    done.push(`${u.id} to ${slip.path.at(-1) ?? slip.at}`);
  }
  // The event has them all. The line stays short enough to record.
  if (done.length)
    s.lastEvent.message +=
      ` Slipped: ${done.slice(0, 6).join(", ")}` +
      (done.length > 6 ? ` and ${done.length - 6} more.` : ".");
  // Whoever was knocked out or lifted away first never slipped.
  s.lastEvent.slips = slips.filter((slip) => slip.dir);
  if (!s.lastEvent.slips.length) delete s.lastEvent.slips;
}
// Lay a patch. Everybody in it is in it at once.
export function layGrease(s, at, roll) {
  s.grease = [...(s.grease ?? []), { at, remaining: greaseRounds }];
  const tiles = patchTiles(s.board, at);
  return occupied(s).filter(
    (u) => u.hp && has(tiles, u.pos) && grease(s, u, roll),
  );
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
// pipeline. A worker must survive the landing before a bus extraction. roll
// comes from playMatch (dice.js), so anything that can end in a landing passes
// it on. A preview has none.
export function contact(s, u, roll) {
  const hot = burn(s, u, roll);
  const slick = grease(s, u, roll);
  if (!u.hp) return "Disabled";
  if (u.kind === "worker") boardBus(s, u);
  let reason;
  if (u.team) {
    if (u.carry?.kind === "worker" && has(s.board.bus, u.pos)) {
      const passenger = s.workers.find((w) => w.id === u.carry.id);
      passenger.pos = u.pos;
      u.carry = null;
      burn(s, passenger, roll);
      boardBus(s, passenger);
      reason = "Bus stop";
    }
    reason = cargoAt(s, u) || reason;
    reason = supplies(s, u) || reason;
  }
  return hot ? "Hot sauce" : slick ? "Grease" : reason;
}
// Whether an arrival cost HP, from what contact returned.
export const stung = (effect) => effect === "Hot sauce" || effect === "Grease";

// Settle a whole domino push before moving the first piece: its moves, the
// farthest unit first, or the one fact that blocks it. Ordinary shoves cannot
// dislodge Stampede. Picketers additionally obey their rank restriction.
export function pushLine(s, at, d, tier = 3) {
  const moves = [];
  for (let u = unitAt(s, at); u; u = unitAt(s, at)) {
    if (!u.hp) return { blocked: `${u.id} is knocked out` };
    if (u.shield) return { blocked: `${u.id} has its shield up` };
    if (resistsPush(u.bot, tier))
      return {
        blocked: `${u.id} is ${chassisLabel(u.bot)} and holds its ground`,
      };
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
export function push(s, moves, roll) {
  for (const move of moves) displace(s, move, roll);
  if (moves.length === 1) glide(s, moves[0], roll);
}
export function displace(s, move, roll) {
  const { u, to, fall, impact = 0 } = move;
  sever(s, u);
  if (u.team) dropCargo(s, u);
  u.pos = to;
  const loss = impact + (fall && !landsSafely(u.bot) ? 1 : 0);
  if (loss) damage(s, u, loss, roll);
  // Anything on the landing tile comes after the fall.
  move.fatalFall = fall && !u.hp;
  if (u.hp) contact(s, u, roll);
}
// Moves one unit up to n tiles in a line, until something stands in the way or
// it drops over a ledge. Each tile is an arrival. Returns the tiles it reached.
function coast(s, u, d, n, roll) {
  const path = [];
  for (let fall; n > 0 && u.hp && u.pos && !fall; n--) {
    const next = offset(u.pos, d),
      to = surface(s, next);
    if (!open(s, to)) break;
    fall = !same(next, to);
    displace(s, { u, to, fall }, roll);
    path.push(to);
  }
  return path;
}
// Nothing under a hover drive grips the floor. Pushed on its own it keeps
// going. The event keeps the path, for the board to draw.
function glide(s, { u, d, to, fall }, roll) {
  if (fall) return;
  const more = (drive(u.bot)?.slide ?? 1) - 1;
  const path = [to, ...coast(s, u, d, more, roll)];
  if (path.length < 2) return;
  s.lastEvent.slides ??= [];
  s.lastEvent.slides.push({ id: u.id, path });
}
// Settle who is in the area and who is covered before anyone falls. A passenger
// dropped by one victim lands after the blast. Returns the units it hit, with
// what each took before any shield.
export function blast(s, mark, roll) {
  const struck = blastTiles(s.board, mark).map((tile) => ({
    ...tile,
    unit: unitAt(s, tile.at),
    crate: has(s.crates, tile.at),
  }));
  for (const tile of struck)
    if (intercepted(s, tile.unit, gearOf(mark))) tile.unit = null;
  const hits = struck
    .filter(({ unit }) => unit?.hp)
    .map(({ at, damage, unit }) => ({ id: unit.id, at, damage }));
  for (const { at, damage: n, unit, crate } of struck) {
    if (unit) damage(s, unit, n, roll);
    else if (crate) hitAt(s, at, n, roll);
  }
  return hits;
}
// Nobody acts as a shell lands, so the event keeps its hits for every replay.
function land(s, mark, roll) {
  const { at, splash } = mark;
  const blasts = (s.lastEvent.blasts ??= []);
  blasts.push({ at, ...(splash && { splash }), hits: blast(s, mark, roll) });
}
export function worldEffects(s, roll) {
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
  for (const mark of s.marks) if (--mark.remaining === 0) land(s, mark, roll);
  s.marks = s.marks.filter((m) => m.remaining > 0);
  for (const u of occupied(s)) burn(s, u, roll);
  for (const f of s.fires)
    if (has(s.crates, f.at) && f.burned !== s.round) hitAt(s, f.at, 1, roll);
  // A decoy that takes its own steps keeps its feet.
  for (const u of occupied(s)) if (u.kind !== "double") grease(s, u, roll);
  settleSlips(s, roll);
}
export function expireEffects(s) {
  s.doubles = s.doubles.filter((d) => d.pos && d.steps.length);
  s.fires = s.fires.filter((f) => --f.remaining > 0);
  if (s.grease) s.grease = s.grease.filter((g) => --g.remaining > 0);
}
