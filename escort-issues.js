// Keep only an interaction name and a streak per courier in room metadata.
// Rejections themselves never enter the match state, transcript or tape.
const interactions = new Set([
  "help",
  "follow",
  "stay",
  "restart",
  "dispatch",
  "ask",
]);

export function rememberRejection(room, error) {
  const { state: s } = room;
  if (
    s.mode !== "escort" ||
    s.phase !== "playing" ||
    !interactions.has(error.interaction)
  )
    return false;
  const seat = s.seats.find((a) => a.id === s.activeSeat);
  if (!seat?.hp || !seat.actionsLeft) return false;
  const entries = (room.escortIssues ??= {});
  const entry = (entries[seat.id] ??= {});
  if (entry.pending) return false;
  entry.pending = error.interaction;
  return true;
}

export function recordEscortTurn(room, event) {
  const { seat, action, round, timeout } = event;
  const entry = room.escortIssues?.[seat];
  if (!entry || action === "swap") return;
  if (action !== "wait" || timeout || !entry.pending) {
    delete room.escortIssues[seat];
    return;
  }
  const repeated = entry.action === entry.pending && entry.round === round - 1;
  room.escortIssues[seat] = {
    action: entry.pending,
    round,
    turns: repeated ? entry.turns + 1 : 1,
  };
}

export function partnerIssue(room, self) {
  const { state: s } = room;
  if (
    !room.escortIssues ||
    !self ||
    !s.seats.some((a) => a.id === self) ||
    s.mode !== "escort" ||
    s.phase !== "playing"
  )
    return;
  const partner = s.seats.find((a) => a.id !== self);
  const entry = room.escortIssues[partner.id];
  if (partner.hp && entry?.turns >= 2 && entry.round >= s.round - 1)
    return { seat: partner.id, action: entry.action, turns: entry.turns };
}
