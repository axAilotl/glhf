import { matchResult } from "./publication.js";
import { WIDTH, HEIGHT } from "./board.js";
import { boardArt } from "./community-board.js";
import { genres } from "./foundry/recipes.js";
import { formatName } from "./roster.js";
import { themes } from "./themes.js";

export const escapeText = (value) =>
  value.replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, " ").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );

// Card copy is an allowlist. Captions and the team transcript are for
// playback, never for an embed. No match simulation or AI is needed.
export function cardDetails({ kind, title, data, auto }, { clip, step }) {
  const count = data.events?.length;
  const action = step
    ? "Action " + step
    : count + (count === 1 ? " action" : " actions");
  if (kind === "map")
    return {
      badge: "Custom map",
      headline: title,
      kicker: data.mode ? genres[data.mode] : "Solo delivery",
      result: (data.width ?? WIDTH) + " × " + (data.height ?? HEIGHT),
      venue: themes[data.theme]?.label,
      board: data,
    };
  const { board, bot, goal, layout } = data.initial;
  if (!board?.mode)
    return {
      badge: "Solo replay",
      headline: title,
      kicker: bot + "  /  " + goal,
      result: action,
      venue: layout,
      bot,
    };
  const seats = Object.values(data.deltas[0].seats);
  const format =
    formatName(board.mode, seats.length / 2) + "  /  " + genres[board.mode];
  const event = data.events[(clip?.end || step || count) - 1];
  const actor = seats.find((a) => a.id === event?.seat) ?? seats[0];
  if (clip)
    return {
      badge: "Highlight",
      headline: clip.title === "Match clip" ? title : clip.title,
      kicker: "Round " + clip.round + "  /  " + clip.category,
      result: format,
      venue: board.title,
      bot: actor.bot,
    };
  // Read the last change to each scoreboard field from the capture.
  // Share the title formatter, including Escort's two-part bus result.
  const last = (key) => data.deltas.findLast((frame) => key in frame)?.[key];
  const outcome =
    last("phase") === "ended"
      ? matchResult({
          mode: board.mode,
          winner: last("winner"),
          score: last("score"),
          aboard: last("aboard"),
        })
      : null;
  const suffix = " · " + outcome;
  return {
    badge: auto ? "Agent Arena" : "Match replay",
    headline:
      auto && outcome && title.endsWith(suffix)
        ? title.slice(0, -suffix.length)
        : title,
    kicker: format,
    result: step ? action : outcome || action,
    venue: board.title,
    bot: actor.bot,
  };
}

const ink = "#1a1c1a",
  paper = "#fffdf4",
  orange = "#ff5a20";
const width = (text, metrics) =>
  [...text].reduce((total, c) => total + (metrics[c] ?? 1000), 0) / 1000;

// Wrap to the actual advances of the bundled face. A single long token
// must never push another line or the art out of the frame.
function linesFor(title, metrics) {
  const text = title.toUpperCase().replace(/\s+/g, " ").trim();
  const parts = text.split(" · ");
  if (parts.length === 2 && parts.every((p) => p && width(p, metrics) < 12))
    return parts;
  const vs = text.indexOf(" VS ");
  if (vs > 0) return [text.slice(0, vs), text.slice(vs + 1)];
  if (width(text, metrics) < 6.2) return [text];
  const words = text.split(" ");
  let best = [text],
    cost = Infinity;
  for (let i = 1; i < words.length; i++) {
    for (let j = i + 1; j <= words.length; j++) {
      const lines = [words.slice(0, i), words.slice(i, j), words.slice(j)]
        .map((a) => a.join(" ").replace(/(^· | ·$)/g, ""))
        .filter(Boolean);
      const longest = Math.max(...lines.map((line) => width(line, metrics)));
      const score = longest + (lines.length === 3 ? 2.6 : 0);
      if (score < cost) {
        best = lines;
        cost = score;
      }
    }
  }
  return best;
}

export function cardSvg(details, assets) {
  const { badge, headline, kicker, result, venue, bot, board } = details;
  const text = (x, y, content, size, max, color = paper, bold = false) => {
    const metrics = bold ? assets.headline : assets.label;
    const label = content.toUpperCase();
    const fit = Math.min(size, max / width(label, metrics));
    const face = bold
      ? 'font-family="Barlow Condensed" font-weight="900" font-style="italic"'
      : 'font-family="Barlow" font-weight="700"';
    return `<text x="${x}" y="${y}" fill="${color}" font-size="${fit}" ${face}>${escapeText(label)}</text>`;
  };
  const printable = headline
    .normalize("NFC")
    .replace(/[^ -~\u00a0-\u00ff…’‘“”–—]/gu, "")
    .trim();
  const lines = linesFor(printable || badge, assets.headline);
  const size = Math.min(
    136,
    235 / (lines.length - 0.23),
    606 / Math.max(...lines.map((l) => width(l, assets.headline))),
  );
  const first = 340 - (lines.length - 1) * size * 0.47 + size * 0.34;
  const type = lines
    .map((line, i) =>
      text(58, first + i * size * 0.94, line, size, 606, paper, true),
    )
    .join("");
  const resultWidth = Math.min(
    354,
    width(result.toUpperCase(), assets.headline) * 45,
  );
  const venueX = 64 + resultWidth + 49;
  const illustration = board
    ? `<g transform="translate(667 186) scale(1.01)">${boardArt(board)}</g>`
    : `<ellipse cx="932" cy="530" rx="196" ry="28" fill="#5f240d" opacity=".32"/>
       <image x="669" y="80" width="522" height="490" xlink:href="${assets.art[bot]}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <pattern id="dots" width="13" height="13" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="2" fill="#892c10" opacity=".28"/></pattern>
    <pattern id="hatch" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="skewX(-26)"><rect width="8" height="16" fill="${orange}"/></pattern>
  </defs>
  <rect width="1200" height="630" fill="${ink}"/>
  <path d="M838 0H1200V630H641Z" fill="${orange}"/>
  <path d="M838 0H1200V366L680 507Z" fill="url(#dots)"/>
  <path d="M1200 40V126L692 435ZM1200 160V182L725 422ZM1200 399V535L715 459Z" fill="#ff8b43"/>
  <path d="M817 0H827L630 630H620Z" fill="${orange}"/>
  <path d="M830 48H1113V92H817Z" fill="${ink}"/>
  <path d="M847 60L863 70L847 80Z" fill="${orange}"/>
  ${text(879, 80, badge, 30, 219, paper, true)}
  <g transform="translate(60,40) scale(1.55)">${assets.mark}</g>
  ${text(144, 102, "GLHF", 72, 171, paper, true)}
  <path d="M300 59V99" stroke="#72746e" stroke-width="2"/>
  ${text(324, 76, "Good Luck,", 21, 154)}
  ${text(324, 99, "Have Fun", 21, 154)}
  <path d="M62 180H107L100 202H55Z" fill="url(#hatch)"/>
  ${text(121, 201, kicker, 30, 538, orange)}
  ${type}
  <path d="M62 495H601" stroke="#545651" stroke-width="2"/>
  ${text(60, 564, result, 45, 354, orange, true)}
  <path d="M${venueX - 23} 536V563" stroke="#72746e" stroke-width="2"/>
  ${text(venueX, 561, venue, 29, 580 - venueX)}
  ${illustration}
</svg>`;
}
