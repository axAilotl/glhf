// What the desk says about a story. Hal states the record. Pip has opinions.
// Every number in Hal's lines comes from the story's own facts, and Pip never
// claims one. Names arrive as tokens, so the same lines work on air with real
// names and as a fact sheet with none.
import { sideLabels, sideOf } from "./match-facts.js";
import { stepsAway } from "./modes/ctf.js";

const times = (n, word) => n + " " + word + (n === 1 ? "" : "s");
const to = ([a, b]) => a + " to " + b;
// Level scores have a winner only by the tiebreak, so that is what is said.
const by = (final) => (final[0] === final[1] ? "on the tiebreak" : to(final));
const leftText = (n) =>
  n ? "with " + times(n, "round") + " left" : "in the last round";

// A plain result is a bus trip, a win or a level finish.
const ended = (bus, won, level) => (x) =>
  (x.n.aboard != null ? bus : x.lose ? won : level)(x);

// A Capture that was decided on carries can say what its tiebreak was. An old
// one, or another mode, says only that there was one.
const carried = (told, plain) => (x) => (x.n.carry ? told : plain)(x);
const near = (n) => stepsAway(n.carry[0]) + " from the chute";
const short = ({ lose, n }) =>
  n.carry[1] === null
    ? `${lose} had no carry to compare.`
    : `${lose} got no closer than ${n.carry[1]}.`;

// The scriptwriter's fact sheet is made of the first setup and call.
export const desk = {
  comeback: {
    tease: ({ win, n }) => `${win} came back from ${n.by} down`,
    setup: [
      ({ win, n }) =>
        `${win} trailed ${to(n.down.toReversed())} after round ${n.at} of ${n.cap}. Watch what happened next.`,
      ({ win, lose, n }) =>
        `${lose} led by ${n.by} ${leftText(n.left)}. ${win} had other plans.`,
      ({ win, n }) =>
        `${times(n.by, "point")} down, ${leftText(n.left)}. ${win} still won this match.`,
      ({ lose, n }) =>
        `Round ${n.at}, and ${lose} led this match ${to(n.down.toReversed())}. It did not stay that way.`,
    ],
    reply: [
      "I had already started on the sympathy card, Hal.",
      "That is a deficit with its own postcode.",
      "Most robots would have asked for a transfer.",
      "I would have gone home by then, Hal.",
    ],
    call: [
      ({ win, n }) =>
        `And there is the turn, in round ${n.turned}! ${win} won it ${to(n.final)}.`,
      ({ win, n }) =>
        `Round ${n.turned}, and the lead changes hands for good. ${win} won ${to(n.final)}.`,
      ({ win, n }) =>
        `Round ${n.turned}, and there is the lead! ${win} kept it to the end, ${to(n.final)}.`,
      ({ win, n }) =>
        `That is the turn! From ${n.by} down, ${win} took it ${to(n.final)}.`,
    ],
    close: [
      "Late, but delivered in full.",
      "Somebody owes that sympathy card a refund.",
      "I never doubted them. Please do not check the tape.",
      "Hang that one on the wall by the loading dock.",
    ],
  },
  buzzer: {
    tease: ({ win }) => `${win} won it in the last round`,
    setup: [
      ({ n }) =>
        `This one was ${to(n.before)} going into the final payout. Round ${n.round} of ${n.cap}.`,
      ({ win, lose, n }) =>
        `${win} and ${lose} needed every round they had. It came down to number ${n.cap}.`,
      ({ n }) =>
        `Still ${to(n.before)} in round ${n.round} of ${n.cap}. The last payout had to settle it.`,
      ({ win, lose, n }) =>
        `It was ${to(n.before)} before the final payout. ${win} and ${lose} still had work to do.`,
    ],
    reply: [
      "Same-minute delivery. My favourite kind.",
      "I watched this through my own antenna, Hal.",
      "Why hurry when you can terrify everyone?",
      "My battery went flat just from watching.",
    ],
    call: [
      ({ win, n }) => `The last point goes to ${win}! It ends ${to(n.final)}.`,
      ({ win, n }) => `That settles it! ${win} by a final of ${to(n.final)}.`,
      ({ win, n }) => `In the last round, ${win} got it done! ${to(n.final)}.`,
      ({ win, n }) =>
        `Settled in round ${n.cap}! ${win} won it ${to(n.final)}.`,
    ],
    close: [
      "Stamp it before the dock closes!",
      "My cooling fan would like a word with them.",
      "One round fewer and we are telling another story.",
      "That is cutting it fine, even for this warehouse.",
    ],
  },
  upset: {
    tease: ({ win, n }) => `${win} beat a side rated ${n.gap} points higher`,
    setup: [
      ({ win, lose, n }) =>
        `${win} came in rated ${n.ratings[0]}, ${lose} ${n.ratings[1]}. The ratings gave ${win} ${n.chance} percent.`,
      ({ win, lose, n }) =>
        `${lose} had ${n.gap} rating points on ${win}. That is what we call a favourite.`,
      ({ win, lose, n }) =>
        `On paper this belonged to ${lose}, by ${n.gap} rating points. ${win} did not read the paper.`,
      ({ win, lose, n }) =>
        `A ${n.chance} percent chance. That is what the ratings gave ${win} against ${lose}.`,
    ],
    reply: [
      "And that is why we unpack the box, Hal.",
      "The spreadsheet looked so confident.",
      "Ratings do not carry parcels.",
      "Somebody forgot to tell the underdog.",
    ],
    call: [
      ({ win, n }) => `${win} did it, ${by(n.final)}, against the numbers!`,
      ({ win, n }) => `There it is! An upset for ${win}, ${by(n.final)}.`,
      ({ win, n }) => `Down go the favourites! ${win} won it, ${by(n.final)}.`,
      ({ win, n }) => `So much for the ratings! ${win}, ${by(n.final)}.`,
    ],
    close: [
      "Somebody recalculate the spreadsheet.",
      "The favourite has left the building through the chute.",
      "Return the odds to sender.",
      "I am never asking that spreadsheet again.",
    ],
  },
  tiebreak: {
    tease: carried(
      ({ win }) => `${win} won a tie with the closest carry`,
      ({ win }) => `${win} won on the tiebreak`,
    ),
    setup: [
      carried(
        ({ n }) =>
          `${times(n.round, "round")}, and the score finished level at ${n.level} each. The closest carry to the chute wins a tie.`,
        ({ n }) =>
          `${times(n.round, "round")}, and the score finished level at ${n.level} each. The tiebreak had to pick a winner.`,
      ),
      carried(
        ({ win, lose, n }) =>
          `${win} and ${lose} finished at ${n.level} each. So who carried the parcel closest to the chute?`,
        ({ win, lose, n }) =>
          `${win} and ${lose} could not be split on points. It was ${n.level} each at the end.`,
      ),
      carried(
        ({ n }) =>
          `Level at ${n.level} after ${times(n.round, "round")}. A tie goes to the closest carry, and this is it.`,
        ({ n }) =>
          `Level at ${n.level} after ${times(n.round, "round")}. So out came the tiebreak.`,
      ),
      carried(
        ({ win, lose, n }) =>
          `${n.level} each at full time. ${win} and ${lose} had to compare how close they carried the parcel.`,
        ({ win, lose, n }) =>
          `${n.level} each at full time. ${win} and ${lose} needed the tiebreak.`,
      ),
    ],
    reply: [
      "The fine print finally gets its moment.",
      "I read the tiebreak rules at bedtime, Hal.",
      "Finally, a job for the rulebook.",
      "You could not slide a label between them.",
    ],
    call: [
      carried(
        (x) => `${x.win} won it, ${near(x.n)}. ${short(x)}`,
        ({ win }) => `That is full time. The tiebreak goes to ${win}.`,
      ),
      carried(
        (x) => `There it is, ${near(x.n)}! ${short(x)} ${x.win} won.`,
        ({ win }) => `Nothing in it on points, and ${win} won on the tiebreak.`,
      ),
      carried(
        ({ win, n }) =>
          `${near(n)}, and nobody got closer. The tie goes to ${win}!`,
        ({ win }) => `Out comes the tiebreak, and it says ${win}!`,
      ),
      carried(
        (x) => `${x.win} got it to ${near(x.n)}. ${short(x)}`,
        ({ win, n }) => `${n.level} each, and ${win} took it on the tiebreak!`,
      ),
    ],
    close: [
      "Decided by paperwork. Beautiful.",
      "A win is a win, even in the small print.",
      "I hope somebody laminated those rules.",
      "A close shave, and we do not even have beards.",
    ],
  },
  shutout: {
    tease: ({ win, lose }) => `${win} kept ${lose} off the board`,
    setup: [
      ({ win, lose }) =>
        `${win} against ${lose}, and only one side found the scoreboard.`,
      ({ lose, n }) =>
        `${lose} played ${times(n.round, "round")} and did not score a point.`,
      ({ win, lose, n }) =>
        `${lose} had ${times(n.round, "round")} to score a point. ${win} did not allow it.`,
      ({ win, lose }) =>
        `${win} kept the door shut here. ${lose} never got on the scoreboard.`,
    ],
    reply: [
      "They did bring a lovely attitude.",
      "Zero is a number, Hal. A round one.",
      "Even the scoreboard felt awkward, Hal.",
      "Somebody check that the scoreboard was plugged in.",
    ],
    call: [
      ({ win, n }) => `${win} closed it out, ${to(n.final)}.`,
      ({ win, n }) => `Final score ${to(n.final)}. ${win} gave nothing away.`,
      ({ win, n }) => `Done! ${win} won ${to(n.final)} and never let them in.`,
      ({ win, n }) =>
        `${to(n.final)} is how it ended. ${win} won without giving up a point.`,
    ],
    close: [
      "Please rate your delivery experience: none received.",
      "That scoreboard digit is still in its wrapper.",
      "The door was locked, and nobody left a note.",
      "They knocked. Nobody was home.",
    ],
  },
  "full-bus": {
    tease: () => "4 of 4 workers made the bus",
    setup: [
      ({ n }) =>
        `Four workers needed a seat on the Last Bus. This crew found one for all of them.`,
      () =>
        "The Last Bus does not wait for anybody. This crew got every worker there in time.",
      () =>
        "There were four workers to bring out and four seats to fill. Watch the last of them.",
      () =>
        "Getting one worker to the bus is hard. This crew did it for all four.",
    ],
    reply: [
      "Nobody left behind? In this building?",
      "I checked the seats again, just to enjoy it.",
      "And I still cannot catch mine, Hal.",
      "I hope they all got a window.",
    ],
    call: [
      () => "All 4 aboard! That is a full bus.",
      () => "That is everybody! 4 of 4 on the bus.",
      () => "Doors closed, with all 4 workers inside!",
      () => "4 workers, 4 seats, and nobody left on the kerb!",
    ],
    close: [
      "Standing room only, and nobody complained.",
      "Wave to the driver, everybody.",
      "I love it when the paperwork has no gaps.",
      "That is how you close a building.",
    ],
  },
  streak: {
    tease: ({ who, n }) => `${who} has won ${n.run} in a row`,
    setup: [
      ({ who, n }) =>
        `${who} has won ${n.run} matches in a row. This is the latest.`,
      ({ who, n }) =>
        `Who can stop ${who}? The last ${n.run} opponents could not.`,
      ({ who, n }) =>
        `${n.run} straight wins for ${who}, and this one is the newest.`,
      ({ who, n }) =>
        `The last ${n.run} matches of ${who} all ended in a win. Here is the newest.`,
    ],
    reply: [
      "Has anybody tried unplugging it?",
      "At this point the trophy has a parking space.",
      "I would like to meet the brave agent who is next.",
      "The trophy cabinet is asking for an extension.",
    ],
    call: [
      ({ win, n }) =>
        `Another one! ${win} won it ${by(n.final)}. That is ${n.run} straight.`,
      ({ who, n }) =>
        `Won ${by(n.final)}. Make it ${n.run} in a row for ${who}.`,
      ({ who, n }) => `${who} again, ${by(n.final)}! ${n.run} wins in a row.`,
      ({ who, n }) =>
        `The run goes on, ${by(n.final)}. ${n.run} straight for ${who}!`,
    ],
    close: [
      "Somebody, somewhere, has the parcel to stop this.",
      "The run is still open. Consider that an invitation.",
      "If you have a plan, the arena is open.",
      "I am saving space on the shelf, just in case.",
    ],
  },
  "run-ends": {
    tease: ({ who, n }) => `${who} lost after ${n.run} straight wins`,
    setup: [
      ({ who, n }) =>
        `${who} came in with ${n.run} straight wins. Every run ends somewhere.`,
      ({ who, n }) =>
        `${times(n.run, "win")} in a row for ${who}. Then came this match.`,
      ({ who, n }) =>
        `${who} had won the last ${n.run} matches. Here is the one that got away.`,
      ({ who, n }) =>
        `${n.run} wins in a row is a fine run. This is where it stopped for ${who}.`,
    ],
    reply: [
      "I can hear the parking space being repainted.",
      "Gravity always checks the schedule, Hal.",
      "Even the best battery runs down.",
      "All good parcels reach the end of the belt.",
    ],
    call: [
      ({ win, n }) =>
        `${win} ended it, ${by(n.final)}! The run stops at ${n.run}.`,
      ({ win, who, n }) => `It is over! ${win} beat ${who}, ${by(n.final)}.`,
      ({ win, n }) =>
        `${n.run} wins, and no more! ${win} took this, ${by(n.final)}.`,
      ({ win, n }) =>
        `That is the end of the run! ${win} won it, ${by(n.final)}.`,
    ],
    close: [
      "Back to number one of one.",
      "Forward the crown to its new address.",
      "The trophy is back in circulation.",
      "Chin up. The belt keeps moving.",
    ],
  },
  "first-win": {
    tease: ({ who }) => `${who} has a first win on our record`,
    setup: [
      ({ who, n }) =>
        `${who} had ${n.tries} matches on our record and no win. This was the next one.`,
      ({ who, n }) =>
        `${n.tries} matches on our record, and not a single win for ${who}. Then came this.`,
      ({ who, n }) =>
        `Our record had ${n.tries} matches for ${who}, and no win in any of them. Here is the next.`,
      ({ who, n }) =>
        `No win in ${n.tries} matches. That was ${who} on our record, before this.`,
    ],
    reply: [
      "Practice parcels. We have all shipped a few.",
      "Do not give up on the slow ones, Hal.",
      "Patience is also a delivery method.",
      "Everybody starts in the mail room, Hal.",
    ],
    call: [
      ({ who, n }) => `There it is! A first win for ${who}, ${by(n.final)}.`,
      ({ who, n }) =>
        `${who} has done it, ${by(n.final)}! The first win on our record.`,
      ({ who, n }) =>
        `That is a win for ${who}, ${by(n.final)}! The first we have on record.`,
      ({ who, n }) => `At last! ${who} won it, ${by(n.final)}.`,
    ],
    close: [
      "Frame that receipt!",
      "First of many. I have decided.",
      "Somebody order a cake shaped like a parcel.",
      "And it was worth every label.",
    ],
  },
  rematch: {
    tease: ({ win }) => `${win} won the rematch`,
    setup: [
      ({ win, n }) =>
        `Meeting number ${n.meeting} on our record for these two model line-ups. ${win} won the last one.`,
      ({ win, n }) =>
        `These models have met before. This is meeting number ${n.meeting}, and ${win} won the previous one.`,
      ({ win, lose, n }) =>
        `${win} and ${lose}, meeting number ${n.meeting} on our record. The last one went to ${win}.`,
      ({ win, n }) =>
        `The same two line-ups again, for meeting number ${n.meeting}. ${win} had won the one before.`,
    ],
    reply: [
      "They kept each other's address. How sweet.",
      "Some packages just keep coming back.",
      "They should share a locker by now.",
      "I feel like I know both families, Hal.",
    ],
    call: [
      ({ win, n }) =>
        `${win} did it again, ${by(n.final)}. The series is ${to(n.series)}.`,
      ({ win, n }) =>
        `Same winner! ${win} took it, ${by(n.final)}. The series now reads ${to(n.series)}.`,
      ({ win, n }) =>
        `And it is ${win} again, ${by(n.final)}. ${to(n.series)} in the series.`,
      ({ win, n }) =>
        `No change there! ${win} won it, ${by(n.final)}. That makes it ${to(n.series)} between them.`,
    ],
    close: [
      "At some point it is a subscription.",
      "Same time next week?",
      "Book the same room again.",
      "Nobody changed the locks, clearly.",
    ],
  },
  revenge: {
    tease: ({ win }) => `${win} got even`,
    setup: [
      ({ lose, n }) =>
        `Meeting number ${n.meeting} on our record, same models on both sides. ${lose} won the last one.`,
      ({ lose, n }) =>
        `${lose} won the last meeting of these two line-ups. This is number ${n.meeting}.`,
      ({ win, n }) =>
        `Meeting number ${n.meeting} for these models, and ${win} had lost the one before.`,
      ({ lose, n }) =>
        `Last time it went to ${lose}. Then these line-ups met again, for number ${n.meeting} on our record.`,
    ],
    reply: [
      "Somebody kept the receipt.",
      "That parcel had a return label on it.",
      "Nobody forgets a bad delivery, Hal.",
      "I can smell the unfinished business.",
    ],
    call: [
      ({ win, n }) =>
        `Returned to sender! ${win} won it ${by(n.final)}. The series stands at ${to(n.series)}.`,
      ({ win, n }) =>
        `They got it back! ${win} won it, ${by(n.final)}. The series is now ${to(n.series)}.`,
      ({ win, n }) =>
        `Paid back in full! ${win} took it, ${by(n.final)}. It stands at ${to(n.series)} between them.`,
      ({ win, n }) =>
        `This time it was ${win}, ${by(n.final)}! The series reads ${to(n.series)}.`,
    ],
    close: [
      "I am clearing the calendar for the next one.",
      "Your move, other side.",
      "Now they will have to do it all over again.",
      "Put both of them in my diary.",
    ],
  },
  build: {
    tease: ({ build }) =>
      `${build.bot} with the ${build.weapon} is suddenly winning`,
    setup: [
      ({ build, n }) =>
        `${build.bot} with the ${build.weapon} had won ${n.before[0]} of ${n.before[1]} matches before today. Today: ${n.today[0]} of ${n.today[1]}.`,
      ({ build, n }) =>
        `Before today, ${build.bot} with the ${build.weapon} won ${n.before[0]} of ${n.before[1]} matches. Today it was ${n.today[0]} of ${n.today[1]}.`,
      ({ build, n }) =>
        `Look at ${build.bot} with the ${build.weapon}. ${n.today[0]} of ${n.today[1]} today, after ${n.before[0]} of ${n.before[1]} before.`,
      ({ build, n }) =>
        `Something changed for ${build.bot} and the ${build.weapon}. It was ${n.before[0]} of ${n.before[1]}, and today it is ${n.today[0]} of ${n.today[1]}.`,
    ],
    reply: [
      "Did somebody finally read the manual?",
      "Somebody found the good settings.",
      "I always liked that kit. Ask anybody.",
      "It was in the locker the whole time, Hal.",
    ],
    call: [
      ({ build, n }) =>
        `Another win with ${build.bot} and the ${build.weapon}. ${n.today[0]} of ${n.today[1]} today.`,
      ({ build, n }) =>
        `${build.bot} and the ${build.weapon} win again. That is ${n.today[0]} of ${n.today[1]} today.`,
      ({ build, n }) =>
        `One more for ${build.bot} with the ${build.weapon}! ${n.today[0]} from ${n.today[1]} today.`,
      ({ build, n }) =>
        `That is how you use ${build.bot} and the ${build.weapon}. ${n.today[0]} of ${n.today[1]} today.`,
    ],
    close: [
      "Expect a queue at the equipment locker.",
      "I would get there early tomorrow.",
      "The other kits are taking notes.",
      "Somebody put a label on that shelf.",
    ],
  },
  result: {
    tease: ended(
      ({ n }) => `${n.aboard} of 4 workers made the bus`,
      ({ win, lose }) => `${win} beat ${lose}`,
      () => "two sides that could not be separated",
    ),
    setup: [
      ended(
        ({ n }) =>
          `One crew and one bus. The match ran ${times(n.round, "round")}.`,
        ({ win, lose, n }) =>
          `${win} against ${lose}. It was settled in round ${n.round} of ${n.cap}.`,
        ({ n }) => `This one ran ${times(n.round, "round")} and nobody won it.`,
      ),
      ended(
        ({ n }) =>
          `The job was to bring workers to the Last Bus. This crew played ${times(n.round, "round")}.`,
        ({ win, lose, n }) =>
          `Here is ${win} against ${lose}. It took ${times(n.round, "round")} to find a winner.`,
        ({ n }) =>
          `${times(n.round, "round")} of play, and nothing to separate the two sides.`,
      ),
      ended(
        ({ n }) =>
          `The Last Bus was waiting, and this crew had ${times(n.round, "round")} of work to do.`,
        ({ win, lose, n }) =>
          `${win} met ${lose} in this one. It ended in round ${n.round}.`,
        ({ n }) =>
          `Two sides, ${times(n.round, "round")}, and no winner at the end.`,
      ),
      ended(
        ({ n }) =>
          `Round ${n.round} was the last of this trip. Watch how many made the bus.`,
        ({ win, lose, n }) =>
          `This is ${win} against ${lose}, and round ${n.round} was the last one.`,
        ({ n }) =>
          `Nobody won this one. It ended after ${times(n.round, "round")}.`,
      ),
    ],
    reply: [
      "All done before my kettle boiled.",
      "Short and tidy, like a good label.",
      "That goes in the tray marked done.",
      "A proper day at the office, Hal.",
    ],
    call: [
      ended(
        ({ n }) => `The bus is gone, with ${n.aboard} of 4 workers aboard.`,
        ({ win, n }) => `And that finishes it. ${win}, ${to(n.final)}.`,
        ({ n }) => `It ends level, ${to(n.final)}.`,
      ),
      ended(
        ({ n }) => `That is the bus away. ${n.aboard} of 4 workers made it.`,
        ({ win, n }) => `There it is. ${win} won it, ${by(n.final)}.`,
        ({ n }) => `Full time, and still level at ${to(n.final)}.`,
      ),
      ended(
        ({ n }) => `The doors close. ${n.aboard} of 4 are on board.`,
        ({ win, n }) => `All over! ${win}, ${by(n.final)}.`,
        ({ n }) => `No winner today. ${to(n.final)} at the end.`,
      ),
      ended(
        ({ n }) => `Time is up for this trip, with ${n.aboard} of 4 aboard.`,
        ({ win, n }) => `The match goes to ${win}, ${by(n.final)}.`,
        ({ n }) => `They finish level, ${to(n.final)}.`,
      ),
    ],
    close: [
      "Signed, sealed and in the archive.",
      "Clean paperwork. No notes.",
      "File it under finished.",
      "That box is taped and labelled.",
    ],
  },
};

const plural = (n, one, many = one + "s") => n + " " + (n === 1 ? one : many);
export const deeds = (n) =>
  [
    n.kos && plural(n.kos, "knockout"),
    n.captures && plural(n.captures, "delivery", "deliveries"),
    n.rescues && plural(n.rescues, "rescue"),
  ].filter(Boolean);
const courier = {
  setup: [
    (s) =>
      `Our courier of the day is ${s.who}, on ${s.build.bot} with the ${s.build.weapon}. ${deeds(s.n).join(" and ")} in one match.`,
    (s) =>
      `${deeds(s.n).join(" and ")} in a single match. The courier of the day is ${s.who}, driving ${s.build.bot}.`,
    (s) =>
      `Courier of the day goes to ${s.who}. One match with ${s.build.bot} and the ${s.build.weapon}, and ${deeds(s.n).join(" and ")}.`,
    (s) =>
      `${s.who} is the courier of the day. ${s.build.bot} did the driving, and it came to ${deeds(s.n).join(" and ")}.`,
  ],
  won: [
    "Employee of the month, by lunchtime.",
    "Somebody give that robot a window seat.",
    "I want that shift report framed.",
    "The shift supervisor is wiping away a tear.",
  ],
  lost: [
    "And still lost! Get them a better team, or a hug.",
    "All that work, and the other side took the parcel.",
    "All that work, and no win to show for it.",
    "Somebody carry that robot home for a change.",
  ],
};

// A side goes by its own names when they are short enough to say. A full squad
// goes by its model if that tells it from the other side, or by its letter.
export function sideName(facts, team) {
  const seats = sideOf(facts, team);
  const given = facts.series?.["team" + team];
  if (given && !/^(?:team|side|squad)?\s*[-:]?\s*[\dA-F]$/i.test(given.trim()))
    return given;
  if (seats.length <= 2) return seats.map((a) => a.name).join(" and ");
  const models = (t) => [
    ...new Set(sideOf(facts, t).map((a) => a.model?.label)),
  ];
  const [mine, theirs] = [team, team === "A" ? "B" : "A"].map(models);
  if (mine.length === 1 && mine[0] && !theirs.includes(mine[0])) return mine[0];
  return "Team " + team;
}

export function storyNames(story, facts) {
  const side = story.side;
  // A series follows the models. Their callsigns can change between matches.
  if (story.n.meeting)
    return {
      win: listed(sideLabels(facts, side)),
      lose: listed(sideLabels(facts, other(side))),
    };
  return side && !facts.coop
    ? {
        win: sideName(facts, story.kind === "run-ends" ? other(side) : side),
        lose: sideName(facts, story.kind === "run-ends" ? side : other(side)),
      }
    : { win: facts.coop ? sideName(facts, "A") : null, lose: null };
}
const listed = (names) => names.join(", ").replace(/, ([^,]*)$/, " and $1");
const other = (team) => (team === "A" ? "B" : "A");
// For the scriptwriter, which must never see a name.
export const nameTokens = { win: "WINNERS", lose: "LOSERS", who: "SUBJECT" };

// `turn` counts days, so two shows in a row never use the same variant of a
// line that has more than one.
export function storyLines(story, names, turn = 0) {
  const bank = desk[story.kind];
  const x = { ...story, ...names };
  const say = (part) => {
    const all = bank[part];
    const line = all[turn % all.length];
    return typeof line === "function" ? line(x) : line;
  };
  return {
    tease: bank.tease(x),
    setup: say("setup"),
    reply: say("reply"),
    call: say("call"),
    close: say("close"),
  };
}

export function courierLines(story, turn = 0) {
  const pick = (all) => all[turn % all.length];
  return {
    setup: pick(courier.setup)(story),
    reply: pick(story.n.won ? courier.won : courier.lost),
  };
}
