import { has } from "../board.js";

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
      contested || (s.mode === "hill" && index !== s.zoneIndex)
        ? null
        : ownerIfClosedNow,
    ...(s.mode === "dom" && {
      owner,
      ownerIfClosedNow,
      undefended: !!owner && !here.some((a) => a.team === owner),
    }),
  };
}

export function scoreZones(s) {
  const dom = s.mode === "dom";
  const control = { A: 0, B: 0 };
  for (const [i, zone] of s.board.zones.entries()) {
    if (!dom && i !== s.zoneIndex) continue;
    const { ownerIfClosedNow, paysIfClosedNow: paid } = zoneStatus(s, zone, i);
    if (dom) s.owners[i] = ownerIfClosedNow;
    if (paid) {
      s.score[paid]++;
      control[paid]++;
    }
  }
  const remaining = s.roundCap - s.round;
  const lead = s.score.A - s.score.B;
  if (!remaining && !lead) {
    // Compare payouts only after all teams have had an equal final turn.
    // Two couriers on one site still count once. A frozen site counts zero.
    if (control.A !== control.B)
      return [
        control.A > control.B ? "A" : "B",
        dom
          ? "Tied points. More paying branches at the buzzer."
          : "Tied points. Sole control of the final meeting.",
      ];
    return ["draw", "Equal points and final control."];
  }
  if (Math.abs(lead) > remaining * (dom ? 3 : 1))
    return [
      lead > 0 ? "A" : "B",
      remaining ? "Uncatchable lead." : "Ahead at the round cap.",
    ];
}
