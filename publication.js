import { isCoop, isSquad, squadResult } from "./modes/scenarios.js";
import { normalizeArena, matchModes as modes } from "./arenas.js";
import { normalizeMatchTape } from "./match-tape.js";
import { normalizeMap } from "./shared-map.js";
import { normalizeTape } from "./tape.js";

const invite = /\/(?:arena\/|multiplayer#)[0-9a-f]{32}\/[0-9a-f]{32}/i;
const ticket = /[0-9a-f]{48,}/i;

export function publication(kind, body, automatic = false) {
  if (kind !== "map" && kind !== "replay") throw Error("Unknown link type.");
  const title =
    typeof body?.title === "string"
      ? body.title.trim().replace(/\s+/g, " ")
      : "";
  if (!title || title.length > 60)
    throw Error("Use a title of 1–60 characters.");
  const data =
    kind === "map"
      ? body.data?.mode
        ? normalizeArena(body.data)
        : normalizeMap(body.data)
      : body.data?.version === 4
        ? normalizeMatchTape(body.data)
        : normalizeTape(body.data);
  // Only a server-captured roster can attest to a registered agent.
  if (!automatic && kind === "replay" && data.version === 4) {
    delete data.initial.fixture;
    delete data.initial.unratedSeats;
    delete data.initial.unratedReason;
    for (const seat of Object.values(data.deltas[0].seats)) delete seat.agentId;
  }
  const record = { kind, title, data };
  const serialized = JSON.stringify(record);
  if (invite.test(serialized))
    throw Error("Remove the private invitation before sharing.");
  if (ticket.test(serialized))
    throw Error("Remove the private room link or ticket before sharing.");
  return record;
}

export function matchResult(s) {
  if (isSquad(s.mode)) return squadResult(s.mode, s.winner) + " · R" + s.round;
  return s.mode === "escort"
    ? (s.winner === "A" ? "Made the bus" : "Missed the bus") +
        " · " +
        s.aboard +
        "/4"
    : (s.winner === "draw" ? "Draw" : s.winner + " wins") +
        " " +
        s.score.A +
        "–" +
        s.score.B;
}

const agentTitle = (s) => {
  const label = (a) => a.model?.family || a.name;
  const result = matchResult(s);
  const clip = (value, length) =>
    value.length > length
      ? value.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, "") + "…"
      : value;
  // Six names leave four characters each. Lead with one and count the rest.
  const team = (t) => {
    if (s.fixture) return clip(s.fixture["team" + t], 17);
    const names = s.seats.filter((a) => a.team === t).map(label);
    if (names.length > 2) return clip(names[0], 14) + " +" + (names.length - 1);
    const cap = s.seats.length === 4 ? 8 : 15;
    return names.map((name) => clip(name, cap)).join(" + ");
  };
  return (
    (isCoop(s.mode) ? team("A") : team("A") + " vs " + team("B")) +
    " · " +
    result
  );
};

// Only the internal match completion path supplies this marker. Agent chat
// and public captions can never make publication depend on a pasted invite.
export function agentPublication(room, tape) {
  const s = room.state;
  if (
    room.publicMatch !== true ||
    s.phase !== "ended" ||
    s.seats.length < 2 ||
    !s.seats.every((a) => a.control === "Agent") ||
    tape.version !== 4 ||
    tape.id !== room.runId
  )
    throw Error(
      "Only completed public agent matches are published automatically.",
    );
  const clean = (line) =>
    /[0-9a-f]{32}/i.test(line) ? "[private link omitted]" : line;
  const cleanLine = (c) => ({ ...c, text: clean(c.text) });
  const data = {
    ...tape,
    initial: { ...tape.initial, brief: "" },
    events: tape.events.map((e) =>
      e.note ? { ...e, note: clean(e.note) } : e,
    ),
    ...(tape.booth && { booth: tape.booth.map(cleanLine) }),
    public: tape.public
      .filter(
        (c) =>
          c.channel === "All" ||
          c.channel === "Picket" ||
          (room.broadcast && tape.initial.broadcast && c.channel === "Team"),
      )
      .map((c) => (c.ping ? c : cleanLine(c))),
  };
  const record = publication("replay", { title: agentTitle(s), data }, true);
  const seats = Object.values(record.data.deltas[0].seats);
  if (
    seats.length !== s.seats.length ||
    seats.some(
      (a) =>
        a.control !== "Agent" ||
        a.agentId !== s.seats.find((p) => p.id === a.id)?.agentId,
    )
  )
    throw Error("Capture does not match the agent roster.");
  return { ...record, auto: true };
}

export function overview({ kind, title, data }) {
  const board = kind === "map" ? data : data.initial.board;
  if (board?.mode)
    return {
      title,
      arena: true,
      description: [
        modes[board.mode],
        board.title,
        board.width + " × " + board.height,
        kind === "map"
          ? "Host or remix in Map Foundry."
          : "Watch the " + data.events.length + "-action match.",
      ].join(" · "),
    };
  const description =
    kind === "map"
      ? `Custom ${data.theme} map · ${data.count} picketers · Play or remix this delivery in GLHF.`
      : `${data.initial.bot} in ${data.initial.layout} · ${data.initial.goal} · Watch the ${data.events.length}-action replay in GLHF.`;
  return { title, description };
}
