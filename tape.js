import { newCapture, appendCapture, capturedFrames } from "./capture.js";
import { makeEvent, playEvent, restoreRun } from "./run.js";

export { newCapture, appendCapture };

// v3 is a captured performance. Only old v2 command logs need the game engine.
function* rebuild(tape) {
  if (
    ![2, 3].includes(tape?.version) ||
    typeof tape.id !== "string" ||
    !/^[a-z0-9-]{1,64}$/i.test(tape.id) ||
    !Array.isArray(tape.initial?.boxesAt) ||
    !Array.isArray(tape.events) ||
    tape.events.length > 4096
  )
    throw Error("Unsupported replay.");
  if (tape.version === 3) return yield* capturedFrames(tape);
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

// Only the player needs random access. Imports and uploads discard each decoded
// board after writing its approved render fields to the normalized tape.
export function normalizeTape(tape) {
  const recording = rebuild(tape);
  const first = recording.next().value;
  const created = new Date(tape.created);
  if (tape.version === 3) {
    const result = newCapture(first);
    if (Number.isFinite(created.valueOf()))
      result.created = created.toISOString();
    for (const state of recording) appendCapture(result, state);
    return result;
  }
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
