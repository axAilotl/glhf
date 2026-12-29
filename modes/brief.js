import { has, same } from "../board.js";
import {
  departureRounds,
  scenarioGoals,
  isRumble,
  isSquad,
  unknownScenario,
  waveStart,
  waves,
} from "./scenarios.js";
import { closing, openZones, spotsIn, stageOf, stillIn } from "./rumble.js";
import { zoneStatus } from "./zones.js";
import { flightGate, holders, waveInfo, warnings } from "./operations.js";

const site = (kind, name, at, extra = {}) => ({
  kind,
  name,
  tiles: [at],
  ...extra,
});
const carrier = (s, team) => s.seats.find((a) => a.parcel && a.team === team);
// The spots that pay, each with the last round close that it pays at.
const spots = (s) =>
  openZones(s).map((i) => {
    const zone = s.board.zones[i];
    const last = s.board.schedule.findLast((stage) =>
      spotsIn(s.board, stage).includes(i),
    );
    return {
      kind: "spot",
      name: zone.name,
      tiles: zone.tiles,
      ...zoneStatus(s, zone, i),
      paysThroughRound: last.end,
    };
  });
export function operationGoals(s, team) {
  const b = s.board,
    m = s.mission;
  if (s.mode === "drill") {
    const held = holders(s),
      carried = carrier(s, "A");
    return [
      ...(!m.gateOpen
        ? [
            site("key", "Gate key", b.keyAt),
            site("fence", "Locked gate", b.gate),
          ]
        : []),
      ...b.plates.map((at, i) =>
        site("plate", "HVAC " + (i + 1), at, {
          holder: held[i],
          latched: m.charge === 3,
        }),
      ),
      ...(m.charge === 3
        ? [
            site("parcel", "Glass records", s.parcel ?? carried.pos, {
              carrier: carried?.id ?? null,
            }),
          ]
        : [site("terminal", "Locked archive", b.packageAt)]),
      site("dock", "Loading dock", b.dock),
    ];
  }
  if (s.mode === "flights") {
    const gate = flightGate(s, team);
    return [
      ...["A", "B"].map((t) => {
        const a = carrier(s, t);
        return site("parcel", t + " cargo", s.mission.cases[t] ?? a.pos, {
          team: t,
          carrier: a?.id ?? null,
          depot: b.depots[t],
        });
      }),
      ...b.gates.map((g, i) => ({
        kind: "gate",
        name: g.name,
        tiles: g.tiles,
        confirmed: gate === i,
        candidate: m.candidates.includes(i),
      })),
      {
        kind: "display",
        name: "Departures",
        tiles: b.displays,
        interact: "scan",
      },
      { kind: "customs", name: "Customs", tiles: b.customs },
    ];
  }
  if (isRumble(s.mode)) return spots(s);
  if (s.mode !== "overtime") unknownScenario(s.mode);
  const { active, next } = waveInfo(s);
  return b.zones.flatMap((z, i) =>
    active.includes(i) || i === next
      ? [
          {
            kind: active.includes(i) ? "meeting" : "upcoming",
            ...z,
            occupants: s.seats
              .filter((a) => a.hp && has(z.tiles, a.pos))
              .map((a) => a.id),
          },
        ]
      : [],
  );
}
export function operationBrief(s, me) {
  const b = s.board,
    m = s.mission;
  const out = { goal: scenarioGoals[s.mode] ?? unknownScenario(s.mode) };
  if (isRumble(s.mode)) {
    const stage = stageOf(b, s.round),
      next = closing(s);
    // Areas are [left, top, right, bottom], both ends included, on both floors.
    out.area = {
      stage: stage + 1,
      stages: b.schedule.length,
      open: b.schedule[stage].keep,
      next: next && { fromRoundClose: next.start, open: next.keep },
    };
    out.stillIn = stillIn(s).length;
  }
  if (isSquad(s.mode)) {
    out.patrol = s.patrol
      .filter((p) => p.pos)
      .map(({ id, name, tier, pos, hp, stun, pursuit }) => ({
        id,
        name,
        tier,
        pos,
        hp,
        stun,
        pursuit,
      }));
    out.patrolPhase = "Round close, before control is checked";
    if (s.patrolReport) out.patrolReport = s.patrolReport;
    const [incoming, next] = warnings(s);
    out.incoming = incoming ?? null;
    if (next) out.nextIncoming = next;
  }
  if (s.mode === "drill") {
    out.hvac = {
      progress: m.charge,
      required: 3,
      holders: holders(s),
      latched: m.charge === 3,
      gateOpen: m.gateOpen,
    };
    out.access =
      "Chain link and the locked gate stop walkers. Flights can cross. Crates are destructible. The key opens the gate for everyone.";
    if (b.patrolEntries) {
      out.patrolEntries = b.patrolEntries;
      out.access +=
        " Only picketers can enter at the east crossings. First HVAC progress calls a yard patrol. Picketers prioritize the reachable glass carrier unless hidden.";
    }
  }
  if (s.mode === "overtime") {
    const info = waveInfo(s);
    out.overtime = {
      ...info,
      cleared: m.cleared,
      total: waves,
      nextStart: info.next == null ? null : waveStart(info.wave),
    };
  }
  if (s.mode === "flights") {
    const gate = flightGate(s, me.team);
    out.flight = {
      departures: departureRounds,
      closes: s.departure,
      candidatesAt: s.departure - 4,
      publicAt: s.departure - 2,
      gate: b.gates[gate]?.name ?? null,
      scanned: m.read.includes(me.team),
    };
  }
  return out;
}
const spotCount = (n) => n + (n === 1 ? " spot" : " spots");
export function operationStatus(s) {
  const m = s.mission,
    b = s.board;
  if (s.mode === "flights") {
    const gate = b.gates[m.gate]?.name;
    return (
      "R" +
      s.departure +
      " · " +
      (gate
        ? gate + " gate"
        : m.candidates.length
          ? m.candidates.map((i) => b.gates[i].name).join(" or ") +
            " · reveal R" +
            (s.departure - 2)
          : "Gates posted R" + (s.departure - 4))
    );
  }
  if (s.mode === "drill")
    return m.charge === 3
      ? s.winner === "A"
        ? "Records extracted"
        : "Archive open"
      : "HVAC " +
          m.charge +
          "/3 · " +
          holders(s).filter(Boolean).length +
          "/2 held";
  if (isRumble(s.mode)) {
    const next = closing(s);
    return (
      stillIn(s).length +
      " in · " +
      spotCount(openZones(s).length) +
      (next ? " · closes R" + next.start : "")
    );
  }
  if (s.mode !== "overtime") unknownScenario(s.mode);
  const info = waveInfo(s);
  return info.rest
    ? "Resupply · wave " + (info.wave + 1) + " R" + waveStart(info.wave)
    : "Wave " + info.wave + "/" + waves + " · hold R" + info.holdAt;
}

export function objectiveHold(s, a) {
  if (s.mode === "drill")
    return (
      a.parcel || has(s.board.plates, a.pos) || same(a.pos, s.board.packageAt)
    );
  if (s.mode === "flights")
    return (
      a.parcel ||
      s.board.gates.some((g) => has(g.tiles, a.pos)) ||
      has(s.board.customs, a.pos) ||
      has(s.board.displays, a.pos)
    );
  if (isRumble(s.mode))
    return openZones(s).some((i) => has(s.board.zones[i].tiles, a.pos));
  return false;
}
