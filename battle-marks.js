// What the fighting leaves on the floor. A frame does not record it, so walk
// the frames like slime-coat.js does and keep the marks as `frame.scars`.
// Presentation only: never sent to a server and never written to a tape.
import { hitsAt } from "./effect-timing.js";
import { matchGear } from "./match-effects.js";
import { coatFrames, coatMatch } from "./slime-coat.js";

const most = 60;

function left({ kind, at, to, tiles = [], broke }) {
  if (kind === "impact" || kind === "Treadfefer")
    return [
      { at: at ?? to, size: 1.25 },
      ...tiles.slice(1).map((p) => ({ at: p, size: 0.8 })),
    ];
  if (kind === "ko") return [{ at, size: 1.05 }];
  if (kind === "crate" && broke) return [{ at, size: 0.75 }];
  return [];
}
// `lands` is when a mark appears within the step that made it, in ms.
function scarred(before, after) {
  if (before?.runId !== after.runId) return [];
  if (before.seq === after.seq) return before.scars ?? [];
  if (before.seq + 1 !== after.seq) return [];
  const fresh = matchGear(before, after).flatMap((e) =>
    left(e).map((scar) => ({
      ...scar,
      seq: after.seq,
      round: after.round,
      lands: hitsAt(e),
    })),
  );
  // They stay for the round they were made in and the one after it.
  const old = (before.scars ?? []).filter((s) => s.round >= after.round - 1);
  return [...old, ...fresh].slice(-most);
}
// Everything a picture of a match needs to know about the frames before it.
export function traceMatch(before, after) {
  if (!after?.runId) return after;
  return { ...coatMatch(before, after), scars: scarred(before, after) };
}
// A whole recording at once, so any frame of it can be drawn alone.
export const traceFrames = (frames) => coatFrames(frames, traceMatch);
