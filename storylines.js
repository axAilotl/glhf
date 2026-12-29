// Find the stories in a day of matches. Pure rules over the stored facts: the
// same rows always give the same stories, a rule that isn't met stays silent
// and every story lists the matches it rests on. Nothing after the day is read.
import { chassisLabel } from "./drives.js";
import { identity, labelOf, outcomeFor, rival, sideOf } from "./match-facts.js";

// What each rule needs before the desk may say it out loud.
const comebackBy = { hill: 2, dom: 5 };
const upsetGap = 80;
const runLength = 3;
const triesBeforeFirstWin = 3;
const buildWins = 3;
const bigNight = 6;
const staleLead = 15;
const storyFloor = 50;

const average = (seats) =>
  Math.round(seats.reduce((n, a) => n + a.rating, 0) / seats.length);
const clash = (facts) => !facts.coop;
const decided = (facts) => clash(facts) && rival[facts.winner];

// One entry per identity that was on a single side. Two seats on the same
// model count once, and a model that met itself has no result.
function results(facts) {
  const rows = new Map();
  for (const seat of facts.seats) {
    const id = identity(seat);
    if (!id) continue;
    const row = rows.get(id);
    if (!row) rows.set(id, { id, team: seat.team, seat, label: labelOf(seat) });
    else if (row.team !== seat.team) row.team = null;
  }
  return [...rows.values()]
    .filter((r) => r.team)
    .map((r) => ({ ...r, result: outcomeFor(facts, r.team) }));
}
// Custom chassis have one name between them, so they share one record.
const buildOf = (seat) => chassisLabel(seat.bot) + "+" + seat.weapon;
const crew = (facts, team) => sideOf(facts, team).map(identity).sort().join();

function matchStories(f) {
  const out = [];
  const W = f.winner;
  const L = rival[W];
  const final = L && [Math.max(...f.score), Math.min(...f.score)];
  const add = (kind, weight, n, seqs) =>
    out.push({
      kind,
      weight,
      match: f.id,
      side: W,
      n: { final, round: f.round, cap: f.cap, ...n },
      proof: [{ match: f.id, ...(seqs && { seqs }) }],
    });
  const d = f.decider;
  const last = f.finish === "distance" && d?.round === f.cap;
  const seqs = d && [Math.max(1, d.seq - 15), d.seq];
  // A side that drew level and won on the tiebreak never took the lead. The
  // tiebreak story tells that one.
  if (L && d && f.hole && f.hole.by >= (comebackBy[f.mode] ?? Infinity)) {
    const { by, round, A, B } = f.hole;
    add(
      "comeback",
      // Three down with four rounds left beats two down in the second round.
      70 + (10 * by) / comebackBy[f.mode] + 45 * (round / f.cap) + 20 * last,
      {
        by,
        down: W === "A" ? [A, B] : [B, A],
        at: round,
        left: f.cap - round,
        turned: d.round,
        last,
      },
      seqs,
    );
  } else if (last)
    add(
      "buzzer",
      98,
      { before: W === "A" ? d.from : d.from.toReversed() },
      seqs,
    );
  if (f.rated && L && f.seats.every((a) => a.rating != null)) {
    const [w, l] = [W, L].map((t) => average(sideOf(f, t)));
    if (l - w >= upsetGap)
      add(
        "upset",
        88 + Math.min(25, (l - w) / 10),
        {
          ratings: [w, l],
          gap: l - w,
          chance: Math.round(100 / (1 + 10 ** ((l - w) / 400))),
        },
        seqs,
      );
  }
  if (f.finish === "tiebreak") {
    const { seq = f.steps, steps, rival: theirs } = f.carry ?? {};
    add(
      "tiebreak",
      62,
      { level: f.score[0], ...(f.carry && { carry: [steps, theirs] }) },
      [Math.max(1, seq - 15), seq],
    );
  }
  if (L && f.score[L === "A" ? 0 : 1] === 0 && final[0] >= 5)
    add("shutout", 56 + final[0], {}, seqs);
  if (f.mode === "escort" && f.aboard === 4)
    add("full-bus", 66, { aboard: 4 }, [Math.max(1, f.steps - 15), f.steps]);
  return out;
}

// Reads matches in the order they finished and hands `tell` every result of the
// day together with the results that identity had before it.
function eachResult(day, history, tell) {
  const form = new Map();
  const read = (f, told) => {
    for (const r of results(f)) {
      const past = form.get(r.id) ?? [];
      told?.(f, r, past);
      past.push({ match: f.id, result: r.result });
      form.set(r.id, past);
    }
  };
  for (const f of history) read(f);
  for (const f of day) read(f, tell);
  return form;
}
const about = (f, r, kind, weight, n, games) => ({
  kind,
  weight,
  match: f.id,
  side: r.team,
  seat: r.seat.id,
  who: r.label,
  subject: r.id,
  n: { final: f.score.toSorted((a, b) => b - a), ...n },
  proof: [...games, { match: f.id, result: r.result }],
});

function runStories(day, history) {
  const ended = [];
  const standing = new Map();
  const form = eachResult(day, history, (f, r, past) => {
    const run = past.slice(past.findLastIndex((g) => g.result !== "W") + 1);
    const wins = run.length;
    if (r.result === "W" && wins + 1 >= runLength)
      // A run is told once, at its longest, and only while it still stands.
      standing.set(
        r.id,
        about(
          f,
          r,
          "streak",
          58 + 6 * Math.min(10, wins + 1),
          { run: wins + 1 },
          run,
        ),
      );
    if (r.result === "L" && wins >= runLength)
      ended.push(
        about(f, r, "run-ends", 66 + 6 * Math.min(9, wins), { run: wins }, run),
      );
  });
  return [
    ...ended,
    ...[...standing.values()].filter(
      (s) => form.get(s.subject).at(-1).result === "W",
    ),
  ];
}

// "No win until now" needs every match on record, not a recent window.
function firstWins(day, history) {
  const out = [];
  eachResult(day, history, (f, r, past) => {
    const tries = past.length;
    if (
      r.result === "W" &&
      tries >= triesBeforeFirstWin &&
      past.every((g) => g.result !== "W")
    )
      out.push(about(f, r, "first-win", 84 + tries, { tries }, past));
  });
  return out;
}

function rematchStories(day, history) {
  const met = new Map();
  const key = (f) => [crew(f, "A"), crew(f, "B")].sort().join(" v ");
  const record = (f) => {
    const games = met.get(key(f)) ?? [];
    games.push(f);
    met.set(key(f), games);
    return games;
  };
  for (const f of history) if (decided(f)) record(f);
  const out = [];
  for (const f of day.filter(decided)) {
    if (crew(f, "A") === crew(f, "B")) continue;
    const games = record(f);
    if (games.length < 2) continue;
    const winners = crew(f, f.winner);
    const won = games.filter((g) => crew(g, g.winner) === winners).length;
    const lost = games.length - won;
    const avenged = crew(games.at(-2), games.at(-2).winner) !== winners;
    out.push({
      kind: avenged ? "revenge" : "rematch",
      weight: (avenged ? 78 : 60) + 3 * games.length,
      match: f.id,
      side: f.winner,
      n: {
        final: f.score.toSorted((a, b) => b - a),
        meeting: games.length,
        series: [won, lost],
      },
      proof: games.map((g) => ({ match: g.id, score: g.score })),
    });
  }
  return out;
}

function tallyBuilds(matches) {
  const builds = new Map();
  for (const f of matches.filter(decided)) {
    const sides = { A: new Set(), B: new Set() };
    for (const a of f.seats) sides[a.team].add(buildOf(a));
    for (const team of ["A", "B"])
      for (const b of sides[team]) {
        if (sides[rival[team]].has(b)) continue;
        const row = builds.get(b) ?? { won: 0, lost: 0, games: [] };
        const win = f.winner === team;
        row[win ? "won" : "lost"]++;
        row.games.push({ match: f.id, result: win ? "W" : "L" });
        const seat = f.seats.find((a) => a.team === team && buildOf(a) === b);
        if (win) Object.assign(row, { match: f.id, seat: seat.id, team });
        builds.set(b, row);
      }
  }
  return builds;
}

// "Suddenly" needs a past to compare with.
function buildStories(day, history) {
  const before = tallyBuilds(history);
  const out = [];
  for (const [build, now] of tallyBuilds(day)) {
    const past = before.get(build);
    if (now.won < buildWins || now.won < 3 * now.lost) continue;
    if (!past || past.won + past.lost < 3) continue;
    const played = past.won + past.lost;
    if (past.won / played > 0.5) continue;
    const [bot, weapon] = build.split("+");
    out.push({
      kind: "build",
      weight: 64 + 5 * now.won,
      match: now.match,
      side: now.team,
      seat: now.seat,
      build: { bot, weapon },
      n: {
        today: [now.won, now.won + now.lost],
        before: [past.won, played],
      },
      proof: now.games,
    });
  }
  return out;
}

// One seat, one match. Callsigns are free to pick, so the desk never adds up
// two matches played under the same name.
export function courierOfTheDay(day) {
  const pay = { hill: 1.5, dom: 0.5 };
  const best = day
    .flatMap((f) => f.seats.map((seat) => ({ f, seat })))
    .map((row) => {
      const { kos, captures, rescues, held, downs } = row.seat;
      const won = row.f.winner === row.seat.team;
      const deeds = 3 * kos + 6 * captures + 3 * rescues;
      return {
        ...row,
        deeds,
        won,
        value: deeds + (pay[row.f.mode] ?? 0) * held - downs + 4 * won,
      };
    })
    .filter((row) => row.deeds >= 6)
    .sort((a, b) => b.value - a.value || b.f.at - a.f.at)[0];
  if (!best) return null;
  const { f, seat, won } = best;
  const { kos, captures, rescues, held, downs } = seat;
  return {
    kind: "courier",
    weight: kos >= bigNight ? 70 + 3 * kos : 40,
    match: f.id,
    side: seat.team,
    seat: seat.id,
    who: seat.name,
    build: { bot: chassisLabel(seat.bot), weapon: seat.weapon },
    n: { kos, captures, rescues, held, downs, won },
    proof: [{ match: f.id, seat: seat.id }],
  };
}

// The plain result, for a day whose only match had no story of its own.
function plainResult(f) {
  return {
    kind: "result",
    key: "result:" + f.id,
    weight: 0,
    match: f.id,
    side: rival[f.winner] ? f.winner : null,
    n: {
      final: f.score.toSorted((a, b) => b - a),
      round: f.round,
      cap: f.cap,
      ...(f.coop && { aboard: f.aboard }),
    },
    proof: [{ match: f.id }],
  };
}

const inOrder = (facts) =>
  facts.toSorted((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));

// `history` is every match before the day, back to the edge of the index's
// window. `whole` says that window reaches the first match on record. Pass
// null while older matches are still being read: a run with a gap in it is not
// a run, so only stories that fit inside one match are told until then.
export function storylines(day, history, whole = false) {
  const games = inOrder(day);
  const past = history && inOrder(history);
  // An arranged series is an exhibition. It can be a story of its own, but it
  // is no part of a run or a rematch. A first win is a claim about the whole
  // record, so that rule reads exhibitions too.
  const counted = (list) => list.filter((f) => clash(f) && !f.series);
  const found = [
    ...games.flatMap(matchStories),
    ...(past
      ? [
          ...runStories(counted(games), counted(past)),
          ...(whole ? firstWins(games.filter(clash), past.filter(clash)) : []),
          ...rematchStories(counted(games), counted(past)),
          ...buildStories(games, past),
        ]
      : []),
  ].map((s) => ({
    ...s,
    key: [s.kind, s.match, s.subject ?? s.side].join(":"),
  }));
  return found.sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : 1));
}

// Lead with the best story, then tell others only if they are about another
// match and add another kind of news. The kind that led the previous show has
// to be clearly better to lead again.
export function pickStories(stories, day, { limit = 3, lastLead } = {}) {
  const worth = (s) => s.weight - (s.kind === lastLead ? staleLead : 0);
  const picked = [];
  for (const s of stories.toSorted((a, b) => worth(b) - worth(a))) {
    if (picked.length >= limit) break;
    if (s.weight < storyFloor) continue;
    if (
      picked.some(
        (p) =>
          p.match === s.match ||
          p.kind === s.kind ||
          (s.subject && p.subject === s.subject),
      )
    )
      continue;
    picked.push(s);
  }
  if (!picked.length && day.length)
    picked.push(plainResult(inOrder(day).at(-1)));
  return picked;
}
