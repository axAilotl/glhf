import { operationGoals, operationBrief } from "./modes/brief.js";
import {
  chuteName,
  isCoop,
  isScenario,
  parcelName,
} from "./modes/scenarios.js";
// Facts about the board for one seat: distances, legal route prefixes, every
// player's public kit and status, hazards and what each legal action would do.
// Nothing here picks a target or a play. The server's current options remain
// authoritative after every accepted step.
import { CONNECTORS, atFloor, canRide, floorOf, has, same } from "./board.js";
import { sizeOf } from "./drives.js";
import { drive, linkAt, BELT_RIDE } from "./ground.js";
import { arenaGraph, flood, tileIndex, tilePoint } from "./board-size.js";
import { returnTiles } from "./match-return.js";
import { occupied, unitAt } from "./match-world.js";
import { zoneStatus } from "./modes/zones.js";
import { actionEffects } from "./action-effects.js";
import { crateHP, gearFacts } from "./gear-facts.js";
import { kitStats, weaponReadyNextTurn } from "./match-kit.js";
import { incoming } from "./blast.js";
import { adjacent, line, lineEndText } from "./escort.js";
import { noCarries, remainingWalk, returnRound } from "./modes/ctf.js";
import {
  dispatchPreview,
  domination,
  rotation,
  turnsLeft,
} from "./objective-status.js";
import { heardLines } from "./heard-lines.js";

const rules = {
  hill: "At round close, the only team standing in the active meeting scores 1. An empty or contested meeting scores 0. Tied at the cap, sole final control wins.",
  dom: "At round close, a branch with one team on it becomes theirs. Each owned branch pays 1, also when empty. A branch with both teams on it pays nobody and keeps its owner. Tied at the cap, more paying branches wins.",
  ctf: "The rival parcel on your own chute scores 1. A lead at round close wins. Equal captures in a round return both parcels and play goes on. At the cap with equal captures, the lower bestCarry wins. No carry loses to any carry. Equal or none draws.",
};

function escortGoal(s, objectives) {
  const { boardNext } = objectives.find((g) => g.kind === "bus");
  const carrier = s.seats.find((a) => a.parcel);
  const lost = s.workers.filter((w) => !w.hp && !w.aboard).length;
  return [
    s.aboard + "/4 workers aboard.",
    lost && lost + " lost.",
    "The goal is all 4 aboard when the bus leaves. Fewer than 2 aboard loses.",
    boardNext && "One step along the bus route pulls " + boardNext + " aboard.",
    s.dispatched
      ? "Parcel dispatched. The bus leaves at the close of R" +
        s.departure +
        "."
      : carrier
        ? carrier.id + " has the parcel. Not dispatched."
        : "Nobody has the parcel. Not dispatched.",
  ]
    .filter(Boolean)
    .join(" ");
}

function escortBrief(s, me, objectives) {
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
  const next = s.seats.find((a) => a.id === s.nextSeats[0]);
  const patrolAfter =
    s.turnIndex % s.seats.length && next?.hp ? next.id : s.activeSeat;
  const dispatchWarning =
    s.seats.some((a) => a.parcel && same(s.dock, a.pos)) &&
    dispatchPreview(s).warning;
  const end = line(s, me).at(-1);
  return {
    goal: escortGoal(s, objectives),
    ...(end && { helpFrom: lineEndText(end) }),
    ...(dispatchWarning && { dispatchWarning }),
    workers,
    patrol,
    ...(patrol.length > 0 && { patrolAfter }),
    ...(s.patrolReport && { patrolReport: s.patrolReport }),
  };
}

function goals(s, me) {
  if (isScenario(s.mode)) return operationGoals(s, me.team);
  const b = s.board;
  if (s.mode === "hill" || s.mode === "dom")
    return b.zones.flatMap((z, i) => {
      const hill = s.mode === "hill";
      if (hill && i !== s.zoneIndex && i !== s.nextZoneIndex) return [];
      return [
        {
          name: z.name,
          tiles: z.tiles,
          ...zoneStatus(s, z, i),
          ...(hill
            ? {
                kind: i === s.zoneIndex ? "active" : "next",
                start: b.schedule[i].start,
                end: b.schedule[i].end,
              }
            : { kind: "branch" }),
        },
      ];
    });
  if (s.mode === "ctf")
    return ["A", "B"].flatMap((team) => {
      const { at, carrier } = s.flags[team];
      const holder = carrier && s.seats.find((a) => a.id === carrier);
      const pos = at ?? holder?.pos;
      const remaining = holder && remainingWalk(s, holder);
      const onChute = unitAt(s, b.chutes[team]);
      return [
        ...(pos
          ? [
              {
                kind: "flag",
                team,
                name: parcelName(team),
                tiles: [pos],
                carrier,
                ...(holder && {
                  carrierWalkToChute: Number.isFinite(remaining)
                    ? remaining
                    : null,
                }),
                returnRound: returnRound(s.flags[team]),
              },
            ]
          : []),
        {
          kind: "chute",
          team,
          name: chuteName(team),
          tiles: [b.chutes[team]],
          ...(onChute && { occupants: [onChute.id] }),
        },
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
  for (const key of Object.values(supplyKinds)) mark(s[key], "$");
  mark(s.crates, "%");
  for (const z of targets) mark(z.tiles, "*");
  if (s.board.fence) {
    mark(s.board.fence, "=");
    if (!s.mission.gateOpen) mark([s.board.gate], "|");
  }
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
  const due = incoming(s.board, s.marks, s.round);
  const bare = (tiles) => tiles.filter((p) => !has(s.crates, p));
  mark(bare(due.flatMap((m) => m.tiles.map((t) => t.at))), "m");
  mark(bare(due.map((m) => m.at)), "M");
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

// Numbers for the ground on this board only. Other boards say nothing extra.
function groundRules({ rubble, belts, teamRamps }, me) {
  if (!rubble && !belts && !teamRamps) return;
  const { rubble: rubbleCost, belts: rides } = drive(me.bot);
  return {
    ...(rubble && { rubbleCost }),
    ...(belts && { beltRide: rides ? BELT_RIDE : 0 }),
    ...(teamRamps && { teamRamps: "owner only, up or down" }),
  };
}
const groundKey = ({ rubble, belts, teamRamps }) =>
  (rubble ? " : rubble." : "") +
  (belts ? " ^ > v < belt and its direction." : "") +
  (teamRamps ? " T your team ramp, t rival team ramp." : "");

// Regular moves and a Sprint are different purchases. Keep them apart, and
// say what the second one costs.
const spendsAction = (me, r) => r.sprint && !me.sprintLeft;
function routeHints(me, routes) {
  const hints = {};
  for (const r of routes) {
    const sprint = spendsAction(me, r);
    const key = sprint ? "sprintRoute" : "route";
    if (hints[key]?.cost >= r.cost) continue;
    hints[key] = r;
  }
  const { route, sprintRoute } = hints;
  const hint = ({ to, steps, stop, cost, wouldDisable }) => ({
    to,
    steps,
    stop,
    cost,
    wouldDisable,
  });
  return {
    ...(route && { route: { ...hint(route), allowSprint: false } }),
    ...(sprintRoute &&
      !(route?.cost >= sprintRoute.cost) && {
        sprintRoute: {
          ...hint(sprintRoute),
          allowSprint: true,
          spends: "action",
        },
      }),
  };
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
    const board = routes.filter(
      (r) =>
        r.cost === 1 &&
        r.stop !== "fall" &&
        r.stop !== "damage" &&
        r.tail.length < tail.length,
    );
    if (board.length) {
      bus.boardNext = tail[0].id;
      delete bus.sprintRoute;
      Object.assign(bus, routeHints(me, board));
    }
  }
  if (followers.length) bus.followers = followers;
}

// Once you lead a line, help and follow reach from its end, not from beside
// you. field.helpFrom names the end. A route that only puts you beside a free
// worker goes. The cheapest route after which the end stands beside it with
// your action unspent replaces the others and is marked routeJoins.
function joinGuide(s, me, routes, objective) {
  const tail = line(s, me);
  if (!objective.interact || !tail.length) return;
  const [at] = objective.tiles;
  const reach =
    !adjacent(at, tail.at(-1).pos) &&
    routes.find((r) => r.actionsLeft > 0 && adjacent(at, r.tail.at(-1)));
  for (const key of ["route", "sprintRoute"])
    if (reach || adjacent(at, objective[key]?.to)) delete objective[key];
  if (reach)
    Object.assign(objective, routeHints(me, [reach]), { routeJoins: true });
}

function walking(s, me, routes) {
  if (!me.pos || !me.hp) return () => ({});
  const b = { ...s.board, crates: s.crates, gateOpen: s.mission?.gateOpen };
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
    const onWay = routes.filter((r) => {
      const remaining = search.dist[tileIndex(b, r.to)];
      return (
        r.stop !== "fall" && remaining >= 0 && remaining + r.cost === steps
      );
    });
    const longest = onWay.reduce(
      (a, r) => (r.cost > (a?.cost ?? 0) ? r : a),
      0,
    );
    const path = [me.pos, ...(longest?.path ?? [])];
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
      ...routeHints(me, onWay),
    };
  };
}

const supplyKinds = {
  repair: "repairs",
  boost: "boosts",
  ammo: "ammoPacks",
  box: "pickups",
};
function supplies(s) {
  return Object.fromEntries(
    Object.entries(supplyKinds)
      .filter(([, key]) => s[key].length)
      .map(([kind, key]) => [kind, s[key]]),
  );
}

// Every tile that will cost HP, whoever or whatever stands on it now.
function hazards(s, me) {
  const shells = incoming(s.board, s.marks, s.round).map(
    ({ at, landsAfterRound, tiles: [center, ...around] }) => ({
      kind: "Mortar",
      landsAfterRound,
      damage: center.damage,
      tiles: [at],
      ...(around.length && {
        around: { damage: around[0].damage, tiles: around.map((t) => t.at) },
      }),
    }),
  );
  const here = ({ tiles, around }) =>
    me.pos && has([...tiles, ...(around?.tiles ?? [])], me.pos);
  const fires = new Map();
  for (const { at, remaining } of s.fires) {
    const last = s.round + remaining - 1;
    fires.set(last, [...(fires.get(last) ?? []), at]);
  }
  return [
    ...shells,
    ...[...fires].map(([burnsThroughRound, tiles]) => ({
      kind: "fire",
      burnsThroughRound,
      damage: 1,
      tiles,
    })),
  ].map((h) => (here(h) ? { ...h, you: true } : h));
}

// Public for every seat. An absent entry means none or not applicable.
function status(a, round) {
  return {
    ...(a.maxAmmo && { ammo: a.ammo }),
    ...(a.utility === "Jetpack" && { charges: a.jetCharges }),
    ...(a.bot === "Reboot" && { special: a.resetReady }),
    ...(Object.keys(a.cooldowns).length && { cooldowns: a.cooldowns }),
    ...(a.shield && { shield: a.shield, shieldHP: a.shieldHP }),
    ...(a.stun && { stun: a.stun }),
    ...(a.burned === round && { burnedThisRound: true }),
    ...(a.flag && { flag: a.flag }),
    ...(a.parcel && { parcel: true }),
    ...(a.carry && { carrying: a.carry.id }),
    ...(a.boxes && { boxes: a.boxes }),
  };
}
const kit = ({ bot, weapon, utility }) => ({
  bot,
  size: sizeOf[bot],
  weapon,
  utility,
});
// What a rival's weapon does and whether it can fire on that robot's next
// turn. Utilities deal no damage. Stomps depend on the victim's chassis. A
// shape says the range is not every tile in sight within it.
const reach = (a) => {
  const { shape } = gearFacts[a.weapon];
  return {
    damage: kitStats[a.weapon].damage,
    range: kitStats[a.weapon].range,
    ...(shape && { shape }),
    readyNextTurn: weaponReadyNextTurn(a),
  };
};

// Every route names the objectives its end tile is part of, by their index in
// field.objectives.
export const placeRoutes = (routes, objectives) =>
  routes.map((r) => {
    const at = objectives.flatMap((g, i) => (has(g.tiles, r.to) ? [i] : []));
    return at.length ? { ...r, in: at } : r;
  });

export function fieldGuide(
  s,
  me,
  options,
  { deadline, spawnIdle, alerts, comms = [], sent },
  routeGoal,
) {
  const active = s.activeSeat === me.id;
  const targets = goals(s, me);
  const walk = walking(s, me, options.routes);
  const objectives = targets.map((g, i) => {
    const objective = { ...g, ...walk(g, i === routeGoal) };
    if (s.mode === "ctf")
      objective.relation = g.team === me.team ? "own" : "rival";
    if (g.kind === "next") Object.assign(objective, rotation(s, me, objective));
    if (g.kind === "bus") convoyGuide(s, me, options.routes, objective);
    if (g.kind === "worker") joinGuide(s, me, options.routes, objective);
    return objective;
  });
  const scoreIfClosedNow = { ...s.score };
  for (const g of objectives)
    if (g.paysIfClosedNow) scoreIfClosedNow[g.paysIfClosedNow]++;
  const idle = spawnIdle?.[me.id];
  const damage = hazards(s, me);
  const damaged = s.crates.flatMap((at, i) =>
    s.crateHP[i] < crateHP ? [{ at, hp: s.crateHP[i] }] : [],
  );
  const ground = groundRules(s.board, me);
  const heard = heardLines(s, me, comms, sent);
  return {
    seat: me.id,
    yourTurn: active,
    ...(alerts?.[me.id] && { attention: alerts[me.id] }),
    active: s.activeSeat,
    next: s.nextSeats,
    round: s.round,
    cap: s.roundCap,
    score: s.score,
    ...(s.mode === "ctf" && { bestCarry: s.bestCarry ?? noCarries() }),
    ...(active && { msLeft: Math.max(0, deadline - Date.now()) }),
    ...(idle && {
      idleAtSpawn: { turns: idle.turns, timeouts: idle.timeouts },
    }),
    ...(heard.length && { heard }),
    ...(s.mode === "escort"
      ? escortBrief(s, me, objectives)
      : isScenario(s.mode)
        ? operationBrief(s, me)
        : { goal: rules[s.mode] }),
    ...(["hill", "dom"].includes(s.mode) && { scoreIfClosedNow }),
    ...(s.mode === "dom" && { domination: domination(s) }),
    ...(objectives.some((g) => g.climbAt) && {
      floorRule:
        "climbAt marks a crossing. Use the climb step to change floors. The use action operates gear.",
    }),
    you: {
      ...kit(me),
      pos: me.pos,
      hp: me.hp,
      maxHP: me.maxHP,
      moves: me.movesLeft,
      sprint: me.sprintLeft,
      actions: me.actionsLeft,
      gear: me.gear,
      stun: me.stun,
      shield: me.shield,
      cooldowns: me.cooldowns,
      ...status(me, s.round),
      ...(s.mode === "ctf" && { accept: me.accept }),
    },
    players: s.seats
      .filter((a) => a !== me)
      .map((a) => ({
        id: a.id,
        name: a.name,
        ...kit(a),
        pos: a.pos,
        hp: a.hp,
        maxHP: a.maxHP,
        ...status(a, s.round),
        ...(a.team !== me.team && { reach: reach(a) }),
        ...(s.mode === "ctf" && a.team === me.team && { accept: a.accept }),
      })),
    // Boards without this list bring robots back on their home pads.
    ...(s.board.returns && {
      returns: { A: returnTiles(s, "A"), B: returnTiles(s, "B") },
    }),
    ...(s.doubles.length && {
      decoys: s.doubles.map(({ id, owner, pos, hp, steps }) => ({
        id,
        owner,
        pos,
        hp,
        steps,
      })),
    }),
    objectives,
    ...(active && {
      effects: actionEffects(s, me, options.targets),
    }),
    hazards: damage,
    supplies: supplies(s),
    ...(s.crates.length && { crates: { hp: crateHP, damaged } }),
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
    key:
      "x east from 0, y south from 0. @ you + ally X rival o decoy " +
      (isCoop(s.mode) ? "W worker P picketer C Chaser " : "") +
      (s.mode === "drill" ? "= fence | locked gate " : "") +
      "* objective # wall ~ gap % crate $ supply ! fire M Mortar mark m rest of its blast E elevator R ramp S stairs L ladder. Lowercase connectors are closed to your chassis." +
      groundKey(s.board),
    ...diagrams(s, me, targets),
  };
}
