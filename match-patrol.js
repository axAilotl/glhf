import { distance, same, offset } from "./board.js";
import { arenaGraph, inside, tileIndex, flood, trace } from "./board-size.js";
import { adjacent } from "./escort.js";
import { tiers, tierFor, clearLine } from "./patrol.js";
import {
  contact,
  damage,
  occupied,
  open,
  push,
  pushPlan,
  settleSlips,
} from "./match-world.js";
import { cardinal } from "./units.js";

export function picketers(board) {
  return board.spawns.map((pos, id) => {
    const tier = tierFor(id, board.difficulty),
      { hp, name } = tiers[tier];
    return {
      pos,
      id: "P" + id,
      kind: "picketer",
      name,
      tier,
      hp,
      maxHP: hp,
      stun: 0,
    };
  });
}

// Keep the authored spawns and ranks. In a group the closest picketer
// takes the radio, leaving at least one regular patrol on worker duty.
export function assignChaser(s) {
  if (s.patrol.length < 2) return;
  const graph = arenaGraph(s.board, "Picketer");
  const { dist } = flood(
    graph,
    s.seats.map((a) => tileIndex(s.board, a.pos)),
  );
  let closest,
    best = Infinity;
  for (const u of s.patrol) {
    const steps = dist[tileIndex(s.board, u.pos)];
    if (steps >= 0 && steps < best) {
      closest = u;
      best = steps;
    }
  }
  const chaser = closest ?? s.patrol[0];
  chaser.chaser = true;
  chaser.pursuit = chase(s, chaser, graph)?.target.id ?? null;
}

// Senior picketers who saw the lift doors close search the other landing.
// The target stays at that tile until they actually see the courier again.
export function observeClimb(s, a, from) {
  if (!s.patrol.length || a.cover) return;
  const obstacles = [...s.board.walls, ...s.board.voids, ...s.crates];
  for (const u of s.patrol) {
    if (
      u.pos &&
      !u.chaser &&
      u.tier > 1 &&
      !u.stun &&
      distance(u.pos, from) <= tiers[u.tier].range &&
      clearLine(u.pos, from, obstacles, s.board)
    )
      u.memory = { target: a.pos, expires: s.round + u.tier - 1 };
  }
}

function search(s, u, graph, goal) {
  const blocked = occupied(s)
    .filter((a) => a !== u && !same(a.pos, goal))
    .map((a) => tileIndex(s.board, a.pos));
  return flood(graph, [tileIndex(s.board, u.pos)], new Set(blocked));
}

// A signal crosses floors, a bump cannot. Route to an open tile beside
// the target, never through its occupied tile or through another unit.
function chase(s, u, graph, order) {
  const { dist, prev } = search(s, u, graph);
  let best;
  for (const target of [...s.doubles, ...s.seats]) {
    if (!target.hp || !target.pos || target.cover) continue;
    for (const d of cardinal) {
      const p = offset(target.pos, d);
      if (!inside(s.board, p)) continue;
      const index = tileIndex(s.board, p);
      const steps = dist[index];
      if (steps < 0) continue;
      const decoy = target.kind === "double";
      if (decoy && steps > 3) continue;
      // A reachable glass carrier outranks even a free bump or a decoy.
      // Last Bus radio orders still defer to both.
      const requested =
        (order === "carrier" && target.parcel) ||
        (order === "convoy" && s.workers.some((w) => w.leader === target.id));
      const glass = s.mode === "drill" && target.parcel;
      const priority = glass ? 4 : decoy ? 3 : !steps ? 2 : requested ? 1 : 0;
      if (
        !best ||
        priority > best.priority ||
        (priority === best.priority && steps < best.steps)
      )
        best = { target, index, steps, priority };
    }
  }
  if (best)
    return {
      target: best.target,
      path: trace(s.board, prev, best.index).slice(0, 2),
    };
}

function walk(s, u, path, roll) {
  let steps = 2;
  for (const to of path) {
    // Crossing the east fence takes the whole patrol phase.
    steps -= distance(u.pos, to);
    if (steps < 0 || !open(s, to)) break;
    u.pos = to;
    u.path.push(to);
    contact(s, u, roll);
    settleSlips(s, roll);
    if (!u.hp || !same(u.pos, to)) break;
  }
}

function patrol(s, u, i, graph, solid, posts, roll) {
  const candidates = [...s.doubles, ...s.seats, ...s.workers].filter(
    (a) => a.hp && a.pos && !a.cover,
  );
  const nearest = () => candidates.find((a) => adjacent(u.pos, a.pos));
  const adjacentUnit = nearest();
  if (adjacentUnit) return adjacentUnit;
  const focus = candidates
    .filter(
      (a) =>
        distance(a.pos, u.pos) <= tiers[u.tier].range &&
        clearLine(u.pos, a.pos, solid, s.board),
    )
    .sort((a, v) => distance(a.pos, u.pos) - distance(v.pos, u.pos))[0];
  if (focus) {
    u.memory = { target: focus.pos, expires: s.round + u.tier - 1 };
    u.pursuit = focus.id;
  } else if (u.memory?.expires < s.round) delete u.memory;
  let to;
  if (u.memory) {
    const { prev } = search(s, u, graph, u.memory.target);
    to = trace(s.board, prev, tileIndex(s.board, u.memory.target))[0];
  }
  if (!to && posts?.length && !u.memory) {
    if (posts.some((p) => same(p, u.pos))) return;
    const { prev, dist } = search(s, u, graph);
    let closest;
    for (const p of posts) {
      const index = tileIndex(s.board, p);
      if (dist[index] > 0 && (closest == null || dist[index] < dist[closest]))
        closest = index;
    }
    if (closest != null) to = trace(s.board, prev, closest)[0];
  }
  if (!to) {
    for (let n = 0; n < 4; n++) {
      const next = offset(
        u.pos,
        cardinal[(i + Math.floor((s.round - 1) / 3) + n) % 4],
      );
      if (open(s, next)) {
        to = next;
        break;
      }
    }
  }
  if (to) walk(s, u, [to], roll);
  return nearest();
}

function bump(s, u, victim, roll) {
  const name = u.chaser ? "Chaser" : u.name;
  const who =
    victim.kind === "worker"
      ? victim.name
      : victim.kind === "double"
        ? "Decoy"
        : victim.id;
  if (victim.shield) return who + " blocked " + name;
  const d = [victim.pos[0] - u.pos[0], victim.pos[1] - u.pos[1]];
  const plan = pushPlan(s, victim.pos, d, u.tier);
  const hp = victim.hp;
  damage(s, victim, 1, roll);
  if (victim.hp && plan) push(s, plan, roll);
  settleSlips(s, roll);
  return (
    name +
    " → " +
    who +
    " −" +
    (hp - victim.hp) +
    " HP" +
    (victim.hp ? "" : " · out")
  );
}

// One shared patrol phase after the squad acts. Keep the actual route
// and impacts on the frame so a replay never has to rerun pathfinding.
export function patrolRound(s, order = "patrol", roll) {
  if (!s.patrol.length) return;
  const b = { ...s.board, crates: s.crates, gateOpen: s.mission?.gateOpen };
  const graph = arenaGraph(b, "Picketer");
  const solid = new Set(
    [...b.walls, ...b.voids, ...b.crates].map((p) => tileIndex(b, p)),
  );
  const posts =
    order === "bus"
      ? s.board.bus
      : order === "dock"
        ? [s.dock]
        : order === "parcel" && s.parcel
          ? [s.parcel]
          : null;
  const hits = [];
  const carrier = s.seats.find((a) => a.parcel);
  for (const [i, u] of s.patrol.entries()) {
    u.path = [];
    u.pursuit = null;
    if (!u.pos) continue;
    if (u.stun) {
      u.stun--;
      continue;
    }
    const plan = u.chaser && chase(s, u, graph, order);
    let victim;
    if (plan) {
      u.pursuit = plan.target.id;
      walk(s, u, plan.path, roll);
      if (adjacent(u.pos, plan.target.pos)) victim = plan.target;
    } else {
      victim = patrol(s, u, i, graph, solid, posts, roll);
    }
    if (!u.hp || !victim) continue;
    u.pursuit = victim.id;
    hits.push(bump(s, u, victim, roll));
  }
  if (carrier && !carrier.parcel)
    hits.unshift(carrier.id + " dropped the parcel");
  // Custom arenas can have 24 picketers. Keep both strings within the
  // capture limit even when every one of them makes contact.
  s.patrolReport =
    hits.length > 12
      ? [...hits.slice(0, 12), "+" + (hits.length - 12) + " more"].join(" · ")
      : hits.join(" · ");
  if (hits.length)
    s.lastEvent.announcement = [s.lastEvent.announcement, s.patrolReport]
      .filter(Boolean)
      .join(" · ");
}
