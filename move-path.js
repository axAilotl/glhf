import { same, has } from "./board.js";
import { greasy } from "./blast.js";
import { dirs } from "./game.js";
import { crossing, stride } from "./mobility.js";
import { makeEvent, playEvent } from "./run.js";
import {
  checkPath,
  movementAllowance,
  soloPathSteps,
  spendStep,
} from "./movement-budget.js";
function tile(s, dir) {
  if (dir !== "climb") return stride(s, dirs[dir]);
  const connector = crossing(s);
  return connector.allowed ? connector : null;
}
function pickup(s, to) {
  if (s.parcel && same(s.parcel, to)) return "parcel";
  if (
    (s.boxes < (s.boxCapacity ?? 1) && has(s.pickups, to)) ||
    (s.ammo < s.maxAmmo && has(s.ammoPacks, to)) ||
    (s.integrity < s.maxHP && has(s.repairs, to))
  )
    return "item";
  if (has(s.boosts, to)) return "boost";
}
function interruption(s, move, n) {
  if (pickup(s, move.to)) return "pickup";
  if (move.fall) return "fall";
  if (s.fires?.some((f) => same(f.at, move.to)) || greasy(s, move.to))
    return "hazard";
  if (s.cover < n && has(s.sight, move.to)) return "sighting";
  if (s.pendingThreat && same(s.pendingThreat.tile, move.to)) return "threat";
}
export function movementRoutes(s) {
  if (s.phase !== "playing") return [];
  const budget = Math.min(soloPathSteps, movementAllowance(s, true));
  const seen = new Set([String(s.pos)]);
  const routes = [],
    queue = [
      {
        to: s.pos,
        steps: [],
        path: [],
        movesLeft: s.movesLeft,
        sprintLeft: s.sprintLeft ?? 0,
        actionsLeft: s.actionsLeft,
      },
    ];
  for (const prev of queue) {
    if (prev.steps.length >= budget) continue;
    const at = { ...s, ...prev, pos: prev.to };
    for (const dir of [...Object.keys(dirs), "climb"]) {
      const move = tile(at, dir);
      if (!move || seen.has(String(move.to))) continue;
      seen.add(String(move.to));
      const cost = prev.steps.length + 1,
        b = { ...at };
      const sprint = !b.movesLeft || !!prev.sprint;
      spendStep(b, true);
      const stop =
        interruption(s, move, cost) ??
        (!movementAllowance(b) && !b.actionsLeft ? "exhausted" : null);
      const item = pickup(s, move.to);
      if (item === "parcel") b.sprintLeft = 0;
      if (item === "boost") b.movesLeft += 2;
      const route = {
        to: move.to,
        steps: [...prev.steps, dir],
        path: [...prev.path, move.to],
        sprint,
        cost,
        movesLeft: b.movesLeft,
        sprintLeft: b.sprintLeft,
        actionsLeft: b.actionsLeft,
        stop,
      };
      routes.push(route);
      if (!stop) queue.push(route);
    }
  }
  return routes;
}
export async function movePath(s, args, actor, execute = playEvent) {
  if (s.phase !== "playing") throw Error("Launch a run before playing.");
  checkPath(s, args);
  const frames = [];
  let stop = "complete";
  for (const dir of args.steps) {
    const move = tile(s, dir);
    if (!move) {
      if (!frames.length) throw Error("Blocked tile or unavailable connector.");
      stop = "blocked";
      break;
    }
    const event = makeEvent(
      s,
      "play",
      {
        action: dir,
        ...(!frames.length ? { note: args.note, quip: args.quip } : {}),
      },
      actor,
    );
    event.batch = true;
    if (!s.movesLeft && !s.sprintLeft) event.sprint = true;
    const next = await execute(s, event);
    frames.push(next);
    stop =
      next.phase !== "playing"
        ? "ended"
        : next.integrity < s.integrity
          ? "damage"
          : !same(next.pos, move.to)
            ? "displaced"
            : (interruption(s, move, 1) ??
              (next.turn !== s.turn ? "exhausted" : null));
    if (stop) break;
    s = next;
  }
  return { frames, stop: stop ?? "complete" };
}
