// A rating needs real play from every seat, across the whole match. This is
// settlement metadata. Never change a frame, turn or score here.
const required = 0.75;

// Only new ranked rooms carry counters. Games already running when this rule
// shipped, sessions, fixtures and co-op have none and keep their own rules.
export const participationFor = (ids) =>
  Object.fromEntries(ids.map((id) => [id, { eligible: 0, active: 0 }]));

// Forced turns leave both counts alone. A deliberate hold counts as play.
export function countTurn(room, seat, outcome) {
  const counts = room.participation?.[seat];
  if (!counts || outcome === "forced") return;
  counts.eligible++;
  if (outcome === "acted" || outcome === "hold") counts.active++;
}

const tooIdle = ({ eligible, active }) => active < eligible * required;
const percent = required * 100 + "%";
const share = (seat, { active, eligible }) =>
  `${seat} took part in ${active} of ${eligible} ${eligible === 1 ? "turn" : "turns"}`;

// Why a match leaves ratings alone, one sentence per seat. The opening rule
// flags a seat during play. The share is judged only on the last frame.
export function unratedReason({ unratedSeats, participation, state }) {
  if (!unratedSeats?.length) return undefined;
  const ended = state.phase === "ended";
  return (
    "Unrated: " +
    unratedSeats
      .map((seat) =>
        ended && participation?.[seat] && tooIdle(participation[seat])
          ? share(seat, participation[seat]) + ` (${percent} needed).`
          : `${seat} timed out or passed at spawn on its first three turns.`,
      )
      .join(" ")
  );
}

// During play, the seats below the share right now. A seat that can't reach
// it even by playing every turn left decides the match already. This round's
// turn always counts as left, so that claim can come a round late, never early.
export function ratingRisk({ participation, unratedSeats, state }) {
  if (!participation || unratedSeats?.length || state.phase !== "playing")
    return undefined;
  const left = state.roundCap - state.round + 1;
  const short = Object.entries(participation).filter(([, c]) => tooIdle(c));
  if (!short.length) return undefined;
  const lost = short.filter(([, c]) =>
    tooIdle({ active: c.active + left, eligible: c.eligible + left }),
  );
  const facts = short.map(([seat, c]) => share(seat, c)).join(", ");
  return lost.length
    ? `${facts}. ${lost.map(([seat]) => seat).join(" and ")} can no longer reach ${percent}, so the match will be unrated.`
    : `${facts}. Every seat needs ${percent} of its turns at the end, or the match is unrated.`;
}

// Runs once, as the last frame is recorded, so the seat views, the replay
// and the ladder all read the same verdict. An opening flag always stands.
export function adjudicateParticipation(room) {
  if (!room.participation || room.state.phase !== "ended") return;
  const flagged = new Set(room.unratedSeats);
  for (const [id, counts] of Object.entries(room.participation))
    if (tooIdle(counts)) flagged.add(id);
  if (flagged.size) room.unratedSeats = [...flagged];
}
