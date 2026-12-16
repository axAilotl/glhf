import { chassis, stats } from "./catalog.js";
import { arenaGraph, flood, tileIndex, tilePoint } from "./board-size.js";
import { movementAllowance, spendStep } from "./movement-budget.js";
import { proveAccess, problem } from "./foundry/validate.js";
import { escortProof, replayProof } from "./foundry/convoy.js";

const ceiling = { hill: 20, ctf: 30, dom: 25, escort: 45 };
export function clockFor(mode, legs) {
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
  return { roundCap, schedule };
}

function fresh(speed) {
  return { movesLeft: speed, actionsLeft: 1, sprintLeft: 0, flag: false };
}
// Static routes have no optional actions. Taking the longest legal sprint
// before pickup maximizes ordinary steps remaining on the pickup turn.
export function captureTurns(speed, out, back) {
  let state = fresh(speed),
    round = 1;
  const walk = (n) => {
    for (let i = 0; i < n; i++) {
      if (!movementAllowance(state, true)) {
        round++;
        Object.assign(state, {
          movesLeft: speed,
          actionsLeft: 1,
          sprintLeft: 0,
        });
      }
      spendStep(state, true);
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
    if (!fields.has(key)) fields.set(key, flood(graph, goals, new Set(ban)));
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

function checkFair(a, c, label) {
  if (Math.abs(a.length - c.length) > 1)
    problem(
      label + " differs by more than one step between sides",
      a.length > c.length ? a[0] : c[0],
    );
}
const steps = (path) => path.length - 1;
function geometry(b, graph) {
  const route = trips(b, graph);
  if (b.mode === "ctf") {
    const sides = ["A", "B"].map((team, i) => {
      const flag = b.flags[i ? "A" : "B"];
      const outbound = b.pads[team].map((p) => route([p], [flag]));
      const back = route([flag], [b.chutes[team]]);
      const alt = route(
        [flag],
        [b.chutes[team]],
        [back[Math.floor(back.length / 2)]],
      );
      if (steps(alt) > steps(back) + 5)
        problem("Open a second return within five extra steps", flag);
      return { outbound, back, alt };
    });
    for (let i = 0; i < 3; i++)
      checkFair(sides[0].outbound[i], sides[1].outbound[i], "Flag approach");
    checkFair(sides[0].back, sides[1].back, "Loaded return");
    return sides;
  }
  const dom = b.mode === "dom";
  const [a, m, c] = b.zones.map((z) => z.tiles);
  const openings = [];
  for (let i = 0; i < 3; i++) {
    const left = [b.pads.A[i]],
      right = [b.pads.B[i]];
    const one = route(left, dom ? m : a),
      two = route(right, dom ? m : a);
    checkFair(one, two, "Opening");
    openings.push(one, two);
    if (dom) checkFair(route(left, a), route(right, c), "Home branch");
  }
  const rotations = [route(a, m), route(m, c)];
  if (dom) rotations.push(route(a, c));
  const bypass = dom ? route(a, c, m) : [];
  return { openings, rotations, bypass };
}

// Couriers that can use the same connectors share one route graph.
export const kindOf = (bot) =>
  bot === "Dusty"
    ? "Dusty"
    : ["Otto", "Reboot"].includes(bot)
      ? "Otto"
      : "Tread";
export const roundsFor = (bot, steps) =>
  Math.ceil(steps / movementAllowance(fresh(stats(bot).maxMoves), true));

export function priceArena(b) {
  const all = proveAccess(b);
  if (b.mode === "escort") {
    const { legs, witnesses } = escortProof(b, all);
    const clock = clockFor(b.mode, legs);
    replayProof(b, clock.roundCap, witnesses);
    return {
      ...clock,
      price: { legs, byBot: { all: legs } },
      witnesses,
      routes: { all: witnesses[2].paths },
    };
  }
  const byBot = {},
    routes = {},
    groups = new Map();
  const legs = [];
  for (const bot of Object.keys(chassis)) {
    const kind = kindOf(bot);
    if (!groups.has(kind))
      groups.set(
        kind,
        geometry(b, kind === "Dusty" ? all : arenaGraph(b, kind)),
      );
    const g = groups.get(kind);
    const speed = stats(bot).maxMoves;
    const turns = (path) => roundsFor(bot, steps(path));
    if (b.mode === "ctf") {
      const totals = g.map(({ outbound, back }) =>
        captureTurns(speed, Math.max(...outbound.map(steps)), steps(back)),
      );
      byBot[bot] = totals;
      legs[0] = Math.max(legs[0] || 0, ...totals.map(([o, r]) => o + r));
      routes[bot] = g.flatMap(({ outbound, back, alt }) => [
        outbound[0],
        back,
        alt,
      ]);
    } else {
      const start = Math.max(...g.openings.map(turns));
      const rotation = g.rotations.map(turns);
      const timing =
        b.mode === "dom"
          ? [start, Math.max(...rotation)]
          : [start, ...rotation];
      byBot[bot] = timing;
      timing.forEach((v, i) => (legs[i] = Math.max(legs[i] || 0, v)));
      routes[bot] = [
        ...g.openings.slice(0, 2),
        ...g.rotations,
        g.bypass,
      ].filter((p) => p.length);
    }
  }
  const clock = clockFor(b.mode, legs);
  clock.schedule.forEach((s, i) => (s.name = b.zones[i].name));
  return { ...clock, price: { legs, byBot }, routes };
}
