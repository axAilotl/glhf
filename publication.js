import { matchResult, openTitle, soloRun } from "./result-title.js";
import { normalizeArena, matchModes as modes } from "./arenas.js";
import { normalizeMatchTape } from "./match-tape.js";
import { isRumble } from "./modes/scenarios.js";
import { matchUp } from "./roster.js";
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
  if (kind === "replay" && data.initial.untimed)
    throw Error("A practice match cannot be shared.");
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

// The result of a finished match, or null if the recording stops before one.
export function recordedResult({ initial, deltas }) {
  // Each frame holds only the scoreboard fields that changed.
  const last = (key) => deltas.findLast((frame) => key in frame)?.[key];
  if (last("phase") !== "ended") return null;
  return matchResult({
    mode: initial.board.mode,
    winner: last("winner"),
    score: last("score"),
    aboard: last("aboard"),
    round: last("round"),
  });
}
// Who came where in a finished Rumble, by seat. Level players share a place.
// Other modes have a winner and nothing more.
export const placements = ({ mode, seats }) =>
  isRumble(mode)
    ? Object.fromEntries(seats.map(({ id, place }) => [id, place]))
    : null;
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
  const record = publication(
    "replay",
    { title: matchUp(s) + " · " + matchResult(s), data },
    true,
  );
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

export function overview(record) {
  const { kind, data } = record;
  const title = kind === "replay" ? openTitle(record) : record.title;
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
      : `${soloRun(data.initial, "", "in")} · ${data.initial.goal} · Watch the ${data.events.length}-action replay in GLHF.`;
  return { title, description };
}
