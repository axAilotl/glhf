import { isCoop, isSquad, squadSizes } from "./modes/scenarios.js";
// Every seat list, format label and turn order comes from here. Seat lists
// alternate teams because stored rooms and recordings key seats by index.
export const teamSizes = [1, 2, 3];
export const seatShapes = {
  A1: "●",
  B1: "■",
  A2: "◆",
  B2: "▲",
  A3: "★",
  B3: "✚",
  A4: "▲",
  A5: "■",
  A6: "✚",
};
const rival = (team) => (team === "A" ? "B" : "A");

function alternate(first, teamSize) {
  return teamSizes
    .slice(0, teamSize)
    .flatMap((n) => [first + n, rival(first) + n]);
}
export function rosterFor(mode, teamSize = 2) {
  if (isSquad(mode))
    return Array.from(
      { length: squadSizes.includes(teamSize) ? teamSize : 4 },
      (_, i) => "A" + (i + 1),
    );
  return mode === "escort" ? ["A1", "A2"] : alternate("A", teamSize);
}
// Teams swap the opening activation each round, except in fixed-order duels
// and co-op.
export function turnOrder(mode, seats, opener, round) {
  if (isCoop(mode)) {
    const ids = rosterFor(mode, seats);
    return opener === "A" ? ids : ids.reverse();
  }
  const swap = seats > 2 && round % 2 === 0;
  return alternate(swap ? rival(opener) : opener, seats / 2);
}

// Accepts a teamSize, the original duel flag, or both when they agree. Rooms
// stored before teamSize existed carry only the flag.
export function teamSizeOf({
  teamSize,
  duel,
  mode,
  state,
  board,
  generate,
} = {}) {
  if (isSquad(mode ?? state?.mode ?? board?.mode ?? generate?.mode)) {
    if (duel || !squadSizes.includes(teamSize ?? 4))
      throw Error("Choose a co-op squad of 4, 5 or 6.");
    return teamSize ?? 4;
  }
  if (teamSize == null) return duel === true ? 1 : 2;
  if (!teamSizes.includes(teamSize))
    throw Error("Choose a teamSize of 1, 2 or 3.");
  if (duel != null && (duel === true) !== (teamSize === 1))
    throw Error("Use either teamSize or duel.");
  return teamSize;
}
// Explains why this board can't host the format. Null means it can.
export function formatProblem(board, teamSize) {
  if (isSquad(board.mode))
    return squadSizes.includes(teamSize)
      ? null
      : "Choose a co-op squad of 4, 5 or 6.";
  if (!teamSizes.includes(teamSize))
    return "Choose a competitive team size of 1, 2 or 3.";
  if (teamSize === 2) return null;
  if (teamSize === 1)
    return board.mode === "hill" &&
      board.size === "compact" &&
      board.recipe === "packing"
      ? null
      : "Duels use compact Packing Slip meetings.";
  if (board.mode === "escort")
    return "Last Bus is for two players. Choose another mode for 3v3.";
  return board.size === "compact"
    ? "3v3 needs a large map. Choose a bigger footprint or play 2v2."
    : null;
}
export function formatName(mode, teamSize = 2) {
  if (isSquad(mode)) return (teamSize >= 4 ? teamSize : 4) + "P co-op";
  return mode === "escort" ? "Co-op" : teamSize + "v" + teamSize;
}

// Who plays whom, short enough for a title.
export function matchUp(s) {
  const clip = (value, length) =>
    value.length > length
      ? value.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, "") + "…"
      : value;
  // Six names leave four characters each. Lead with one and count the rest.
  const team = (t) => {
    if (s.fixture) return clip(s.fixture["team" + t], 17);
    const names = s.seats
      .filter((a) => a.team === t)
      .map((a) => a.model?.family || a.name);
    if (names.length > 2) return clip(names[0], 14) + " +" + (names.length - 1);
    const cap = s.seats.length === 4 ? 8 : 15;
    return names.map((name) => clip(name, cap)).join(" + ");
  };
  return isCoop(s.mode) ? team("A") : team("A") + " vs " + team("B");
}

export const hostedSeats = [...rosterFor("hill", 3), "A4", "A5", "A6"];
export const hostedSizes = [...teamSizes, ...squadSizes];
