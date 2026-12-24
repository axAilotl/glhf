import {
  atFloor,
  floorOf,
  distance,
  same,
  LAYERS,
  CONNECTORS,
} from "../board.js";
import {
  arenaGraph,
  flood,
  inside,
  tileIndex,
  tilePoint,
} from "../board-size.js";
import { GROUND, groundTiles } from "../ground.js";
import { normalizeArena } from "../arenas.js";
import {
  captureTurns,
  clockBots,
  clockFor,
  clockSpeed,
  kindOf,
  roundsFor,
} from "../route-budget.js";
import { chassis } from "../catalog.js";
import { random } from "../seed.js";
import { levelled } from "./missions.js";
import { middleOf, modes, recipes, square } from "./recipes.js";
import { turned, twin } from "./symmetry.js";

const supplies = ["boosts", "ammoAt", "boxesAt", "repairs"];
const kinds = [...new Set(Object.keys(chassis).map(kindOf))];
// Every finalist costs a full validation, and an escort costs a played match.
const finalists = { hill: 24, dom: 24, ctf: 24, escort: 60 };

// Swap the game on a finished board. Walls, crates, gaps, connectors and props
// stay exactly where they are. Only the objectives, pads and crew are placed
// again, and a supply moves only when nothing fits around it. Last Bus has no
// rubble or belts, so those become plain floor, and everyone may climb its team
// ramps. The result is deterministic and has passed the same proof as any generated map.
// A Capture gets the clock version asked for, since its terrain may come from a
// mode that names none.
export function convertMode(board, mode, clockVersion) {
  if (!Object.hasOwn(modes, mode)) throw Error("Choose a game mode.");
  if (board.mode === mode) return normalizeArena(board);
  let failure;
  // Keep both floors in play if any plan can, even at the cost of a supply.
  for (const [pass, [bothFloors, moveSupplies]] of [
    [true, false],
    [true, true],
    [true, true],
    [false, false],
    [false, true],
  ].entries()) {
    const site = survey({ ...strip(board, mode), clockVersion }, moveSupplies);
    site.rng = random(board.seed ^ 0x6d0de5 ^ Math.imul(pass, 0x9e3779b1));
    site.bothFloors = bothFloors;
    const tried = { count: 0, reasons: new Map() };
    for (const plan of plans[mode](site)) {
      if (tried.count++ >= finalists[mode]) break;
      try {
        return normalizeArena(finish(site, plan));
      } catch (e) {
        const reason = e.message.replace(/ · L\d \[.*$/, "");
        const seen = tried.reasons.get(reason) ?? { n: 0, e };
        seen.n++;
        tried.reasons.set(reason, seen);
      }
    }
    const [worst] = [...tried.reasons.values()].sort((a, c) => c.n - a.n);
    failure = worst?.e ?? Error(site.missing ?? "No open ground to work with.");
  }
  throw Error(
    modes[mode] + " doesn't fit this terrain yet. " + failure.message,
  );
}

// Everything that belongs to the old mode goes. Derived fields are rebuilt.
function strip(board, mode) {
  const b = structuredClone(board);
  for (const k of ["roundCap", "price", "schedule", "hash"]) delete b[k];
  if (mode === "escort") {
    b.ramps.push(...Object.values(b.teamRamps ?? {}).flat());
    for (const k of GROUND) delete b[k];
  }
  const old = new Set([
    ...recipes[b.recipe].rooms,
    ...recipes.bus.rooms,
    ...b.zones.map((z) => z.name),
    "Loading",
  ]);
  const names =
    b.zones.length === 3 ? b.zones.map((z) => z.name) : recipes[b.recipe].rooms;
  // A room can share its name with the mascot, so match the prop by its tile.
  const prop = (m) =>
    b.props.some((p) => p.name === m.name && same(p.at, m.at));
  return Object.assign(b, {
    mode,
    names,
    old: board,
    pads: { A: [], B: [] },
    zones: [],
    flags: {},
    chutes: {},
    bus: [],
    workers: [],
    spawns: [],
    packageAt: undefined,
    dock: undefined,
    landmarks: b.landmarks.filter((m) => prop(m) || !old.has(m.name)),
  });
}

// Objectives have to share one loop of the map, so no single courier standing
// still can split them. Work from the largest such loop Dusty can walk.
function survey(b, moveSupplies) {
  const { names, old } = b;
  delete b.names;
  delete b.old;
  // Team ramps give each side its own routes, and both must reach every site.
  const graphsFor = (team) => kinds.map((k) => arenaGraph(b, k, [], team));
  const A = graphsFor("A");
  const graphs = { A, B: b.teamRamps ? graphsFor("B") : A };
  const { edges } = graphs.A[kinds.indexOf("Dusty")];
  let loop = largestLoop(edges);
  if (b.teamRamps) {
    const other = largestLoop(graphs.B[kinds.indexOf("Dusty")].edges);
    loop = new Set([...loop].filter((i) => other.has(i)));
  }
  const links = CONNECTORS.flatMap((k) =>
    b[k].flatMap((p) => [p, atFloor(p, 1)]),
  );
  const solid = new Set(
    [
      ...links,
      ...b.dronesAt,
      ...groundTiles(b),
      ...(moveSupplies ? [] : supplies.flatMap((k) => b[k])),
    ].map(String),
  );
  const free = (p) =>
    inside(b, p) && loop.has(tileIndex(b, p)) && !solid.has(String(p));
  const tiles = [...loop].map((i) => tilePoint(b, i)).filter(free);
  const fields = new Map();
  // Walking distance from a set of tiles, for each team and group of couriers.
  const from = (points) => {
    const key = points.join("/");
    if (!fields.has(key)) {
      const ids = points.map((p) => tileIndex(b, p));
      const walk = (team) => team.map((graph) => flood(graph, ids).dist);
      const A = walk(graphs.A);
      fields.set(key, { A, B: graphs.B === graphs.A ? A : walk(graphs.B) });
    }
    return fields.get(key);
  };
  // Without a team, count the longer way round of the two.
  const steps = (field, points, team) => {
    if (!team && field.A !== field.B) {
      const other = steps(field, points, "B");
      return steps(field, points, "A").map((d, k) => Math.max(d, other[k]));
    }
    return kinds.map((_, k) => {
      let best = Infinity;
      for (const p of points) {
        const d = field[team ?? "A"][k][tileIndex(b, p)];
        if (d >= 0 && d < best) best = d;
      }
      return best;
    });
  };
  return {
    b,
    names,
    old,
    free,
    tiles,
    from,
    steps,
    edges,
    mirror: (p) => twin(b, p),
  };
}

// Tarjan's biconnected components, returning the one with the most tiles.
function largestLoop(edges) {
  const age = new Int32Array(edges.length),
    low = new Int32Array(edges.length),
    trail = [];
  let clock = 0,
    best = new Set();
  const visit = (u, parent) => {
    age[u] = low[u] = ++clock;
    trail.push(u);
    for (const v of edges[u]) {
      if (v === parent) continue;
      if (age[v]) {
        low[u] = Math.min(low[u], age[v]);
        continue;
      }
      visit(v, u);
      low[u] = Math.min(low[u], low[v]);
      if (low[v] < age[u]) continue;
      const group = new Set([u]);
      let w;
      do group.add((w = trail.pop()));
      while (w !== v);
      if (group.size > best.size) best = group;
    }
  };
  for (const [i, near] of edges.entries())
    if (near.length && !age[i]) visit(i, -1);
  return best;
}

// Bus terrain is lopsided. Let the other side drift a few tiles off the exact
// reflection and keep the drift that walks the same distance.
const nudges = [];
for (let dx = -4; dx <= 4; dx++)
  for (let dy = -4; dy <= 4; dy++)
    if (Math.abs(dx) + Math.abs(dy) <= 5) nudges.push([dx, dy]);
nudges.sort(
  (a, c) =>
    Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(c[0]) - Math.abs(c[1]) ||
    a[1] - c[1] ||
    a[0] - c[0],
);
function opposite(site, p, fits, limit = 6) {
  const [x, y, z] = site.mirror(p);
  const found = [];
  for (const [dx, dy] of nudges) {
    const q = atFloor([x + dx, y + dy], z);
    if (q[0] < site.b.width / 2 || !fits(q)) continue;
    found.push(q);
    if ((!dx && !dy) || found.length >= limit) break;
  }
  return found;
}

const footprint = ([x, y, z]) => square("", x, y, z).tiles;
const stand = ([x, y, z]) => [0, 1, -1].map((d) => atFloor([x, y + d], z));
// Team B's seats in the order that matches team A's. Hill's homes share their
// first objective, so there both columns run the same way on any board.
const rivals = (b, p) =>
  turned(b) && b.mode !== "hill"
    ? [0, -1, 1].map((d) => atFloor([p[0], p[1] + d], floorOf(p)))
    : stand(p);
const isPad = (site) => (p) =>
  stand(p).every(
    (q) => site.free(q) && site.edges[tileIndex(site.b, q)].length > 1,
  );
const near = (a, c) =>
  Math.abs(a[0] - c[0]) < 3 &&
  Math.abs(a[1] - c[1]) < 3 &&
  floorOf(a) === floorOf(c);
// Pads are one wide, so they can sit just outside a zone's edge.
const crowds = (pad, zone) =>
  stand(pad).some(
    (p) =>
      floorOf(p) === floorOf(zone) &&
      Math.abs(p[0] - zone[0]) < 2 &&
      Math.abs(p[1] - zone[1]) < 2,
  );
const even = (a, c) => a.every((d, i) => Math.abs(d - c[i]) < 2);
const rounds = (site, steps) =>
  Math.max(
    ...clockBots.map((bot) =>
      roundsFor(clockSpeed(bot, site.b), steps[kinds.indexOf(kindOf(bot))]),
    ),
  );
const reach = (steps) => steps.every(Number.isFinite);
const budget = (mode, legs) => {
  try {
    return clockFor(mode, legs).roundCap;
  } catch {
    return 0;
  }
};
function sample(list, count, rng) {
  const pool = [...list];
  for (let i = 0; i < Math.min(count, pool.length); i++) {
    const j = i + Math.floor(rng() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

// Put home at a fair distance from the first objective, off the other sites,
// and leaning towards wherever this board's couriers used to start.
function homes(site, count) {
  const fits = isPad(site),
    before = site.old.pads.A[0];
  const spots = site.tiles.filter(
    (p) => p[0] < site.b.width / 2 - 2 && fits(p),
  );
  const picked = sample(spots, count, site.rng);
  if (before && fits(before)) picked.unshift(before);
  const pairs = picked.flatMap((a) =>
    opposite(site, a, fits).map((c) => [a, c]),
  );
  if (!pairs.length)
    site.missing = "Clear a 1 × 3 home pad on both sides of the map.";
  return pairs;
}

const ranked = (list) =>
  list.sort((a, c) => a.score - c.score).map(({ plan }) => plan);

function zoneSites(site) {
  const fits = (p) => footprint(p).every(site.free);
  const middle = (site.b.width - 1) / 2;
  const all = site.tiles.filter(fits);
  const central = all.filter((p) => Math.abs(p[0] - middle) < 1);
  return { fits, middle, all, central };
}
const mixed = (site, stops) =>
  !site.bothFloors || new Set(stops.map(floorOf)).size === 2;
const spread = (value, ideal) => Math.abs(value - ideal);

function hill(site) {
  const { all, central, middle } = zoneSites(site);
  // Meetings on the centre line are fair by symmetry. Drift off it only when
  // the terrain leaves no choice, and let the home search even out the walk.
  for (const pool of [
    central,
    sample(
      all.filter((p) => Math.abs(p[0] - middle) < 6),
      60,
      site.rng,
    ),
  ]) {
    const options = [];
    for (const first of pool)
      for (const second of pool) {
        if (near(first, second)) continue;
        const one = site.steps(site.from(footprint(first)), footprint(second));
        if (!reach(one) || one[0] < 5) continue;
        for (const third of pool) {
          if (near(first, third) || near(second, third)) continue;
          const stops = [first, second, third];
          if (!mixed(site, stops)) continue;
          const two = site.steps(
            site.from(footprint(second)),
            footprint(third),
          );
          if (!reach(two) || two[0] < 5) continue;
          const legs = [rounds(site, one), rounds(site, two)];
          if (!budget("hill", [3, ...legs])) continue;
          options.push({
            plan: { stops, legs },
            score: spread(one[0], 10) + spread(two[0], 10) + 6 * site.rng(),
          });
        }
      }
    const plans = withHomes(
      site,
      ranked(options).slice(0, 600),
      ({ stops }, a, c) =>
        even(
          site.steps(site.from(footprint(stops[0])), [a], "A"),
          site.steps(site.from(footprint(stops[0])), [c], "B"),
        ),
      ({ stops, legs }, home) => {
        const open = Math.max(
          ...home.flatMap((p) =>
            stand(p).map((q) =>
              rounds(site, site.steps(site.from(footprint(stops[0])), [q])),
            ),
          ),
        );
        return open > 1 && budget("hill", [open, ...legs]);
      },
    );
    if (plans.length) return plans;
  }
  site.missing ??=
    "Clear three separate 3 × 3 areas near the centre line, with a lift or ramp between them.";
  return [];
}

// Give every site plan the first few homes that are fair and on budget.
function withHomes(site, options, fair, affordable) {
  const pairs = homes(site, 400);
  const plans = [];
  for (const option of options) {
    let used = 0;
    for (const [a, c] of pairs) {
      if (option.stops.some((s) => crowds(a, s) || crowds(c, s))) continue;
      const rows = stand(a).map((p, i) => [p, rivals(site.b, c)[i]]);
      if (!rows.every(([p, q]) => fair(option, p, q))) continue;
      if (!affordable(option, [a, c])) continue;
      plans.push({ ...option, home: [a, c] });
      if (++used === 2) break;
    }
    if (plans.length >= finalists.hill) break;
  }
  if (!plans.length && options.length)
    site.missing ??=
      "No home is equally close to the objectives on both sides.";
  return plans;
}

const hubTiles = (b, p) =>
  turned(b) && Math.abs(p[1] - b.height / 2) < 1 && p[0] === b.width / 2
    ? levelled(b, p)
    : footprint(p);
function dom(site) {
  const { b } = site;
  const { fits, central, all, middle } = zoneSites(site);
  const wings = sample(
    all.filter((p) => p[0] < middle - 2),
    40,
    site.rng,
  ).flatMap((a) => opposite(site, a, fits, 3).map((c) => [a, c]));
  // Half a turn leaves one spot that belongs to both teams alike.
  const heart = [0, 1]
    .map((z) => atFloor([b.width / 2, Math.floor(b.height / 2)], z))
    .filter((p) => levelled(b, p).every(site.free));
  const centres =
    heart.length && turned(b)
      ? heart
      : central.length
        ? central
        : sample(
            all.filter((p) => Math.abs(p[0] - middle) < 4),
            20,
            site.rng,
          );
  const options = [];
  for (const hub of centres)
    for (const [a, c] of wings) {
      if (near(a, hub) || near(hub, c) || near(a, c)) continue;
      if (!mixed(site, [a, hub, c])) continue;
      const field = site.from(hubTiles(b, hub));
      const left = site.steps(field, footprint(a)),
        right = site.steps(field, footprint(c)),
        across = site.steps(site.from(footprint(a)), footprint(c));
      if (![left, right, across].every(reach) || left[0] < 4) continue;
      const rotation = Math.max(...[left, right, across].map(rounds));
      if (!budget("dom", [3, rotation])) continue;
      options.push({
        plan: { stops: [a, hub, c], rotation },
        score: spread(left[0], 9) + spread(across[0], 14) + 6 * site.rng(),
      });
    }
  const plans = withHomes(
    site,
    ranked(options).slice(0, 600),
    ({ stops: [a, hub, c] }, p, q) => {
      const field = site.from(hubTiles(b, hub));
      return (
        even(site.steps(field, [p], "A"), site.steps(field, [q], "B")) &&
        even(
          site.steps(site.from(footprint(a)), [p], "A"),
          site.steps(site.from(footprint(c)), [q], "B"),
        )
      );
    },
    ({ stops, rotation }, home) => {
      const field = site.from(hubTiles(b, stops[1]));
      const open = Math.max(
        ...home.flatMap((p) =>
          stand(p).map((q) => rounds(site, site.steps(field, [q]))),
        ),
      );
      return open > 1 && budget("dom", [open, rotation]);
    },
  );
  if (!plans.length)
    site.missing ??=
      "Clear a 3 × 3 area in the middle and a matching pair on each side.";
  return plans;
}

function ctf(site) {
  const { b } = site;
  const half = b.width / 2;
  const open = (p) => site.free(p) && site.edges[tileIndex(b, p)].length > 1;
  const west = site.tiles.filter((p) => p[0] < half - 1 && open(p));
  const pairs = (list, count) =>
    sample(list, count, site.rng).flatMap((p) =>
      opposite(site, p, open, 3).map((q) => [p, q]),
    );
  const lower = west.filter((p) => !floorOf(p)),
    loft = west.filter(floorOf),
    deep = loft.filter((p) => p[0] < half - 3);
  // Parcels sit well back upstairs, then anywhere upstairs, then on any floor.
  const shelves = !site.bothFloors ? west : deep.length ? deep : loft;
  const flags = pairs(shelves.length ? shelves : lower, 28);
  // A parcel upstairs comes home to the ground, so the run uses both floors.
  const chutes = pairs(lower, 36);
  const pads = homes(site, 24);
  const options = [];
  const taken = (spots, sites) =>
    spots.flat().some((p) => sites.some((q) => distance(p, q) < 2));
  const bases = pads.map((home) => ({
    home,
    spots: [stand(home[0]), rivals(b, home[1])],
  }));
  for (const flag of flags) {
    if (distance(...flag) < 8) continue;
    const fields = flag.map((p) => site.from([p]));
    // Each team's longest walk out, per group of couriers.
    const approaches = bases.flatMap(({ home, spots }) => {
      if (taken(spots, flag)) return [];
      const [a, c] = [0, 1].map((side) =>
        spots[side].map((p) => site.steps(fields[1 - side], [p], "AB"[side])),
      );
      if (![...a, ...c].every(reach) || !a.every((d, i) => even(d, c[i])))
        return [];
      const out = kinds.map((_, k) =>
        Math.max(...[...a, ...c].map((d) => d[k])),
      );
      return [{ home, spots, out }];
    });
    for (const chute of chutes) {
      // Carry the rival parcel from flag[1] to A's chute, flag[0] to B's.
      const back = [
        site.steps(fields[1], [chute[0]], "A"),
        site.steps(fields[0], [chute[1]], "B"),
      ];
      if (!back.every(reach) || !even(...back)) continue;
      for (const { home, spots, out } of approaches) {
        if (taken(spots, chute)) continue;
        const leg = Math.max(
          ...clockBots.map((bot) => {
            const k = kinds.indexOf(kindOf(bot));
            const [o, r] = captureTurns(
              clockSpeed(bot, site.b),
              out[k],
              Math.max(back[0][k], back[1][k]),
            );
            return o + r;
          }),
        );
        if (!budget("ctf", [leg])) continue;
        // Flags belong behind their own pads, chutes nearer home than midfield.
        const guarded = flag[0][0] <= home[0][0] ? 0 : 12;
        options.push({
          plan: { flag, chute, home },
          score:
            guarded + spread(leg, 14) * 3 + chute[0][0] * 0.1 + 6 * site.rng(),
        });
      }
    }
  }
  if (!options.length)
    site.missing ??=
      "No parcel, chute and home fit inside the round cap on both sides. Shorten a crossing.";
  return ranked(options);
}

// Last Bus is asymmetric and priced by playing it out, so follow the layout of
// the generated convoys and snap every stop to the nearest open tile.
function* escort(site) {
  const { b, rng } = site;
  const x = b.width / 2,
    y = Math.floor(b.height / 2);
  const wide = b.width / 30,
    tall = b.height / 22;
  const pads = site.tiles.filter(isPad(site));
  const roomy = site.tiles.filter(
    (p) => site.edges[tileIndex(b, p)].length > 2,
  );
  if (!pads.length || !roomy.some(floorOf)) {
    site.missing = "Open a loop that includes both floors.";
    return;
  }
  const n = (lo, hi) => lo + rng() * (hi - lo);
  const snap = (list, dx, dy, z, taken) => {
    const target = [x + dx * wide, y + dy * tall];
    let best,
      score = Infinity;
    for (const p of list) {
      if (floorOf(p) !== z || taken.some((q) => distance(p, q) < 2)) continue;
      const far = Math.abs(p[0] - target[0]) + Math.abs(p[1] - target[1]);
      if (far < score) [best, score] = [p, far];
    }
    return best;
  };
  const stripes = roomy.flatMap((p) =>
    [
      [0, 1],
      [1, 0],
    ]
      .map(([dx, dy]) =>
        [-1, 0, 1].map((k) =>
          atFloor([p[0] + k * dx, p[1] + k * dy], floorOf(p)),
        ),
      )
      .filter((stripe) => stripe.every(site.free))
      .map((tiles) => Object.assign([...p], { tiles })),
  );
  if (!stripes.length) {
    site.missing = "Clear a straight 1 × 3 bus stripe.";
    return;
  }
  for (let i = 0; i < finalists.escort; i++) {
    const up = rng() < 0.5 ? 1 : -1;
    // The first layouts match the generator. Later ones pull the stops in.
    const tight = 1 - (0.45 * i) / finalists.escort;
    const taken = [];
    const put = (list, dx, dy, z) => {
      const p = snap(list, dx * tight, up * dy * tight, z, taken);
      if (p) taken.push(...(p.tiles ?? (list === pads ? stand(p) : [p])));
      return p;
    };
    const home = put(pads, -n(8, 10), n(-1, 1), 0),
      packageAt = put(roomy, -n(2, 5), -n(3, 5), 1),
      dock = put(roomy, n(7, 9), -n(1, 3), 1),
      lane = n(3, 5),
      stop = put(stripes, n(7, 9), lane, 0),
      crew = [
        put(roomy, -n(5, 6), n(2, 4), 0),
        put(roomy, -n(0, 2), lane, 0),
        put(roomy, n(1, 3), lane, 0),
        put(roomy, n(3, 5), -n(3, 5), 1),
      ],
      guards = [
        put(roomy, n(-1, 2), -6, 0),
        put(roomy, 5, 6, 0),
        put(roomy, 9, -5, 1),
        put(roomy, -8, 6, 0),
      ];
    if ([home, packageAt, dock, stop, ...crew, ...guards].every(Boolean))
      yield { home: [home], packageAt, dock, bus: stop.tiles, crew, guards };
  }
  site.missing ??=
    "Leave more open floor upstairs for the parcel and dispatch.";
}
const plans = { hill, dom, ctf, escort };

function finish(site, plan) {
  const b = structuredClone(site.b);
  const mark = (name, at) => b.landmarks.push({ name, at });
  b.pads.A = stand(plan.home[0]);
  if (plan.home[1]) b.pads.B = rivals(b, plan.home[1]);
  if (plan.stops) {
    b.zones = plan.stops.map(([i, j, z], k) =>
      square(site.names[k], i, j, floorOf([i, j, z])),
    );
    if (b.mode === "dom") b.zones[1].tiles = hubTiles(b, plan.stops[1]);
    b.zones.forEach((z) => mark(z.name, middleOf(z)));
  } else if (plan.flag) {
    [b.flags.A, b.flags.B] = plan.flag;
    [b.chutes.A, b.chutes.B] = plan.chute;
  } else {
    const [food, payroll, stop] = recipes.bus.rooms;
    Object.assign(b, {
      packageAt: plan.packageAt,
      dock: plan.dock,
      bus: plan.bus,
      workers: plan.crew,
      spawns: plan.guards,
    });
    mark(food, plan.crew[0]);
    mark(payroll, plan.crew[3]);
    mark(stop, plan.bus[1]);
    mark("Loading", plan.dock);
  }
  b.start = b.pads.A[0];
  resettle(site, b);
  return b;
}

// Slide a supply out from under a new objective to the nearest free tile.
function resettle(site, b) {
  const used = new Set(
    [
      ...b.pads.A,
      ...b.pads.B,
      ...b.zones.flatMap((z) => z.tiles),
      ...Object.values(b.flags),
      ...Object.values(b.chutes),
      ...b.bus,
      ...(b.mode === "escort" ? [b.packageAt, b.dock] : []),
      ...LAYERS.filter((k) => !supplies.includes(k)).flatMap((k) => b[k]),
      ...CONNECTORS.flatMap((k) => b[k].map((p) => atFloor(p, 1))),
      ...groundTiles(b),
    ].map(String),
  );
  const fixed = new Set(supplies.flatMap((k) => b[k]).map(String));
  const middle = (b.width - 1) / 2;
  for (const k of supplies)
    b[k] = b[k].map((p) => {
      if (!used.has(String(p))) return p;
      let best,
        score = Infinity;
      for (const q of site.tiles) {
        if (used.has(String(q)) || fixed.has(String(q))) continue;
        if (floorOf(q) !== floorOf(p)) continue;
        // Break ties towards the wing on both sides, so pairs stay paired.
        const far = distance(p, q) - Math.abs(q[0] - middle) / 100;
        if (far < score) [best, score] = [q, far];
      }
      if (!best) return p;
      fixed.add(String(best));
      return best;
    });
}
