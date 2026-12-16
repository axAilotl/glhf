// GLHF coordinates retain [x, y] for ground and [x, y, 1] for the deck.
import {
  WIDTH,
  HEIGHT,
  CONNECTORS,
  atFloor,
  floorOf,
  canRide,
} from "./board.js";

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
export function arenaGraph(board, bot, blocked = []) {
  const w = board.width ?? WIDTH,
    area = w * (board.height ?? HEIGHT);
  const size = area * (board.floors ?? 1);
  const closed = new Uint8Array(size),
    links = new Uint8Array(area);
  for (const layer of [board.walls, board.voids, board.crates, blocked])
    for (const p of layer ?? []) closed[tileIndex(board, p)] = 1;
  if (board.floors === 2)
    for (const kind of CONNECTORS) {
      if (!canRide(bot, kind)) continue;
      for (const p of board[kind] ?? []) links[tileIndex(board, p)] = 1;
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
  return { edges, closed, board };
}
export function arenaNeighbors(board, point, bot) {
  if (!inside(board, point)) return [];
  return arenaGraph(board, bot).edges[tileIndex(board, point)].map((i) =>
    tilePoint(board, i),
  );
}

export function flood({ edges, closed }, sources, forbidden = new Set()) {
  const prev = new Int16Array(edges.length).fill(-1);
  const dist = new Int16Array(edges.length).fill(-1);
  const queue = [];
  for (const s of sources) {
    if (closed[s] || forbidden.has(s)) continue;
    queue.push(s);
    prev[s] = s;
    dist[s] = 0;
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

export function arenaPath(board, start, end, bot, blocked = []) {
  if (!inside(board, start) || !inside(board, end)) return [];
  const origin = tileIndex(board, start);
  const graph = arenaGraph(
    board,
    bot,
    blocked.filter((p) => tileIndex(board, p) !== origin),
  );
  return trace(board, flood(graph, [origin]).prev, tileIndex(board, end));
}
