import { stomp, stompPlan } from "./match-stomp.js";
import { offset, atFloor, floorOf, same } from "./board.js";
import { landsSafely } from "./catalog.js";
import {
  matchPathSteps,
  movementAllowance,
  spendStep,
} from "./movement-budget.js";
import { beltAt, canClimb, drive, heading, stepCost } from "./ground.js";
import { adjacent, followStep, line, planConvoy, park } from "./escort.js";
import {
  burn,
  contact,
  damage,
  floorTile,
  open,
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
    if (!canClimb(b, a.pos, a)) return;
    to = atFloor(a.pos, 1 - floorOf(a.pos));
  } else {
    const next = offset(a.pos, cardinal[directions.indexOf(step)]);
    to = surface(s, next);
    fall = !same(to, next);
  }
  if (!floorTile(s, to)) return;
  const occupant = unitAt(s, to);
  let impact;
  if (occupant && occupant.id !== a.id) {
    if (!fall) return;
    impact = stompPlan(s, a, occupant);
    if (!impact) return;
  }
  // A drop lands on rubble without wading into it, so it costs one step.
  return { to, fall, impact, cost: fall ? 1 : stepCost(b, to, a.bot) };
}
// True price of a path up to the first step that cannot be walked.
export function pathCost(s, a, steps) {
  let cost = steps.length,
    at = a;
  for (const step of steps) {
    const move = destination(s, at, step);
    if (!move || move.fall) break;
    cost += move.cost - 1;
    at = { ...a, pos: move.to };
  }
  return cost;
}
// A ledge stomp resolves before the attacker takes the landing hit, even
// when it costs its last HP. An empty Stampede landing stays safe.
const landingLoss = (a, impact) => (impact || !landsSafely(a.bot) ? 1 : 0);
function arrive(s, a, fall, impact) {
  if (fall && landingLoss(a, impact)) {
    damage(s, a, 1);
    if (impact) s.lastEvent.message += " Stampede took 1 fall damage.";
  }
  const effect = a.hp ? contact(s, a) : "Disabled";
  if (effect) s.lastEvent.message += " " + effect + ".";
  return effect;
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
  const charged = spendStep(a, allowSprint, landing.cost);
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
    if (landing.impact) s.lastEvent.message += stomp(s, landing.impact);
  }
  a.pos = to;
  if (step === "climb") observeClimb(s, a, from);
  a.trail = [
    ...a.trail.slice(-2),
    step === "climb" ? step : cardinal[directions.indexOf(step)],
  ];
  if (a.cover) a.cover--;
  const effect = arrive(s, a, fall, landing.impact);
  const tailHit = followStep(s, convoy, burn);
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

// One tile of a belt ride. The belt moves the courier, so it spends nothing
// and leaves the courier's own trail and cover alone.
export function rideBelt(s) {
  const a = courier(s),
    dir = beltAt(s.board, a.pos);
  if (!dir || !drive(a.bot).belts) return false;
  const next = offset(a.pos, heading(dir)),
    to = surface(s, next),
    fall = !same(to, next);
  if (!open(s, to)) return false;
  s.lastEvent = {
    seat: a.id,
    action: "ride",
    from: a.pos,
    to,
    sprint: false,
    message: a.name + " rode the belt " + dir + ".",
  };
  a.pos = to;
  const effect = arrive(s, a, fall);
  if (a.stun) a.movesLeft = 0;
  s.lastEvent.stop = fall
    ? "fall"
    : effect === "Hot sauce" || !a.hp
      ? "damage"
      : effect
        ? "pickup"
        : null;
  return true;
}

// Preview and execution both use walkMatch, including follower positions,
// interrupted sprints, connectors and pickup effects on the remaining budget.
export function routes(s) {
  const a = courier(s);
  if (a.stun) return [];
  const allowance = movementAllowance(a, true);
  const fewest = new Map([[String(a.pos), 0]]),
    result = [];
  // Candidates settle by movement spent, then in the order they were found.
  // Only a shorter path can reopen a tile, to stay within one command.
  const rings = [];
  const explore = (row) => {
    if (row.steps.length >= matchPathSteps) return;
    const actor = courier(row.state);
    for (const dir of directions) {
      const move = destination(row.state, actor, dir);
      if (!move || row.steps.length + 1 >= fewest.get(String(move.to)))
        continue;
      const cost = row.cost + move.cost;
      if (cost <= allowance) (rings[cost] ??= []).push({ row, dir, move });
    }
  };
  explore({ state: s, steps: [], path: [], cost: 0 });
  for (let cost = 1; cost < rings.length; cost++)
    for (const { row, dir, move } of rings[cost] ?? []) {
      const key = String(move.to),
        steps = [...row.steps, dir];
      if (steps.length >= fewest.get(key)) continue;
      const actor = courier(row.state),
        next = copyMatch(row.state);
      if (walkMatch(next, dir, true)) continue;
      const end = courier(next),
        event = next.lastEvent;
      const allowSprint = !!row.sprint || event.sprint || !!actor.sprintLeft;
      const route = {
        to: move.to,
        steps,
        path: [...row.path, move.to],
        allowSprint,
        sprint: allowSprint,
        cost,
        movesLeft: end.movesLeft,
        sprintLeft: end.sprintLeft,
        actionsLeft: end.actionsLeft,
        stop: event.stop,
        tail: line(next, end).map((w) => w.pos),
      };
      if (row.tailPath || line(row.state, actor).length)
        route.tailPath = [...(row.tailPath ?? []), route.tail];
      if (move.fall) {
        route.fallDamage = landingLoss(actor, move.impact);
        route.wouldDisable = !end.hp;
        if (move.impact) {
          const { victim, loss, to } = move.impact;
          route.stomp = { id: victim.id, damage: loss, knockback: to ?? null };
        }
        if (s.mode === "escort")
          route.split = line(row.state, actor).map((w) => w.name);
      }
      if (!fewest.has(key)) result.push(route);
      fewest.set(key, steps.length);
      if (!event.stop) explore({ ...route, state: next });
    }
  return result;
}
