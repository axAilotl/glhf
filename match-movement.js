import { stomp, stompPlan } from "./match-stomp.js";
import { offset, atFloor, floorOf, same } from "./board.js";
import { inside } from "./board-size.js";
import { isFullTurn, landsSafely } from "./catalog.js";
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
  floorTile,
  obstacle,
  open,
  settleSlips,
  stung,
  surface,
  unitAt,
  wound,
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
// What stands in the way of a step that cannot be walked.
export function blocker(s, a, step) {
  if (step === "climb" && !canClimb(s.board, a.pos, a))
    return `climb at ${a.pos}: no connector you can use`;
  const next =
    step === "climb"
      ? atFloor(a.pos, 1 - floorOf(a.pos))
      : offset(a.pos, cardinal[directions.indexOf(step)]);
  if (!inside(s.board, next)) return step + ": map edge";
  const to = surface(s, next);
  return `${step} to ${to}: ${unitAt(s, to)?.id ?? obstacle(s, to)}`;
}
// A ledge stomp resolves before the attacker takes the landing hit, even
// when it costs its last HP. An empty Stampede landing stays safe.
const landingLoss = (a, impact) => (impact || !landsSafely(a.bot) ? 1 : 0);
function arrive(s, a, fall, impact, roll) {
  if (fall && landingLoss(a, impact)) {
    wound(s, a, 1, roll);
    if (impact) s.lastEvent.message += ` ${a.bot} took 1 fall damage.`;
  }
  const effect = a.hp ? contact(s, a, roll) : "Disabled";
  if (effect) s.lastEvent.message += " " + effect + ".";
  return effect;
}

export function walkMatch(s, step, allowSprint, roll) {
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
    if (landing.impact) s.lastEvent.message += stomp(s, landing.impact, roll);
  }
  a.pos = to;
  if (step === "climb") observeClimb(s, a, from);
  a.trail = [
    ...a.trail.slice(-2),
    step === "climb" ? step : cardinal[directions.indexOf(step)],
  ];
  if (a.cover) a.cover--;
  if (isFullTurn(a.utility)) a.walked = s.round;
  const effect = arrive(s, a, fall, landing.impact, roll);
  const tailHit = followStep(s, convoy, (s, w) => burn(s, w, roll));
  settleSlips(s, roll);
  s.lastEvent.stop = fall
    ? "fall"
    : stung(effect) || !a.hp || tailHit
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
export function rideBelt(s, roll) {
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
  const effect = arrive(s, a, fall, undefined, roll);
  settleSlips(s, roll);
  if (a.stun) a.movesLeft = 0;
  s.lastEvent.stop = fall
    ? "fall"
    : stung(effect) || !a.hp
      ? "damage"
      : effect
        ? "pickup"
        : null;
  return true;
}

// Preview and execution both use walkMatch, including follower positions,
// interrupted sprints, connectors and pickup effects on the remaining budget.
// A preview has no roller, so a route never shows how a roll would fall.
// endFacts(state, courier) adds what holds once a route has been walked.
export function routes(s, endFacts) {
  const a = courier(s);
  if (a.stun) return [];
  const allowance = movementAllowance(a, true),
    longest = matchPathSteps(s.board);
  // A drop costs HP and ends the command, so it never stands in for a walk to
  // the same tile. It is listed beside the walk when it takes fewer steps, or
  // fewer moves over rubble.
  const walks = new Map([[String(a.pos), 0]]),
    drops = new Map(),
    result = [];
  // A walk goes on from a place: its tile and where its line of workers
  // stands, which frees some tiles and blocks others.
  const tailOf = (state, u) => line(state, u).map((w) => w.pos);
  const placeOf = (to, tail) => [to, ...tail].join(" ");
  const passed = new Map([[placeOf(a.pos, tailOf(s, a)), 0]]);
  const beaten = ({ to, fall }, place, n) =>
    fall
      ? n >= walks.get(String(to)) || n >= drops.get(String(to))
      : n >= passed.get(place);
  // Candidates settle by movement spent, then in the order they were found.
  // Only a shorter path can reopen a tile, to stay within one command.
  const rings = [];
  const explore = (row) => {
    if (row.steps.length >= longest) return;
    const actor = courier(row.state);
    for (const dir of directions) {
      const move = destination(row.state, actor, dir);
      if (!move) continue;
      const convoy = move.fall ? [] : planConvoy(row.state, actor, move.to);
      if (!convoy) continue;
      const tail = convoy.map((w) => w.at);
      const place = placeOf(move.to, tail);
      if (beaten(move, place, row.steps.length + 1)) continue;
      const cost = row.cost + move.cost;
      if (cost <= allowance)
        (rings[cost] ??= []).push({ row, dir, move, place });
    }
  };
  explore({ state: s, steps: [], path: [], cost: 0 });
  for (let cost = 1; cost < rings.length; cost++)
    // Walks first, so a drop is held against every walk of the same cost.
    for (const { row, dir, move, place } of (rings[cost] ?? []).sort(
      (p, q) => p.move.fall - q.move.fall,
    )) {
      const key = String(move.to),
        fewest = move.fall ? drops : walks,
        steps = [...row.steps, dir];
      if (beaten(move, place, steps.length)) continue;
      // Another way to a listed tile only matters if it can go on from there.
      const last = cost === allowance || steps.length === longest;
      if (last && fewest.has(key)) continue;
      const actor = courier(row.state),
        next = copyMatch(row.state);
      walkMatch(next, dir, true);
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
        tail: tailOf(next, end),
      };
      // Where a slip ends is rolled when the path is walked, so nothing that
      // holds after it can be told, whoever slips.
      const slips = (id) => event.slips?.some((slip) => slip.id === id);
      if (slips(a.id)) route.slip = "unknown";
      if (!event.slips && !fewest.has(key))
        Object.assign(route, endFacts?.(next, end));
      const belt = drive(a.bot).belts && beltAt(s.board, move.to);
      if (belt) route.belt = belt;
      if (move.fall || !end.hp) route.wouldDisable = !end.hp;
      if (row.tailPath || line(row.state, actor).length)
        route.tailPath = [...(row.tailPath ?? []), route.tail];
      if (move.fall) {
        route.fallDamage = landingLoss(actor, move.impact);
        if (move.impact) {
          const { victim, loss, to } = move.impact;
          route.stomp = {
            id: victim.id,
            damage: loss,
            knockback: to ?? null,
            ...(slips(victim.id) && { slip: "unknown" }),
          };
        }
        if (s.mode === "escort")
          route.split = line(row.state, actor).map((w) => w.name);
      }
      if (!fewest.has(key)) result.push(route);
      if (!(fewest.get(key) <= steps.length)) fewest.set(key, steps.length);
      // A picketer only stops the step that comes into its reach, so another
      // way to the same tile can still go on.
      if (!move.fall && event.stop !== "threat")
        passed.set(place, steps.length);
      if (!event.stop) explore({ ...route, state: next });
    }
  return result;
}
