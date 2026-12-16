export const dailyPath = "/community/highlights/daily";

// A shared cut always uses the public recording's URL, even when played
// as part of a show. Keep URL generation independent of the game engine.
export function clipKey({ start, end, mic }) {
  return start + "-" + end + (mic ? "-" + mic.channel + "-" + mic.index : "");
}

export function clipLink(replay, clip) {
  return replay.split(/[?#]/, 1)[0] + "?clip=" + clipKey(clip);
}
