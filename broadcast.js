import { boothLine } from "./match-booth.js";
import { offTheBus } from "./escort.js";

export const maxBoothPairs = 12;
export const hostNames = { anchor: "Hal Hertz", color: "Pip Sparks" };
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
  hill: [
    "Welcome to the Hill. Sole control earns a point each round.",
    "We're finally paying people to stand around, Hal.",
  ],
  dom: [
    "Three branches, two teams. Who controls the floor today?",
    "Whoever got here early and left a jacket on the chair.",
  ],
  ctf: [
    "Two flags on the floor. First unanswered capture wins.",
    "It's theft with a very generous returns policy.",
  ],
  escort: [
    "Four workers to get on the bus and one parcel to dispatch. Fewer than two aboard and the couriers lose.",
    "I love a sport where the bus can win.",
  ],
};

function signOff(s) {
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
    return [
      "It ends in a draw, " + score + ".",
      "Good. I only brought one participation trophy.",
    ];
  return [
    "Team " +
      s.winner +
      " wins. Final score, A " +
      s.score.A +
      ", B " +
      s.score.B +
      ".",
    "Get the sparkling coolant out of the fridge, Hal.",
  ];
}

// Seat and map labels are local substitutions. Only fixed game vocabulary,
// codes, and numeric scores enter the booth script sent for inference.
export function highlight(s, before, track) {
  if (s.selfSeat || track.length >= 2 * maxBoothPairs) return;
  const e = s.lastEvent;
  if (!e && !before && !track.length) {
    const [anchor, color] = openers[s.mode];
    return { seq: 0, round: 1, anchor, color };
  }
  if (!before || !e || e.timeout) return;
  const { seq, round } = e;
  if (s.phase === "ended") {
    const [anchor, color] = signOff(s);
    return { seq, round, anchor, color };
  }
  const last = track.at(-1);
  // Spare a slot for the result and give player dialogue room to breathe.
  if (
    track.length >= 2 * (maxBoothPairs - 1) ||
    (last &&
      (round === last.round || (seq - last.seq < 11 && round - last.round < 3)))
  )
    return;
  const board = {
    ...s.board,
    zones: s.board.zones.map((z, i) => ({ ...z, name: "Zone" + (i + 1) })),
  };
  const line = boothLine(
    {
      ...s,
      board,
      seats: s.seats.map((a) => ({ ...a, name: a.id })),
      comms: s.comms?.filter((c) => c.seq === seq),
    },
    { ...before, board },
  );
  if (line) return { seq, round, anchor: line.text, color: line.reply };
}

export function exchange(s, beat, spoken) {
  const labels = Object.fromEntries([
    ...s.seats.map((a) => [a.id, a.name]),
    ...s.board.zones.map((z, i) => ["Zone" + (i + 1), z.name]),
  ]);
  function localize(value) {
    const text = value.replace(
      /\b(A[1-6]|B[123]|Zone[123])\b/g,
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
