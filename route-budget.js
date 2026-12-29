import { chassis, stats } from "./catalog.js";
import { courierStats } from "./match-kit.js";
import { shortCapture } from "./arena-clock.js";
import { CONNECTORS, canRide } from "./board.js";
import { drive, stepCost } from "./ground.js";
import { arenaGraph, flood, tileIndex, tilePoint } from "./board-size.js";
import { extraMoves, movementAllowance, spendStep } from "./movement-budget.js";
import { proveAccess, problem } from "./foundry/validate.js";
import { escortProof, replayProof } from "./foundry/convoy.js";

const ceiling = { hill: 20, ctf: 30, dom: 25, escort: 45 };
// The first clock also decides which routes are refused, for every board.
export function clockFor(mode, legs, version) {
  if (
    !Array.isArray(legs) ||
    legs.length !== { hill: 3, ctf: 1, dom: 2, escort: 2 }[mode] ||
    legs.some((n) => !Number.isInteger(n) || n < 0)
  )
    throw Error("Use whole travel rounds.");
  const [a, d] = legs;
  let roundCap,
    schedule = [];
  if (mode === "hill") {
    let start = 1;
    schedule = legs.map((leg, i) => {
      const end = start + Math.max(5, leg + 3) - 1;
      const notice = i ? start - Math.max(2, leg) : 1;
      const entry = { start, end, notice };
      start = end + 1;
      return entry;
    });
    if (schedule.some((s, i) => i && s.notice < schedule[i - 1].start))
      throw Error("Next meeting notice cannot fit in the previous window.");
    roundCap = schedule[2].end;
  } else if (mode === "dom") roundCap = Math.max(20, a + 3 * (d + 2));
  else if (mode === "ctf") roundCap = Math.max(20, Math.ceil(1.75 * a));
  else roundCap = Math.max(30, Math.ceil(1.5 * a), d + 3);
  if (roundCap > ceiling[mode])
    throw Error(
      "Route needs " +
        roundCap +
        " rounds (maximum " +
        ceiling[mode] +
        "). Move the objective or shorten the crossing.",
    );
  if (mode === "ctf" && version >= 2) roundCap = shortCapture;
  return { roundCap, schedule };
}

function fresh(speed) {
  return { movesLeft: speed, actionsLeft: 1, sprintLeft: 0, flag: false };
}
// A walk is a step count or the price of each step along it.
const prices = (walk) => (Array.isArray(walk) ? walk : Array(walk).fill(1));
// Static routes have no optional actions. Taking the longest legal sprint
// before pickup maximizes ordinary steps remaining on the pickup turn.
export function captureTurns(speed, out, back) {
  let state = fresh(speed),
    round = 1;
  const walk = (steps) => {
    for (const cost of prices(steps)) {
      if (movementAllowance(state, true) < cost) {
        round++;
        Object.assign(state, {
          movesLeft: speed,
          actionsLeft: 1,
          sprintLeft: 0,
        });
      }
      spendStep(state, true, cost);
    }
  };
  walk(out);
  const pickup = round;
  state.flag = true;
  state.sprintLeft = 0;
  walk(back);
  return [pickup, round - pickup];
}

// Multi-source distance fields test every pad, both directions and the
// nearest legal footprint entry. Reuse a field for equivalent connectors.
function trips(b, graph) {
  const fields = new Map();
  const ids = (ps) => ps.map((p) => tileIndex(b, p));
  return (start, ends, avoid = []) => {
    const goals = ids(ends),
      ban = ids(avoid);
    const key = goals.join(",") + "/" + ban.join(",");
    if (!fields.has(key))
      fields.set(key, flood(graph, goals, new Set(ban), true));
    const { prev, dist } = fields.get(key);
    let best = -1;
    for (const s of ids(start))
      if (dist[s] >= 0 && (best < 0 || dist[s] < dist[best])) best = s;
    if (best < 0) problem("Route blocked on the way to " + ends[0], start[0]);
    const path = [tilePoint(b, best)];
    for (let i = best; i !== prev[i];) path.push(tilePoint(b, (i = prev[i])));
    return path;
  };
}

// Without a kind, judge the routes by what every chassis can take.
export function geometry(b, kind, graphs) {
  const A = trips(b, graphs.A);
  const route = { A, B: graphs.B === graphs.A ? A : trips(b, graphs.B) };
  const walk = (path) => path.slice(1).map((p) => stepCost(b, p, kind));
  const length = (path) => walk(path).reduce((sum, n) => sum + n, 0);
  const checkFair = (a, c, label, slack = 1) => {
    const [left, right] = [length(a), length(c)];
    if (Math.abs(left - right) > slack)
      problem(
        label +
          " differs by more than " +
          (slack > 1 ? "two steps" : "one step") +
          " between sides",
        left > right ? a[0] : c[0],
      );
  };
  if (b.mode === "ctf") {
    const sides = ["A", "B"].map((team, i) => {
      const flag = b.flags[i ? "A" : "B"];
      const outbound = b.pads[team].map((p) => route[team]([p], [flag]));
      const back = route[team]([flag], [b.chutes[team]]);
      const alt = route[team](
        [flag],
        [b.chutes[team]],
        [back[Math.floor(back.length / 2)]],
      );
      if (length(alt) > length(back) + 5)
        problem("Open a second return within five extra steps", flag);
      return { outbound, back, alt };
    });
    for (let i = 0; i < 3; i++)
      checkFair(sides[0].outbound[i], sides[1].outbound[i], "Parcel approach");
    checkFair(sides[0].back, sides[1].back, "Loaded return");
    return { sides, walk, length };
  }
  const dom = b.mode === "dom";
  const [a, m, c] = b.zones.map((z) => z.tiles);
  const openings = [];
  for (let i = 0; i < 3; i++) {
    const left = [b.pads.A[i]],
      right = [b.pads.B[i]];
    const one = route.A(left, dom ? m : a),
      two = route.B(right, dom ? m : a);
    checkFair(one, two, "Opening");
    openings.push(one, two);
    if (dom) checkFair(route.A(left, a), route.B(right, c), "Home branch");
  }
  const transfers = (go) => ({
    rotations: [go(a, m), go(m, c), ...(dom ? [go(a, c)] : [])],
    bypass: dom ? go(a, c, m) : [],
  });
  const home = transfers(route.A);
  if (!b.teamRamps) return { openings, ...home, walk, length };
  // Team ramps can leave one side with the longer rotation. Branches mirror, so
  // each team starts from its own. Meetings move both teams together, and a 3×3
  // meeting sits half a tile off the middle of the map at either end.
  const away = transfers(route.B);
  const mirror = dom
    ? [route.B(c, m), route.B(m, a), route.B(c, a)]
    : away.rotations;
  for (const [i, path] of home.rotations.entries())
    checkFair(path, mirror[i], "Rotation", dom ? 1 : 2);
  return { openings, ...home, away, walk, length };
}

// Couriers that use the same connectors and pay the same for rubble share one
// route graph. A custom chassis always shares that of a stock one, so its key
// works wherever a chassis name does, and it adds no kind for a map to prove.
const travels = (bot) =>
  CONNECTORS.filter((k) => canRide(bot, k)).join() + drive(bot).rubble;
export const kindOf = (bot) =>
  Object.keys(chassis).find((other) => travels(other) === travels(bot));
// A board stores its clock and the times behind it, and its hash covers both.
// These couriers at their original speeds, and the board's own extra moves,
// set every published clock, so a
// faster Dusty or a new chassis leaves old boards and recordings alone. Every
// other courier still has to walk the same fair routes, and the live times are
// in `byBot` beside the clock.
export const clockBots = [
  "Dusty",
  "Biscuit",
  "Otto",
  "Tread",
  "Stampede",
  "Faxwell",
  "Reboot",
];
export const clockSpeed = (bot, board) =>
  stats(bot).maxMoves + extraMoves(board);
export function roundsFor(speed, steps) {
  const full = movementAllowance(fresh(speed), true);
  let rounds = 0,
    left = 0;
  for (const cost of prices(steps)) {
    if (left < cost) {
      rounds++;
      left = full;
    }
    left -= cost;
  }
  return rounds;
}

export function priceArena(b) {
  const proof = proveAccess(b);
  if (b.mode === "escort") {
    const { legs, witnesses } = escortProof(b, proof.A);
    const clock = clockFor(b.mode, legs);
    replayProof(b, clock.roundCap, witnesses);
    return {
      ...clock,
      price: { legs, byBot: { all: legs } },
      byBot: { all: legs },
      witnesses,
      routes: { all: witnesses[2].paths },
    };
  }
  const byBot = {},
    paced = {},
    routes = {},
    away = {}, // Team B's own transfers, on boards with team ramps.
    groups = new Map();
  const legs = [];
  for (const bot of Object.keys(chassis)) {
    const kind = kindOf(bot);
    if (!groups.has(kind)) {
      const graph = (team) => arenaGraph(b, kind, [], team);
      const A = kind === "Dusty" ? proof.A : graph("A");
      const B = kind === "Dusty" ? proof.B : b.teamRamps ? graph("B") : A;
      groups.set(kind, geometry(b, kind, { A, B }));
    }
    const g = groups.get(kind);
    const timed = (speed) => {
      const turns = (path) => roundsFor(speed, g.walk(path));
      if (b.mode === "ctf")
        return g.sides.map(({ outbound, back }) =>
          captureTurns(speed, g.walk(longest(outbound)), g.walk(back)),
        );
      const start = Math.max(...g.openings.map(turns));
      const rotation = g.rotations.map((path, i) =>
        Math.max(turns(path), turns(g.away?.rotations[i] ?? path)),
      );
      return b.mode === "dom"
        ? [start, Math.max(...rotation)]
        : [start, ...rotation];
    };
    const longest = (paths) =>
      paths.reduce((a, c) => (g.length(c) > g.length(a) ? c : a));
    byBot[bot] = timed(courierStats(bot, b).maxMoves);
    if (clockBots.includes(bot)) {
      const times = (paced[bot] = timed(clockSpeed(bot, b)));
      const spent =
        b.mode === "ctf" ? [Math.max(...times.map(([o, r]) => o + r))] : times;
      spent.forEach((v, i) => (legs[i] = Math.max(legs[i] || 0, v)));
    }
    if (b.mode === "ctf") {
      routes[bot] = g.sides.flatMap(({ outbound, back, alt }) => [
        outbound[0],
        back,
        alt,
      ]);
    } else {
      const drawn = ({ rotations, bypass }) =>
        [...rotations, bypass].filter((p) => p.length);
      routes[bot] = [...g.openings.slice(0, 2), ...drawn(g)];
      if (g.away) away[bot] = drawn(g.away);
    }
  }
  const clock = clockFor(b.mode, legs, b.clockVersion);
  clock.schedule.forEach((s, i) => (s.name = b.zones[i].name));
  return { ...clock, price: { legs, byBot: paced }, byBot, routes, away };
}
