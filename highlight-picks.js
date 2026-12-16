// Rank the captured frames. No turn simulation, inference, re-scoring or
// audience-submitted text is used to decide who won.
import { presence } from "./modes/zones.js";
import { matchFrames } from "./match-tape.js";

const team = (s, id) => s.seats.filter((a) => a.team === id);
const tiers = { small: 1, standard: 2, frontier: 3 };

function upset(s) {
  if (s.unratedSeats?.length || !["A", "B"].includes(s.winner)) return false;
  const a = team(s, "A"),
    b = team(s, "B");
  if (!a.length || a.length !== b.length) return false;
  // Unknown tiers produce NaN, so private games never claim an upset.
  const total = (side) => side.reduce((n, p) => n + tiers[p.model?.tier], 0);
  return s.winner === "A" ? total(a) < total(b) : total(a) > total(b);
}

function moment(s, before, call, booth) {
  const e = s.lastEvent;
  const player = s.seats.find((a) => a.id === e.seat);
  const side = player.team;
  const lead = s.score.A > s.score.B ? "A" : "B";
  const rival = lead === "A" ? "B" : "A";
  const { A, B } = s.score;
  if (s.phase === "ended" && upset(s))
    return [125, "Upset", "Team " + s.winner + " wins with a lower model tier"];
  if (s.aboard > before.aboard)
    return [
      s.aboard === 4 ? 106 : 78,
      "Boarding",
      s.aboard === 4 ? "Everyone made the bus" : s.aboard + " aboard",
    ];
  if (e.action === "handoff")
    return [98, "Relay", player.name + " hands it off"];
  if (e.action === "dispatch")
    return [80, "Dispatch", player.name + " sends the bus"];
  if (s.mode === "ctf" && (A !== before.score.A || B !== before.score.B))
    return [113, "Capture", "Parcel banked · " + A + "–" + B];
  if (
    s.phase === "ended" &&
    Math.abs(A - B) <= 1 &&
    ["A", "B"].includes(s.winner) &&
    s.mode !== "escort"
  )
    return [
      95,
      "Photo finish",
      "Team " + s.winner + " takes it · " + A + "–" + B,
    ];
  if (
    s.score[lead] > s.score[rival] &&
    before.score[lead] <= before.score[rival]
  )
    return [
      before.score[rival] ? 86 : 56,
      "Lead change",
      "Team " + lead + " goes ahead · " + A + "–" + B,
    ];
  // A scoreboard tick can belong to an unrelated player ending a round.
  // Prefer the exact frame that cleared a contested point when it exists.
  if (
    ["hill", "dom"].includes(s.mode) &&
    ["shove", "trample", "use", "use_utility", "throw"].includes(e.action)
  ) {
    const zone = s.board.zones.find(
      (z, i) =>
        z.tiles &&
        (s.mode === "dom" || i === before.zoneIndex) &&
        presence(before, z) === "contested" &&
        presence(s, z) === side,
    );
    if (zone)
      return [
        93,
        "Point clear",
        player.name + " clears " + zone.name + " for Team " + side,
      ];
  }
  if (Array.isArray(e.disabled) && e.disabled.length)
    return [
      e.disabled.length > 1 ? 90 : 68,
      "Tag out",
      e.disabled
        .map((id) => s.seats.find((p) => p.id === id)?.name ?? id)
        .join(" + ") + " out",
    ];
  if (s.mode === "dom") {
    const zone = s.owners.findIndex((id, i) => id && id !== before.owners[i]);
    if (zone >= 0)
      return [
        65,
        "Takeover",
        "Team " + s.owners[zone] + " takes " + s.board.zones[zone].name,
      ];
  }
  const old = before.seats.find((a) => a.id === player.id);
  if (player.flag && !old.flag)
    return [63, "Flag run", player.name + " grabs the flag"];
  if (["throw", "shove", "trample"].includes(e.action))
    return [55, "Contact", player.name + " · " + e.action];
  if (call) return [50, "On comms", "Team " + side + " on the radio"];
  if (booth) return [48, "Booth pick", "Hal & Pip call the play"];
  if (e.action === "help" || e.stop === "pickup")
    return [
      38,
      "Pickup",
      player.name + " · " + (e.action === "help" ? "recruit" : "pickup"),
    ];
}

// Include the lead-in to a play and the call attached to its first step.
// Bound both the number of frames and the number of recorded lines so a
// round full of commentary doesn't turn a short into a second full replay.
export function highlights(tape, limit = 4) {
  if (limit <= 0) return [];
  const picks = [];
  let before;
  for (const s of matchFrames(tape)) {
    const e = s.lastEvent;
    if (e && !e.timeout && !e.idleAtSpawn && e.action !== "ride") {
      const recent = s.comms.filter(
        (c) =>
          c.seq > e.seq - 9 &&
          c.text &&
          c.channel === "Team" &&
          c.messageSource !== "templated" &&
          c.seat[0] === e.seat[0],
      );
      const call = recent.findLast((c) => c.seat !== e.seat);
      const own = recent.findLast((c) => c.seat === e.seat);
      const pair = call && own;
      const booth = s.booth?.findLast(
        (c) => c.host === "color" && c.seq === e.seq,
      );
      const pick = moment(s, before, pair, booth);
      if (pick) {
        let start = Math.max(1, e.seq - 4);
        if (pair) start = Math.min(start, call.seq, own.seq);
        const lines = s.comms.filter((c) => c.seq >= start && c.text);
        const radio = lines.at(-4)?.seq;
        if (radio) start = Math.max(start, radio);
        const teamwork = !!pair && call.seq >= start && own.seq >= start;
        const [base, category, title] = pick;
        const quote =
          (category === "On comms" ? own : null) ??
          booth ??
          (teamwork ? own : null) ??
          lines.findLast((c) => c.channel === "All");
        if (
          (category !== "On comms" || teamwork) &&
          tape.events
            .slice(Math.max(0, start - 1), e.seq)
            .some((a) => !["wait", "swap", "accept", "ride"].includes(a.action))
        )
          picks.push({
            category,
            title,
            start,
            end: e.seq,
            round: e.round,
            score: base + (teamwork ? 14 : 0) + (booth ? 12 : 0),
            quote: quote?.text,
            speaker:
              quote &&
              (quote === booth
                ? "Pip"
                : s.seats.find((p) => p.id === quote.seat)?.name),
          });
      }
    }
    before = s;
  }
  const best = [];
  for (const p of picks.sort((a, b) => b.score - a.score || b.end - a.end)) {
    if (
      best.some(
        (q) =>
          q.category === p.category || !(p.end < q.start || p.start > q.end),
      )
    )
      continue;
    best.push(p);
    if (best.length >= limit) break;
  }
  return best;
}

// Take a different match for each slot when possible, with varied subjects.
export function reelFor(records, limit = 5) {
  const pool = records.flatMap(({ tape, url }) =>
    highlights(tape).map((clip) => ({ tape, url, clip })),
  );
  return selectReel(pool, limit);
}

export function highlightRanks(tape) {
  return highlights(tape).map(({ category, score, start, end }) => ({
    category,
    score,
    start,
    end,
  }));
}

export function selectReel(candidates, limit = 5) {
  const pool = candidates.slice();
  const selected = [];
  const weight = ({ url, clip }) =>
    clip.score -
    (selected.some((x) => x.url === url) ? 120 : 0) -
    (selected.some((x) => x.clip.category === clip.category) ? 40 : 0);
  while (pool.length && selected.length < limit) {
    pool.sort((a, b) => weight(b) - weight(a));
    selected.push(pool.shift());
  }
  return selected;
}
