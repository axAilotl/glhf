// A knock-out is its own event on the same clock as the blow that did it, so
// the picture, the sound and the camera agree on when it happens. It covers
// every unit that a list of effects marks out, once.
import { hitsAt } from "./effect-timing.js";

// `by` is the team of whoever acted. It gets the credit, unless it hit its own.
export function knockOuts(effects, teamOf = () => null, by = null) {
  const seen = new Set();
  return effects.flatMap((e) => {
    const down = e.hits ?? (e.out ? [e] : []);
    return down.flatMap(({ id, at, out }) => {
      if (!out || seen.has(id)) return [];
      seen.add(id);
      const from = e.from ?? e.at;
      const team = teamOf(id);
      return [
        {
          kind: "ko",
          wait: hitsAt(e),
          id,
          at,
          from,
          team,
          by: by === team ? null : by,
        },
      ];
    });
  });
}
