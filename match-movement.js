import {
  offset,
  atFloor,
  canRide,
  connectorAt,
  floorOf,
  same,
} from "./board.js";
import { upgrades } from "./catalog.js";
import { spendStep, movementAllowance } from "./movement-budget.js";
import { adjacent, followStep, line, planConvoy, park } from "./escort.js";
import {
  burn,
  contact,
  damage,
  floorTile,
  surface,
  unitAt,
} from "./match-world.js";
import { cardinal } from "./units.js";
import { observeClimb } from "./match-patrol.js";

export const directions = ["north", "east", "south", "west", "climb"];
export function copyMatch(s) {
  // Geometry is immutable, incl. a separate snapshot of each mutable pickup.
  const { board, ...mutable } = s;
  return { ...structuredClone(mutable), board };
}
export function courier(s, id = s.activeSeat) {
  return s.seats.find((a) => a.id === id);
}
export const exhausted = (a) =>
  !a.hp || (!a.actionsLeft && !movementAllowance(a));
function threat(s, a, p) {
  return !a.cover && s.patrol.some((u) => !u.stun && adjacent(u.pos, p));
}
function destination(s, a, step) {
  let to,
    fall = false;
  const b = s.board;
  if (step === "climb") {
    if (!canRide(a.bot, connectorAt(b, a.pos))) return;
    to = atFloor(a.pos, 1 - floorOf(a.pos));
  } else {
    const next = offset(a.pos, cardinal[directions.indexOf(step)]);
    to = surface(s, next);
    fall = !same(to, next);
  }
  if (!floorTile(s, to)) return;
  const occupant = unitAt(s, to);
  if (
    occupant &&
    !(
      fall &&
      a.bot === "Stampede" &&
      occupant.hp &&
      !(s.mode === "escort" && occupant.team)
    )
  )
    return;
  return { to, fall };
}

export function walkMatch(s, step, allowSprint) {
  const a = courier(s),
    landing = destination(s, a, step);
  if (!landing) return "blocked";
  const { to, fall } = landing;
  const convoy = fall ? [] : planConvoy(s, a, to);
  if (!convoy) return "tail blocked";
  const from = a.pos,
    seen = threat(s, a, from),
    rescued = s.aboard;
  const charged = spendStep(a, allowSprint);
  s.lastEvent = {
    seat: a.id,
    action: step,
    from,
    to,
    sprint: charged,
    message:
      a.name +
      (charged ? " spent an action to sprint." : " moved " + step + "."),
  };
  if (fall) {
    park(s, line(s, a));
    const landed = unitAt(s, to);
    if (landed) damage(s, landed, landed.hp);
  }
  a.pos = to;
  if (step === "climb") observeClimb(s, a, from);
  a.trail = [
    ...a.trail.slice(-2),
    step === "climb" ? step : cardinal[directions.indexOf(step)],
  ];
  if (a.cover) a.cover--;
  if (fall && !upgrades[a.bot]) damage(s, a, 1);
  const effect = a.hp ? contact(s, a) : "Disabled";
  const tailHit = followStep(s, convoy, burn);
  if (effect) s.lastEvent.message += " " + effect + ".";
  s.lastEvent.stop = fall
    ? "fall"
    : effect === "Hot sauce" || !a.hp || tailHit
      ? "damage"
      : effect
        ? "pickup"
        : s.aboard !== rescued
          ? "boarding"
          : !seen && threat(s, a, to)
            ? "threat"
            : exhausted(a)
              ? "exhausted"
              : null;
}

// Preview and execution both use walkMatch, including follower positions,
// interrupted sprints, connectors and pickup effects on the remaining budget.
export function routes(s) {
  const a = courier(s);
  if (a.stun) return [];
  const max = Math.min(6, movementAllowance(a, true));
  const seen = new Set([String(a.pos)]);
  const queue = [{ state: s, steps: [], path: [] }],
    result = [];
  for (const row of queue) {
    if (row.steps.length >= max) continue;
    const actor = courier(row.state);
    for (const dir of directions) {
      const move = destination(row.state, actor, dir);
      if (!move || seen.has(String(move.to))) continue;
      const next = copyMatch(row.state);
      if (walkMatch(next, dir, true)) continue;
      const end = courier(next),
        event = next.lastEvent;
      seen.add(String(move.to));
      const allowSprint = !!row.sprint || event.sprint || !!actor.sprintLeft;
      const route = {
        to: move.to,
        steps: [...row.steps, dir],
        path: [...row.path, move.to],
        allowSprint,
        sprint: allowSprint,
        cost: row.steps.length + 1,
        movesLeft: end.movesLeft,
        sprintLeft: end.sprintLeft,
        actionsLeft: end.actionsLeft,
        stop: event.stop,
        tail: line(next, end).map((w) => w.pos),
      };
      if (row.tailPath || line(row.state, actor).length)
        route.tailPath = [...(row.tailPath ?? []), route.tail];
      if (move.fall) {
        route.fallDamage = upgrades[actor.bot] ? 0 : 1;
        route.wouldDisable = !end.hp;
        if (s.mode === "escort")
          route.split = line(row.state, actor).map((w) => w.name);
      }
      result.push(route);
      if (!event.stop) queue.push({ ...route, state: next });
    }
  }
  return result;
}
