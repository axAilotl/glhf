// Public playback has no lobby, live game polling, or room controls.
import { daily, returnToPreviousPage } from "./navigation.js";
import { installMixer } from "./mixer.js";
import { linkedClip } from "./feature-clips.js";
import { openClipTitle } from "./highlight-picks.js";
import { dailyReel } from "./daily-reel.js";
import { validDay } from "./highlight-index.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { watchMatch } from "./match-replay.js";
import { matchModes as modes } from "./arenas.js";
import { likeButton } from "./reaction.js";
import { matchUp } from "./roster.js";
import { $, modal, show } from "./ui.js";

const query = new URLSearchParams(location.search);
const highlights = daily || query.has("clip");
const day = validDay(query.get("day")) ? query.get("day") : null;
const back =
  "/community?kind=" +
  (highlights ? "highlight" : "replay") +
  (daily && day ? "&day=" + day : "");

installMixer();
$("#close").onclick = () => modal.close();
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.close();
});
function exit() {
  if (!returnToPreviousPage()) location.replace(back);
}

async function read(path) {
  const res = await fetch(path);
  if (!res.ok) throw Error("Recording unavailable");
  return res.json();
}
// The Arena names its replays after the result. Don't tell before Play.
function pageTitle(item, tape, clip) {
  if (clip) return openClipTitle(clip);
  if (!item.auto) return item.title;
  const [first] = matchFrames(tape);
  return matchUp(first) + " · " + modes[first.mode];
}
async function start() {
  const main = $("main");
  main.innerHTML =
    '<p id="cut-progress" aria-live="polite">Loading recording…</p>';
  if (daily) {
    const { matches } = await read(
      "/api/highlights" + (day ? "?day=" + day : ""),
    );
    const { reel } = await dailyReel(
      matches,
      async (id) => {
        const record = await read("/api/share/replay/" + id);
        if (!record.auto || record.data?.id !== id)
          throw Error("Missing Arena capture");
        return normalizeMatchTape(record.data);
      },
      (done, total) => {
        $("#cut-progress").textContent =
          "Reviewing archived matches · " + done + " / " + total;
      },
    );
    if (!reel.length) throw Error("No plays on this day");
    watchMatch(reel[0].tape, exit, { url: reel[0].url, reel });
    return;
  }
  const path = location.pathname.replace(/\/$/, "");
  const item = await read("/api/share" + path);
  const tape = normalizeMatchTape(item.data);
  const url = location.origin + path;
  const clip = query.has("clip") && linkedClip(tape, query.get("clip"));
  document.title = pageTitle(item, tape, clip) + " · Community · GLHF";
  if (item.auto) {
    const link = document.createElement("a");
    link.href = "/community?research=" + tape.id;
    link.textContent = "Analysis";
    link.className = "study-link";
    $("#sound").before(link);
  }
  $("#sound").before(likeButton());
  watchMatch(tape, exit, {
    url,
    step: Number(query.get("at")),
    ...(clip && { reel: [{ tape, url, clip }] }),
  });
}
start().catch(() => {
  $("main").innerHTML = "";
  show(
    "Couldn’t open this recording",
    '<a class="outline" href="' + back + '">Back to Community</a>',
  );
  modal.addEventListener("close", exit, { once: true });
});
