// What a recorded step changed that a viewer can see, and when it shows. The
// pacing, the camera, the match facts and the calls all ask here, so they agree
// on what a play is. Read from two frames, never from the words of a player.
import { reactionTo } from "./booth-reactions.js";
import { hitsAt } from "./effect-timing.js";
import { pieces, scored } from "./frame-facts.js";
import { matchStep } from "./match-pace.js";

// Everyone who lost health and is still on record afterwards.
export function hurt(before, after) {
  const now = new Map(pieces(after).map((u) => [u.id, u.hp]));
  return pieces(before)
    .filter((u) => u.hp && now.get(u.id) < u.hp)
    .map((u) => u.id);
}

const cargoMoved = (before, after) =>
  after.seats.some((a, i) => {
    const was = before.seats[i];
    return a.flag !== was.flag || a.parcel !== was.parcel;
  });

// Gates posted, a flight closed, a check passed, a wave cleared.
const missionMoved = (before, after) =>
  JSON.stringify(before.mission) !== JSON.stringify(after.mission);

// Worth watching, but nobody is hurt and nothing changes hands.
const pushes = new Set(["Contact", "Assist", "Point clear", "Fall"]);
const unseen = new Set(["Timeout", "Dud", "Quiet"]);
// The moments a step is remembered for, before any other effect in it.
const peaks = ["ko", "closed", "deliver", "score"];

// `size` runs from 0 for nothing to 3, `play` names it as the booth does,
// `landed` says whether it changed anything and `at` is when, in the time of
// the step.
export function landing(before, after, step = matchStep(before, after)) {
  const e = after.lastEvent;
  const cue = reactionTo(before, after);
  const landed =
    !!e.disabled?.length ||
    !!e.closed?.length ||
    scored(before, after) ||
    cargoMoved(before, after) ||
    missionMoved(before, after) ||
    hurt(before, after).length > 0;
  const peak = step.effects.find((x) => peaks.includes(x.kind));
  const at = peak ? hitsAt(peak) : (cue?.at ?? 0);
  // Stepping off a ledge without a scratch is a way to walk.
  if (
    !cue ||
    unseen.has(cue.play) ||
    (cue.play === "Fall" && e.from && !landed)
  )
    return { size: landed ? 1 : 0, landed, at };
  const { play, size } = cue;
  return { play, size, landed: landed || !pushes.has(play), at };
}
