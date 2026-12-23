// Keeps a replay on its plan. Every drawing costs time, and on a slow machine
// that adds up, so the time a frame stays is counted from when Play was
// pressed and not from the frame before it. Time is made up on the way between
// the plays: quiet frames whose turn has passed share one drawing. A play is
// always drawn, and always gets its full time. No timers and no DOM.
import { pace } from "./replay-plan.js";

// Drawing more often than this shows nothing more. Steps that fall in between
// still play, in one go.
const drawMs = 50;
// Further behind than this the tab was asleep. Carry on instead of racing.
const asleep = 3000;

// `last` is the frame the replay ends on and `voiced` holds the frames with a
// line. `now` is always the time on the viewer's clock, in ms.
export function replayClock(
  { entries, starts, total },
  { last, speed, voiced },
) {
  // When the plan would have begun for the count to be right, or nothing
  // before the first frame and after a stop.
  let zero = null;
  const planned = (now) => (now - zero) * speed;
  return {
    get counting() {
      return zero !== null;
    },
    // A pause, a seek or a wait for a voice is not lost time. The next frame
    // starts the count again.
    stop() {
      zero = null;
    },
    // The last of the frames that share a drawing with frame `i`.
    through(i, now) {
      if (zero !== null && planned(now) - starts[i] > asleep * speed)
        zero = null;
      const until = Math.max(
        starts[i] + drawMs * speed,
        zero === null ? 0 : planned(now),
      );
      for (; i < last; i++) {
        const { size, gate, ms } = entries[i];
        if (size || gate || voiced.has(i) || entries[i + 1].size) break;
        if (starts[i] + ms >= until) break;
      }
      return i;
    },
    // How long the drawing of frames `from` to `to` stays up, and how fast the
    // steps on it have to run.
    stay(from, to, now) {
      zero ??= now - starts[from] / speed;
      const { size, rate, ms } = entries[to];
      if (size) return { ms: ms / speed, tempo: speed * rate };
      const steps = entries
        .slice(from, to + 1)
        .reduce((n, entry) => n + entry.ms * entry.rate, 0);
      const left = zero + (starts[to] + ms) / speed - now;
      const time = Math.max(left, steps / pace.walkRate / speed);
      return { ms: time, tempo: Math.max(speed, steps / time) };
    },
    // How far into the plan the viewer is while frame `i` is up.
    position(i, now) {
      const ends = i < last ? starts[i + 1] : total;
      return zero === null
        ? starts[i]
        : Math.max(starts[i], Math.min(ends, planned(now)));
    },
  };
}
