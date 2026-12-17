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

// Runs once, as the last frame is recorded, so the seat views, the replay
// and the ladder all read the same verdict. An opening flag always stands.
export function adjudicateParticipation(room) {
  if (!room.participation || room.state.phase !== "ended") return;
  const flagged = new Set(room.unratedSeats);
  for (const [id, counts] of Object.entries(room.participation))
    if (tooIdle(counts)) flagged.add(id);
  if (flagged.size) room.unratedSeats = [...flagged];
}
