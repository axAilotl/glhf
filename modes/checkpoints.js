// Post-match facts from the recorded deltas. No route search, rescoring,
// free-text inference or access to unrevealed flight plans.
import { has } from "../board.js";
import { holders, waveInfo } from "./operations.js";
import { applyFrame } from "../match-tape.js";
import { isRumble, isScenario, unknownScenario } from "./scenarios.js";

export function checkpoints({ initial: { board }, events, deltas }) {
  // A rumble has no mission to follow.
  if (!isScenario(board.mode) || isRumble(board.mode)) return;
  const rows = [];
  let before = { ...deltas[0], board, seats: Object.values(deltas[0].seats) };
  for (const e of events) {
    const next = applyFrame(before, deltas[e.seq], e);
    const record = (kind, label, facts = {}) =>
      rows.push({ seq: e.seq, round: e.round, kind, label, ...facts });
    const m = next.mission,
      prior = before.mission;
    const close = next.round > before.round || next.phase === "ended";
    if (board.mode === "drill") {
      if (!prior.gateOpen && m.gateOpen)
        record("gate", "Perimeter gate opened");
      if (close && prior.charge < 3) {
        const seats = holders(next);
        record(
          "plates",
          "HVAC " +
            m.charge +
            "/3 · " +
            seats.map((id) => id ?? "open").join(" / "),
          { holders: seats, charge: m.charge },
        );
      }
      const carrier = (s) => s.seats.find((a) => a.parcel)?.id;
      if (carrier(next) !== carrier(before))
        record(
          "records",
          carrier(next)
            ? carrier(next) + " took the records"
            : "Records dropped",
          { carrier: carrier(next) ?? null },
        );
      if (next.winner === "A")
        record("extraction", carrier(next) + " reached the dock", {
          carrier: carrier(next),
        });
    } else if (board.mode === "flights") {
      if (e.action === "scan")
        record("scan", e.seat + " read the departure board", { seat: e.seat });
      if (prior.gate == null && m.gate != null)
        record(
          "reveal",
          board.gates[m.gate].name + " gate announced for R" + next.departure,
          // This transition opens the new round, even though the triggering
          // move belongs to the last player of the old round.
          { gate: m.gate, round: next.round },
        );
      if (close && e.round === before.departure && prior.gate != null) {
        const points = Object.fromEntries(
          ["A", "B"].map((t) => [t, next.score[t] - before.score[t]]),
        );
        record(
          "departure",
          board.gates[prior.gate].name +
            " departure · A +" +
            points.A +
            " · B +" +
            points.B,
          { gate: prior.gate, points },
        );
      }
    } else if (board.mode !== "overtime") unknownScenario(board.mode);
    else if (close) {
      const { wave, holdAt, active, rest } = waveInfo({
        ...before,
        round: e.round,
      });
      if (!rest && (e.round === holdAt || next.phase === "ended")) {
        const up = next.seats.filter((a) => a.hp);
        const posts = active.map((i) => ({
          zone: i,
          seats: up
            .filter((a) => has(board.zones[i].tiles, a.pos))
            .map((a) => a.id),
        }));
        record(
          "wave",
          "Wave " +
            wave +
            (m.cleared >= wave ? " held" : " lost") +
            " · " +
            up.length +
            " up · " +
            posts
              .map(
                (p) =>
                  board.zones[p.zone].name +
                  " " +
                  (p.seats.join(", ") || "empty"),
              )
              .join(" / "),
          { wave, cleared: m.cleared, survivors: up.length, posts },
        );
      }
    }
    before = next;
  }
  return rows;
}
