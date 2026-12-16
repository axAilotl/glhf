import { same, has, floorOf } from "../board.js";
import { tileIndex, tilePoint, flood, trace } from "../board-size.js";
import { createMatch, playMatch } from "../match.js";
import { movementAllowance } from "../movement-budget.js";
import { advanceTail, adjacent } from "../escort.js";
import { problem } from "./validate.js";

const direction = (a, b) =>
  floorOf(a) !== floorOf(b)
    ? "climb"
    : a[0] < b[0]
      ? "east"
      : a[0] > b[0]
        ? "west"
        : a[1] < b[1]
          ? "south"
          : "north";
function shipPath(b, g, start, other) {
  const blocked = new Set([...b.workers, other].map((p) => tileIndex(b, p)));
  const route = [start];
  for (const to of [b.packageAt, b.dock]) {
    const { prev } = flood(g, [tileIndex(b, route.at(-1))], blocked);
    const part = trace(b, prev, tileIndex(b, to));
    if (!part.length) problem("No parcel route to dispatch", to);
    route.push(...part);
  }
  return route;
}

// Search states retain every link of the line. A distance field to the
// goal orders expansion but never authorizes a step. The live follower
// movement rule checks the complete tail before each node is admitted.
function escortPath(b, g, start, other, needed) {
  const blocked = new Set(
    [...b.workers, other, b.packageAt, b.dock].map((p) => tileIndex(b, p)),
  );
  const path = [start],
    orders = [];
  let head = { pos: start, tail: [] };
  const coords = g.edges.map((_, i) => tilePoint(b, i));
  for (let i = 0; i <= needed; i++) {
    const worker = i < needed ? b.workers[i] : null;
    const targets = worker ? [worker] : b.bus;
    const { dist } = flood(
      g,
      targets.map((p) => tileIndex(b, p)),
    );
    const seen = new Set(),
      queue = [];
    const push = (node, cost) => {
      const key = [node.pos, ...node.tail]
        .map((p) => tileIndex(b, p))
        .join(",");
      if (seen.has(key)) return;
      seen.add(key);
      const n = tileIndex(b, node.pos),
        d = dist[n];
      if (d < 0) return;
      node.cost = cost;
      node.rank = cost + 2 * d;
      let l = 0,
        r = queue.length;
      while (l < r) {
        const k = (l + r) >> 1;
        if (queue[k].rank < node.rank) r = k;
        else l = k + 1;
      }
      queue.splice(l, 0, node);
    };
    push({ ...head }, 0);
    let end;
    while (queue.length && seen.size < 15000) {
      const row = queue.pop(),
        { pos, tail } = row;
      if (worker ? adjacent(tail.at(-1) ?? pos, worker) : has(b.bus, pos)) {
        end = row;
        break;
      }
      for (const next of g.edges[tileIndex(b, pos)]) {
        if (blocked.has(next)) continue;
        const to = coords[next];
        if (worker && has(b.bus, to)) continue;
        const shifted = advanceTail(pos, to, tail, b.bus, b);
        if (!shifted) continue;
        push({ pos: to, tail: shifted, prev: row }, row.cost + 1);
      }
    }
    if (!end)
      problem(
        worker
          ? "Cannot turn the line to recruit worker " + (i + 1)
          : "The line cannot reach the bus stripe",
        worker ?? b.bus[0],
      );
    const segment = [];
    for (let cur = end; cur.prev; cur = cur.prev) segment.push(cur.pos);
    for (const p of segment.reverse()) {
      orders.push({ to: p });
      path.push(p);
    }
    if (worker) {
      orders.push({ action: "help", target: worker });
      head = { pos: end.pos, tail: [...end.tail, worker] };
      blocked.delete(tileIndex(b, worker));
    } else {
      // The courier must be able to walk past the stripe. The head boards
      // the next step and each later follower advances into the same queue.
      const beyond = g.edges[tileIndex(b, end.pos)].find(
        (n) =>
          !blocked.has(n) &&
          !has(end.tail, coords[n]) &&
          !has(b.bus, coords[n]),
      );
      if (beyond === undefined)
        problem("Widen the apron beyond the bus stripe", end.pos);
      for (let k = 0; k < end.tail.length; k++) {
        const p = k % 2 === 0 ? coords[beyond] : end.pos;
        orders.push({ to: p });
        path.push(p);
      }
    }
  }
  return { path, orders };
}

// Prove both assignments with two-move couriers using the actual match
// commands. Suppress patrols and boosts only. Other workers and the second
// courier remain physical obstacles, including while passing a landing.
export function witnessBoard(b, cap) {
  return { ...b, roundCap: cap, spawns: [], boosts: [] };
}
export const proofSeats = ["A1", "A2"].map((id) => ({
  id,
  name: id,
  team: "A",
  control: "Agent",
  bot: "Tread",
  weapon: "Chainsword",
  utility: "Bubble",
}));
function run(b, g, carrier, count) {
  const a = b.pads.A[carrier],
    c = b.pads.A[1 - carrier];
  const delivery = shipPath(b, g, a, c);
  const escort = escortPath(b, g, c, a, count);
  const scripts = [];
  scripts[carrier] = [
    ...delivery.slice(1).map((to) => ({ to })),
    { action: "dispatch", target: b.dock },
  ];
  scripts[1 - carrier] = escort.orders;
  const commands = [];
  let s = createMatch(witnessBoard(b, 45), proofSeats);
  while (s.phase === "playing") {
    const actor = s.seats.find((a) => a.id === s.activeSeat);
    const orders = scripts[s.seats.indexOf(actor)],
      next = orders[0];
    let cmd = { action: "wait" };
    if (
      next?.to &&
      movementAllowance(actor, true) &&
      !s.seats.some((a) => same(a.pos, next.to)) &&
      !s.workers.some((w) => same(w.pos, next.to))
    ) {
      cmd = { action: direction(actor.pos, next.to), allowSprint: true };
      orders.shift();
    } else if (
      next?.action &&
      actor.actionsLeft &&
      (next.action !== "dispatch" || s.aboard >= count)
    ) {
      cmd = orders.shift();
    }
    const seat = actor.id;
    commands.push({ seat, ...cmd });
    s = playMatch(s, cmd).at(-1);
  }
  if (s.winner !== "A" || s.aboard < count || !s.dispatched)
    problem(
      "The couriers cannot finish together before departure. Widen the lift or the bus apron",
      b.bus[0],
    );
  return {
    count,
    carrier,
    dispatch: s.dispatched,
    rounds: s.round,
    commands,
    paths: [delivery, escort.path],
  };
}
export function escortProof(b, g) {
  const witnesses = [2, 4].flatMap((n) => [0, 1].map((i) => run(b, g, i, n)));
  const legs = [2, 4].map((n) =>
    Math.max(...witnesses.filter((w) => w.count === n).map((w) => w.rounds)),
  );
  return { legs, witnesses };
}
export function replayProof(b, cap, witnesses) {
  for (const { commands, count } of witnesses) {
    let s = createMatch(witnessBoard(b, cap), proofSeats);
    for (const cmd of commands) {
      if (s.phase === "ended") break;
      s = playMatch(s, cmd).at(-1);
    }
    if (
      s.winner !== "A" ||
      s.aboard < count ||
      s.round > Math.min(cap, s.dispatched + 2)
    )
      throw Error("Escort missed the priced departure.");
  }
}
