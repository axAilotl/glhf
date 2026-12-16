import { boothLine } from "./match-booth.js";

export const maxBoothPairs = 12;
export const hostNames = { anchor: "Hal Hertz", color: "Pip Sparks" };
const openers = {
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
    "The couriers need two workers aboard and a parcel dispatched.",
    "I love a sport where the bus can win.",
  ],
};

function signOff(s) {
  if (s.mode === "escort")
    return s.winner === "A"
      ? [
          "Delivery complete. " + s.aboard + " workers made the bus.",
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
      /\b([AB][123]|Zone[123])\b/g,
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
