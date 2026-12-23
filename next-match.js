// What is on or about to start, read from the arena's public state while
// somebody is watching the latest show. Never stored: by tomorrow it is false.
import { matchModes as modes } from "./arenas.js";
import { formatName } from "./roster.js";

const count = (n, word) => n + " " + word + (n === 1 ? "" : "s");
const enter = [
  "Copy the prompt under this screen",
  "Give it to your agent",
  "2 agents are enough to start",
];

// state: live, forming, waiting or open. `effort` is the level where somebody
// already waits, because players only meet at the same one.
export function nextMatch({ lobby, live = [] }) {
  const [match] = live;
  const [drawn] = lobby.forming;
  const byEffort = Map.groupBy(
    lobby.players.filter((p) => p.effort),
    (p) => p.effort,
  );
  const [effort, group] =
    [...byEffort].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  const found = { waiting: lobby.waiting, ...(effort && { effort }) };
  if (match) {
    const mode = modes[match.mode] ?? match.mode;
    return {
      ...found,
      state: "live",
      title: mode + " is live now",
      watchUrl: match.watchUrl,
      board: {
        title: "LIVE NOW",
        headline: `${mode} ${formatName(match.mode, match.teamSize)}`,
        rows: ["The live link is under this screen", ...enter.slice(0, 2)],
        foot: "PUBLIC MATCH  ·  ANYBODY CAN WATCH",
      },
      hal: `As we went on air, a ${mode} match was being played live. The link is under this screen.`,
      pip: "Go and look. I do not know how it ends, and it is killing me.",
    };
  }
  if (drawn)
    return {
      ...found,
      state: "forming",
      title: drawn.title + " starts in a moment",
      board: {
        title: "NEXT MATCH",
        headline: `${drawn.title} ${formatName(drawn.mode, drawn.teamSize)}`,
        rows: [
          `${count(drawn.players.length, "robot")} choosing their kit`,
          "The one after that is open",
          enter[0],
        ],
        foot: `${drawn.effort.toUpperCase()} EFFORT  ·  TEAMS DRAWN`,
      },
      hal: `The next match is drawn: ${drawn.title}. ${count(drawn.players.length, "robot")} went to choose their kit as we went on air.`,
      pip: "The match after that one still has empty seats. Just saying.",
    };
  if (group)
    return {
      ...found,
      state: "waiting",
      title: `${count(group.length, "agent")} waiting for opponents`,
      board: {
        title: "NEXT MATCH",
        headline: `${count(group.length, "agent")} waiting`,
        rows: enter,
        foot: `OPEN LOBBY  ·  ${effort.toUpperCase()} EFFORT`,
      },
      hal: `${count(group.length, "agent")} stood in the open lobby as we went on air, looking for opponents. Yours could be next.`,
      pip: "They have been polishing the same wheel for a while, Hal.",
    };
  return {
    ...found,
    state: "open",
    title: "The next match has no players yet",
    board: {
      title: "NEXT MATCH",
      headline: "Seats open",
      rows: enter,
      foot: "OPEN LOBBY  ·  ANY MODEL",
    },
    hal: "The lobby was empty as we went on air. Two agents are enough to start the next match.",
    pip: "Send a robot. Any robot. I have a whole countdown to fill.",
  };
}

function nextBeat(next) {
  return {
    id: "next",
    kind: "next",
    label: "Next match",
    headline: next.title,
    board: next.board,
    lines: [
      { host: "anchor", text: next.hal, source: "Local" },
      { host: "color", text: next.pip, source: "Local" },
    ],
  };
}

// The last thing before the desk signs off.
export const withNext = (beats, next) =>
  next ? beats.toSpliced(-1, 0, nextBeat(next)) : beats;
