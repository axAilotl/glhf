// One small, durable record per finished match: who played, how the score
// moved, when it was decided and what each courier did. Everything here is
// read from the recording. The daily show, its history and its countdown are
// built from these rows, so no later page view has to open an old tape.
import { declaredModel } from "./arena-public.js";
import { matchModes as modes } from "./arenas.js";
import { has } from "./board.js";
import { scored } from "./frame-facts.js";
import { matchFrames } from "./match-tape.js";
import { decidingCarry } from "./modes/ctf.js";
import { isCoop } from "./modes/scenarios.js";
import { presence } from "./modes/zones.js";
import { formatName, sizeFor } from "./roster.js";
import { isMate } from "./side-facts.js";

// Also the version of the cut that is stored beside the facts.
export const FACTS_VERSION = 5;
export const rival = { A: "B", B: "A" };
const leader = ({ A, B }) => (A === B ? null : A > B ? "A" : "B");

const blank = { kos: 0, downs: 0, captures: 0, held: 0, rescues: 0 };

export function matchFacts(tape, at) {
  const frames = [...matchFrames(tape)];
  const first = frames[0];
  const last = frames.at(-1);
  if (last?.phase !== "ended") return null;
  const { mode, winner } = last;
  const coop = isCoop(mode);
  const box = Object.fromEntries(first.seats.map((a) => [a.id, { ...blank }]));
  const line = [];
  let changes = 0;
  let ahead = null;
  let decider = null;
  let hole = null;
  for (let seq = 1; seq < frames.length; seq++) {
    const before = frames[seq - 1];
    const s = frames[seq];
    const e = s.lastEvent;
    const { A, B } = s.score;
    const side = e.seat[0];
    if (!e.timeout && Array.isArray(e.disabled))
      for (const id of e.disabled) {
        if (!isMate(first.seats, id, side)) box[e.seat].kos++;
        if (box[id]) box[id].downs++;
      }
    if (e.action === "restart") box[e.seat].rescues++;
    if (scored(before, s)) {
      line.push([e.round, A, B]);
      if (mode === "ctf" && s.score[side] > before.score[side])
        box[e.seat].captures++;
      if (mode === "hill" || mode === "dom") {
        // The bell can ring on the step that brings a courier onto the site.
        const bell = e.to
          ? {
              ...before,
              seats: before.seats.map((a) =>
                a.id === e.seat ? { ...a, pos: e.to } : a,
              ),
            }
          : before;
        for (const [i, zone] of s.board.zones.entries()) {
          if (mode === "hill" && i !== before.zoneIndex) continue;
          const paid = presence(bell, zone);
          if (!["A", "B"].includes(paid)) continue;
          if (s.score[paid] === before.score[paid]) continue;
          for (const a of bell.seats)
            if (a.hp && a.team === paid && has(zone.tiles, a.pos))
              box[a.id].held++;
        }
      }
      const now = leader(s.score);
      if (now && ahead && now !== ahead) changes++;
      if (now) ahead = now;
      if (!coop && rival[winner]) {
        const behind = s.score[rival[winner]] - s.score[winner];
        if (behind > 0 && behind >= (hole?.by ?? 1))
          hole = { by: behind, A, B, round: e.round };
        const led = leader(before.score) === winner;
        if (now !== winner) decider = null;
        else if (!led)
          decider = {
            seq,
            round: e.round,
            from: [before.score.A, before.score.B],
            to: [A, B],
          };
      }
    }
  }
  const cap = last.board.roundCap;
  const { carrier, ...carry } = decidingCarry(frames) ?? {};
  // The last lead settles nothing when the points finish level.
  const finish = coop
    ? "coop"
    : winner === "draw"
      ? "draw"
      : !leader(last.score)
        ? "tiebreak"
        : mode === "ctf"
          ? "capture"
          : last.round === cap
            ? "distance"
            : "early";
  const { fixture, unratedSeats } = tape.initial;
  return {
    version: FACTS_VERSION,
    id: tape.id,
    at,
    mode,
    modeLabel: modes[mode] ?? mode,
    format: formatName(mode, sizeFor(mode, first.seats.length)),
    venue: last.board.title,
    round: last.round,
    cap,
    winner,
    score: [last.score.A, last.score.B],
    coop,
    ...(coop && { aboard: last.aboard, reason: last.reason }),
    finish,
    line,
    changes,
    ...(decider && { decider }),
    // The tiebreak of a Capture, if the recording has one to tell.
    ...(carry.seq && { carry }),
    ...(hole && { hole }),
    ...(fixture && { series: fixture }),
    // Exhibitions and idle seats never move a rating, so they carry no upset.
    rated: !coop && !fixture && !unratedSeats?.length,
    steps: tape.events.length,
    seats: first.seats.map((a) => ({
      id: a.id,
      team: a.team,
      name: a.name,
      bot: a.bot,
      weapon: a.weapon,
      utility: a.utility,
      ...(a.model && { model: declaredModel(a.model) }),
      ...(a.agentId && { agentId: a.agentId }),
      ...(Number.isFinite(a.rating) && { rating: a.rating }),
      ...box[a.id],
    })),
  };
}

export const sideOf = (facts, team) =>
  facts.seats.filter((a) => a.team === team);
// Who a result belongs to between matches. A callsign proves nothing on its
// own, so a guest counts under the declared model and only a registered agent
// keeps a record of its own.
export const identity = (seat) => seat.agentId ?? seat.model?.key;
export const labelOf = (seat) => (seat.agentId ? seat.name : seat.model?.label);
export const sideLabels = (facts, team) => [
  ...new Set(sideOf(facts, team).map(labelOf)),
];
export const outcomeFor = (facts, team) =>
  facts.winner === team ? "W" : facts.winner === rival[team] ? "L" : "D";
