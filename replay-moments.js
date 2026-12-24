import { scored } from "./frame-facts.js";

// The steps of a recording worth jumping to. `blind` is the label for somebody
// who has not seen the result yet. A player's note is their own words, and can
// tell how the match ends.
export function replayMoments(frames) {
  return frames.flatMap((s, index) => {
    const before = frames[index - 1],
      e = s.lastEvent;
    let label, blind;
    if (!e) label = "Start";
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
