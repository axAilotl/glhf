// The running order of one day's Parcel Center. It opens on the play of the best
// story, says hello, tells up to two more, counts down the plays that mattered
// most, names a courier of the day and signs off. A part with nothing behind it is left out, so a
// quiet day makes a short show. Pure: the same rows give the same show.
import { courierLines, storyLines, storyNames } from "./story-lines.js";
import { courierOfTheDay, pickStories, storylines } from "./storylines.js";
import { ownReasons, topPlays, weighPlay } from "./top-plays.js";

const dayMs = 86400000;
const isoDay = (time) => new Date(time).toISOString().slice(0, 10);
const hal = (text, source = "Local") => ({ host: "anchor", text, source });
const pip = (text, source = "Local") => ({ host: "color", text, source });

const storyLabels = {
  comeback: "Comeback",
  buzzer: "Last round",
  upset: "Upset",
  tiebreak: "Tiebreak",
  shutout: "Shutout",
  "full-bus": "Full bus",
  streak: "Winning run",
  "run-ends": "Run ended",
  "first-win": "First win",
  rematch: "Rematch",
  revenge: "Payback",
  build: "Hot build",
  result: "Result",
};

const spokenDay = (day) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
  }).format(new Date(day));

const pipOpen = [
  "I am Pip Sparks, and I have already read the ending.",
  "Pip Sparks here. I charged all night for this.",
  "I am Pip Sparks. Nobody touch the good stapler.",
  "Pip Sparks, reporting from the tall chair.",
];
const pipCount = [
  "I have been arguing with the replay truck about this all day.",
  "I ranked them by feel. Then Hal made me use the record.",
  "Small list. Big feelings.",
];
const pipQuiet = [
  "So the robots are rested. Good for them. Terrible for me.",
  "I polished the desk twice.",
  "I interviewed a forklift. It had no comment.",
];

// The desk, once the first play has been seen.
function openBeat(day, turn, second) {
  return {
    id: "open",
    kind: "open",
    lines: [
      hal(
        `This is Parcel Center for ${spokenDay(day)}. I am Hal Hertz.` +
          (second ? ` Still to come: ${second.tease}.` : ""),
      ),
      pip(pipOpen[turn % pipOpen.length]),
    ],
  };
}

// A script written for this story when its match ended. If the numbers have
// moved since then, the local lines are the correct ones.
function withScript(lines, story, script) {
  const fits = script && JSON.stringify(script.n) === JSON.stringify(story.n);
  const line = (part, host) => {
    const written = fits && script.lines[part];
    return written
      ? { ...written, host }
      : { host, text: lines[part], source: "Local" };
  };
  return {
    setup: line("setup", "anchor"),
    reply: line("reply", "color"),
    call: line("call", "anchor"),
    close: line("close", "color"),
  };
}

function storyBeat(story, facts, turn, cuts, segments, script) {
  const names = storyNames(story, facts);
  const { tease, ...lines } = storyLines(story, names, turn);
  return {
    id: "story:" + story.key,
    kind: "story",
    label: storyLabels[story.kind],
    headline: tease,
    tease,
    story,
    names,
    matchId: story.match,
    // The deciding point if the match has one, or its best play.
    cut: cuts.has(story.match)
      ? "decider"
      : segments.has(story.match)
        ? "play"
        : null,
    lines: withScript(lines, story, script),
  };
}

const overlaps = (a, b) => a.start <= b.end && b.start <= a.end;

function countdown(facts, told, cuts, segments) {
  // Newest match first, as in the Community top five, so equal plays rank the
  // same way however the rows arrive.
  const pool = [...segments.values()]
    .filter((s) => facts.has(s.matchId))
    .sort(
      (a, b) =>
        facts.get(b.matchId).at - facts.get(a.matchId).at ||
        (a.matchId < b.matchId ? 1 : -1),
    )
    .map((s) => {
      const clip = weighPlay(
        {
          ...s.clip,
          category: s.category,
          score: s.score,
          round: s.round,
          team: s.star?.team,
          kos: s.knockouts,
        },
        facts.get(s.matchId),
      );
      return {
        url: s.matchId,
        clip: { ...clip, reasons: ownReasons(clip.reasons) },
      };
    })
    // The desk says why each play is on the list, or leaves the play out.
    .filter((c) => c.clip.reasons.length);
  const fresh = pool.filter((c) => !told.has(c.url));
  // On a small day a told match may add its other play, never the same one.
  const other = pool.filter(
    (c) =>
      told.has(c.url) &&
      cuts.has(c.url) &&
      !overlaps(c.clip, cuts.get(c.url).clip),
  );
  const from = fresh.length >= 3 ? fresh : [...fresh, ...other];
  const size =
    from.length >= 5 ? 5 : from.length >= 3 ? 3 : Math.min(1, from.length);
  return topPlays(from, size);
}

// Number 1 comes last, unless it has already opened the show.
function playBeats(picks, segments, facts, turn, opens) {
  if (!picks.length) return [];
  const ranked = picks.length > 1;
  const beats = picks.map(({ url, clip }, i) => {
    const segment = segments.get(url);
    const who = segment.star?.name;
    const where =
      segment.modeLabel === segment.layout
        ? segment.layout
        : `${segment.modeLabel} at ${segment.layout}`;
    const rank = i + 1;
    const [label, says] = ranked
      ? ["Number " + rank, `Number ${rank}. `]
      : opens
        ? ["Play of the day", "The play of the day. "]
        : ["One more", "One more from today. "];
    return {
      id: "play:" + url,
      kind: "play",
      label,
      rank: ranked ? rank : null,
      headline: segment.headline,
      reason: clip.reason,
      matchId: url,
      cut: "play",
      lines: {
        setup: hal(says + (who ? `${who}, ${where}.` : `${where}.`)),
        call: hal(clip.reason),
        ...(rank === 1 && { close: segment.lines.reaction }),
      },
    };
  });
  if (!ranked) return beats;
  const count = {
    id: "countdown",
    kind: "countdown",
    label: "Top " + picks.length,
    headline: `The ${picks.length} plays that did the most`,
    lines: [
      hal(
        `${picks.length} plays from ${facts.size} matches, ranked by what each one changed.` +
          (opens ? " You have seen number 1." : ""),
      ),
      pip(pipCount[turn % pipCount.length]),
    ],
  };
  const [best, ...rest] = beats;
  return opens
    ? [best, count, ...rest.reverse()]
    : [count, ...rest.reverse(), best];
}

export function composeShow({
  day,
  facts,
  history,
  whole = false,
  segments = [],
  cuts = [],
  scripts = {},
}) {
  const turn = Math.floor(Date.parse(day) / dayMs);
  const signOff = {
    id: "sign-off",
    kind: "sign-off",
    lines: [hal("Good luck."), pip("Have fun!")],
  };
  if (!facts.length)
    return {
      beats: [
        {
          id: "open",
          kind: "open",
          lines: [
            hal(
              `This is Parcel Center. No public match finished on ${spokenDay(day)}.`,
            ),
            pip(pipQuiet[turn % pipQuiet.length]),
          ],
        },
        signOff,
      ],
      facts: {},
    };
  const byId = new Map(facts.map((f) => [f.id, f]));
  const segmentOf = new Map(segments.map((s) => [s.matchId, s]));
  const deciders = new Map(cuts.map((s) => [s.matchId, s]));
  const picked = pickStories(storylines(facts, history, whole), facts, {
    lastLead: leadBefore(history),
  });
  const stories = picked.map((s) =>
    storyBeat(s, byId.get(s.match), turn, deciders, segmentOf, scripts[s.key]),
  );
  const told = new Set(picked.map((s) => s.match));
  const picks = countdown(byId, told, deciders, segmentOf);
  const best = courierOfTheDay(facts);
  const courier = best && {
    id: "courier",
    kind: "courier",
    label: "Courier of the day",
    headline: best.who,
    story: best,
    matchId: best.match,
    lines: ((l) => [hal(l.setup), pip(l.reply)])(courierLines(best, turn)),
  };
  // The show opens on a play: the best story's, or number 1 if that story has
  // none. It is shown once, and the desk talks about it afterwards.
  const [lead, ...others] = stories;
  const plays = playBeats(picks, segmentOf, byId, turn, !lead.cut);
  const first = lead.cut ? lead : plays.shift();
  const beats = [
    ...(first ? [first] : []),
    openBeat(day, turn, others[0]),
    ...(first === lead ? others : stories),
    ...plays,
    ...(courier ? [courier] : []),
    signOff,
  ];
  const used = new Set(beats.map((b) => b.matchId).filter(Boolean));
  return {
    beats,
    facts: Object.fromEntries(
      facts.filter((f) => used.has(f.id)).map((f) => [f.id, f]),
    ),
  };
}

// Say everything a show could say about one match on its own. This throws if a
// part of the match is damaged, before it can stop a show with others in it.
export function rehearse(day, { facts, cut, segment }) {
  const segments = segment ? [segment] : [];
  const cuts = cut ? [cut] : [];
  composeShow({ day, facts: [facts], history: [], segments, cuts });
  const [byId, segmentOf] = [facts, segment].map(
    (x) => new Map([[facts.id, x]]),
  );
  if (segment)
    playBeats([{ url: facts.id, clip: segment.clip }], segmentOf, byId, 0);
}

// What yesterday's best story was, so two shows in a row don't lead with the
// same kind of news. "Yesterday" is the last day that had a match.
function leadBefore(history) {
  if (!history?.length) return undefined;
  const last = isoDay(Math.max(...history.map((f) => f.at)));
  const [day, past] = [[], []];
  for (const f of history) (isoDay(f.at) === last ? day : past).push(f);
  return storylines(day, past)[0]?.kind;
}
