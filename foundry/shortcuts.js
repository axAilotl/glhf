import { atFloor, floorOf, offset, same } from "../board.js";
import {
  arenaGraph,
  arenaPath,
  flood,
  inside,
  tileIndex,
} from "../board-size.js";
import { heading, headings } from "../ground.js";
import { proveAccess } from "./validate.js";
import { surveyor, trips } from "./survey.js";
import { twin, twinHeading } from "./symmetry.js";
import { evenStart, walkTo } from "./missions.js";

// Features that only matter on the way somewhere, so each is tried on the walks
// team A really makes and kept if it changes one. Team B's copy does the same.
const walks = (b) => trips(b).filter((t) => t.team === "A");
function pathFor(b, { from, to }) {
  const graph = arenaGraph(b, "Dusty", [], "A");
  const { dist } = flood(graph, [tileIndex(b, from[0])]);
  const reached = to.filter((p) => dist[tileIndex(b, p)] >= 0);
  if (!reached.length) return [];
  const end = reached.reduce((a, c) =>
    dist[tileIndex(b, c)] < dist[tileIndex(b, a)] ? c : a,
  );
  return [from[0], ...arenaPath(b, from[0], end, "Dusty", [], "A")];
}
const lengthOf = (b, trip, avoid) =>
  surveyor(b, { bot: "Dusty", speed: 6, team: "A" }).steps(trip, avoid);
const fairStart = (b) =>
  b.mode !== "hill" || evenStart(b, walkTo(b, b.zones[0].tiles));

// Claim tiles for a tentative change, run it and undo it if the test fails.
function attempt(plan, points, apply, test) {
  const { b, clear, claim } = plan;
  const tiles = [
    ...new Map(
      points.flatMap((p) => [p, twin(b, p)]).map((p) => [String(p), p]),
    ).values(),
  ];
  if (!tiles.every((p) => inside(b, p) && clear(p))) return false;
  const before = { ...b };
  apply(tiles);
  let kept;
  try {
    kept = test();
  } catch {
    kept = false;
  }
  if (kept) claim(tiles);
  else {
    for (const k of Object.keys(b)) if (!(k in before)) delete b[k];
    Object.assign(b, before);
  }
  return kept;
}

// Cover on a deck that still leaves every courier two ways round it.
export function coverDeck(plan) {
  const { b, pick, rng, density, doors } = plan;
  const holes = new Set(b.voids.map(String));
  const spots = [];
  for (let j = 0; j < b.height; j++)
    for (let i = 0; i < b.width / 2; i++) {
      const p = [i, j, 1];
      if (!holes.has(String(p)) && !doors.has(String(p)) && plan.clear(p))
        spots.push(p);
    }
  const wanted = Math.round((b.width / 8) * density);
  for (let tries = 0, used = 0; tries < wanted * 3 && used < wanted; tries++) {
    if (!spots.length) return;
    const p = pick(spots);
    const points = [p];
    if (rng() < 0.4)
      points.push(
        offset(
          p,
          pick([
            [1, 0],
            [0, 1],
          ]),
        ),
      );
    const layer = rng() < 0.55 ? "crates" : "walls";
    used += attempt(
      plan,
      points,
      (tiles) => (b[layer] = [...b[layer], ...tiles]),
      () => proveAccess(b) && fairStart(b) && noIslands(b),
    );
  }
}
function noIslands(b) {
  const graph = arenaGraph(b, "Dusty", [], "A");
  const { dist } = flood(graph, [tileIndex(b, b.start)]);
  return dist.every((d, i) => d >= 0 || graph.closed[i]);
}

// Rubble goes on the short way, where walking round it takes longer.
export function layRubble(plan) {
  const { b, pick, n } = plan;
  const wanted = { compact: 1, large: 2, grand: 3 }[b.size];
  for (let tries = 0, used = 0; tries < 24 && used < wanted; tries++) {
    const trip = pick(walks(b));
    const path = pathFor(b, trip);
    if (path.length < 7) continue;
    const at = path[n(3, path.length - 3)];
    const along = path[path.indexOf(at) - 1];
    const down = along[0] === at[0];
    const [long, wide] = [n(0, 1), n(1, 2)];
    const [u, v] = down ? [wide, long] : [long, wide];
    const patch = [];
    for (let i = -u; i <= u; i++)
      for (let j = -v; j <= v; j++) {
        const p = offset(at, [i, j]);
        if (inside(b, p) && plan.clear(p) && plan.clear(twin(b, p)))
          patch.push(p);
      }
    if (patch.length < 4) continue;
    const plain = lengthOf(b, trip);
    used += attempt(
      plan,
      patch,
      (tiles) => (b.rubble = [...(b.rubble ?? []), ...tiles]),
      () => {
        const round = lengthOf(b, trip, b.rubble);
        return round >= plain + 2 && round <= plain + 9 && fairStart(b);
      },
    );
  }
}

// A cut across the short way that only a flight or a Portal can cross.
export function digTrench(plan, { most = 16, worth = () => true } = {}) {
  const { b, pick, n, rng } = plan;
  for (let tries = 0; tries < most; tries++) {
    const trip = pick(walks(b));
    const path = pathFor(b, trip).filter((p) => !floorOf(p));
    if (path.length < 8) continue;
    const k = n(3, path.length - 4),
      at = path[k];
    const down = path[k - 1][0] === at[0];
    const [lo, hi] = [n(1, 3), n(1, 3)];
    const line = [];
    for (let s = -lo; s <= hi; s++) {
      const p = offset(at, down ? [s, 0] : [0, s]);
      if (inside(b, p) && plan.clear(p) && plan.clear(twin(b, p))) line.push(p);
    }
    if (line.length < 3) continue;
    const plain = lengthOf(b, trip);
    const layer = rng() < 0.65 ? "voids" : "crates";
    const kept = attempt(
      plan,
      line,
      (tiles) => (b[layer] = [...b[layer], ...tiles]),
      () => {
        const round = lengthOf(b, trip);
        return (
          round >= plain + 2 &&
          round <= plain + 8 &&
          proveAccess(b) &&
          noIslands(b) &&
          fairStart(b) &&
          worth()
        );
      },
    );
    if (kept) return;
  }
}

// A courier with a flight of its own, as the maps count on it. These numbers
// shape published seeds, so they stay put if the chassis is rebalanced.
const flyer = {
  bot: "Overhead",
  speed: 4,
  flight: { path: "Jetpack", cooldown: 3 },
};
// Rounds a flight saves over the same courier's walks.
function flightPays(b) {
  const s = surveyor(b, { ...flyer, team: "A" });
  const on = { drops: true, belts: true };
  return walks(b).reduce(
    (sum, t) => sum + s.rounds(t, on) - s.rounds(t, { ...on, ...flyer }),
    0,
  );
}
// Cut the short way where flying over saves a round, unless some trip already
// rewards it. A hover courier then has work whatever else the seed picked.
export function cutFlyway(plan) {
  const worth = () => flightPays(plan.b) >= 1;
  if (!worth()) digTrench(plan, { most: 60, worth });
}

// Belts run along a walk, through a gap in the walls, or off a ledge. Keep the
// one that saves the slower couriers the most rounds. They are priced as a
// four-legged rider: stairs, rubble at 1 and carried by belts.
export function layBelts(plan) {
  const { b, pick, n, rng } = plan;
  const wanted = { compact: 1, large: 2, grand: 3 }[b.size];
  const pace = [2, 3];
  const rounds = (belts) => {
    const tests = walks(b);
    return pace.reduce((sum, speed) => {
      const s = surveyor(b, { bot: "Biscuit", speed, team: "A" });
      return sum + tests.reduce((all, t) => all + s.rounds(t, { belts }), 0);
    }, 0);
  };
  let now = rounds(true);
  for (let used = 0; used < wanted; used++) {
    const options = [];
    for (let tries = 0; tries < 60 && options.length < 7; tries++) {
      const run = rng() < 0.3 ? ledgeRun(plan) : walkRun(plan);
      if (run) options.push(run);
    }
    let best,
      least = now;
    for (const run of options) {
      attempt(
        plan,
        run.tiles,
        () => lay(b, run),
        () => {
          const total = rounds(true);
          if (total < least) [best, least] = [run, total];
          return false;
        },
      );
    }
    if (!best) return;
    attempt(
      plan,
      best.tiles,
      () => lay(b, best),
      () => true,
    );
    now = least;
  }
}
function lay(b, { tiles, dirs }) {
  b.belts = [
    ...(b.belts ?? []),
    ...tiles.flatMap((at, i) => [
      { at, dir: dirs[i] },
      { at: twin(b, at), dir: twinHeading(b, dirs[i]) },
    ]),
  ];
}
const headingOf = (from, to) =>
  headings.find((dir) => same(offset(from, heading(dir)), to));
// Follow a stretch of somebody's walk, corners included.
function walkRun(plan) {
  const { b, pick, n } = plan;
  const path = pathFor(b, pick(walks(b)));
  if (path.length < 6) return;
  const start = n(1, path.length - 4),
    most = n(3, b.size === "compact" ? 5 : 8);
  const tiles = [],
    dirs = [];
  for (let i = start; i < path.length - 1 && tiles.length < most; i++) {
    const dir = headingOf(path[i], path[i + 1]);
    if (!dir || !plan.clear(path[i]) || !plan.clear(twin(b, path[i]))) break;
    if (tiles.some((p) => same(p, twin(b, path[i])))) break;
    tiles.push(path[i]);
    dirs.push(dir);
  }
  if (tiles.length >= 3) return { tiles, dirs };
}
// A short run that ends where the deck does.
function ledgeRun(plan) {
  const { b, pick, n } = plan;
  const p = atFloor([n(1, b.width - 2), n(1, b.height - 2)], 1);
  const dir = pick(headings),
    step = heading(dir);
  const open = (q) => inside(b, q) && plan.clear(q) && plan.clear(twin(b, q));
  if (!open(p)) return;
  const tiles = [p];
  for (
    let q = offset(p, step);
    tiles.length < 4 && open(q);
    q = offset(q, step)
  )
    tiles.push(q);
  const edge = offset(tiles.at(-1), step);
  if (tiles.length < 2 || !inside(b, edge)) return;
  const falls = b.voids.some((v) => same(v, edge));
  const below = atFloor(edge, 0);
  const landing = ![...b.walls, ...b.crates, ...b.voids].some((v) =>
    same(v, below),
  );
  if (falls && landing) return { tiles, dirs: tiles.map(() => dir) };
}
