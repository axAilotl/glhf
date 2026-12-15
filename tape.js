import { makeEvent, playEvent, restoreRun } from "./run.js";

// A recording is the starting board and the commands the game accepted.
// Never trust positions, final scores or additional fields from a file or link.
function* rebuild(tape) {
  if (
    tape?.version !== 2 ||
    typeof tape.id !== "string" ||
    !/^[a-z0-9-]{1,64}$/i.test(tape.id) ||
    !Array.isArray(tape.initial?.boxesAt) ||
    !Array.isArray(tape.events) ||
    tape.events.length > 4096
  )
    throw Error("Unsupported replay.");
  let state = restoreRun(tape.initial, tape.id);
  yield state;
  for (const raw of tape.events) {
    if (!raw || !["Agent", "Human"].includes(raw.actor))
      throw Error("Unknown replay actor.");
    const event = makeEvent(
      state,
      raw.action === "say" ? "say" : "play",
      raw,
      raw.actor,
    );
    if (event.seq !== raw.seq || event.round !== raw.round)
      throw Error("Replay actions are out of order.");
    state = playEvent(state, event);
    yield state;
  }
}

export function frames(tape) {
  return Array.from(rebuild(tape));
}

// Only the player needs random access to every rendered state. During upload
// and import, retain the canonical event log and discard each prior board.
export function normalizeTape(tape) {
  const recording = rebuild(tape);
  const first = recording.next().value;
  const created = new Date(tape.created);
  const result = {
    version: 2,
    id: first.runId,
    created: Number.isFinite(created.valueOf())
      ? created.toISOString()
      : new Date().toISOString(),
    initial: first.initial,
    events: [],
    phase: first.phase,
  };
  for (const state of recording) {
    result.events.push(state.lastEvent);
    result.phase = state.phase;
  }
  return result;
}
