import { boothLine } from "./match-booth.js";
import { offTheBus } from "./escort.js";
import { carryLead, stepsAway } from "./modes/ctf.js";
import { isRumble } from "./modes/scenarios.js";
import {
  pressing,
  pressingLeft,
  rumbleClosers,
  rumbleResult,
} from "./rumble-booth.js";
import { idleTurn } from "./side-facts.js";

export const maxBoothPairs = 12;
export const hostNames = { anchor: "Hal Hertz", color: "Pip Sparks" };
// How Hal and Pip open each mode.
const openers = {
  drill: [
    "The records are locked behind three rounds of HVAC checks. Both plates have to be down at each bell.",
    "If anyone asks, this is a perfectly normal fire drill.",
  ],
  flights: [
    "Three departures today. Two points per case at the right gate and a possible extra point at Customs.",
    "Keep your eyes on the board. They moved my gate while I was reading it.",
  ],
  overtime: [
    "Five waves of picketers. Hold a meeting at each bell and keep at least one courier on its feet.",
    "My contract says overtime is voluntary. Apparently I volunteered.",
  ],
  rumble: [
    "Everybody for themselves. Open spots pay whoever stands there alone, and the floor closes in on one last spot.",
    "Finally, an office where nobody has to pretend to be a team.",
  ],
  hill: [
    "Welcome to the Hill. Sole control earns a point each round.",
    "We're finally paying people to stand around, Hal.",
  ],
  dom: [
    "Three branches, two teams. Who controls the floor today?",
    "Whoever got here early and left a jacket on the chair.",
  ],
  ctf: [
    "Two parcels on the floor. First unanswered capture wins.",
    "It's theft with a very generous returns policy.",
  ],
  escort: [
    "Four workers to get on the bus and one parcel to dispatch. Fewer than two aboard and the couriers lose.",
    "I love a sport where the bus can win.",
  ],
};

// The match-up card shows the first line, so the rules are told in one place. A
// recording from before the closest carry counted has no record of it.
export const opener = ({ mode, bestCarry }) =>
  mode === "ctf" && bestCarry
    ? [
        "Two parcels on the floor. First unanswered capture wins, and the closest carry to a chute settles a tie.",
        openers.ctf[1],
      ]
    : openers[mode];

// Pip's last word on a match that somebody won, and on one nobody did. The seed
// picks it, so two matches in a row don't end on the same joke.
const winClosers = [
  "Get the sparkling coolant out of the fridge, Hal.",
  "Put the trophy on expenses, Hal.",
  "The losing side gets to fill in the damage report.",
  "Same time tomorrow? I've already lost my parking spot.",
  "Somebody unplug the scoreboard. That's my shift.",
  "Lock up behind you, Hal. The forklifts get lonely.",
  "I'll fetch the mop. You tell them about the deposit.",
];
const drawClosers = [
  "Good. I only brought one participation trophy.",
  "All that, and nobody gets the corner office.",
  "Nobody lost, Hal. The paperwork for that is enormous.",
];

// A map made by hand may have no seed.
const closer = (s, lines) => lines[(s.board.seed >>> 0) % lines.length];

function signOff(s) {
  if (isRumble(s.mode))
    return [
      rumbleResult(s),
      closer(s, s.winner === "draw" ? drawClosers : rumbleClosers),
    ];
  if (s.mode === "overtime")
    return [
      s.mission.cleared +
        " waves cleared. " +
        s.score.A +
        " points for holding meetings.",
      s.winner === "A"
        ? "Everyone left standing gets tomorrow off."
        : "Clock out, folks.",
    ];
  if (s.mode === "drill")
    return s.winner === "A"
      ? [
          "The glass records reached the dock.",
          "I'll mark the box fragile now.",
        ]
      : [
          "Time's up. The records are still inside.",
          "Looks like we're going to need another drill.",
        ];
  const left = s.mode === "escort" && offTheBus(s).length;
  if (s.mode === "escort")
    return s.winner === "A"
      ? [
          s.aboard === 4
            ? "Delivery complete. All four workers made the bus."
            : "Delivery complete. " +
              s.aboard +
              " of 4 workers made the bus." +
              (left ? " " + left + " left behind." : ""),
          "Do we tell them it's going back to work?",
        ]
      : [
          "That's it for the couriers. " + s.reason,
          "I've just been told the bus is our player of the match.",
        ];
  const score = s.score.A + " to " + s.score.B;
  if (s.winner === "draw")
    return ["It ends in a draw, " + score + ".", closer(s, drawClosers)];
  const carry = s.score.A === s.score.B && carryLead(s);
  if (carry)
    return [
      `Team ${carry} wins, ${score}, with the closer carry: ${stepsAway(s.bestCarry[carry])} from the chute.`,
      closer(s, winClosers),
    ];
  return [
    "Team " +
      s.winner +
      " wins. Final score, A " +
      s.score.A +
      ", B " +
      s.score.B +
      ".",
    closer(s, winClosers),
  ];
}

// Seat and map labels are local substitutions. Only fixed game vocabulary,
// codes, and numeric scores enter the booth script sent for inference.
export function highlight(s, before, track) {
  if (s.selfSeat || track.length >= 2 * maxBoothPairs) return;
  const e = s.lastEvent;
  if (!e && !before && !track.length) {
    const [anchor, color] = opener(s);
    return { seq: 0, round: 1, anchor, color };
  }
  if (!before || !e || idleTurn(s)) return;
  const { seq, round } = e;
  const seats = s.seats.map((a) => ({ ...a, name: a.id }));
  if (s.phase === "ended") {
    const [anchor, color] = signOff({ ...s, seats });
    return { seq, round, anchor, color };
  }
  const last = track.at(-1);
  // Spare a slot for the result and give player dialogue room to breathe.
  const rumble = isRumble(s.mode);
  const now = rumble && pressing(s);
  const spare = rumble && !now ? pressingLeft(before) : 0;
  if (
    track.length >= 2 * (maxBoothPairs - 1 - spare) ||
    (last &&
      !now &&
      (round === last.round || (seq - last.seq < 11 && round - last.round < 3)))
  )
    return;
  const board = {
    ...s.board,
    zones: s.board.zones.map((z, i) => ({ ...z, name: "Zone" + (i + 1) })),
  };
  const line = boothLine(
    { ...s, board, seats, comms: s.comms?.filter((c) => c.seq === seq) },
    { ...before, board },
  );
  if (!line) return;
  const told = new Set(track.map((c) => c.text));
  const color = line.replies.find((r) => !told.has(r)) ?? line.replies[0];
  // When the area closes is a rule. Hal reads it as written.
  return { seq, round, anchor: line.text, color, ...(now && { exact: true }) };
}

export function exchange(s, beat, spoken) {
  const labels = Object.fromEntries([
    ...s.seats.map((a) => [a.id, a.name]),
    ...s.board.zones.map((z, i) => ["Zone" + (i + 1), z.name]),
  ]);
  function localize(value) {
    const text = value.replace(
      /\b([A-L]\d|Zone\d)\b/g,
      (key) => labels[key] ?? key,
    );
    return text.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(text) ? text : value;
  }
  return ["anchor", "color"].map((host) => ({
    channel: "Booth",
    seat: "Booth",
    host,
    seq: beat.seq,
    round: beat.round,
    source: spoken?.[host]
      ? host === "anchor"
        ? "Inkling"
        : "DeepSeek"
      : "Local",
    text: localize(spoken?.[host] ?? beat[host]),
  }));
}

// Older captures have no stored broadcast. Their local calls depend only on
// the two adjacent frames, so every seek plays the same pair at the same step.
export function localBooth(frames) {
  const track = [];
  for (const [i, frame] of frames.entries()) {
    const beat = highlight(frame, frames[i - 1], track);
    if (beat) track.push(...exchange(frame, beat));
  }
  return track;
}

// A call can land several steps after the play. If the cut has no hosts,
// let the first exchange from the rest of this turn or the next one play
// over the final shot. Keep later moves, notes and player chat off the reel.
export function replayTrack(tape, frames, clip) {
  // Resolve the same track as the full replay before trimming a legacy
  // capture. A recorded empty track explicitly means silence.
  const calls = tape.booth ?? localBooth(frames);
  if (!clip) return { events: tape.events, public: tape.public, booth: calls };
  const { start, end } = clip;
  const inside = ({ seq }) => seq >= start && seq <= end;
  const track = {
    events: tape.events.filter(inside),
    public: tape.public.filter(inside),
    booth: calls.filter(inside),
  };
  if (track.booth.length) return track;

  const next = calls.find((line) => line.seq > end);
  if (!next) return track;
  const turn = tape.events[end - 1].turnIndex;
  const callTurn = tape.events[next.seq - 1].turnIndex;
  if (Number.isInteger(turn) && (callTurn === turn || callTurn === turn + 1))
    track.booth = calls
      .filter((line) => line.seq === next.seq)
      .map((line) => ({ ...line, seq: end }));
  return track;
}
