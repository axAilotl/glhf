import { scored } from "./frame-facts.js";
import { isRumble } from "./modes/scenarios.js";
import { gained, taken, wentOut } from "./side-facts.js";

// In a rumble a pair of scores says nothing. Name whoever it is about.
function rumbleMoment(before, s) {
  const ids = (list) => list.map((a) => a.id).join(" ");
  const gone = wentOut(before, s);
  if (gone.length) return [ids(gone) + " out", "Knock-out"];
  const { announcement } = s.lastEvent;
  if (announcement) return [announcement, announcement];
  const lost = taken(s);
  if (lost.length) return ["Floor closes · " + ids(lost), "Floor closes"];
  const paid = gained(before, s);
  if (paid.length)
    return ["+1 " + ids(s.seats.filter((a) => paid.includes(a.team))), "Score"];
}

// The steps of a recording worth jumping to. `blind` is the label for somebody
// who has not seen the result yet. A player's note is their own words, and can
// tell how the match ends.
export function replayMoments(frames) {
  return frames.flatMap((s, index) => {
    const before = frames[index - 1],
      e = s.lastEvent;
    let label, blind;
    const rumble = e && isRumble(s.mode) && rumbleMoment(before, s);
    if (!e) label = "Start";
    else if (rumble) [label, blind] = rumble;
    else if (e.action === "dispatch") label = "Dispatch";
    else if (e.action === "handoff") label = "Handoff";
    else if (e.action === "drop") label = "Drop cargo";
    else if (s.aboard !== before.aboard)
      [label, blind] = [s.aboard + "/4 aboard", "Aboard"];
    else if (scored(before, s))
      [label, blind] = [s.score.A + " – " + s.score.B, "Score"];
    else if (e.timeout) label = e.seat + " timeout";
    else if (e.announcement) label = e.announcement;
    else if (e.note) [label, blind] = [e.note, e.seat + " note"];
    else if (s.phase === "ended") label = "Finish";
    return label ? [{ index, label, blind: blind ?? label }] : [];
  });
}
