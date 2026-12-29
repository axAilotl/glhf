import { exchange, highlight } from "./broadcast.js";
import { cueCard } from "./broadcast-ai.js";
import { applyFrame } from "./match-tape.js";
import { isRumble } from "./modes/scenarios.js";
import { pressing } from "./rumble-booth.js";
import { idleTurn } from "./side-facts.js";

function pick(r, before, deltas) {
  if (!r.booth.length && !before.lastEvent) return highlight(before, null, []);
  let best;
  for (const { delta, event } of deltas) {
    const frame = applyFrame(before, delta, event);
    const beat = highlight({ ...frame, comms: r.comms }, before, r.booth);
    if (beat) best = beat;
    before = frame;
  }
  return best;
}

// One flight per room. A background response never writes an old snapshot
// over a newer turn. Only the room lock may drain a completed exchange.
// Persist the local script with the triggering play so a cold start can
// finish it without calling the models twice.
export class BroadcastDesk {
  #flight;

  // `now` airs a call that is still being written with its local lines.
  drain(room, now = room.state.phase === "ended") {
    const beat = room.pendingCall;
    if (!beat) return false;
    const flight = this.#flight;
    const same = flight?.run === room.runId && flight.seq === beat.seq;
    if (same && !flight.done && !now) return false;
    const lines = same ? flight.spoken : null;
    room.booth.push(...exchange(room.state, beat, lines));
    room.previousCall = {
      Hal: lines?.anchor ?? beat.anchor,
      Pip: lines?.color ?? beat.color,
    };
    delete room.pendingCall;
    this.#flight = undefined;
    return true;
  }

  async play(room, before, deltas, invoke, waitUntil) {
    if (!room.booth || !deltas?.length || room.noContest) return;
    const { state } = room;
    const ended = state.phase === "ended";
    // News of the closing area comes once. It never waits for an older call.
    this.drain(room, ended || (isRumble(state.mode) && pressing(state)));
    if (room.pendingCall || idleTurn(room.state)) return;
    const beat = pick(room, before, deltas);
    if (!beat) return;
    room.pendingCall = beat;
    const flight = (this.#flight = { run: room.runId, seq: beat.seq });
    const job = invoke(cueCard(room.state, beat, room.previousCall))
      .then((spoken) => {
        flight.spoken = spoken;
      })
      .catch(() => {})
      .finally(() => {
        flight.done = true;
      });
    if (room.state.phase === "ended") {
      // The clocks have stopped. Finish the sign-off once, before any share,
      // download, or automatic Community post can snapshot the final tape.
      await job;
      this.drain(room);
    } else {
      waitUntil(job);
    }
  }
}
