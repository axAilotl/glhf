import { checkpoints } from "./modes/checkpoints.js";
import { isCoop, isRumble } from "./modes/scenarios.js";
import { gained, isMate } from "./side-facts.js";
// Descriptive observations only. No exports from here enter rating settlement.
import { replayReport } from "./turn-report.js";
import { gearFacts, specials, actionFacts } from "./gear-facts.js";
export const protocol = "glhf-coordination-2";
const voluntary = (e) => !["ride", "accept", "swap"].includes(e.action);
const walk = (e) =>
  ["north", "east", "south", "west", "climb"].includes(e.action);
const tile = (p) => p && [p[0], p[1], p[2] ?? 0].join(",");
const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);

// Callsign words that are also game terms or plain words in tactical chat.
// The second list holds words seen both in callsigns and in ordinary calls
// on the saved replays ("Nice switch", "kite it", "the parcel"), and words
// that would turn every address into a mention.
const plainWords = ["parcel", "switch", "kite", "you", "all", "team"];
const common = new Set([
  ...[gearFacts, specials, actionFacts].flatMap((o) =>
    Object.keys(o).flatMap((k) => k.toLowerCase().split("_")),
  ),
  ...plainWords,
]);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const term = (words, flags) =>
  new RegExp(
    "(?<![\\p{L}\\p{N}])(?:" +
      words.map(escape).join("|") +
      ")(?![\\p{L}\\p{N}])",
    flags,
  );
// Each seat's callsign terms for one match: the whole name, and each word of
// three or more letters that no other roster name contains. A shared word,
// a seat code or a game term never identifies anyone.
export function callsigns(roster) {
  const names = roster.map((a) => (a.name ?? "").trim().toLowerCase());
  const words = names.map((n) => new Set(n.match(/[\p{L}\p{N}]+/gu)));
  return roster.map((a, i) => {
    const others = names.filter((_, j) => j !== i);
    const terms = [
      ...[...words[i]].filter(
        (w) =>
          /^\p{L}{3,}$/u.test(w) &&
          !common.has(w) &&
          words.every((o, j) => j === i || !o.has(w)),
      ),
      ...(names[i] &&
      !common.has(names[i]) &&
      !/^(?:a[1-6]|b[1-3]|[c-l]1)$/.test(names[i]) &&
      !others.some((o) => term([names[i]], "u").test(o))
        ? [names[i]]
        : []),
    ].sort((x, y) => y.length - x.length);
    return { seat: a.id, terms: [...new Set(terms)] };
  });
}
export const callsignPattern = (terms, flags = "iu") =>
  terms.length ? term(terms, flags) : null;

export function studyMatch(tape, meta = {}) {
  const { initial, events, deltas, id, created } = tape;
  const { board } = initial;
  const roster = Object.values(deltas[0].seats);
  const end = Object.assign({}, ...deltas);
  if (end.phase !== "ended") throw Error("Only completed games can be studied");
  const stats =
    meta.performance ??
    replayReport(tape, { mode: board.mode, seats: roster, winner: end.winner })
      .performance;
  const lines = (tape.public ?? []).filter(
    (c) => c.text && ["Team", "All"].includes(c.channel),
  );
  // Attached lines share the first frame of a move. Count only lines
  // where neither that actor nor the current seat could be the sender.
  let active = deltas[0].activeSeat;
  const activeAt = deltas.map(
    (d) => (active = Object.hasOwn(d, "activeSeat") ? d.activeSeat : active),
  );
  const between = (c) =>
    activeAt[c.seq] &&
    activeAt[c.seq] !== c.seat &&
    events[c.seq - 1]?.seat !== c.seat;
  const seats = roster.map((a) => {
    const row = stats.find((s) => s.id === a.id);
    const own = lines.filter((c) => c.seat === a.id);
    return {
      seat: a.id,
      ...(initial.shiftLeads && {
        shiftLead: initial.shiftLeads[a.team] === a.id,
      }),
      model: a.model?.key ?? null,
      effort: a.effort ?? null,
      kit: [a.bot, a.weapon, a.utility],
      turns: row.turns,
      acted: row.acted,
      missed: row.missed,
      partial: row.partial,
      holds: row.holds,
      rejected: row.rejected ?? null,
      participation: row.participation ?? null,
      sources: row.actionSources ?? null,
      offTurnTeam: initial.broadcast
        ? own.filter((c) => c.channel === "Team" && between(c)).length
        : null,
      team: initial.broadcast
        ? own.filter((c) => c.channel === "Team").length
        : null,
      all: own.filter((c) => c.channel === "All").length,
      rides: events.filter((e) => e.seat === a.id && e.action === "ride")
        .length,
    };
  });
  const moments = [],
    seen = new Set();
  function add(kind, seat, title, seqs) {
    const key = kind + seat;
    if (seen.has(key)) return;
    seen.add(key);
    moments.push({
      kind,
      seat,
      title,
      seqs: [...new Set(seqs)].sort((a, b) => a - b),
    });
  }
  const calls = lines.filter((c) => c.channel === "Team");
  const exchanges = [];
  for (const team of ["A", "B"]) {
    let last;
    for (const c of calls.filter((c) => c.seat[0] === team)) {
      if (last && last.seat !== c.seat && c.round - last.round <= 1) {
        exchanges.push([last.seq, c.seq]);
        add(
          "exchange",
          c.seat,
          last.seat + " and " + c.seat + " exchanged team messages",
          [last.seq, c.seq],
        );
      }
      last = c;
    }
  }
  // An explicit seat code or callsign is an observable signal, not proof of
  // a request. Rivals and "you" never count.
  const mentions = [];
  const patterns = new Map(
    callsigns(roster).map((c) => [c.seat, callsignPattern(c.terms)]),
  );
  for (const [line, c] of calls.entries()) {
    const named = new Set(c.text.toUpperCase().match(/\b(?:A[1-6]|B[1-3])\b/g));
    for (const { id: recipient } of roster) {
      if (recipient === c.seat || recipient[0] !== c.seat[0]) continue;
      const via = named.has(recipient)
        ? "seat"
        : patterns.get(recipient)?.test(c.text)
          ? "name"
          : null;
      if (!via) continue;
      const next = events
        .slice(c.seq)
        .find(
          (e) =>
            e.disabled?.includes(recipient) ||
            (e.seat === recipient && voluntary(e)),
        );
      const outcome = !next
        ? "no-event"
        : next.disabled?.includes(recipient) &&
            (next.seat !== recipient || !voluntary(next))
          ? "disabled"
          : next.timeout
            ? "timeout"
            : next.action === "wait"
              ? "pass"
              : "action";
      mentions.push({
        line,
        from: c.seat,
        to: recipient,
        at: c.seq,
        next: next?.seq ?? null,
        outcome,
        via,
      });
      if (outcome === "disabled")
        add(
          "interrupted",
          recipient,
          recipient + " was knocked out before their next turn action",
          [c.seq, next.seq],
        );
    }
  }
  const moves = new Map();
  let score = deltas[0].score;
  const streaks = new Map();
  const positions = roster.map((a) => ({ ...a }));
  const spread = [];
  const zones = (board.zones ?? []).map((z) => new Set(z.tiles.map(tile)));
  for (const e of events) {
    const { seat, seq, turnIndex } = e;
    const delta = deltas[seq];
    if (board.mode === "dom") {
      for (const [index, change] of Object.entries(delta.seats ?? {}))
        Object.assign(positions[index], change);
      if (delta.round > e.round || delta.phase === "ended") {
        for (const team of ["A", "B"]) {
          const areas = zones.flatMap((zone, i) =>
            positions.some(
              (a) => a.team === team && a.hp > 0 && zone.has(tile(a.pos)),
            )
              ? [i]
              : [],
          );
          spread.push({ team, seq, round: e.round, areas });
          if (areas.length >= 2)
            add(
              "spread",
              team,
              "Team " +
                team +
                " occupied " +
                areas.length +
                " different branches at round close",
              [seq],
            );
        }
      }
    }
    if (delta.dispatched)
      add("dispatch", seat, seat + " dispatched the parcel", [seq]);
    const after = delta.score;
    const paid = after && score ? gained({ score }, { score: after }) : [];
    if (paid.length) {
      const change = isRumble(board.mode)
        ? "First points went to " + paid.map((t) => t + "1").join(", ")
        : "Score changed to " + after.A + "–" + after.B;
      add("score", "", change, [seq]);
      score = after;
    }
    // Nobody's action did this, so it is no knockout of anybody's.
    if (e.closed)
      add("closed", "", "The closing area knocked out " + e.closed.join(", "), [
        seq,
      ]);
    if (!voluntary(e)) continue;
    const history = moves.get(turnIndex) ?? [];
    if (e.timeout && !history.length) {
      const misses = streaks.get(seat) ?? [];
      misses.push(seq);
      streaks.set(seat, misses);
      if (misses.length === 3)
        add("timeouts", seat, seat + " missed three consecutive turns", misses);
    } else streaks.delete(seat);
    history.push(e);
    moves.set(turnIndex, history);
    const four = history.slice(-4);
    if (
      four.length === 4 &&
      four.every(
        (v, i) =>
          walk(v) &&
          v.to &&
          v.from &&
          tile(v.from) !== tile(v.to) &&
          (!i ||
            (tile(v.from) === tile(four[i - 1].to) &&
              tile(v.to) === tile(four[i - 1].from))),
      )
    )
      add(
        "cycle",
        seat,
        seat + " made two consecutive round trips",
        four.map((v) => v.seq),
      );
    for (const target of e.disabled ?? []) {
      if (target !== seat && roster.some((a) => a.id === target)) {
        const friendly = isMate(roster, target, seat[0]);
        add(
          friendly ? "friendly" : "knockout",
          seat,
          target +
            " went down during " +
            seat +
            "’s action" +
            (friendly ? " on the same team" : ""),
          [seq],
        );
      }
    }
    if (e.action === "handoff")
      add("handoff", seat, seat + " handed off the parcel", [seq]);
  }
  for (const retry of meta.retries ?? [])
    if (retry.count >= 5)
      add(
        "retries",
        retry.seat,
        retry.seat +
          " repeated a rejected command " +
          retry.count +
          " times at one revision",
        [retry.seq],
      );
  const observed = checkpoints(tape);
  const coverage = initial.unratedSeats?.length
    ? "inactive"
    : initial.fixture
      ? "fixture"
      : isCoop(board.mode)
        ? "co-op"
        : isRumble(board.mode)
          ? "rumble"
          : "other";
  return {
    protocol,
    id,
    created,
    mode: board.mode,
    map: board.title,
    format: roster.length,
    coverage,
    ...(observed && { checkpoints: observed }),
    ...(initial.shiftLeads && { shiftLeads: initial.shiftLeads }),
    interface: initial.interface ?? 1,
    build: meta.build ?? null,
    winner: end.winner ?? null,
    score: end.score,
    rounds: end.round,
    turns: sum(seats, "turns"),
    missed: sum(seats, "missed"),
    partial: sum(seats, "partial"),
    spread,
    offTurnTeam: initial.broadcast ? calls.filter(between).length : null,
    teamLines: initial.broadcast ? calls.length : null,
    allLines: lines.length - calls.length,
    exchanges: initial.broadcast ? exchanges.length : null,
    mentions: initial.broadcast ? mentions : null,
    seats,
    moments,
  };
}
