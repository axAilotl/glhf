import { same, has, distance } from "../board.js";
import { tiers } from "../patrol.js";
import { landing } from "../match-world.js";
import {
  isRumble,
  isSquad,
  unknownScenario,
  departureRounds,
  waves,
  waveStart,
  waveRounds,
  restRounds,
} from "./scenarios.js";
import { openText, closing, rumbleOutcome } from "./rumble.js";
import { payZones } from "./zones.js";

function announce(s, message) {
  if (s.lastEvent)
    s.lastEvent.announcement = [s.lastEvent.announcement, message]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 500);
}
export const aliveAt = (s, at) => s.seats.find((p) => p.hp && same(p.pos, at));
export const holders = (s) =>
  s.board.plates.map((p) => aliveAt(s, p)?.id ?? null);
const teams = ["A", "B"];
export const gateName = (s, i) => (i == null ? null : s.board.gates[i].name);
export const flightGate = (s, team) =>
  s.mission.gate ??
  (s.mission.read.includes(team)
    ? s.flightPlan?.[s.mission.flight]?.gate
    : null);
export const canScan = (s, a) =>
  s.mode === "flights" &&
  s.mission.candidates.length > 0 &&
  s.mission.gate == null &&
  !s.mission.read.includes(a.team) &&
  has(s.board.displays, a.pos);
export function scan(s, a) {
  s.mission.read.push(a.team);
  // The event and frame delta are public. Only the seat projection carries
  // the early answer, and the final gate is recorded when it goes public.
  return "Departures board read for team " + a.team + ".";
}
function newFlight(s, flight) {
  for (const a of s.seats) a.parcel = false;
  s.mission = {
    flight,
    gate: null,
    candidates: [],
    read: [],
    cases: { ...s.board.depots },
  };
  s.departure = departureRounds[flight];
  for (const team of teams) {
    const a = aliveAt(s, s.board.depots[team]);
    if (a?.team === team) collect(s, a, a.pos);
  }
}
export function collect(s, a, p) {
  if (s.mode === "drill") {
    if (!s.mission.gateOpen && same(p, s.board.keyAt)) {
      s.mission.gateOpen = true;
      return "Key recovered · gate open";
    }
    if (!same(p, s.parcel)) return;
    s.parcel = null;
    a.parcel = true;
    a.sprintLeft = 0;
    a.movesLeft = Math.max(0, a.movesLeft - 1);
    return "Glass records aboard · −1 move";
  }
  if (s.mode === "flights" && same(p, s.mission.cases[a.team])) {
    s.mission.cases[a.team] = null;
    a.parcel = true;
    a.sprintLeft = 0;
    return "Cargo aboard";
  }
}
function checkFlight(s) {
  if (s.round !== s.departure) return;
  const gate = s.board.gates[s.mission.gate];
  const here = s.seats.filter((a) => a.hp && has(s.board.customs, a.pos));
  const report = teams.map((team) => {
    const delivered = s.seats.some(
      (a) => a.hp && a.team === team && a.parcel && has(gate.tiles, a.pos),
    );
    const bonus = here.length > 0 && here.every((p) => p.team === team);
    const gain = delivered ? 2 + Number(bonus) : 0;
    s.score[team] += gain;
    return team + " +" + gain + (gain === 3 ? " incl. Customs" : "");
  });
  announce(s, gate.name + " departed · " + report.join(" · "));
  if (s.round === s.roundCap)
    return [
      s.score.A === s.score.B ? "draw" : s.score.A > s.score.B ? "A" : "B",
      "Final departure. " + report.join(" · "),
    ];
  newFlight(s, s.mission.flight + 1);
}
export const waveIndex = (round) =>
  Math.floor((round - 1) / (waveRounds + restRounds));
export function waveInfo(s) {
  const i = waveIndex(s.round),
    elapsed = s.round - waveStart(i),
    rest = elapsed >= waveRounds;
  const zone = i % s.board.zones.length;
  const next = (i + 1) % s.board.zones.length;
  const active = rest ? [] : [zone];
  if (elapsed === waveRounds - 1 && i + 1 < waves) active.push(next);
  return {
    wave: i + 1,
    rest,
    active,
    holdAt: waveStart(i) + waveRounds - 1,
    next: i + 1 < waves ? next : null,
  };
}
const drillAlarms = [3, 7, 11, 15];
function drillSites(s, round) {
  const b = s.board;
  const i = drillAlarms.indexOf(round);
  const sites = [];
  if (i >= 0) {
    const count = b.patrolEntries
      ? s.seats.length === 4
        ? 3
        : 4
      : s.seats.length === 6
        ? 3
        : 2;
    const skip = (b.seed + i * 2) % b.spawns.length;
    for (let n = 0; n < count; n++)
      sites.push(b.spawns[(skip + n) % b.spawns.length]);
  }
  if (b.yardSpawns && s.mission.yardAlarm === round)
    sites.push(...b.yardSpawns.slice(0, s.seats.length === 4 ? 2 : 3));
  return sites;
}
function waveSites(s, i) {
  const b = s.board;
  const count = Math.min(12, Math.ceil(s.seats.length / 2) + i * 2);
  const zone = b.zones[i % b.zones.length].tiles;
  const near = (p) => Math.min(...zone.map((q) => distance(p, q)));
  return [...b.spawns].sort((a, b) => near(a) - near(b)).slice(0, count);
}
export function warnings(s) {
  if (s.mode === "drill")
    return [s.round + 1, s.round + 2]
      .map((round) => ({ round, sites: drillSites(s, round) }))
      .filter((entry) => entry.sites.length);
  if (s.mode === "overtime") {
    const i = waveIndex(s.round) + 1;
    if (i < waves && s.round >= waveStart(i) - 3)
      return [{ round: waveStart(i), sites: waveSites(s, i) }];
  }
  return [];
}
export function warning(s) {
  return warnings(s)[0] ?? null;
}
function arrive(s, i) {
  const sites = s.mode === "drill" ? drillSites(s, s.round) : waveSites(s, i);
  if (!sites.length) return;
  const b = s.board;
  const start = s.patrol.length;
  for (const [n, p] of sites.entries()) {
    // If a site is occupied, search only the announced side of the
    // fence. A yard alarm cannot spill indoors or onto a pressure plate.
    let within;
    if (b.patrolEntries) {
      const east = b.patrolEntries[0].from[0];
      within = has(b.yardSpawns, p)
        ? (q) =>
            q[0] > b.gate[0] &&
            q[0] < east &&
            has(b.voids, [...q, 1]) &&
            !has(b.plates, q)
        : (q) => q[0] >= east;
    }
    const pos = landing(s, [p], { within });
    if (!pos) continue;
    const tier =
      s.mode === "drill"
        ? 1 + Number(i >= 2 && n === 0)
        : Math.min(3, 1 + Math.floor((i + (n % 2)) / 2));
    const { name, hp } = tiers[tier];
    s.patrol.push({
      id: "P" + s.patrol.length,
      kind: "picketer",
      name,
      tier,
      hp,
      maxHP: hp,
      stun: 0,
      pos,
      chaser: true,
    });
  }
  announce(
    s,
    (s.mode === "overtime" ? "Wave " + (i + 1) : "Breach") +
      " · " +
      (s.patrol.length - start) +
      " picketers",
  );
}
export function beginOperation(s, flightPlan) {
  if (s.mode === "flights") {
    // A room-private draw, never a function of the player-visible map seed.
    s.flightPlan =
      flightPlan ??
      Array.from(departureRounds, () => {
        const gate = Math.floor(Math.random() * s.board.gates.length);
        const other =
          (gate + 1 + Math.floor(Math.random() * (s.board.gates.length - 1))) %
          s.board.gates.length;
        return { gate, other };
      });
    newFlight(s, 0);
  }
  if (s.mode === "drill") s.mission = { charge: 0, gateOpen: false };
  if (s.mode === "overtime") {
    s.mission = { cleared: 0 };
    arrive(s, 0);
  }
}
export function beginRound(s) {
  if (s.mode === "flights" && s.round === s.departure - 4) {
    const { gate, other } = s.flightPlan[s.mission.flight];
    s.mission.candidates = [gate, other].sort();
    announce(
      s,
      "R" +
        s.departure +
        " possible gates · " +
        s.mission.candidates.map((i) => gateName(s, i)).join(" or "),
    );
  }
  if (s.mode === "flights" && s.round === s.departure - 2) {
    s.mission.gate = s.flightPlan[s.mission.flight].gate;
    announce(
      s,
      "R" +
        s.departure +
        " departure · " +
        gateName(s, s.mission.gate) +
        " gate",
    );
  }
  if (s.mode === "drill") arrive(s, drillAlarms.indexOf(s.round));
  if (s.mode === "overtime" && s.round === waveStart(waveIndex(s.round)))
    arrive(s, waveIndex(s.round));
  if (isRumble(s.mode)) {
    const next = closing(s);
    if (next?.notice === s.round)
      announce(
        s,
        "Closing from the end of R" + next.start + " · " + openText(next),
      );
  }
  if (isSquad(s.mode)) {
    for (const next of warnings(s))
      if (next.round === s.round + 2)
        announce(
          s,
          "Incoming R" + next.round + " · " + next.sites.length + " picketers",
        );
  }
}
export function immediateOutcome(s) {
  if (s.mode === "overtime" && !s.seats.some((a) => a.hp))
    return [
      "loss",
      "Squad wiped out · " + s.mission.cleared + " waves cleared.",
    ];
  if (
    s.mode === "drill" &&
    s.seats.some((a) => a.hp && a.parcel && same(a.pos, s.dock))
  )
    return ["A", "Glass records extracted in R" + s.round + "."];
}
function drillClose(s) {
  const m = s.mission;
  if (m.charge < 3) {
    const before = m.charge;
    m.charge = holders(s).every(Boolean) ? before + 1 : 0;
    // Signal once, on first progress. Two full rounds of warning remain
    // even when the plates are held without a break.
    if (m.charge === 1 && s.board.yardSpawns && s.round + 3 <= s.roundCap)
      m.yardAlarm ??= s.round + 3;
    if (m.charge === 3) {
      s.parcel = s.board.packageAt;
      const a = aliveAt(s, s.parcel);
      if (a) collect(s, a, a.pos);
      announce(s, "HVAC online · archive unlocked");
    } else if (m.charge !== before) announce(s, "HVAC " + m.charge + "/3");
  }
  if (s.round >= s.roundCap) return ["loss", "Archive deadline missed."];
}
function overtimeClose(s) {
  const info = waveInfo(s);
  if (info.rest) return;
  const held = info.active.filter((i) =>
    s.seats.some((a) => a.hp && has(s.board.zones[i].tiles, a.pos)),
  );
  s.score.A += held.length;
  if (s.round !== info.holdAt) return;
  if (!held.length)
    return ["loss", "No meeting held at wave " + info.wave + " close."];
  s.mission.cleared++;
  if (info.wave === waves) return ["A", "All " + waves + " waves survived."];
  s.patrol = [];
  for (const a of s.seats) if (a.carry?.kind === "picketer") a.carry = null;
  s.repairs = [...s.board.repairs];
  s.ammoPacks = [...s.board.ammoAt];
  announce(
    s,
    "Wave " +
      info.wave +
      " clear · supplies refilled · next wave R" +
      waveStart(info.wave),
  );
}
// Points come before the end here. A round that knocks out the last rival still
// pays for the ground held.
function rumbleClose(s) {
  payZones(s);
  return rumbleOutcome(s, s.round >= s.roundCap);
}
const closes = {
  drill: drillClose,
  flights: checkFlight,
  overtime: overtimeClose,
};
export function operationClose(s) {
  if (isRumble(s.mode)) return rumbleClose(s);
  const close = closes[s.mode] ?? unknownScenario(s.mode);
  return immediateOutcome(s) ?? close(s);
}
