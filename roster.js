import {
  isCoop,
  isRumble,
  isSquad,
  rumbleRoom,
  squadSizes,
} from "./modes/scenarios.js";
// Every seat list, format label and turn order comes from here. Seat lists
// alternate teams because stored rooms and recordings key seats by index.
export const teamSizes = [1, 2, 3];
// In a rumble every robot is its own side, and the letter is the side. The team
// size is then the number of players.
export const sides = [..."ABCDEFGHIJKL"];
export const rumbleSizes = sides.slice(1).map((_, i) => i + 2);
// Six shapes serve twelve rumble seats. The letter beside each tells them apart.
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
  C1: "◆",
  D1: "▲",
  E1: "★",
  F1: "✚",
  G1: "●",
  H1: "■",
  I1: "◆",
  J1: "▲",
  K1: "★",
  L1: "✚",
};
// The sides on the scoreboard, in the order every list names them. Co-op scores
// carry A and B too.
export const sidesOf = (mode, seats) =>
  sides.slice(0, isRumble(mode) ? seats : 2);
// The team sizes a mode is played at, and the one that a seat count makes.
export const sizesFor = (mode) =>
  isRumble(mode) ? rumbleSizes : isSquad(mode) ? squadSizes : teamSizes;
export const sizeFor = (mode, seats) =>
  isRumble(mode) || isCoop(mode) ? seats : seats / 2;
// The robots of a match. Practice can leave seats empty (practice-room.js).
export const present = (seats) => seats.filter((a) => !a.empty);
const rival = (team) => (team === "A" ? "B" : "A");

function alternate(first, teamSize) {
  return teamSizes
    .slice(0, teamSize)
    .flatMap((n) => [first + n, rival(first) + n]);
}
export function rosterFor(mode, teamSize = 2) {
  if (isRumble(mode)) return sidesOf(mode, teamSize).map((side) => side + 1);
  if (isSquad(mode))
    return Array.from(
      { length: squadSizes.includes(teamSize) ? teamSize : 4 },
      (_, i) => "A" + (i + 1),
    );
  return mode === "escort" ? ["A1", "A2"] : alternate("A", teamSize);
}
// Teams swap the opening activation each round, except in fixed-order duels
// and co-op. In a rumble this is the first round. What follows depends on who is
// still in (modes/rumble.js).
export function turnOrder(mode, seats, opener, round) {
  if (isCoop(mode)) {
    const ids = rosterFor(mode, seats);
    return opener === "A" ? ids : ids.reverse();
  }
  if (isRumble(mode)) {
    const ids = rosterFor(mode, seats);
    const first = sides.indexOf(opener);
    return [...ids.slice(first), ...ids.slice(0, first)];
  }
  const swap = seats > 2 && round % 2 === 0;
  return alternate(swap ? rival(opener) : opener, sizeFor(mode, seats));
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
  const played = mode ?? state?.mode ?? board?.mode ?? generate?.mode;
  if (isRumble(played)) {
    if (duel || !rumbleSizes.includes(teamSize ?? 4))
      throw Error("Choose a rumble of 2 to 12 players.");
    return teamSize ?? 4;
  }
  if (isSquad(played)) {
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
// The footprint a scenario is played on. A rumble takes the smallest one with
// room for its players.
export const footprintFor = (mode, teamSize) =>
  isRumble(mode)
    ? Object.keys(rumbleRoom).find((size) => rumbleRoom[size] >= teamSize)
    : "large";
// Explains why this board can't host the format. Null means it can.
export function formatProblem(board, teamSize) {
  if (isRumble(board.mode)) {
    if (!rumbleSizes.includes(teamSize))
      return "Choose a rumble of 2 to 12 players.";
    const room = rumbleRoom[board.size];
    return teamSize > room
      ? `This map has room for ${room} players. Choose a bigger footprint.`
      : null;
  }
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
  if (isRumble(mode)) return teamSize + "P rumble";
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
  const crew = (seats) => {
    const names = seats.map((a) => a.model?.family || a.name);
    if (names.length > 2) return clip(names[0], 14) + " +" + (names.length - 1);
    const cap = s.seats.length === 4 ? 8 : 15;
    return names.map((name) => clip(name, cap)).join(" + ");
  };
  if (isRumble(s.mode) && s.seats.length > 2) return crew(s.seats);
  const team = (t) =>
    s.fixture && !isRumble(s.mode)
      ? clip(s.fixture["team" + t], 17)
      : crew(s.seats.filter((a) => a.team === t));
  return isCoop(s.mode) ? team("A") : team("A") + " vs " + team("B");
}
