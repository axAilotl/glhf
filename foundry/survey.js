// Times a trip the way a match plays it, one activation at a time, so a map
// can be judged by the rounds a gadget, a belt or a drop really saves. Nobody
// gets in the way. foundry-choices.test.js checks its answers in real matches.
import { atFloor, offset } from "../board.js";
import { arenaGraph, flood, tileIndex, tilePoint } from "../board-size.js";
import { airRoutes } from "../air-paths.js";
import { kitStats, stats } from "../catalog.js";
import { BELT_RIDE, drive, heading } from "../ground.js";
import { cardinal } from "../units.js";

// What each team has to walk in a match. A flag carrier cannot Sprint.
export function trips(b) {
  return ["A", "B"].flatMap((team) => {
    const trip = (name, from, to, loaded = false) => ({
      team,
      name,
      from,
      to,
      loaded,
    });
    const home = b.pads[team];
    if (b.mode === "ctf") {
      const flag = b.flags[team === "A" ? "B" : "A"];
      return [
        trip("steal", home, [flag]),
        trip("return", [flag], [b.chutes[team]], true),
      ];
    }
    const zones = b.zones.map((z) => z.tiles);
    if (b.mode === "hill")
      return zones.map((to, i) =>
        trip("meeting " + (i + 1), i ? zones[i - 1] : home, to),
      );
    const [own, , far] = team === "A" ? b.zones : [...b.zones].reverse();
    return [
      trip("own branch", home, own.tiles),
      trip("centre", home, zones[1]),
      trip("own to centre", own.tiles, zones[1]),
      trip("centre to rival", zones[1], far.tiles),
      trip("own to rival", own.tiles, far.tiles),
    ];
  });
}

// Index a board once for one courier. Every question about it is then cheap.
export function surveyor(b, { bot, speed = stats(bot).maxMoves, team }) {
  const graph = arenaGraph(b, bot, [], team);
  const size = graph.edges.length;
  const id = (p) => tileIndex(b, p);
  const onMap = ([x, y]) => x >= 0 && y >= 0 && x < b.width && y < b.height;
  const cost = graph.cost ?? new Uint8Array(size).fill(1);
  const holes = new Set(b.voids.map(id));
  const points = Array.from({ length: size }, (_, i) => tilePoint(b, i));
  // Where a step onto an upper gap ends, or -1 if it isn't one.
  const fallen = points.map((p) => {
    const at = id(atFloor(p, 0));
    return p[2] && holes.has(id(p)) && !graph.closed[at] ? at : -1;
  });
  const ledges = points.map((p, i) =>
    p[2] && !graph.closed[i]
      ? cardinal
          .map((d) => offset(p, d))
          .filter(onMap)
          .map((q) => fallen[id(q)])
          .filter((j) => j >= 0)
      : [],
  );
  const carried = new Map();
  if (drive(bot)?.belts)
    for (const { at, dir } of b.belts ?? []) {
      const next = offset(at, heading(dir));
      if (!onMap(next)) continue;
      const i = id(next),
        fall = fallen[i] >= 0;
      if (fall || !graph.closed[i])
        carried.set(id(at), { to: fall ? fallen[i] : i, fall });
    }
  const ride = (from) => {
    let at = from;
    for (let n = 0; n < BELT_RIDE && carried.has(at); n++) {
      const { to, fall } = carried.get(at);
      at = to;
      if (fall) break;
    }
    return at;
  };
  const flights = { Jetpack: [], Grapple: [], Portal: [] };
  const landings = (gear, p) =>
    gear === "Portal"
      ? [
          ...cardinal.map(([x, y]) => offset(p, [2 * x, 2 * y])),
          atFloor(p, 1 - (p[2] ?? 0)),
        ].filter(onMap)
      : airRoutes({ ...b, pos: p }, gear).map((r) => r.to);
  const landingsFrom = (gear, i) =>
    (flights[gear][i] ??= landings(gear, points[i])
      .map(id)
      .filter((j) => !graph.closed[j]));

  // Movement left on every tile in reach of the given starting balances.
  function walk(start, drops) {
    const left = new Int8Array(size).fill(-1),
      rings = [];
    const arrive = (i, n) => {
      if (n <= left[i]) return;
      left[i] = n;
      (rings[n] ??= []).push(i);
    };
    for (const [i, n] of start) arrive(i, n);
    for (let n = rings.length - 1; n > 0; n--)
      for (const i of rings[n] ?? []) {
        if (left[i] !== n) continue;
        for (const j of graph.edges[i]) arrive(j, n - cost[j]);
        if (drops) for (const j of ledges[i]) arrive(j, n - 1);
      }
    return left;
  }
  // Rounds until the courier stands on a goal. A gadget takes the action, so
  // that activation has no Sprint. Cooldowns and charges carry over. A chassis
  // flies for itself with `flight`, a gadget's path on a cooldown of its own.
  function rounds(
    { from, to, loaded },
    { gear, flight: own, drops, belts } = {},
  ) {
    const goals = new Set(to.map(id));
    if (from.some((p) => goals.has(id(p)))) return 0;
    const path = own?.path ?? gear;
    const charges = gear === "Jetpack" ? 3 : 0;
    const cooldown = own?.cooldown ?? kitStats[gear]?.cooldown ?? 0;
    const key = (i, used) => used * size + i;
    let front = from.map((p) => key(id(p), 0));
    const seen = new Set(front);
    for (let round = 1; front.length; round++) {
      const next = new Set(),
        states = Map.groupBy(front, (k) => Math.floor(k / size));
      const settle = (left, used) => {
        for (let i = 0; i < size; i++)
          if (left[i] >= 0 && !seen.has(key(i, used))) next.add(key(i, used));
      };
      for (const [used, keys] of states) {
        const tiles = keys.map((k) => (belts ? ride(k % size) : k % size));
        const on = (n) => tiles.map((i) => [i, n]);
        // `used` counts spent charges, or activations left on the cooldown.
        const ready = path && (charges ? used < charges : used <= 1);
        const plain = walk(on(speed), drops);
        settle(
          loaded ? plain : walk(on(speed + 2), drops),
          charges ? used : Math.max(0, used - 1),
        );
        if (!ready) continue;
        const flown = [];
        for (let i = 0; i < size; i++)
          if (plain[i] >= 0)
            for (const j of landingsFrom(path, i)) flown.push([j, plain[i]]);
        settle(walk(flown, drops), charges ? used + 1 : cooldown);
      }
      for (const k of next) {
        if (goals.has(k % size)) return round;
        seen.add(k);
      }
      front = [...next];
    }
    return Infinity;
  }
  // Movement to a goal on foot, optionally keeping off some tiles.
  function steps({ from, to }, avoid = []) {
    const { dist } = flood(graph, from.map(id), new Set(avoid.map(id)));
    const all = to.map((p) => dist[id(p)]).filter((d) => d >= 0);
    return all.length ? Math.min(...all) : Infinity;
  }
  return { rounds, steps };
}
