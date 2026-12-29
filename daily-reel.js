import { featureClips, playActor } from "./feature-clips.js";
import { isFeature } from "./highlight-picks.js";
import { matchFacts } from "./match-facts.js";
import { isRumble } from "./modes/scenarios.js";
import { topPlays, weighPlay } from "./top-plays.js";

// Most days need just the five selected recordings. Score older, unindexed
// matches three at a time, without retaining a day's worth of large tapes.
export async function dailyReel(matches, read, progress = () => {}) {
  const rows = matches.map(({ id, picks }) => ({
    id,
    url: "/replay/" + id,
    picks: picks?.filter(isFeature) ?? null,
    mic: picks?.find((p) => p.mic)?.mic,
  }));
  const archive = rows.filter((r) => r.picks === null);
  let missing = 0;
  const cache = new Map();
  async function load(row) {
    if (cache.has(row)) return cache.get(row);
    try {
      const tape = await read(row.id);
      // The facts weigh a play by the score of two sides. A rumble's plays keep
      // the rank of the move itself.
      const facts = isRumble(tape.initial.board.mode) ? null : matchFacts(tape);
      const clips = featureClips(tape, row.mic).map((clip) =>
        weighPlay(clip, facts, playActor(tape, clip.end)),
      );
      const value = { tape, clips };
      cache.set(row, value);
      if (cache.size > 10) cache.delete(cache.keys().next().value);
      return value;
    } catch {
      missing++;
      row.picks = [];
    }
  }
  for (let i = 0; i < archive.length; i += 3) {
    progress(i, archive.length);
    await Promise.all(
      archive.slice(i, i + 3).map(async (row) => {
        row.picks = (await load(row))?.clips ?? [];
      }),
    );
  }
  // A listing can disappear, or a newer editor may score an old play
  // differently. Refill empty slots using the remaining public recordings.
  let reel;
  const resolved = new Map();
  while (true) {
    const winners = topPlays(
      rows.flatMap((row) =>
        row.picks.map((clip) => ({ row, clip, url: row.url })),
      ),
    );
    const needed = [...new Set(winners.map((w) => w.row))].filter(
      (row) => !resolved.has(row),
    );
    if (!needed.length) {
      reel = winners.map(({ row, url, clip }) => ({
        url,
        tape: resolved.get(row),
        clip,
      }));
      break;
    }
    for (let i = 0; i < needed.length; i += 3)
      await Promise.all(
        needed.slice(i, i + 3).map(async (row) => {
          const record = await load(row);
          if (record) {
            row.picks = record.clips;
            resolved.set(row, record.tape);
          }
        }),
      );
  }
  return { reel, count: matches.length - missing, missing };
}
