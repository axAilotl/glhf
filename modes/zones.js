import { has } from "../board.js";

export function meeting(s) {
  const schedule = s.board.schedule;
  s.zoneIndex = schedule.findIndex(
    (w) => w.start <= s.round && w.end >= s.round,
  );
  const next = s.zoneIndex + 1;
  s.nextZoneIndex = schedule[next]?.notice <= s.round ? next : null;
}
export function presence(s, zone) {
  const teams = s.seats
    .filter((a) => a.hp && has(zone.tiles, a.pos))
    .map((a) => a.team);
  if (new Set(teams).size > 1) return "contested";
  return teams[0] ?? null;
}

export function scoreZones(s) {
  const dom = s.mode === "dom";
  const control = { A: 0, B: 0 };
  for (const [i, zone] of s.board.zones.entries()) {
    if (!dom && i !== s.zoneIndex) continue;
    const team = presence(s, zone);
    if (team === "contested") continue;
    if (dom && team) s.owners[i] = team;
    const paid = dom ? s.owners[i] : team;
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
