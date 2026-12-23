// Picks the tiles where knocked-out robots come back on a grand Hill or Dom
// board made for movement version 2. Home is a long walk from the objectives
// there. match-return.js says who comes back where during a match.
import {
  CONNECTORS,
  LAYERS,
  atFloor,
  distance,
  floorOf,
  offset,
} from "../board.js";
import {
  arenaGraph,
  flood,
  inside,
  tileIndex,
  tilePoint,
} from "../board-size.js";
import { groundTiles } from "../ground.js";
import { returnRounds } from "../match-return.js";
import { extraMoves, fasterGrand } from "../movement-budget.js";
import { clearLine } from "../patrol.js";
import { kindOf } from "../route-budget.js";
import { cardinal } from "../units.js";
import { twin } from "./symmetry.js";

// How much nearer its own home than the rivals' a return tile has to be.
const ownSide = 4;
// A board's hash covers these tiles, and they are placed again each time it is
// opened. The longest shot and the walks below are the ones these boards were
// first made with. They stay as they are when a weapon or a chassis changes,
// so a saved board and its recordings keep their tiles.
const longestShot = 10;
const walks = {
  Dusty: 6,
  Biscuit: 4,
  Otto: 3,
  Tread: 2,
  Overhead: 4,
  Stampede: 2,
  Faxwell: 3,
  Reboot: 3,
};
const chassis = Object.keys(walks);
const fastest = Math.max(...Object.values(walks));
// Dusty comes first. It only takes the ways up that every chassis can take.
const kinds = [...new Set(chassis.map(kindOf))];

// Pads, objectives, supplies and ways up keep their tiles to themselves.
const taken = (b) =>
  [
    ...Object.values(b.pads).flat(),
    ...b.zones.flatMap((z) => z.tiles),
    ...LAYERS.flatMap((k) => b[k]),
    ...CONNECTORS.flatMap((k) => b[k].map((p) => atFloor(p, 1))),
    ...groundTiles(b),
  ].map((p) => tileIndex(b, p));

// A graph to search backwards from an objective, with the steps off a ledge
// that a walk leaves out. Such a step costs one move even onto rubble.
function withDrops(b, graph) {
  const edges = graph.edges.map((near) => [...near]),
    cost = graph.cost?.slice();
  for (const gap of b.voids.filter(floorOf)) {
    const below = tileIndex(b, atFloor(gap, 0));
    if (graph.closed[below]) continue;
    if (cost) cost[below] = 1;
    for (const d of cardinal) {
      const ledge = offset(gap, d);
      if (inside(b, ledge)) edges[below].push(tileIndex(b, ledge));
    }
  }
  return { ...graph, edges, cost };
}

// How far every tile is from home and from each objective for one team, with a
// list per kind of chassis. `near` marks the tiles from which some chassis gets
// to an objective in one turn without Sprint. A team counts Dom branches from
// its own.
function survey(b, team) {
  const graphs = kinds.map((bot) => arenaGraph(b, bot, [], team));
  const drops = graphs.map((graph) => withDrops(b, graph));
  const spread = (graph, tiles) =>
    flood(
      graph,
      tiles.map((p) => tileIndex(b, p)),
      undefined,
      true,
    ).dist;
  const zones = b.zones.map(({ tiles }) => {
    const falls = drops.map((graph) => spread(graph, tiles));
    return {
      dist: graphs.map((graph) => spread(graph, tiles)),
      near: (i) =>
        chassis.some((bot) => {
          const steps = falls[kinds.indexOf(kindOf(bot))][i];
          return steps >= 0 && steps <= walks[bot] + extraMoves(b);
        }),
    };
  });
  if (b.mode === "dom" && team === "B") zones.reverse();
  return {
    team,
    edges: graphs[0].edges,
    zones,
    home: spread(graphs[0], b.pads[team]),
  };
}

// Three tiles for each team, one per seat. A Hill board has them for every
// meeting, a Dom board has them once. Seat by seat both teams are the same
// number of steps from the nearest objective, and within a step of each other
// for every chassis and every objective that counts by then. The objective
// has no view of these tiles, so a rival who wants to wait beside one has to
// give the objective up. No chassis gets to an objective in the turn it comes
// back, unless it picks up a boost on the way. It has no action then and
// cannot Sprint.
export function placeReturns(b) {
  if (!fasterGrand(b) || !["hill", "dom"].includes(b.mode)) return;
  const sides = ["A", "B"].map((team) => survey(b, team));
  const used = new Set(taken(b));
  const solid = new Set([...b.walls, ...b.voids].map((p) => tileIndex(b, p)));
  const firstStep = (fastest + extraMoves(b)) * (returnRounds - 1) + 1;

  // `goals` are the objectives to come back near. `later` is the one that
  // follows, `before` the one that still pays when these tiles come into use.
  function place(goals, { later = [], before = [] } = {}) {
    const steps = ({ zones }, i) =>
      Math.min(...goals.map((k) => zones[k].dist[0][i]));
    const paying = [...before, ...goals];
    const seen = paying.flatMap((k) => b.zones[k].tiles);
    const hidden = ({ at }) =>
      !seen.some(
        (p) => distance(p, at) <= longestShot && clearLine(at, p, solid, b),
      );
    const spots = sides.map((side, s) =>
      [...side.edges.keys()]
        .filter(
          (i) =>
            !used.has(i) &&
            side.edges[i].length > 1 &&
            side.home[i] >= 0 &&
            sides[1 - s].home[i] - side.home[i] >= ownSide &&
            !paying.some((k) => side.zones[k].near(i)),
        )
        .map((i) => {
          const at = tilePoint(b, i);
          const walks = [
            ...goals.flatMap((k) => side.zones[k].dist.map((dist) => dist[i])),
            ...later.map((k) => side.zones[k].dist[0][i]),
          ];
          return {
            at,
            steps: steps(side, i),
            walks,
            total: walks.reduce((sum, n) => sum + n, 0),
            // Twins sort alike, so a mirrored board gets mirrored tiles.
            order: side.team === "A" ? i : tileIndex(b, twin(b, at)),
          };
        })
        .sort((p, q) => p.total - q.total || p.order - q.order),
    );
    const home = Math.min(
      ...sides.flatMap((side) =>
        b.pads[side.team].map((p) => steps(side, tileIndex(b, p))),
      ),
    );
    for (let n = firstStep; n < home; n++) {
      const [ours, theirs] = spots.map((list) =>
        list.filter((spot) => spot.steps === n && hidden(spot)),
      );
      const A = [],
        B = [];
      for (const a of ours) {
        const even = theirs.filter(
          (c) =>
            !B.includes(c.at) &&
            c.walks.every((d, i) => Math.abs(d - a.walks[i]) < 2),
        );
        const match = even.find((c) => c.order === a.order) ?? even[0];
        if (!match) continue;
        A.push(a.at);
        B.push(match.at);
        if (A.length === 3) return { A, B };
      }
    }
    return b.pads;
  }

  const sets =
    b.mode === "dom"
      ? [place([0, 1, 2])]
      : [
          place([0], { later: [1] }),
          place([1], { later: [2], before: [0] }),
          place([2], { before: [1] }),
        ];
  return { A: sets.map((set) => set.A), B: sets.map((set) => set.B) };
}
