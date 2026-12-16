// Track opening activations only in rooms opting into ranked play.
// This is settlement metadata. Never change a frame, turn or score here.
export function adjudicateOpening(room, event) {
  const opening = room.openingIdle;
  const { seat, action, round } = event;
  if (!opening || !Object.hasOwn(opening, seat)) return;
  // Free gear changes, off-turn handoff consent and belt rides don't spend a
  // turn.
  if (["swap", "accept", "ride"].includes(action)) return;
  const player = room.state.seats.find((a) => a.id === seat);
  const idle =
    action === "wait" &&
    (event.timeout || event.idleAtSpawn) &&
    opening[seat] === round - 1 &&
    player.hp &&
    !player.stun &&
    player.actionsLeft;
  if (idle) {
    opening[seat]++;
    if (opening[seat] < 3) return;
    room.unratedSeats = [...(room.unratedSeats ?? []), seat];
  }
  // A real action or forced loss of control rules this seat out. After
  // three idle turns its status is final, even if it rejoins later.
  delete opening[seat];
  if (!Object.keys(opening).length) delete room.openingIdle;
}
