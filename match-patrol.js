import { distance, same, offset } from "./board.js";
import { arenaGraph, tileIndex, flood, trace } from "./board-size.js";
import { adjacent } from "./escort.js";
import { tiers, tierFor, clearLine } from "./patrol.js";
import {
  contact,
  damage,
  occupied,
  open,
  push,
  pushPlan,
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

// Senior picketers who saw the lift doors close search the other landing.
// The target stays at that tile until they actually see the courier again.
export function observeClimb(s, a, from) {
  if (!s.patrol.length || a.cover) return;
  const obstacles = [...s.board.walls, ...s.board.voids, ...s.crates];
  for (const u of s.patrol) {
    if (
      u.pos &&
      u.tier > 1 &&
      !u.stun &&
      distance(u.pos, from) <= tiers[u.tier].range &&
      clearLine(u.pos, from, obstacles, s.board)
    )
      u.memory = { target: a.pos, expires: s.round + u.tier - 1 };
  }
}

// Shared local patrol phase. A unit can move then make contact in the same
// phase, but never once per courier. No live director calls in matches.
export function patrolRound(s) {
  if (!s.patrol.length) return;
  const b = { ...s.board, crates: s.crates };
  const graph = arenaGraph(b, "Picketer");
  const solid = new Set(
    [...b.walls, ...b.voids, ...b.crates].map((p) => tileIndex(b, p)),
  );
  for (const [i, u] of s.patrol.entries()) {
    if (!u.pos) continue;
    if (u.stun) {
      u.stun--;
      continue;
    }
    const candidates = [...s.doubles, ...s.seats, ...s.workers].filter(
      (a) => a.hp && a.pos && !a.cover,
    );
    const nearest = () => candidates.find((a) => adjacent(u.pos, a.pos));
    let victim = nearest();
    if (!victim) {
      const focus = candidates
        .filter(
          (a) =>
            distance(a.pos, u.pos) <= tiers[u.tier].range &&
            clearLine(u.pos, a.pos, solid, b),
        )
        .sort((a, v) => distance(a.pos, u.pos) - distance(v.pos, u.pos))[0];
      if (focus)
        u.memory = { target: focus.pos, expires: s.round + u.tier - 1 };
      else if (u.memory?.expires < s.round) delete u.memory;
      let to;
      if (u.memory) {
        const occupiedTiles = occupied(s)
          .filter((a) => a !== u && !same(a.pos, u.memory.target))
          .map((a) => tileIndex(b, a.pos));
        const { prev } = flood(
          graph,
          [tileIndex(b, u.pos)],
          new Set(occupiedTiles),
        );
        to = trace(b, prev, tileIndex(b, u.memory.target))[0];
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
      if (to && open(s, to)) {
        u.pos = to;
        contact(s, u);
      }
      if (!u.hp) continue;
      victim = nearest();
    }
    if (!victim || victim.shield) continue;
    const d = [victim.pos[0] - u.pos[0], victim.pos[1] - u.pos[1]];
    const plan = pushPlan(s, victim.pos, d, u.tier);
    damage(s, victim, 1);
    if (victim.hp && plan) push(s, plan);
    s.lastEvent.announcement = u.name + " bumped " + victim.name + ".";
  }
}
