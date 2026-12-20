import { isCoop } from "./modes/scenarios.js";
// What Hal and Pip make of a play, and when it lands on screen. Derived from
// two recorded frames like the effects and the pacing, so live matches,
// spectators, replays and highlight shows all get the same performance.
import { landsAt } from "./effect-timing.js";
import { moment } from "./highlight-picks.js";
import { follows, matchStep } from "./match-pace.js";

// [size, Hal, Pip]. Size runs from 1 for a glance to 3 for leaving the seat.
export const cues = {
  Upset: [3, "appalled", "spin"],
  "Last stand": [3, "clap", "spin"],
  "Photo finish": [3, "clap", "spin"],
  Capture: [3, "clap", "spin"],
  "All aboard": [3, "clap", "spin"],
  Win: [3, "clap", "spin"],
  Draw: [2, "tie", "facepalm"],
  Loss: [2, "appalled", "facepalm"],
  "Carrier down": [3, "appalled", "cheer"],
  Wipeout: [3, "appalled", "spin"],
  Barrage: [3, "appalled", "spin"],
  Boarding: [2, "clap", "cheer"],
  Rescue: [2, "clap", "cheer"],
  Dispatch: [2, "tap", "cheer"],
  Assist: [2, "tap", "cheer"],
  "Point clear": [2, "tap", "cheer"],
  "Lead change": [2, "tap", "cheer"],
  Takeover: [2, "tap", "cheer"],
  "Flag run": [2, "lean", "cheer"],
  "Tag out": [2, "appalled", "cheer"],
  "Own goal": [2, "appalled", "facepalm"],
  Blast: [2, "appalled", "cheer"],
  Thrown: [2, "appalled", "laugh"],
  Fall: [2, "appalled", "laugh"],
  Slimed: [1, "lean", "laugh"],
  Contact: [1, "lean", "perk"],
  Relay: [1, "nod", "perk"],
  Pickup: [1, "nod", "perk"],
  Point: [1, "nod", "perk"],
  Hit: [1, "nod", "perk"],
  Dud: [1, "tie", "facepalm"],
  Timeout: [1, "tie", "facepalm"],
  Quiet: [1, "tie", "slump"],
};
const cue = (play, at = 0) => {
  const [size, anchor, color] = cues[play];
  return { play, size, at, anchor, color };
};

// Everyone a step disabled, and when the blow that did it connects.
function knockout({ effects, walk }) {
  const blow = effects.find((e) => e.hits?.some((h) => h.out) || e.out);
  if (!blow) return walk || 120;
  return blow.wait + landsAt(blow.kind);
}

export function reactionTo(before, after) {
  const e = after?.lastEvent;
  if (!e || !follows(before, after)) return;
  if (after.phase === "ended" && before.phase !== "ended" && !after.noContest)
    return finish(before, after);
  if (e.timeout) return cue("Timeout");
  const actor = before.seats.find((a) => a.id === e.seat);
  if (!actor || e.action === "ride") return;
  const step = matchStep(before, after);
  const [main] = step.effects;
  // A walk counts once it arrives, anything else once it connects.
  const landed = step.walk || (main ? main.wait + landsAt(main.kind) : 120);
  const found = [];
  const say = (play, at = landed) => found.push(cue(play, at));

  const out = e.disabled ?? [];
  const own = (id) => id[0] === actor.team || id === "D" + actor.id;
  const [score, category] = moment(after, before) ?? [];
  if (category === "Boarding" && after.aboard === 4) say("All aboard");
  else if (category === "Tag out") {
    if (out.every(own)) say("Own goal", knockout(step));
    else say(out.length > 1 ? "Wipeout" : "Tag out", knockout(step));
  } else if (category === "Carrier down") say(category, knockout(step));
  // The first point of a match is a lead change too, and a smaller one.
  else if (category === "Lead change") say(score > 80 ? category : "Point");
  else if (category === "Contact")
    say(e.action === "throw" ? "Thrown" : "Contact");
  else if (category) say(category);

  const blasts = step.effects.filter((x) => x.kind === "impact");
  if (blasts.length) {
    const hits = blasts.flatMap((b) => b.hits);
    say(
      hits.length > 1 ? "Barrage" : hits.length ? "Blast" : "Dud",
      blasts[0].wait,
    );
  }
  const fall = step.effects.find((x) => x.kind === "fall");
  if (fall) say("Fall", fall.wait + landsAt("fall"));
  const hurt = step.effects.find(
    (x) => x.hits?.length || x.kind === "burn" || x.kind === "bump",
  );
  if (hurt)
    say(
      hurt.kind === "Slime" ? "Slimed" : "Hit",
      hurt.wait + landsAt(hurt.kind),
    );
  if (after.score.A !== before.score.A || after.score.B !== before.score.B)
    say("Point");
  return found.reduce((a, b) => (b.size > (a?.size ?? 0) ? b : a), undefined);
}

function finish(before, after) {
  const [, category] = moment(after, before) ?? [];
  const play = ["Upset", "Photo finish", "Capture", "Last stand"].includes(
    category,
  )
    ? category
    : after.winner === "draw"
      ? "Draw"
      : isCoop(after.mode) && after.winner !== "A"
        ? "Loss"
        : "Win";
  return cue(play, matchStep(before, after).walk || 120);
}

// Two whole rounds without a real play send them looking for the clock.
export function boothEye() {
  let loud;
  return {
    step(before, after) {
      const found = reactionTo(before, after);
      loud ??= before.round;
      if (found?.size > 1) loud = after.round;
      if (after.round - loud < 2 || after.round === before.round || found)
        return found;
      loud = after.round;
      return cue("Quiet");
    },
    // After a jump there is no telling what came before.
    reset() {
      loud = undefined;
    },
  };
}
