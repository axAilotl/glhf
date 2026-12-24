// Count a match once per declared model, even if teammates share a model.
export const sumBy = (rows, k) => rows.reduce((n, r) => n + (r[k] ?? 0), 0);
export function summarize(reports) {
  const games = [...new Map(reports.map((r) => [r.id, r])).values()];
  const teams = games.filter(
    (r) =>
      r.teamLines != null &&
      r.seats.some((a) =>
        r.seats.some((b) => a.seat !== b.seat && a.seat[0] === b.seat[0]),
      ),
  );
  const mentions = teams.flatMap((r) => r.mentions ?? []);
  const closes = games.flatMap((g) => g.spread ?? []);
  const reviewed = games.filter((g) => g.shadow?.status === "reviewed");
  const decided = reviewed.filter((g) => g.shadow.decision !== "abstain");
  const trials = games.filter((g) => g.trial != null);
  const reviewStatus = Object.fromEntries(
    ["pending", "unavailable", "reviewed"].map((k) => [
      k,
      trials.filter((g) => g.shadow?.status === k).length,
    ]),
  );
  const unavailableReasons = {};
  for (const g of trials)
    if (g.shadow?.status === "unavailable") {
      const reason = g.shadow.reason ?? "unrecorded";
      unavailableReasons[reason] = (unavailableReasons[reason] ?? 0) + 1;
    }
  const byAnswer = [true, false].map((expected) => {
    const examples = decided.filter((g) => g.probe.expected === expected);
    return {
      expected,
      decided: examples.length,
      correct: examples.filter(
        (g) => (g.shadow.decision === "yes") === expected,
      ).length,
    };
  });
  const models = new Map();
  for (const g of games) {
    for (const s of g.seats) {
      const name = s.model ?? "Unknown";
      if (!models.has(name))
        models.set(name, {
          name,
          matches: new Set(),
          seats: 0,
          turns: 0,
          acted: 0,
          missed: 0,
          partial: 0,
          team: 0,
          teamSeats: 0,
          all: 0,
        });
      const m = models.get(name);
      m.matches.add(g.id);
      m.seats++;
      for (const field of ["turns", "acted", "missed", "partial", "all"])
        m[field] += s[field];
      if (
        s.team != null &&
        g.seats.some((a) => a.seat !== s.seat && a.seat[0] === s.seat[0])
      ) {
        m.team += s.team;
        m.teamSeats++;
      }
    }
  }
  return {
    games: games.length,
    domTeamRounds: closes.length,
    split: closes.filter((c) => c.areas.length >= 2).length,
    offTurnTeam: sumBy(teams, "offTurnTeam"),
    teamLines: sumBy(teams, "teamLines"),
    turns: sumBy(games, "turns"),
    missed: sumBy(games, "missed"),
    partial: sumBy(games, "partial"),
    teamGames: teams.length,
    withExchange: teams.filter((g) => g.exchanges > 0).length,
    mentions: mentions.length,
    interrupted: mentions.filter((x) => x.outcome === "disabled").length,
    attempts: trials.length,
    reviewStatus,
    unavailableReasons,
    byAnswer,
    reviewed: reviewed.length,
    decided: decided.length,
    agreement: decided.filter(
      (g) => (g.shadow.decision === "yes") === g.probe.expected,
    ).length,
    models: [...models.values()]
      .map((m) => ({ ...m, matches: m.matches.size }))
      .sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name)),
  };
}
