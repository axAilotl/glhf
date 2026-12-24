// Full-screen data cards for Parcel Center's stories. Each one draws numbers
// from the match facts and prints the round or match they came from.
import {
  COLORS,
  H,
  W,
  box,
  center,
  ease,
  line,
  micro,
  slab,
  sm,
  text,
} from "./parcel-graphics.js";
import { deeds, sideName } from "./story-lines.js";

const short = (id) => "MATCH " + id.slice(0, 6).toUpperCase();
const upper = (value) => String(value).toUpperCase();
const scoreText = ([a, b]) => a + "–" + b;

// What a story shows. Built once per beat, from facts only.
export function storyCard(beat, facts) {
  const { story } = beat;
  if (!story || !facts) return null;
  const { n, kind, proof, match } = story;
  const foot = `${short(match)}  ·  ${upper(facts.modeLabel)}  ·  ${upper(facts.venue)}`;
  const base = { title: beat.label.toUpperCase(), foot };
  const teams = ["A", "B"].map((t) => ({ name: sideName(facts, t), team: t }));
  if (kind === "courier")
    return {
      ...base,
      kind: "courier",
      name: story.who,
      bot: story.build.bot,
      weapon: story.build.weapon,
      team: story.side,
      rows: [
        ...deeds(n).map((d) => d.split(" ")),
        ...(n.held ? [[String(n.held), "rounds on the point"]] : []),
        [String(n.downs), "times down"],
      ].slice(0, 4),
    };
  if (kind === "upset")
    return {
      ...base,
      kind: "ratings",
      rows: teams.map((t) => ({
        ...t,
        rating: n.ratings[t.team === story.side ? 0 : 1],
        won: t.team === story.side,
      })),
      chance: n.chance,
    };
  if (kind === "streak" || kind === "run-ends" || kind === "first-win")
    return {
      ...base,
      kind: "form",
      name: story.who,
      results: proof.map((p) => p.result),
      foot: `${proof.length} MATCHES  ·  ${proof
        .slice(-4)
        .map((p) => p.match.slice(0, 6).toUpperCase())
        .join("  ")}`,
    };
  if (kind === "build")
    return {
      ...base,
      kind: "build",
      name: `${story.build.bot} + ${story.build.weapon}`,
      rows: [
        ["BEFORE", ...n.before],
        ["TODAY", ...n.today],
      ],
      foot: proof.map((p) => p.match.slice(0, 6).toUpperCase()).join("  "),
    };
  if (kind === "rematch" || kind === "revenge")
    return {
      ...base,
      kind: "series",
      teams: [beat.names.win, beat.names.lose],
      series: n.series,
      foot: proof
        .map(
          (p) => p.match.slice(0, 6).toUpperCase() + " " + scoreText(p.score),
        )
        .join("  ·  "),
    };
  if (facts.coop || !facts.line.length) return null;
  return {
    ...base,
    kind: "worm",
    teams,
    line: facts.line,
    cap: facts.cap,
    end: facts.round,
    final: facts.score,
    ...(kind === "comeback" && {
      mark: { round: n.at, label: `${n.by} DOWN` },
    }),
    ...(facts.decider && { turn: facts.decider }),
  };
}

const width = 900;
function panel(c, card, enter, height) {
  const a = ease(enter);
  c.save();
  c.translate((1 - a) * -200, 0);
  c.globalAlpha = a;
  slab(c, 10, 12, width, height, "#00000055", 0);
  box(c, 0, 0, width, height, "#060e20f2");
  box(c, 0, 0, width, 10, COLORS.red);
  micro(c, 34, 34, Math.max(230, card.title.length * 19 + 40), card.title);
  text(
    c,
    card.foot,
    38,
    height - 26,
    28,
    "#a9b4cc",
    "left",
    "mono",
    width - 76,
  );
}
const teamColor = (team) => (team === "A" ? "#3f8cff" : COLORS.red);

function worm(c, card, t) {
  const h = 560;
  panel(c, card, t * 2.6, h);
  const [x0, y0, w, plot] = [86, 178, 560, 270];
  const max = Math.max(...card.final, 1);
  const X = (r) => x0 + (r / card.end) * w;
  const Y = (v) => y0 + plot - (v / max) * plot;
  for (let v = 0; v <= max; v += Math.max(1, Math.ceil(max / 5))) {
    line(c, x0, Y(v), x0 + w, Y(v), 1, "#ffffff22");
    text(c, String(v), x0 - 16, Y(v) + 11, 32, "#a9b4cc", "right", "mono");
  }
  const reveal = card.settled ? 1 : sm((t - 0.45) / 2.1);
  const until = reveal * card.end;
  for (const [i, { team, name }] of card.teams.entries()) {
    let y = 0;
    c.strokeStyle = teamColor(team);
    c.lineWidth = 9;
    c.lineJoin = "round";
    c.beginPath();
    c.moveTo(X(0), Y(0));
    for (const [round, ...score] of card.line) {
      if (round > until) break;
      c.lineTo(X(round), Y(y));
      y = score[i];
      c.lineTo(X(round), Y(y));
    }
    c.lineTo(X(until), Y(y));
    c.stroke();
    // Level lines share a tip, so the labels sit by final rank instead.
    const other = card.final[1 - i];
    const level = card.final[i] === other;
    const rank = card.final[i] > other || (level && i === 0) ? 0 : 1;
    const ly = y0 + 40 + rank * 160;
    text(c, String(y), x0 + w + 36, ly + 26, 92, teamColor(team));
    for (const [row, part] of upper(name).split(" AND ").slice(0, 2).entries())
      text(
        c,
        part,
        x0 + w + 36,
        ly + 62 + row * 34,
        34,
        COLORS.white,
        "left",
        "bold",
        210,
      );
  }
  if (card.mark && until >= card.mark.round) {
    const at = card.line.findLast(([r]) => r <= card.mark.round);
    const y = Y(Math.max(at[1], at[2]));
    const x = Math.min(X(card.mark.round), x0 + w - 60);
    slab(c, x - 84, y - 62, 150, 44, COLORS.yellow);
    text(c, card.mark.label, x - 5, y - 29, 34, COLORS.black, "center");
  }
  text(c, "ROUND 0", x0, y0 + plot + 44, 30, "#a9b4cc", "left", "mono");
  text(
    c,
    "ROUND " + card.end,
    x0 + w,
    y0 + plot + 44,
    30,
    "#a9b4cc",
    "right",
    "mono",
  );
  c.restore();
}

function ratings(c, card, t) {
  panel(c, card, t * 2.6, 560);
  const top = Math.max(...card.rows.map((r) => r.rating));
  for (const [i, row] of card.rows.entries()) {
    const y = 140 + i * 128;
    const grow = ease((t - 0.35 - i * 0.2) * 1.6);
    const w = 620 * (row.rating / top) * grow;
    text(c, upper(row.name), 40, y, 34, COLORS.white, "left", "bold", 640);
    slab(c, 40, y + 14, w, 58, teamColor(row.team));
    text(c, String(row.rating), 862, y + 64, 66, COLORS.white, "right");
    if (row.won && (card.settled || t > 1.4))
      text(c, "WON", 862, y + 2, 34, COLORS.yellow, "right");
  }
  text(c, card.chance + "%", 40, 476, 108, COLORS.yellow);
  text(
    c,
    "CHANCE BY RATING, BEFORE THE FIRST MOVE",
    280,
    462,
    30,
    COLORS.white,
    "left",
    "mono",
    580,
  );
  c.restore();
}

function form(c, card, t) {
  panel(c, card, t * 2.6, 430);
  text(c, upper(card.name), 40, 168, 74, COLORS.white, "left", "race", 820);
  const shown = card.results.slice(-10);
  const size = 74;
  for (const [i, result] of shown.entries()) {
    const pop = card.settled ? 1 : ease((t - 0.4 - i * 0.14) * 5);
    if (pop <= 0) continue;
    const x = 40 + i * (size + 8);
    const y = 218 + (1 - pop) * 40;
    c.globalAlpha = pop;
    box(c, x, y, size, 104, result === "W" ? COLORS.yellow : COLORS.red);
    text(c, result, x + size / 2, y + 78, 74, COLORS.black, "center");
    c.globalAlpha = 1;
  }
  c.restore();
}

function versusRows(c, card, rows, t) {
  panel(c, card, t * 2.6, 430);
  for (const [i, [label, big, note]] of rows.entries()) {
    const y = 176 + i * 112;
    text(c, upper(label), 40, y, 46, COLORS.white, "left", "bold", 560);
    text(
      c,
      String(big),
      862,
      y + 10,
      96,
      i ? COLORS.white : COLORS.yellow,
      "right",
    );
    if (note) text(c, note, 700, y, 32, "#a9b4cc", "right", "mono", 260);
  }
  c.restore();
}

const series = (c, card, t) =>
  versusRows(
    c,
    card,
    card.teams.map((name, i) => [name, card.series[i]]),
    t,
  );
const build = (c, card, t) =>
  versusRows(
    c,
    card,
    card.rows.map(([label, won, of]) => [label, won, `OF ${of} WON`]).reverse(),
    t,
  );

function courier(c, card, t) {
  panel(c, card, t * 2.6, 560);
  text(c, upper(card.name), 40, 176, 92, COLORS.white, "left", "race", 820);
  text(
    c,
    upper(`${card.bot} + ${card.weapon}`),
    42,
    222,
    30,
    teamColor(card.team),
    "left",
    "mono",
    800,
  );
  for (const [i, [value, ...label]] of card.rows.entries()) {
    const pop = ease((t - 0.45 - i * 0.18) * 4);
    c.globalAlpha = pop;
    const x = 40 + (i % 2) * 420;
    const y = 338 + Math.floor(i / 2) * 134;
    text(c, value, x, y, 118, COLORS.yellow);
    text(
      c,
      upper(label.join(" ")),
      x + 104,
      y - 10,
      34,
      COLORS.white,
      "left",
      "bold",
      290,
    );
    c.globalAlpha = 1;
  }
  c.restore();
}

function next(c, card, t) {
  panel(c, card, t * 2.6, 520);
  text(c, upper(card.headline), 40, 184, 86, COLORS.white, "left", "race", 820);
  for (const [i, row] of card.rows.entries()) {
    const y = 262 + i * 58;
    box(c, 40, y - 28, 12, 34, i ? COLORS.sky : COLORS.yellow);
    text(c, row, 72, y, 38, COLORS.white, "left", "bold", 790);
  }
  c.restore();
}

const drawings = { worm, ratings, form, courier, next, series, build };

// Hal sits on the left of his shot and Pip on the right of hers. The card
// takes the other half. On a small screen that half is too small to read, so
// there the card takes the whole picture.
export function storyGraphic(c, card, t, host, small) {
  if (!card || t < 0.05) return;
  c.save();
  if (small) {
    c.translate(60, 60);
    c.scale(1.7, 1.7);
  } else c.translate(host === "anchor" ? 972 : 60, 140);
  drawings[card.kind](c, card, t);
  c.restore();
}

// The countdown's number, held over the play with the reason under it.
export function rankBadge(c, rank, reason, t, showReason) {
  const a = ease(t * 3.4);
  center(c, 70 - (1 - a) * 400, 210, 1, 0);
  slab(c, 6, 8, 190, 190, "#00000055");
  slab(c, 0, 0, 190, 190, COLORS.red);
  text(c, String(rank), 112, 164, 190, COLORS.white, "center");
  c.restore();
  if (!reason || showReason <= 0) return;
  const r = ease(showReason);
  c.save();
  c.globalAlpha = r;
  c.beginPath();
  c.rect(0, H - 330, W * r, 90);
  c.clip();
  slab(
    c,
    90,
    H - 318,
    Math.min(1500, reason.length * 21 + 90),
    66,
    COLORS.yellow,
  );
  text(c, upper(reason), 130, H - 270, 42, COLORS.black, "left", "bold", 1420);
  c.restore();
}
