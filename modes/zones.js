import { has } from "../board.js";
import { openZones } from "./rumble.js";

export function meeting(s) {
  const schedule = s.board.schedule;
  s.zoneIndex = schedule.findIndex(
    (w) => w.start <= s.round && w.end >= s.round,
  );
  const next = s.zoneIndex + 1;
  s.nextZoneIndex = schedule[next]?.notice <= s.round ? next : null;
}
const occupants = (s, zone) =>
  s.seats.filter((a) => a.hp && has(zone.tiles, a.pos));
function occupyingTeam(here) {
  return here.some((a) => a.team !== here[0].team)
    ? "contested"
    : (here[0]?.team ?? null);
}
export function presence(s, zone) {
  return occupyingTeam(occupants(s, zone));
}

// Preview the exact close rule. Occupancy and ownership can differ until
// scoring, and a contested branch freezes its owner without paying.
export function zoneStatus(s, zone, index) {
  const here = occupants(s, zone);
  const presence = occupyingTeam(here);
  const owner = s.mode === "dom" ? s.owners[index] : null;
  const contested = presence === "contested";
  const ownerIfClosedNow = contested ? owner : (presence ?? owner);
  return {
    presence,
    occupants: here.map((a) => a.id),
    paysIfClosedNow:
      contested || !openZones(s).includes(index) ? null : ownerIfClosedNow,
    ...(s.mode === "dom" && {
      owner,
      ownerIfClosedNow,
      undefended: !!owner && !here.some((a) => a.team === owner),
    }),
  };
}

// The sides by a tally, best first. Level ones keep their order.
const ranked = (teams, tally) => [...teams].sort((a, b) => tally[b] - tally[a]);

// Pays every open zone, and counts what each side was paid for.
export function payZones(s) {
  const control = Object.fromEntries(Object.keys(s.score).map((t) => [t, 0]));
  for (const i of openZones(s)) {
    const { ownerIfClosedNow, paysIfClosedNow: paid } = zoneStatus(
      s,
      s.board.zones[i],
      i,
    );
    if (s.mode === "dom") s.owners[i] = ownerIfClosedNow;
    if (paid) {
      s.score[paid]++;
      control[paid]++;
    }
  }
  return control;
}

export function scoreZones(s) {
  const dom = s.mode === "dom";
  const teams = Object.keys(s.score);
  const control = payZones(s);
  const remaining = s.roundCap - s.round;
  const [first, second] = ranked(teams, s.score);
  const lead = s.score[first] - s.score[second];
  if (!remaining && !lead) {
    // Compare payouts only after all teams have had an equal final turn.
    // Two couriers on one site still count once. A frozen site counts zero.
    const level = teams.filter((t) => s.score[t] === s.score[first]);
    const [holder, next] = ranked(level, control);
    if (control[holder] !== control[next])
      return [
        holder,
        dom
          ? "Tied points. More paying branches at the buzzer."
          : "Tied points. Sole control of the final meeting.",
      ];
    return ["draw", "Equal points and final control."];
  }
  if (lead > remaining * (dom ? 3 : 1))
    return [first, remaining ? "Uncatchable lead." : "Ahead at the round cap."];
}
