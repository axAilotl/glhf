// These are distances and legal route prefixes, never an autopilot. The
// server's current options remain authoritative after every accepted step.
import {
  CONNECTORS,
  atFloor,
  canRide,
  connectorAt,
  floorOf,
  same,
} from "./board.js";
import { arenaGraph, flood, tileIndex, tilePoint } from "./board-size.js";
import { occupied } from "./match-world.js";
import { presence } from "./modes/zones.js";
import { kitStats } from "./catalog.js";
import { spawnNudge } from "./spawn-nudge.js";

const rules = {
  hill: "Finish each round as the only team in the active meeting. A contest scores zero. Watch the rotation.",
  dom: "Claim branches at round close. Owned branches pay even when empty. Contested branches pay nobody.",
  ctf: "Collect the rival flag and return to your chute. Both teams get a reply. Handoffs require accept and bank next round at earliest.",
};

function escortGoal(s) {
  const workers =
    s.aboard < 2
      ? "Use help and lead at least two workers across the bus stripe."
      : "Worker quota met.";
  const boarding = workers + " " + s.aboard + "/4 aboard. ";
  if (s.dispatched)
    return (
      boarding + "Parcel dispatched. Bus leaves after R" + s.departure + "."
    );
  const carrier = s.seats.find((a) => a.parcel);
  return (
    boarding +
    (carrier ? carrier.id + " has the parcel." : "Collect the parcel.") +
    " Dispatch at the dock. Dispatch leaves at most two more rounds."
  );
}

function escortBrief(s) {
  const workers = s.workers.map(
    ({ id, name, pos, hp, leader, group, order, aboard }) => ({
      id,
      name,
      pos,
      hp,
      ...(leader && { leader, order }),
      ...(group && { group, order }),
      ...(aboard && { aboard }),
      carriedBy: s.seats.find((a) => a.carry?.id === id)?.id,
    }),
  );
  const patrol = s.patrol
    .filter((u) => u.pos)
    .map(({ id, name, pos, tier, hp, stun, chaser, pursuit }) => ({
      id,
      name,
      pos,
      tier,
      hp,
      stun,
      chaser,
      pursuit,
    }));
  const chase = patrol.some((u) => u.chaser);
  const next = s.seats.find((a) => a.id === s.nextSeats[0]);
  const patrolAfter =
    s.turnIndex % s.seats.length && next?.hp ? next.id : s.activeSeat;
  return {
    goal: escortGoal(s),
    workers,
    patrol,
    ...(patrol.length > 0 && {
      patrolAfter,
      patrolRule:
        "After both turns, picketers can move one tile and bump a worker or courier for 1 HP and a possible push." +
        (chase
          ? " The Chaser tracks the nearest reachable exposed courier across floors and moves up to two tiles. Boxes mask you, nearby doubles distract and shields block bumps."
          : ""),
    }),
    ...(s.patrolReport && { patrolReport: s.patrolReport }),
  };
}

function goals(s) {
  const b = s.board;
  if (s.mode === "hill" || s.mode === "dom")
    return b.zones.flatMap((z, i) => {
      const hill = s.mode === "hill";
      if (hill && i !== s.zoneIndex && i !== s.nextZoneIndex) return [];
      return [
        {
          name: z.name,
          tiles: z.tiles,
          presence: presence(s, z),
          ...(hill
            ? {
                kind: i === s.zoneIndex ? "active" : "next",
                start: b.schedule[i].start,
                end: b.schedule[i].end,
              }
            : { kind: "branch", owner: s.owners[i] }),
        },
      ];
    });
  if (s.mode === "ctf")
    return ["A", "B"].flatMap((team) => {
      const { at, carrier } = s.flags[team];
      const pos = at ?? s.seats.find((a) => a.id === carrier)?.pos;
      return [
        ...(pos
          ? [
              {
                kind: "flag",
                team,
                name: team + " flag",
                tiles: [pos],
                carrier,
              },
            ]
          : []),
        { kind: "chute", team, name: team + " chute", tiles: [b.chutes[team]] },
      ];
    });
  return [
    ...(s.parcel
      ? [{ kind: "parcel", name: "Parcel", tiles: [s.parcel] }]
      : []),
    ...(!s.dispatched
      ? [
          {
            kind: "dispatch",
            name: "Dispatch",
            tiles: [s.dock],
            carrier: s.seats.find((a) => a.parcel)?.id,
          },
        ]
      : []),
    {
      kind: "bus",
      name: "Bus",
      tiles: b.bus,
      aboard: s.aboard,
      leavesAfter: s.departure,
    },
    ...s.workers
      .filter((w) => w.hp && w.pos && !w.aboard && !w.leader)
      .map((w) => ({
        kind: "worker",
        name: w.name,
        tiles: [w.pos],
        ...(w.group && w.group !== w.id
          ? { parked: true }
          : { interact: w.group ? "follow" : "help" }),
      })),
  ];
}
const links = { elevators: "E", ramps: "R", stairs: "S", ladders: "L" };
function diagrams(s, me, targets) {
  const { width, height, floors } = s.board;
  const area = width * height;
  const a = Array(area * floors).fill(".");
  const mark = (tiles, symbol) => {
    for (const p of tiles) if (p) a[tileIndex(s.board, p)] = symbol;
  };
  mark(s.board.voids, "~");
  mark(s.board.walls, "#");
  mark(s.crates, "%");
  for (const z of targets) mark(z.tiles, "*");
  for (const k of CONNECTORS)
    for (const p of s.board[k])
      mark(
        [p, atFloor(p, 1)],
        canRide(me.bot, k) ? links[k] : links[k].toLowerCase(),
      );
  mark(
    s.fires.map((f) => f.at),
    "!",
  );
  for (const u of occupied(s)) {
    let symbol = "o";
    if (u.id === me.id) symbol = "@";
    else if (u.team) symbol = u.team === me.team ? "+" : "X";
    else if (u.kind === "worker") symbol = "W";
    else if (u.kind === "picketer") symbol = u.chaser ? "C" : "P";
    mark([u.pos], symbol);
  }
  return Object.fromEntries(
    Array.from({ length: floors }, (_, z) => [
      "L" + z,
      Array.from({ length: height }, (_, y) =>
        a.slice(z * area + y * width, z * area + (y + 1) * width).join(""),
      ).join("\n"),
    ]),
  );
}

function walking(s, me, routes) {
  if (!me.pos || !me.hp) return () => ({});
  const b = { ...s.board, crates: s.crates };
  const graph = arenaGraph(
    b,
    me.bot,
    occupied(s)
      .filter((a) => a !== me)
      .map((u) => u.pos),
  );
  const origin = tileIndex(b, me.pos);
  return ({ tiles }) => {
    // Occupied destinations, including a worker or a flag carrier, can
    // only be approached. Don't trace a path through another unit.
    const goals = tiles.map((p) => tileIndex(b, p));
    let search = flood(graph, goals),
      adjacent = false;
    if (search.dist[origin] < 0) {
      const next = [];
      for (let i = 0; i < graph.edges.length; i++) {
        if (graph.closed[i]) continue;
        const p = tilePoint(b, i);
        if (
          tiles.some(
            (q) =>
              floorOf(p) === floorOf(q) &&
              Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) === 1,
          )
        )
          next.push(i);
      }
      search = flood(graph, next);
      adjacent = true;
    }
    const steps = search.dist[origin];
    if (steps < 0) return { walk: null };
    let first;
    for (const r of routes) {
      const remaining = search.dist[tileIndex(b, r.to)];
      if (r.stop === "fall" || remaining < 0 || remaining + r.cost !== steps)
        continue;
      if (!first || r.cost > first.cost) first = r;
    }
    const path = [me.pos, ...(first?.path ?? [])];
    let i = tileIndex(b, path.at(-1));
    while (search.prev[i] !== i) {
      i = search.prev[i];
      path.push(tilePoint(b, i));
    }
    const crossing = path.find(
      (p, i) => i > 0 && floorOf(p) !== floorOf(path[i - 1]),
    );
    const link = crossing
      ? {
          via: connectorAt(b, crossing),
          climbAt: atFloor(crossing, floorOf(me.pos)),
        }
      : {};
    return {
      walk: steps,
      ...(adjacent ? { toAdjacent: true } : {}),
      ...link,
      ...(first
        ? {
            route: {
              to: first.to,
              steps: first.steps,
              allowSprint: first.sprint,
              stop: first.stop,
            },
          }
        : {}),
    };
  };
}

export function fieldGuide(s, me, options, { deadline, revision, spawnIdle }) {
  const active = s.activeSeat === me.id;
  const targets = goals(s);
  const walk = walking(s, me, options.routes);
  const objectives = targets.map((g) => ({ ...g, ...walk(g) }));
  const nudge = spawnNudge(
    s,
    me,
    objectives,
    options,
    revision,
    spawnIdle?.[me.id],
  );
  return {
    seat: me.id,
    yourTurn: active,
    active: s.activeSeat,
    round: s.round,
    cap: s.roundCap,
    score: s.score,
    ...(active ? { msLeft: Math.max(0, deadline - Date.now()) } : {}),
    ...(nudge ? { nudge } : {}),
    ...(s.mode === "escort" ? escortBrief(s) : { goal: rules[s.mode] }),
    you: {
      bot: me.bot,
      pos: me.pos,
      hp: me.hp,
      moves: me.movesLeft,
      sprint: me.sprintLeft,
      actions: me.actionsLeft,
      gear: me.gear,
    },
    players: s.seats
      .filter((a) => a !== me)
      .map(({ id, name, pos, hp }) => ({ id, name, pos, hp })),
    objectives,
    play: active
      ? "Act now. Choose a play toward the objective with the latest revision. A route needs action move_path, steps and allowSprint. Wait ends the turn. Hold only for a tactical reason."
      : "Read comms and coordinate by say. Use observe with revision, boardHash, inbox and waitMs=10000 until active. Do not play wait off-turn.",
    comms:
      "Call your role with teamCall, react to rivals with quip, explain a key choice or hold in note. Spectators and replays see all three.",
    climb:
      "On a usable connector spend one step on climb. Walk estimates exclude gadgets and drops. null means no current walk.",
    targets: options.targets,
    usable: Object.fromEntries(
      CONNECTORS.filter((k) => canRide(me.bot, k)).map((k) => [k, s.board[k]]),
    ),
    gear: {
      [me.weapon]: kitStats[me.weapon],
      [me.utility]: kitStats[me.utility],
    },
    key:
      "x east from 0, y south from 0. @ you + ally X rival o decoy " +
      (s.mode === "escort" ? "W worker P picketer C Chaser " : "") +
      "* objective # wall ~ gap % crate ! fire E elevator R ramp S stairs L ladder. Lowercase connectors inaccessible.",
    ...diagrams(s, me, targets),
  };
}
