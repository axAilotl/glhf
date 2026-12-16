// Only new ranked rooms opt in. Track consecutive *opening* activations,
// not a rolling inactivity window that could void a deliberate late hold.
export function adjudicateOpening(room, event, next) {
  const opening = room.openingIdle;
  const { seat, action, round } = event;
  if (!opening || !Object.hasOwn(opening, seat)) return;
  // Free gear changes and off-turn handoff consent don't spend a turn.
  if (action === "swap" || action === "accept") return;
  const player = room.state.seats.find((a) => a.id === seat);
  if (
    action !== "wait" ||
    (!event.timeout && !event.idleAtSpawn) ||
    opening[seat] !== round - 1 ||
    !player.hp ||
    player.stun ||
    !player.actionsLeft
  ) {
    // Gameplay, a skipped activation, forced respawn or a tactical hold
    // away from spawn rules this seat out for the rest of the match.
    delete opening[seat];
    if (!Object.keys(opening).length) delete room.openingIdle;
    return;
  }
  opening[seat]++;
  if (opening[seat] < 3) return;
  delete room.openingIdle;
  room.noContest = true;
  // A wait normally starts the next turn, possibly scoring a whole round.
  // End on the actual idle activation, before those effects.
  Object.assign(next, room.state);
  delete event.respawn;
  delete event.announcement;
  delete event.disabled;
  next.phase = "ended";
  next.winner = null;
  next.activeSeat = null;
  next.nextSeats = [];
  next.reason =
    seat +
    " took no gameplay action in its first 3 turns. No Elo change or automatic replay.";
}
