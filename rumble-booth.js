// What Hal says about a Royal Rumble alone: who is down and who is out, when
// the area closes, and how it ended. The booth sees seat codes for names, so
// every line keeps them few.
import { closing, spotsIn, stillIn } from "./modes/rumble.js";
import { counted, named, taken, wentOut } from "./side-facts.js";

export const areaReplies = [
  "The lease got shorter, Hal. Nobody read the small print.",
  "Open plan was a mistake. Now it's a closet.",
  "Facilities needs the space back, apparently.",
];

const small = ["No", "One", "Two", "Three"];
const robots = (n) => small[n] + " robot" + (n === 1 ? "" : "s");

// In a rumble the closing floor takes robots too, and nobody gets the credit
// for those. `area` is the news of the next area, if this step has it too.
export function rumbleKnockOut(s, before, area) {
  const { disabled = [] } = s.lastEvent;
  const lost = taken(s);
  const struck = s.seats.filter(
    (a, i) =>
      before.seats[i].hp && disabled.includes(a.id) && !lost.includes(a),
  );
  const both = struck.length && lost.length;
  const most = area && both ? 1 : area || both ? 2 : 3;
  const last = (list) =>
    list.length === 1 && list[0].out && !(area && both)
      ? " No redeploys left."
      : "";
  const lines = [];
  // Name who did it, or the host makes up a cause of its own.
  const { seat, action } = s.lastEvent;
  const by =
    ["use", "use_utility", "shove"].includes(action) &&
    !area &&
    !both &&
    struck.length === 1 &&
    struck[0].id !== seat &&
    s.seats.find((a) => a.id === seat);
  if (by) lines.push(`${by.name} knocks out ${struck[0].name}.${last(struck)}`);
  else if (struck.length)
    lines.push(
      `${named(struck, most)} ${struck.length > 1 ? "are" : "is"} down.${last(struck)}`,
    );
  if (lost.length)
    lines.push(`The closing floor takes ${named(lost, most)}.${last(lost)}`);
  if (!lines.length) return;
  const left = stillIn(s).length;
  const room = !area && !both;
  if (room && left < 4 && s.phase !== "ended" && wentOut(before, s).length)
    lines.push(robots(left) + " still in.");
  if (area) lines.push(area);
  return lines.join(" ");
}

// The next area, on the step that announces it.
export function areaNews(s, before) {
  if (!s.lastEvent.announcement) return;
  const next = closing(s);
  if (!next || closing(before)) return;
  const open = spotsIn(s.board, next).length;
  // The area of a round holds as it closes.
  const { end } = s.board.schedule[s.board.schedule.indexOf(next) - 1];
  return `The floor closes in as round ${end + 1} ends. ${open === 1 ? "One spot stays" : open + " spots stay"} open.`;
}

// Calls that can't wait their turn: they come at the bell, when the round has
// often had its line already.
export const pressing = ({ lastEvent: { closed, announcement } }) =>
  !!(closed || announcement);
// How many of those are still to come, so that there is room for them.
export const pressingLeft = ({ board: { schedule }, round }) =>
  schedule
    .slice(1)
    .flatMap(({ notice }, i) => [notice > round, schedule[i].end + 1 >= round])
    .filter(Boolean).length;

// How it ended, with the places as the engine gave them.
export function rumbleResult(s) {
  const first = s.seats.filter((a) => a.place === 1);
  const second = s.seats.filter((a) => a.place === 2);
  const [winner] = first;
  const score = s.score[winner.team];
  const points = counted(score, "point");
  const together = stillIn(s).length ? "" : "The last robots go out together. ";
  if (s.winner === "draw")
    return `${together}It ends in a draw between ${named(first)}, on ${points} each.`;
  if (stillIn(s).length === 1)
    return `${winner.name} is the last robot standing, with ${points}.`;
  if (score === s.score[second[0].team])
    return `${together}${winner.name} wins. ${named(second, together ? 1 : 3)} ${second.length > 1 ? "have" : "has"} ${points} too, but went down more often.`;
  return `${together || "Time is up. "}${winner.name} wins with ${points}.`;
}
export const rumbleClosers = [
  "One winner, and a very long line at the repair desk.",
  "Finally, somebody gets the elevator to themselves.",
  "Put the trophy on expenses, Hal.",
  "Everybody else, please collect your parts by the door.",
];
