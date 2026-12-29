// The short lines Hal adds to a replay: a call for every big play and every
// level score the recorded booth said nothing about, and what is at stake before
// a chance to score. Only the replay's own log gets them, marked Local. The
// recording and its booth track stay as they are, because clip links count the
// lines in it.
import { cargoNames, isCoop, isRumble, isSquad } from "./modes/scenarios.js";
import {
  banker,
  loosened,
  parcelCalled,
  scored,
  sentHome,
} from "./frame-facts.js";
import { carryLead, stepsAway } from "./modes/ctf.js";
import { landing } from "./landing.js";
import { matchStep } from "./match-pace.js";
import { same } from "./board.js";
import {
  bothOut,
  rumbleFacts,
  rumbleStakes,
  rumbleStanding,
  rumbleVersions,
} from "./rumble-calls.js";
import { counted as count, gained, isMate } from "./side-facts.js";

// A version that needs something this play doesn't have gives nothing. `by` is
// whoever acted, and only there when their own hit did it.
export const callVersions = {
  "Tag out": [
    ({ victim }) => `${victim} is out!`,
    ({ by, victim }) => by && `${by} takes out ${victim}!`,
    ({ victim }) => `Down goes ${victim}!`,
    ({ by, victim }) => by && `${by} drops ${victim}!`,
    ({ victim }) => `${victim} is finished!`,
    ({ by, victim }) => by && `${by} stops ${victim}!`,
    ({ victim }) => `Lights out for ${victim}!`,
  ],
  Wipeout: [
    ({ out }) => `${out} robots down at once!`,
    ({ by, out }) => by && `${by} drops ${out} in one go!`,
    ({ out }) => `That is ${out} of them gone together!`,
    ({ by, out }) => by && `${out} out with a single hit from ${by}!`,
    ({ out }) => `Count them! ${out} out!`,
    ({ out }) => `${out} gone in a flash!`,
  ],
  Barrage: [
    () => "Mortar! A whole group is hit!",
    () => "The mortar lands right in a crowd!",
    () => "The shell comes down, and they all feel it!",
    () => "They stood too close together! Mortar!",
  ],
  Blast: [
    () => "The mortar finds a target!",
    () => "The shell comes down right on somebody!",
    () => "That mortar was worth the wait!",
    () => "Mortar! That one hits!",
  ],
  Rocket: [
    ({ actor }) => `The rocket from ${actor} catches a whole group!`,
    () => "One rocket, and they all feel it!",
    ({ actor }) => `${actor} fires, and nobody there is spared!`,
    () => "They stood too close together! Rocket!",
  ],
  Spray: [
    ({ actor }) => `${actor} sprays them all!`,
    () => "Too many robots in the way of that Glizzy!",
    ({ actor }) => `${actor} opens up, and it hits more than one!`,
    () => "The Glizzy goes wide, and it still hits a group!",
  ],
  Intercept: [
    () => "Shot down! Point Defense stops it!",
    () => "That one never lands!",
    () => "Point Defense gets there first!",
    () => "Blocked in the air!",
  ],
  "Own goal": [
    () => "That one hit its own side!",
    ({ victim }) => `${victim} is out, and it was friendly fire!`,
    ({ victim }) => `Wrong robot! That was ${victim}, on the same team!`,
    () => "Oh no. They have taken out one of their own!",
  ],
  "Carrier down": [
    ({ victim, cargo }) => `${victim} is down! The ${cargo} is loose!`,
    ({ by, victim, cargo }) => by && `${by} stops ${victim}! Loose ${cargo}!`,
    ({ victim, cargo }) => `The ${cargo} hits the floor! ${victim} is out!`,
    ({ victim }) => `Carrier down! ${victim} is out!`,
    ({ by, victim }) => by && `Dropped! ${by} stops ${victim}!`,
    ({ victim, cargo }) => `${victim} loses the ${cargo}!`,
  ],
  "Last stand": [
    () => "They lose one and still get it done!",
    ({ actor }) => `Down a teammate, and ${actor} comes through!`,
    ({ actor }) => `${actor} makes that loss count!`,
    () => "A robot down, and they finish the job anyway!",
  ],
  Capture: [
    ({ banker, scorer, score }) =>
      banker && `${banker} delivers for Team ${scorer}! ${score}!`,
    ({ scorer, score }) => `Team ${scorer} gets the parcel in! ${score}!`,
    ({ banker, scorer, score }) =>
      banker && `${banker} brings it home for Team ${scorer}! ${score}!`,
    ({ banker, scorer }) =>
      banker && `Signed and delivered by ${banker}! Team ${scorer} scores!`,
    ({ scorer, score }) => `Parcel in the chute for Team ${scorer}! ${score}!`,
  ],
  "Lead change": [
    ({ leader, score }) => `Team ${leader} leads, ${score}!`,
    ({ leader, score }) => `New leader! Team ${leader}, ${score}!`,
    ({ leader, score }) => `Team ${leader} goes in front, ${score}!`,
    ({ leader }) => `The lead belongs to Team ${leader} now!`,
  ],
  Takeover: [
    ({ side, zone }) => `Team ${side} takes ${zone}!`,
    ({ side, zone }) => `${zone} belongs to Team ${side} now!`,
    ({ side, zone }) => `${zone} goes to Team ${side}!`,
    ({ side, zone }) => `Team ${side} moves in at ${zone}!`,
    ({ side, zone }) => `${zone}! Team ${side} has it!`,
  ],
  "Flag run": [
    ({ actor, cargo }) => `${actor} has the ${cargo}!`,
    ({ actor, cargo }) => `${actor} grabs the ${cargo}!`,
    ({ actor, cargo }) => `${actor} takes the ${cargo}!`,
    ({ actor, cargo }) => `Pick-up for ${actor}!`,
    ({ actor, cargo }) => `${actor} picks up the ${cargo}!`,
  ],
  "Loose parcel": [
    ({ dropper, cargo }) => `${dropper} loses the ${cargo}!`,
    ({ cargo }) => `The ${cargo} is loose!`,
    ({ knocker, cargo, dropper }) =>
      knocker && `${knocker} knocks the ${cargo} away from ${dropper}!`,
    ({ dropper, cargo }) => `${dropper} drops the ${cargo}!`,
    ({ cargo }) => `The ${cargo} is on the floor!`,
  ],
  "Parcel back": [
    ({ home }) => `The ${home} is back on its stand!`,
    ({ saver, home }) => saver && `${saver} sends the ${home} home!`,
    ({ home }) => `The ${home} is safe again!`,
    ({ home }) => `Back it goes! The ${home} is home!`,
    ({ saver, home }) => saver && `${saver} gets the ${home} back!`,
    ({ home }) => `Return to sender! The ${home} is home!`,
  ],
  Relay: [
    ({ actor, taker, cargo }) => `${actor} hands the ${cargo} to ${taker}!`,
    ({ taker, cargo }) => `Handoff! ${taker} has the ${cargo} now!`,
    ({ actor, taker }) => `${actor} passes it to ${taker}!`,
    ({ taker, cargo }) => `The ${cargo} goes over to ${taker}!`,
  ],
  Swap: [
    ({ actor, swapped }) => `${actor} trades places with ${swapped}!`,
    ({ actor, swapped }) => `Swap! ${actor} is in, ${swapped} is not!`,
    ({ actor, swapped }) => `${actor} takes the spot from ${swapped}!`,
    ({ actor, swapped }) => `${actor} is where ${swapped} was! What a swap!`,
  ],
  Assist: [
    ({ actor }) => `${actor} clears the way!`,
    ({ actor }) => `${actor} sets it up!`,
    ({ actor }) => `${actor} opens the door!`,
    ({ actor }) => `${actor} makes room!`,
    ({ actor }) => `Teamwork from ${actor}!`,
  ],
  "Point clear": [
    ({ actor }) => `${actor} clears the point!`,
    ({ actor }) => `Out you go! ${actor} clears it!`,
    ({ actor }) => `${actor} sweeps the point!`,
    ({ actor }) => `All clear! ${actor}!`,
    ({ actor }) => `${actor} makes some space!`,
  ],
  Thrown: [
    ({ actor }) => `${actor} throws a robot!`,
    ({ actor }) => `Up and over! ${actor} with the throw!`,
    ({ actor }) => `${actor} launches a passenger!`,
    ({ actor }) => `Robots can fly! Ask ${actor}!`,
  ],
  Fall: [
    () => "Off the edge!",
    () => "Watch that last step!",
    () => "That is a long way down!",
    () => "Over the side!",
    () => "Gravity wins that one!",
  ],
  Rescue: [
    ({ actor }) => `${actor} brings a teammate back!`,
    ({ actor }) => `Back on its feet, thanks to ${actor}!`,
    ({ actor }) => `${actor} gets a teammate going again!`,
    ({ actor }) => `Everybody up! ${actor} with the rescue!`,
  ],
  Boarding: [
    ({ aboard }) => `${aboard} aboard!`,
    ({ aboard }) => `The bus has ${aboard} of 4!`,
    ({ aboard }) => `${aboard} of 4 are in!`,
    ({ aboard }) => `${aboard} on the bus!`,
  ],
  "All aboard": [
    () => "All four are aboard!",
    () => "A full bus! Everybody made it!",
    () => "Nobody left behind!",
    () => "That is everyone! All 4 are on the bus!",
  ],
  Dispatch: [
    ({ actor }) => `${actor} sends the parcel!`,
    () => "The parcel is on its way!",
    ({ actor }) => `${actor} gets the parcel out the door!`,
    ({ actor }) => `Stamped and sent by ${actor}!`,
  ],
  Unlock: [
    () => "The archive is open!",
    () => "The lock gives! They can get to the records!",
    () => "Every check done! The archive opens!",
    () => "They are in! The archive is unlocked!",
  ],
  "Wave clear": [
    ({ wave }) => `Wave ${wave} is cleared!`,
    ({ wave }) => `That is wave ${wave} done!`,
    ({ wave }) => `They hold through wave ${wave}!`,
    ({ wave }) => `Wave ${wave} is over, and they are still standing!`,
  ],
  Departure: [
    ({ score }) => `A case is on its flight! ${score}!`,
    ({ score }) => `Case delivered at the gate! ${score}!`,
    ({ score }) => `That case made its flight! It is ${score}!`,
    ({ score }) => `Doors closed, case aboard! ${score}!`,
  ],
};

// One blow that takes out both sides. Hal owes both of them a mention.
export const bothSides = [
  ({ victim, mate }) => `${victim} is out, but so is ${mate}!`,
  ({ by, victim }) => by && `${by} gets ${victim}, and a teammate!`,
  ({ out }) => `${out} robots down, and one was a teammate!`,
  ({ mate }) => `That took ${mate} out as well, on the same team!`,
  ({ out }) => `${out} out, and not all of them on the other side!`,
];

// A blow that takes somebody out and also knocks a parcel out of other hands.
export const outAndLoose = [
  ({ news, cargo }) => `${news}, and the ${cargo} is loose!`,
  ({ news, cargo }) => `${news}! And there is a loose ${cargo}!`,
  ({ news, cargo }) => `The ${cargo} is loose, and ${news}!`,
  ({ news, cargo }) => `${news}, and the ${cargo} is on the floor!`,
];

// The score is level, whatever size the step had that did it.
export const levelVersions = [
  ({ score }) => `All square, ${score}.`,
  ({ chaser, score }) => `Team ${chaser} draws level, ${score}.`,
  ({ score }) => `That makes it ${score}. All square.`,
  ({ score }) => `Level again at ${score}.`,
];
// The same with the play in front of it, because Hal gets one line for a step.
// Kept short: the next play may be close behind.
export const levelPlayVersions = [
  ({ news, each }) => `${news}! ${each} all!`,
  ({ news, each }) => `${news}! ${each} each!`,
  ({ news, each }) => `${each} all! ${news}!`,
  ({ news, each }) => `${each} each! ${news}!`,
];

// Whatever else a play was for, somebody going down is what everybody saw.
function versionsFor(play, x, own) {
  const { by, out, mate, level, news, dropper, itself } = x;
  if (itself && out > 1) return bothOut;
  // A robot in a rumble that shoots its own decoy is still there.
  if (own[play] && (play !== "Own goal" || (by && itself))) return own[play];
  if (out && dropper && play !== "Carrier down") return outAndLoose;
  if (mate) return bothSides;
  if (level) return news ? levelPlayVersions : levelVersions;
  // Walking into a picketer is no own goal.
  if (play === "Own goal" && (!by || itself === false))
    return callVersions["Tag out"];
  if (out && (play === "Assist" || play === "Point clear"))
    return callVersions[out > 1 ? "Wipeout" : "Tag out"];
  return callVersions[play];
}

// Nobody aimed these. They hit whoever stands there on somebody's turn.
const unaimed = new Set(["bump", "burn", "fall", "impact"]);

const drawsLevel = (before, after) =>
  !isRumble(after.mode) &&
  after.score.A > 0 &&
  after.score.A === after.score.B &&
  before.score.A !== before.score.B;

// In Capture there are two parcels, so say which one this is about: the one that
// was knocked loose, or else the one in hand.
function parcelFacts(before, after, effects, name) {
  const e = after.lastEvent;
  const held = (s, id) => s.seats.find((a) => a.id === id)?.flag;
  const [loose] = loosened(before, after);
  const [home] = sentHome(before, after);
  const flag =
    (e.disabled ?? []).map((id) => held(before, id)).find(Boolean) ??
    loose ??
    held(after, e.seat) ??
    held(before, e.seat);
  const dropper = loose && before.flags[loose].carrier;
  const struck = effects.some(
    (x) =>
      !unaimed.has(x.kind) &&
      (x.other === dropper || x.hits?.some((h) => h.id === dropper)),
  );
  // Left alone long enough, a parcel goes home without anybody's touch.
  const touched =
    home && e.seat[0] === home && e.to && same(e.to, before.flags[home].at);
  const taker = after.seats.find((a, i) => a.flag && !before.seats[i].flag);
  return {
    ...(flag && { cargo: parcelCalled(before, after, flag) }),
    ...(loose && { dropper: name(dropper) }),
    ...(loose &&
      struck &&
      e.seat[0] !== dropper[0] && { knocker: name(e.seat) }),
    ...(home && { home: parcelCalled(before, after, home) }),
    ...(touched && { saver: name(e.seat) }),
    ...(taker && { taker: taker.name }),
  };
}

function facts(before, after) {
  const e = after.lastEvent;
  const name = (id) =>
    [...after.seats, ...after.patrol, ...after.workers].find((u) => u.id === id)
      ?.name ?? id;
  const out = e.disabled ?? [];
  const mates = out.filter((id) => isMate(after.seats, id, e.seat[0]));
  const rivals = out.filter((id) => !mates.includes(id));
  const { effects } = matchStep(before, after);
  const blow = effects.find((x) => x.out || x.hits?.some((h) => h.out));
  const level = drawsLevel(before, after);
  const chaser = before.score.A < before.score.B ? "A" : "B";
  const taken = (after.owners ?? []).flatMap((side, i) =>
    side && side !== before.owners[i]
      ? [{ side, zone: after.board.zones[i].name }]
      : [],
  );
  // A level score is the news of the team that was behind.
  const { side, zone } =
    (level && taken.find((t) => t.side === chaser)) || taken[0] || {};
  const brought =
    after.mode === "ctf" && scored(before, after)
      ? banker(before, after)?.name
      : null;
  const { A, B } = after.score;
  const actor = name(e.seat);
  const victim = out.length ? name(rivals[0] ?? out[0]) : null;
  return {
    actor,
    by: blow && !unaimed.has(blow.kind) ? actor : null,
    victim,
    // Only if the other side lost somebody too. Alone it is an own goal.
    mate: rivals.length && mates.length ? name(mates[0]) : null,
    out: out.length,
    side,
    zone,
    level,
    banker: brought,
    scorer: gained(before, after)[0],
    swapped: name(effects.find((x) => x.kind === "Transpose")?.other),
    news: out.length
      ? out.length > 1
        ? out.length + " robots are out"
        : victim + " is out"
      : brought
        ? brought + " delivers"
        : side && `Team ${side} takes ${zone}`,
    chaser,
    leader: A > B ? "A" : "B",
    score: Math.max(A, B) + " to " + Math.min(A, B),
    each: A,
    cargo: cargoNames[after.mode] ?? "parcel",
    ...(after.mode === "ctf" && parcelFacts(before, after, effects, name)),
    aboard: after.aboard,
    wave: after.mission?.cleared,
    ...(isRumble(after.mode) && rumbleFacts(before, after)),
  };
}

// Before a chance to score, by how the match stands. `left` counts the rounds
// after this one.
export const stakeVersions = {
  level: [
    ({ left }) => `All square, with ${left} left.`,
    ({ score, left }) => `It is ${score}, with ${left} to go.`,
    ({ left }) => `Nothing between them. ${left} left.`,
    ({ left }) => `Still level, and ${left} after this one.`,
  ],
  behind: [
    ({ gap, left }) => `${gap} in it, ${left} left.`,
    ({ chaser, gap }) => `Team ${chaser} needs ${gap} to draw level.`,
    ({ leader, score, left }) =>
      `Team ${leader} leads ${score}, ${left} to go.`,
    ({ chaser, gap, left }) =>
      `Team ${chaser} is ${gap} down with ${left} left.`,
  ],
  "level at the end": [
    () => "Last round, and it is all square.",
    ({ score }) => `It is ${score}, and this is the last round.`,
    () => "Still level, and no rounds after this one.",
    () => "This is the last round. Nothing between them.",
  ],
  "behind at the end": [
    ({ gap }) => `Last round, and ${gap} in it.`,
    ({ chaser, gap }) => `Team ${chaser} has this round to find ${gap}.`,
    ({ leader, score }) => `Team ${leader} leads ${score} in the last round.`,
    ({ chaser, gap }) => `Last chance for Team ${chaser}, ${gap} down.`,
  ],
  // Level on captures, but one team has carried the parcel closer.
  carry: [
    ({ leader, left }) =>
      `Team ${leader} is ahead on the closer carry. ${left} left.`,
    ({ leader, steps }) =>
      `Level, and Team ${leader} has the closer carry, ${steps} out.`,
    ({ leader, steps, left }) =>
      `Team ${leader} got the parcel to ${steps} from the chute. ${left} to go.`,
    ({ score, leader, left }) =>
      `It is ${score}, with ${left} left and the closer carry for Team ${leader}.`,
  ],
  "carry at the end": [
    ({ leader }) =>
      `Last round. As it stands, Team ${leader} wins on the closer carry.`,
    ({ chaser, steps }) =>
      `Team ${chaser} has this round to capture or carry closer than ${steps}.`,
    ({ leader, steps }) =>
      `Last round, and Team ${leader} has the closer carry, ${steps} out.`,
    ({ score, leader }) =>
      `It is ${score} in the last round. The closer carry is Team ${leader}'s.`,
  ],
  bus: [
    ({ aboard, left }) => `${aboard} of 4 aboard, ${left} left.`,
    ({ missing, left }) => `${missing} still to board, with ${left} left.`,
    ({ aboard, left }) => `The bus has ${aboard} of 4, and ${left} to go.`,
    ({ missing, left }) => `${left} left, and ${missing} not on the bus.`,
  ],
  "bus leaving": [
    ({ aboard }) => `Last round, with ${aboard} of 4 aboard.`,
    ({ missing }) => `The bus is about to go, and ${missing} not on it.`,
    ({ aboard }) => `The doors close this round. ${aboard} of 4 aboard.`,
    ({ missing }) => `Last call! ${missing} still to board.`,
  ],
};

function standing(s) {
  if (isRumble(s.mode)) return rumbleStanding(s);
  const { A, B } = s.score;
  const bus = s.mode === "escort";
  const left = (bus ? s.departure : s.roundCap) - s.round;
  const gap = Math.abs(A - B);
  const carry = gap ? null : carryLead(s);
  const leader = carry ?? (A > B ? "A" : "B");
  return {
    kind: bus
      ? left
        ? "bus"
        : "bus leaving"
      : (gap ? "behind" : carry ? "carry" : "level") +
        (left ? "" : " at the end"),
    left: count(left, "round"),
    rounds: left,
    behind: gap,
    gap: count(gap, "point"),
    leader,
    chaser: leader === "A" ? "B" : "A",
    ...(carry && { steps: stepsAway(s.bestCarry[carry]) }),
    score: Math.max(A, B) + " to " + Math.min(A, B),
    aboard: s.aboard,
    missing: count(4 - s.aboard, "worker"),
  };
}

// Hal may set up two chances in a match: the ones closest to the end while it
// is close. He starts up to `ahead` ms of play early, as long as the score
// stands from there to the play. With less than `least` nobody could read it.
const setups = 2,
  ahead = 6000,
  least = 2000,
  close = 2,
  late = 0.35,
  apart = 2;

function chances(frames, plays) {
  if (isSquad(frames[0].mode)) return [];
  const found = [];
  for (let seq = frames.length - 1; seq > 1; seq--) {
    const before = frames[seq - 1],
      after = frames[seq];
    if (plays[seq].size < 2) continue;
    const chance = isCoop(after.mode)
      ? after.aboard > before.aboard
      : scored(before, after) ||
        before.seats.some(
          (a) => a.flag && after.lastEvent.disabled?.includes(a.id),
        );
    const { rounds, behind } = standing(before);
    if (!chance || behind > close || rounds > late * before.roundCap) continue;
    if (found.some((f) => f.round - before.round < apart)) continue;
    let at = seq,
      time = 0;
    const holds = (i) =>
      i > 0 &&
      plays[i].size < 2 &&
      frames[i].aboard === before.aboard &&
      !scored(frames[i], before);
    while (time < ahead && holds(at - 1)) time += plays[--at].length;
    if (time < least) continue;
    found.push({ seq: at, round: before.round });
    if (found.length === setups) break;
  }
  return found;
}

// Recordings from before Hal named everybody have a line on a blow that took out
// several robots and mention one. The replay tells those again.
const halfTold = (frames, { seq, host, source, text }) => {
  const { disabled = [] } = frames[seq]?.lastEvent ?? {};
  return (
    host === "anchor" &&
    source === "Local" &&
    disabled.length > 1 &&
    / is down\./.test(text) &&
    !disabled.every((id) =>
      text.includes(frames[seq].seats.find((a) => a.id === id)?.name),
    )
  );
};

export function playCalls(frames, booth) {
  const rumble = isRumble(frames[0].mode);
  const stakes = rumble ? rumbleStakes : stakeVersions;
  const own = rumble ? rumbleVersions : {};
  // What Pip replied is no call.
  const called = new Set(
    booth.filter((c) => c.host !== "color").map((c) => c.seq),
  );
  // Hal never says the same sentence twice in a match.
  const said = new Set(booth.map((c) => c.text));
  const plays = frames.map((s, i) => {
    if (!i) return { size: 0, length: 0 };
    const step = matchStep(frames[i - 1], s);
    return { ...landing(frames[i - 1], s, step), length: step.length };
  });
  const say = (seq, versions, x) => {
    const { round } = frames[seq];
    for (let i = 0; i < versions.length; i++) {
      const text = versions[(round + seq + i) % versions.length](x);
      if (!text || said.has(text)) continue;
      said.add(text);
      return [
        {
          channel: "Booth",
          seat: "Booth",
          host: "anchor",
          source: "Local",
          brief: true,
          seq,
          round,
          text,
        },
      ];
    }
    return [];
  };
  const levels = new Set(
    frames.flatMap((s, seq) =>
      seq && !called.has(seq) && drawsLevel(frames[seq - 1], s) ? [seq] : [],
    ),
  );
  const setup = chances(frames, plays).flatMap(({ seq }) => {
    if (called.has(seq)) return [];
    // The call on a level score just before it has said it already.
    for (let i = seq - 1, time = 0; i > 0 && time < ahead; i--) {
      if (levels.has(i)) return [];
      time += plays[i].length;
    }
    const x = standing(frames[seq]);
    return say(seq, stakes[x.kind], x);
  });
  // How it stands with the rounds left says more than that it is level.
  for (const { seq } of setup) levels.delete(seq);
  const calls = plays.flatMap(({ play, size }, seq) => {
    if (called.has(seq)) return [];
    if (!levels.has(seq) && (size < 2 || !(own[play] ?? callVersions[play])))
      return [];
    const x = facts(frames[seq - 1], frames[seq]);
    return say(seq, versionsFor(play, x, own), x);
  });
  return [...calls, ...setup].sort((a, b) => a.seq - b.seq);
}

// What the hosts say in a whole replay: the recorded track and Hal's own calls.
// Those come first, because Pip's recorded reply may still be there.
export function hostLines(frames, booth) {
  const track = booth.filter((c) => !halfTold(frames, c));
  return [...playCalls(frames, track), ...track];
}
