// Offline human coding. Keep the replay key out of the independent review packets.
import { createHash } from "node:crypto";
import { callsigns, callsignPattern } from "./match-study.js";
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const labels = [
  "no-request",
  "consistent",
  "different",
  "interrupted",
  "unclear",
];
export function reviewCases(tape, report) {
  const seats = Object.values(tape.deltas[0].seats);
  // Replace each exact name, then the callsign words the mention count uses.
  const signs = callsigns(seats).map(({ seat, terms }) => [
    seat,
    callsignPattern(terms, "giu"),
  ]);
  const clean = (text) =>
    signs.reduce(
      (s, [seat, pattern]) => (pattern ? s.replace(pattern, seat) : s),
      seats.reduce((s, a) => (a.name ? s.replaceAll(a.name, a.id) : s), text),
    );
  const calls = (tape.public ?? []).filter(
    (c) => c.channel === "Team" && c.text,
  );
  return (report.mentions ?? []).map((m) => {
    const line = calls[m.line];
    const key = digest([report.protocol, report.id, m.line, m.to]);
    const next = tape.events.find(
      (e) =>
        e.seq > m.at &&
        e.seat === m.to &&
        !["accept", "ride"].includes(e.action),
    );
    const events = tape.events
      .slice(Math.max(0, m.at - 4), m.at + 48)
      .filter((e) => !next || e.turnIndex <= next.turnIndex)
      .map(
        ({
          seq,
          round,
          seat,
          action,
          from,
          to,
          target,
          disabled,
          timeout,
        }) => ({
          seq,
          round,
          seat,
          action,
          from,
          to,
          target,
          disabled,
          timeout,
        }),
      );
    const item = {
      key,
      mode: report.mode,
      from: m.from,
      to: m.to,
      at: m.at,
      text: clean(line.text),
      events,
    };
    return {
      item: { ...item, hash: digest(item), label: null },
      lookup: { key, id: report.id, seq: m.at, line: m.line },
    };
  });
}
export function compareReviews(left, right) {
  const index = (rows) => new Map(rows.map((r) => [r.key, r]));
  const a = index(left),
    b = index(right);
  if (
    !a.size ||
    a.size !== left.length ||
    b.size !== right.length ||
    a.size !== b.size
  )
    throw Error("Expected two complete unique review sets");
  const counts = () => Object.fromEntries(labels.map((k) => [k, 0]));
  const x = counts(),
    y = counts(),
    disagreements = [];
  for (const [key, l] of a) {
    const r = b.get(key);
    for (const entry of [l, r]) {
      if (!entry || !labels.includes(entry.label))
        throw Error("Missing case or label");
      const { hash, label, ...facts } = entry;
      if (hash !== l.hash || hash !== digest(facts))
        throw Error("Different case evidence");
    }
    x[l.label]++;
    y[r.label]++;
    if (l.label !== r.label)
      disagreements.push({ key, left: l.label, right: r.label });
  }
  const observed = 1 - disagreements.length / a.size;
  const chance =
    labels.reduce((n, k) => n + x[k] * y[k], 0) / (a.size * a.size);
  return {
    cases: a.size,
    left: x,
    right: y,
    observed,
    kappa: chance === 1 ? null : (observed - chance) / (1 - chance),
    disagreements,
  };
}
