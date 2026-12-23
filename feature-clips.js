// A clip points to a recording, never to a new simulation. A recorded
// punchline may also be the best commentary for an existing play.
import { clipKey } from "./clip-link.js";
import { byRank, highlights, isFeature, quoteClip } from "./highlight-picks.js";

export function featureClips(tape, mic) {
  const clips = highlights(tape).filter(isFeature);
  const line = mic && quoteClip(tape, mic.channel, mic.index);
  if (!line) return clips;
  const seq = (mic.channel === "All" ? tape.public : tape.booth)[mic.index].seq;
  const play = clips.find((c) => c.start <= seq && c.end >= seq);
  if (play) {
    Object.assign(play, {
      mic,
      quote: line.quote,
      speaker: line.speaker,
      score: play.score + 10,
    });
  } else if (!clips.some((c) => c.end >= line.start && c.start <= line.end)) {
    clips.push({ ...line, mic });
  }
  return clips.sort(byRank);
}

// Never put dialogue, notes, or credentials in the searchable index.
export function featureIndex(tape, mic) {
  const seats = Object.values(tape.deltas[0].seats);
  return featureClips(tape, mic).map(
    ({ start, end, category, title, round, score, mic }) => {
      const actor = tape.events[end - 1]?.seat;
      return {
        start,
        end,
        category,
        title,
        round,
        score,
        bot: seats.find((a) => a.id === actor)?.bot,
        ...playActor(tape, end),
        ...(mic && { mic }),
      };
    },
  );
}

// Who made the play and how many rivals it took out.
export function playActor(tape, end) {
  const { seat, timeout, disabled } = tape.events[end - 1] ?? {};
  const team = seat?.[0];
  const kos =
    !timeout && Array.isArray(disabled)
      ? disabled.filter((id) => id[0] !== team).length
      : 0;
  return { ...(team && { team }), ...(kos && { kos }) };
}

// A shared cut keeps its original boundaries even if another day's
// rankings change. Only integer frame ranges from this exact tape can play.
export function linkedClip(tape, key) {
  const match = /^(\d{1,4})-(\d{1,4})(?:-(All|Booth)-(\d{1,5}))?$/.exec(key);
  if (!match) return;
  const [, from, to, channel, index] = match;
  const start = Number(from),
    end = Number(to);
  if (end <= 0 || end < start || end > tape.events.length || end - start > 16)
    return;
  const mic = channel && { channel, index: Number(index) };
  return (
    featureClips(tape, mic).find((c) => clipKey(c) === key) ??
    highlights(tape).find((c) => clipKey(c) === key) ?? {
      start,
      end,
      round: tape.events[end - 1].round,
      category: "Replay",
      title: "Match clip",
    }
  );
}
