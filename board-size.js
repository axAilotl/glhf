// GLHF coordinates retain [x, y] for ground and [x, y, 1] for the deck.
import {
  WIDTH,
  HEIGHT,
  CONNECTORS,
  atFloor,
  floorOf,
  canRide,
} from "./board.js";
import { stepCost } from "./ground.js";

export function inside(board, p) {
  return (
    Array.isArray(p) &&
    (p.length === 2 || (p.length === 3 && p[2] === 1 && board.floors === 2)) &&
    Number.isInteger(p[0]) &&
    Number.isInteger(p[1]) &&
    p[0] >= 0 &&
    p[0] < (board.width ?? WIDTH) &&
    p[1] >= 0 &&
    p[1] < (board.height ?? HEIGHT)
  );
}
export function tileIndex(board, p) {
  return (
    (floorOf(p) * (board.height ?? HEIGHT) + p[1]) * (board.width ?? WIDTH) +
    p[0]
  );
}
export function tilePoint(board, index) {
  const w = board.width ?? WIDTH,
    h = board.height ?? HEIGHT;
  return atFloor(
    [index % w, Math.floor(index / w) % h],
    Math.floor(index / (w * h)),
  );
}

// Pre-index once per chassis during Foundry validation. The live match uses
// the same edges with occupied tiles masked out for each command.
export function arenaGraph(board, bot, blocked = [], team) {
  const w = board.width ?? WIDTH,
    area = w * (board.height ?? HEIGHT);
  const size = area * (board.floors ?? 1);
  const closed = new Uint8Array(size),
    links = new Uint8Array(area);
  for (const layer of [
    board.walls,
    board.voids,
    board.crates,
    board.fence,
    board.gate && !board.gateOpen ? [board.gate] : [],
    blocked,
  ])
    for (const p of layer ?? []) closed[tileIndex(board, p)] = 1;
  if (board.floors === 2) {
    for (const kind of CONNECTORS) {
      if (!canRide(bot, kind)) continue;
      for (const p of board[kind] ?? []) links[tileIndex(board, p)] = 1;
    }
    for (const p of board.teamRamps?.[team] ?? [])
      links[tileIndex(board, p)] = 1;
  }
  const edges = Array.from({ length: size }, (_, i) => {
    if (closed[i]) return [];
    const n = i % area,
      col = n % w,
      near = [];
    if (n >= w) near.push(i - w);
    if (col < w - 1) near.push(i + 1);
    if (n < area - w) near.push(i + w);
    if (col) near.push(i - 1);
    if (links[n]) near.push(i < area ? i + area : i - area);
    return near.filter((j) => !closed[j]);
  });
  // The two service entrances at Records Annex only admit incoming patrols.
  // The fence itself is never an occupiable tile.
  if (board.mode === "drill" && bot === "Picketer")
    for (const { from, to } of board.patrolEntries ?? []) {
      const a = tileIndex(board, from),
        b = tileIndex(board, to);
      if (!closed[a] && !closed[b]) edges[a].push(b);
    }
  const rough = (board.rubble ?? []).filter((p) => stepCost(board, p, bot) > 1);
  if (!rough.length) return { edges, closed, board };
  const cost = new Uint8Array(size).fill(1);
  for (const p of rough) cost[tileIndex(board, p)] = stepCost(board, p, bot);
  return { edges, closed, board, cost };
}
export function arenaNeighbors(board, point, bot) {
  if (!inside(board, point)) return [];
  return arenaGraph(board, bot).edges[tileIndex(board, point)].map((i) =>
    tilePoint(board, i),
  );
}

// Distances are movement spent. Search outward from where a walk starts, or
// set toward when the sources are its goals, since rubble is paid on entry.
export function flood(
  { edges, closed, cost },
  sources,
  forbidden = new Set(),
  toward = false,
) {
  const prev = new Int16Array(edges.length).fill(-1);
  const dist = new Int16Array(edges.length).fill(-1);
  const queue = [];
  for (const s of sources) {
    if (closed[s] || forbidden.has(s)) continue;
    queue.push(s);
    prev[s] = s;
    dist[s] = 0;
  }
  if (cost) {
    const rings = [queue];
    for (let d = 0; d < rings.length; d++)
      for (const i of rings[d] ?? []) {
        if (dist[i] !== d) continue;
        for (const j of edges[i]) {
          const next = d + cost[toward ? i : j];
          if (forbidden.has(j) || (dist[j] !== -1 && dist[j] <= next)) continue;
          prev[j] = i;
          dist[j] = next;
          (rings[next] ??= []).push(j);
        }
      }
    return { prev, dist };
  }
  for (const i of queue) {
    for (const j of edges[i]) {
      if (prev[j] !== -1 || forbidden.has(j)) continue;
      prev[j] = i;
      dist[j] = dist[i] + 1;
      queue.push(j);
    }
  }
  return { prev, dist };
}

export function trace(board, prev, goal) {
  if (prev[goal] === -1) return [];
  const route = [];
  for (let i = goal; i !== prev[i]; i = prev[i])
    route.push(tilePoint(board, i));
  return route.reverse();
}

export function arenaPath(board, start, end, bot, blocked = [], team) {
  if (!inside(board, start) || !inside(board, end)) return [];
  const origin = tileIndex(board, start);
  const graph = arenaGraph(
    board,
    bot,
    blocked.filter((p) => tileIndex(board, p) !== origin),
    team,
  );
  return trace(board, flood(graph, [origin]).prev, tileIndex(board, end));
}
