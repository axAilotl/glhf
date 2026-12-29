import { buildRoomPayload } from "./compact-view.js";
import { seatRequest, seatView } from "./match-room.js";

// One request from a seat to its room, and the reply. The Worker
// (arena-worker.js) and the page's own Practice room (practice-room.js) both
// answer with it. It keeps nothing: `commit` stores what an accepted request
// changed in r, and `restore` gives back the room as it was before a refused one.
// `observe` lets the Worker hold a call that has nothing to tell yet.
export async function answerSeat({
  r,
  who,
  mcp = false,
  name,
  args,
  refused,
  choosePatrol,
  roll,
  recording,
  observe,
  commit,
  restore,
  listFrames,
}) {
  let result, wait, error, duplicate, sentLine;
  try {
    if (refused) throw refused;
    if (!args || typeof args !== "object") throw Error("Provide an object.");
    if (name === "replay" && !mcp && r.state.phase === "ended")
      return { recording: await recording() };
    if (name === "observe") {
      wait = await observe?.();
      if (wait?.pending) return wait;
    } else {
      result = await seatRequest(r, who, mcp, name, args, choosePatrol, roll);
      if (!result.preview) {
        if (name === "say") sentLine = r.comms.at(-1);
        await commit(result);
      }
    }
  } catch (e) {
    error = e.message;
    duplicate = !!e.duplicate;
    // A rejected configuration must not leak partially changed room state.
    r = await restore(e);
  }
  return buildRoomPayload({
    r,
    who,
    mcp,
    name,
    args,
    result,
    error,
    duplicate,
    sentLine,
    waitMs: wait?.waitMs,
    sent: wait?.sent,
    seatView,
    listFrames,
  });
}
