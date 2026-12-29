import { isCoop } from "./modes/scenarios.js";
// What Hal and Pip make of a play, and when it lands on screen. Derived from
// two recorded frames like the effects and the pacing, so live matches,
// spectators, replays and highlight shows all get the same performance.
import { hitsAt } from "./effect-timing.js";
import { loosened, scored, sentHome } from "./frame-facts.js";
import { activeZones, moment } from "./highlight-picks.js";
import { follows, matchStep } from "./match-pace.js";
import { presence } from "./modes/zones.js";
import { lastStanding } from "./rumble-plays.js";
import { idleTurn, isMate } from "./side-facts.js";

// [size, Hal, Pip]. Size runs from 1 for a glance to 3 for leaving the seat.
export const cues = {
  Upset: [3, "appalled", "spin"],
  "Last stand": [3, "clap", "spin"],
  "Photo finish": [3, "clap", "spin"],
  Capture: [3, "clap", "spin"],
  "All aboard": [3, "clap", "spin"],
  [lastStanding]: [3, "clap", "spin"],
  Win: [3, "clap", "spin"],
  Draw: [2, "tie", "facepalm"],
  Loss: [2, "appalled", "facepalm"],
  "Carrier down": [3, "appalled", "cheer"],
  Wipeout: [3, "appalled", "spin"],
  Barrage: [3, "appalled", "spin"],
  Boarding: [2, "clap", "cheer"],
  Rescue: [2, "clap", "cheer"],
  "Wave clear": [2, "clap", "cheer"],
  Departure: [2, "clap", "cheer"],
  Dispatch: [2, "tap", "cheer"],
  Unlock: [2, "tap", "cheer"],
  Assist: [2, "tap", "cheer"],
  "Point clear": [2, "tap", "cheer"],
  "Lead change": [2, "tap", "cheer"],
  Takeover: [2, "tap", "cheer"],
  "Flag run": [2, "lean", "cheer"],
  "Loose parcel": [2, "appalled", "cheer"],
  "Parcel back": [2, "clap", "cheer"],
  Swap: [2, "appalled", "cheer"],
  "Tag out": [2, "appalled", "cheer"],
  Elimination: [2, "appalled", "cheer"],
  "Floor closes": [2, "appalled", "laugh"],
  "Own goal": [2, "appalled", "facepalm"],
  Blast: [2, "appalled", "cheer"],
  Rocket: [2, "appalled", "cheer"],
  Spray: [2, "lean", "cheer"],
  Intercept: [2, "clap", "cheer"],
  Thrown: [2, "appalled", "laugh"],
  Fall: [2, "appalled", "laugh"],
  Slimed: [1, "lean", "laugh"],
  Slip: [1, "lean", "laugh"],
  Contact: [1, "lean", "perk"],
  Relay: [2, "nod", "cheer"],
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

// A walk counts once it arrives. A flight has a walk's worth of ground to cover
// too, but counts once it comes down, like anything else that connects.
function arrival({ effects: [main], walk }) {
  if (walk && !main?.recoil) return walk;
  return main ? hitsAt(main) : 120;
}

// Trading places with a rival who stood on the point is as good as a shove.
const tookOver = (before, after, side) =>
  activeZones(after, before).some(
    (z) =>
      ![null, "contested", side].includes(presence(before, z)) &&
      presence(after, z) === side,
  );

// What hits everybody in its way, by the call for it.
const groupShots = { Treadfefer: "Rocket", Glizzy: "Spray" };

// Everyone a step disabled, and when the blow that did it connects.
function knockout({ effects, walk }) {
  const blow = effects.find((e) => e.hits?.some((h) => h.out) || e.out);
  if (!blow) return walk || 120;
  return hitsAt(blow);
}

export function reactionTo(before, after) {
  const e = after?.lastEvent;
  if (!e || !follows(before, after)) return;
  if (after.phase === "ended" && before.phase !== "ended" && !after.noContest)
    return finish(before, after);
  const out = e.disabled ?? [];
  // The patrol can still take somebody out on a turn that nobody played.
  if (idleTurn(after) && !out.length) return cue("Timeout");
  const actor = before.seats.find((a) => a.id === e.seat);
  if (!actor || (e.action === "ride" && !out.length)) return;
  const step = matchStep(before, after);
  const landed = arrival(step);
  const found = [];
  const say = (play, at = landed) => found.push(cue(play, at));

  const own = (id) =>
    isMate(before.seats, id, actor.team) || id === "D" + actor.id;
  const [score, category] = moment(after, before) ?? [];
  if (category === "Boarding" && after.aboard === 4) say("All aboard");
  else if (category === "Tag out") {
    if (out.every(own)) say("Own goal", knockout(step));
    else say(out.length > 1 ? "Wipeout" : "Tag out", knockout(step));
  } else if (category === "Carrier down" || category === "Elimination")
    say(category, knockout(step));
  // The first point of a match is a lead change too, and a smaller one.
  else if (category === "Lead change") say(score > 80 ? category : "Point");
  else if (category === "Contact")
    say(e.action === "throw" ? "Thrown" : "Contact");
  else if (category) say(category);
  if (loosened(before, after).length) say("Loose parcel");
  if (sentHome(before, after).length) say("Parcel back");
  if (
    step.effects[0]?.kind === "Transpose" &&
    tookOver(before, after, actor.team)
  )
    say("Swap");

  const blasts = step.effects.filter((x) => x.kind === "impact");
  if (blasts.length) {
    const hits = blasts.flatMap((b) => b.hits);
    say(
      hits.length > 1 ? "Barrage" : hits.length ? "Blast" : "Dud",
      blasts[0].wait,
    );
  }
  // One hit from these is like any other. A whole group is a play.
  const [shot] = step.effects;
  if (shot?.hits?.length > 1 && groupShots[shot.kind])
    say(groupShots[shot.kind], hitsAt(shot));
  const stopped = step.effects.find((x) => x.kind === "intercept");
  if (stopped) say("Intercept", hitsAt(stopped));
  if (e.closed) {
    const closed = step.effects.find((x) => x.kind === "closed");
    say("Floor closes", closed ? hitsAt(closed) : landed);
  }
  const fall = step.effects.find((x) => x.kind === "fall");
  if (fall) say("Fall", hitsAt(fall));
  const slip = step.effects.find((x) => x.kind === "slip");
  if (slip) say("Slip", hitsAt(slip));
  const hurt = step.effects.find(
    (x) => x.hits?.length || x.kind === "burn" || x.kind === "bump",
  );
  if (hurt) say(hurt.kind === "Slime" ? "Slimed" : "Hit", hitsAt(hurt));
  if (scored(before, after)) say("Point");
  return found.reduce((a, b) => (b.size > (a?.size ?? 0) ? b : a), undefined);
}

const finishes = [
  "Upset",
  "Photo finish",
  "Capture",
  "Last stand",
  lastStanding,
];
function finish(before, after) {
  const [, category] = moment(after, before) ?? [];
  const play = finishes.includes(category)
    ? category
    : after.winner === "draw"
      ? "Draw"
      : isCoop(after.mode) && after.winner !== "A"
        ? "Loss"
        : "Win";
  return cue(play, arrival(matchStep(before, after)));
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
