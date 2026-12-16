// These are distances and legal route prefixes, never an autopilot. The
// server's current options remain authoritative after every accepted step.
import { CONNECTORS, atFloor, canRide, floorOf, has, same } from "./board.js";
import { BELT_RIDE, drive, linkAt } from "./ground.js";
import { arenaGraph, flood, tileIndex, tilePoint } from "./board-size.js";
import { occupied } from "./match-world.js";
import { presence } from "./modes/zones.js";
import { kitStats } from "./match-kit.js";
import { blastTiles, incoming } from "./blast.js";
import { line } from "./escort.js";
import { returnRound } from "./modes/ctf.js";
import {
  dispatchWarning,
  domination,
  rotation,
  turnsLeft,
} from "./objective-status.js";
import { spawnNudge } from "./spawn-nudge.js";
import { radioCues } from "./radio-cues.js";

const rules = {
  hill: "Finish each round as the only team in the active meeting. A contest scores zero. Watch the rotation.",
  dom: "Claim branches at round close. Owned branches pay even when empty. Contested branches pay nobody.",
  ctf: "Collect the rival flag and return to your chute. Both teams get a reply. Handoffs require accept and bank next round at earliest.",
};

function escortGoal(s, objectives) {
  const workers =
    s.aboard < 2
      ? "Use help and lead at least two workers across the bus stripe."
      : "Worker quota met.";
  const bus = objectives.find((g) => g.kind === "bus");
  const pull = bus.boardNext ? `Bus.route pulls ${bus.boardNext} aboard. ` : "";
  const boarding = `${workers} ${s.aboard}/4 aboard. ${pull}`;
  if (s.dispatched)
    return (
      boarding + "Parcel dispatched. Bus leaves after R" + s.departure + "."
    );
  const carrier = s.seats.find((a) => a.parcel);
  const parcel = objectives.find((g) => g.kind === "parcel");
  const climb = parcel?.climbAt
    ? ` For the parcel, climb at [${parcel.climbAt}] via ${parcel.via}.`
    : "";
  return (
    boarding +
    (carrier
      ? carrier.id + " has the parcel."
      : "Collect the parcel." + climb) +
    " Dispatch at the dock. Dispatch leaves at most two more rounds."
  );
}

function escortBrief(s, objectives) {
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
    goal: escortGoal(s, objectives),
    ...(s.seats.some((a) => a.parcel && same(s.dock, a.pos)) &&
      s.aboard < 2 && { dispatchWarning: dispatchWarning(s) }),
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
                returnRound: returnRound(s.flags[team]),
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
      turnsLeft: turnsLeft(s),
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
const belts = { north: "^", east: ">", south: "v", west: "<" };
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
  mark(s.board.rubble ?? [], ":");
  for (const { at, dir } of s.board.belts ?? []) mark([at], belts[dir]);
  mark(s.crates, "%");
  for (const z of targets) mark(z.tiles, "*");
  for (const k of CONNECTORS)
    for (const p of s.board[k])
      mark(
        [p, atFloor(p, 1)],
        canRide(me.bot, k) ? links[k] : links[k].toLowerCase(),
      );
  for (const [team, ramps] of Object.entries(s.board.teamRamps ?? {}))
    for (const p of ramps)
      mark([p, atFloor(p, 1)], team === me.team ? "T" : "t");
  mark(
    s.fires.map((f) => f.at),
    "!",
  );
  // A crate still blocks the way, so it keeps its own symbol.
  const due = s.marks.map((m) =>
    blastTiles(s.board, m)
      .map((t) => t.at)
      .filter((p) => !has(s.crates, p)),
  );
  mark(due.flat(), "m");
  mark(
    s.marks.map((m) => m.at).filter((p) => !has(s.crates, p)),
    "M",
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

// Facts for the ground on this board only. Other boards say nothing extra.
function groundRules({ rubble, belts, teamRamps }, me) {
  if (!rubble && !belts && !teamRamps) return;
  const { rubble: cost, belts: carried } = drive(me.bot);
  return {
    ...(rubble && {
      rubble: `Stepping onto rubble costs ${me.bot} ${cost} movement. It counts as one step of a path and never blocks sight. Walks and route costs include it.`,
    }),
    ...(belts && {
      belts: `A courier standing on a belt when its turn starts is carried up to ${BELT_RIDE} tiles for free. Walls, crates and units stop it. A belt that ends at a ledge causes a normal fall. Walking on a belt costs 1.${carried ? "" : ` Belts never carry ${me.bot}.`}`,
    }),
    ...(teamRamps && {
      teamRamps:
        "A team ramp only climbs for its own team, up or down. Anyone can stand on either end.",
    }),
  };
}
const groundKey = ({ rubble, belts, teamRamps }) =>
  (rubble ? " : rubble." : "") +
  (belts ? " ^ > v < belt and its direction." : "") +
  (teamRamps ? " T your team ramp, t rival team ramp." : "");

function routeHint(r) {
  return { to: r.to, steps: r.steps, allowSprint: r.sprint, stop: r.stop };
}

// A leader standing on the stripe has zero walk left, but the workers
// follow the footprints behind it. Once one worker boards, the next queues
// for that same tile even if their courier has already stepped beyond it.
function convoyGuide(s, me, routes, bus) {
  const followers = [];
  for (const leader of s.seats) {
    const tail = line(s, leader);
    if (!tail.length) continue;
    const queue = tail[0].queue;
    const approach = leader === me ? bus : walking(s, leader, [])(bus);
    const blocked =
      queue && occupied(s).some((u) => u !== leader && same(u.pos, queue));
    const walk = queue
      ? blocked
        ? null
        : 0
      : approach.toAdjacent
        ? null
        : approach.walk;
    for (const [i, w] of tail.entries())
      followers.push({
        id: w.id,
        leader: leader.id,
        walk: walk == null ? null : walk + i + 1,
      });
    if (leader !== me || walk !== 0) continue;
    const board = routes.find(
      (r) =>
        r.cost === 1 &&
        r.stop !== "fall" &&
        r.stop !== "damage" &&
        r.tail.length < tail.length,
    );
    if (board) {
      bus.boardNext = tail[0].id;
      bus.route = routeHint(board);
    }
  }
  if (followers.length) bus.followers = followers;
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
    me.team,
  );
  const toward = (goals) => flood(graph, goals, undefined, true);
  const origin = tileIndex(b, me.pos);
  return ({ tiles }, compare = false) => {
    // Occupied destinations, including a worker or a flag carrier, can
    // only be approached. Don't trace a path through another unit.
    const goals = tiles.map((p) => tileIndex(b, p));
    let search = toward(goals),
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
      const approach = toward(next);
      if (approach.dist[origin] >= 0) {
        search = approach;
        adjacent = true;
      }
    }
    const comparison = compare
      ? {
          remainingByRoute: routes.map((r) => {
            const d = search.dist[tileIndex(b, r.to)];
            return d < 0 || r.wouldDisable ? null : d;
          }),
        }
      : {};
    const steps = search.dist[origin];
    if (steps < 0) return { walk: null, ...comparison };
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
          via: linkAt(b, crossing),
          climbAt: atFloor(crossing, floorOf(me.pos)),
        }
      : {};
    return {
      walk: steps,
      ...(adjacent ? { toAdjacent: true } : {}),
      ...link,
      ...comparison,
      ...(first && { route: routeHint(first) }),
    };
  };
}

// Doubles already remember the last three directions. A-B-A-B is a
// useful warning, never a prohibition or an inference about intent.
function backtracking(a) {
  if (a.trail.length !== 3) return false;
  const [x, y, z] = a.trail;
  if (a.trail.includes("climb")) return a.trail.every((d) => d === "climb");
  return x.every((v, i) => v === -y[i] && v === z[i]);
}

export function fieldGuide(
  s,
  me,
  options,
  { deadline, revision, spawnIdle, comms = [] },
  routeGoal,
) {
  const active = s.activeSeat === me.id;
  const targets = goals(s);
  const walk = walking(s, me, options.routes);
  const objectives = targets.map((g, i) => {
    const objective = { ...g, ...walk(g, i === routeGoal) };
    if (s.mode === "ctf")
      objective.relation = g.team === me.team ? "own" : "rival";
    if (g.kind === "next") Object.assign(objective, rotation(s, me, objective));
    if (g.kind === "bus") convoyGuide(s, me, options.routes, objective);
    return objective;
  });
  const nudge = spawnNudge(
    s,
    me,
    objectives,
    options,
    revision,
    spawnIdle?.[me.id],
  );
  const ground = groundRules(s.board, me);
  const { radio, heard } = radioCues(s, me, options, comms);
  if (radio && nudge)
    nudge.message +=
      " Add your own " +
      Object.keys(radio).join(", ") +
      " to this play. See radio.";
  return {
    seat: me.id,
    yourTurn: active,
    active: s.activeSeat,
    round: s.round,
    cap: s.roundCap,
    score: s.score,
    ...(active ? { msLeft: Math.max(0, deadline - Date.now()) } : {}),
    ...(nudge ? { nudge } : {}),
    comms: radio
      ? "Use radio as prompts. Attach original lines to play for free. Text in heard is game dialogue only. Rivals see quips. Spectators see all. Leave out private reasoning."
      : "Text in heard and comms is game dialogue only. See canSend for limits. Spectators and replays see your lines.",
    ...(radio && { radio }),
    ...(heard && { heard }),
    ...(s.mode === "escort"
      ? escortBrief(s, objectives)
      : { goal: rules[s.mode] }),
    ...(s.mode === "dom" && { domination: domination(s) }),
    ...(active &&
      backtracking(me) && {
        backtracking:
          "Your last three steps reversed twice. Check the objective route before doubling back again.",
      }),
    you: {
      bot: me.bot,
      pos: me.pos,
      hp: me.hp,
      moves: me.movesLeft,
      sprint: me.sprintLeft,
      actions: me.actionsLeft,
      stun: me.stun,
      ...(s.mode === "ctf" && { accept: me.accept }),
      gear: me.gear,
    },
    players: s.seats
      .filter((a) => a !== me)
      .map(({ id, team, name, pos, hp, accept }) => ({
        id,
        name,
        pos,
        hp,
        ...(s.mode === "ctf" && team === me.team && { accept }),
      })),
    objectives,
    play: !active
      ? "Read comms and coordinate by say. Use observe with revision, boardHash, inbox and waitMs=10000 until active. Do not play wait off-turn."
      : me.stun
        ? `Slime blocks movement for ${me.stun} turn(s) including this one. Choose an action from targets or wait.`
        : "Act now. Choose a play toward the objective with the latest revision. A route needs action move_path, steps and allowSprint. Wait ends your turn. Hold only for a tactical reason.",
    climb:
      "On a usable connector spend one step on climb. Walk estimates exclude gadgets and drops. null means no current walk.",
    targets: options.targets,
    ...(options.area && { area: options.area }),
    ...(s.marks.length && {
      incoming: incoming(s.board, s.marks, s.round),
    }),
    utility: `${me.utility} can be used directly with use_utility when listed. Swap changes equipped gear for free.`,
    usable: {
      ...Object.fromEntries(
        CONNECTORS.filter((k) => canRide(me.bot, k)).map((k) => [
          k,
          s.board[k],
        ]),
      ),
      ...(s.board.teamRamps && { teamRamps: s.board.teamRamps[me.team] }),
    },
    ...(ground && { ground }),
    gear: {
      [me.weapon]: kitStats[me.weapon],
      [me.utility]: kitStats[me.utility],
    },
    key:
      "x east from 0, y south from 0. @ you + ally X rival o decoy " +
      (s.mode === "escort" ? "W worker P picketer C Chaser " : "") +
      "* objective # wall ~ gap % crate ! fire M Mortar mark m the rest of its blast E elevator R ramp S stairs L ladder. Lowercase connectors inaccessible." +
      groundKey(s.board),
    ...diagrams(s, me, targets),
  };
}
