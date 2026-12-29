// What a broadcast shows over the board besides the play: the match-up before
// it starts, how fast time is passing, the round as it turns, and that a play is
// on for the second time.
import { ChevronsRight, Play, RotateCcw } from "lucide";
import { matchModes } from "./arenas.js";
import { opener } from "./broadcast.js";
import { declaredModel } from "./arena-public.js";
import { badge } from "./match-hud.js";
import { deciding } from "./match-outcome.js";
import { carryLead } from "./modes/ctf.js";
import { chassisLabel } from "./drives.js";
import { isCoop, isRumble } from "./modes/scenarios.js";
import { pace as timing } from "./replay-plan.js";
import { present } from "./roster.js";
import { icon, safe } from "./ui.js";
import "./replay-cards.css";

const player = (
  a,
) => `<li class="side-${a.team}">${badge(a.id)}<span><b>${safe(a.name)}</b>
  ${a.model ? `<small>${safe(declaredModel(a.model).label)}</small>` : ""}
  <small>${safe([chassisLabel(a.bot), a.weapon, a.utility].join(" · "))}</small></span></li>`;

function opening(s) {
  const team = (id) =>
    `<ul class="side-${id}">${present(s.seats)
      .filter((a) => a.team === id)
      .map(player)
      .join("")}</ul>`;
  // Nobody shares a side in a rumble, so it is one list.
  const sides = isRumble(s.mode)
    ? `<ul class="card-field${present(s.seats).length > 4 ? " crowded" : ""}">${present(s.seats).map(player).join("")}</ul>`
    : isCoop(s.mode)
      ? team("A")
      : team("A") + "<strong>vs</strong>" + team("B");
  return `<small>${safe(s.board.title || s.board.layout)}</small>
    <h3>${safe(matchModes[s.mode])}</h3>
    <div class="card-teams">${sides}</div>
    <p>${safe(opener(s)[0])}</p>
    <button data-match-tool="start">${icon(Play)}Play</button>`;
}

// As it stands, a level Capture goes to the closest carry.
function lastRound({ mode, score, bestCarry }) {
  const closest =
    mode === "ctf" && score.A === score.B && carryLead({ bestCarry });
  return "Last round" + (closest ? ` · Team ${closest} closest` : "");
}

export function replayCards(frame) {
  const card = document.createElement("section");
  card.className = "replay-card";
  const pace = document.createElement("div");
  pace.className = "replay-pace";
  // The title bar has the round for a screen reader, and nobody needs the hurry
  // read out. What the title bar doesn't have is announced, once.
  pace.setAttribute("aria-hidden", "true");
  const news = document.createElement("p");
  news.className = "replay-news";
  news.setAttribute("role", "status");
  frame.append(card, pace, news);
  let round,
    fade,
    drawn,
    again = false;
  card.hidden = pace.hidden = true;
  return {
    // `cue` is this frame's part of the plan. Without one, clear the board.
    update(s, cue, replay) {
      if (drawn !== s && !replay.index) card.innerHTML = opening((drawn = s));
      const button = card.querySelector("button");
      const focused = button && button === document.activeElement;
      card.hidden = !cue || !!replay.clip || replay.index > 0;
      if (button) button.hidden = replay.playing;
      // The button under the keyboard goes away. The next one is Pause. On a
      // phone that is far below the board, which has to stay in view.
      if (focused && (card.hidden || button.hidden))
        document.querySelector("#mp-toggle").focus({ preventScroll: true });
      const turned = round !== undefined && s.round !== round && replay.playing;
      round = s.round;
      const over = again && !replay.again;
      again = !!replay.again;
      pace.classList.toggle("again", again);
      if (again) {
        clearTimeout(fade);
        fade = undefined;
        pace.classList.toggle("hurry", false);
        pace.innerHTML = icon(RotateCcw) + "Replay";
        news.textContent = "Replay";
        return void (pace.hidden = false);
      }
      if (over) pace.hidden = true;
      if (cue && turned && deciding(s)) news.textContent = lastRound(s);
      if (!cue || !replay.playing) return void (pace.hidden = true);
      if (cue.hurry) {
        clearTimeout(fade);
        fade = undefined;
      }
      if (cue.hurry || turned) {
        const rate = Math.round(cue.hurry * replay.speed);
        pace.hidden = false;
        pace.classList.toggle("hurry", !!cue.hurry);
        pace.innerHTML =
          (cue.hurry ? icon(ChevronsRight) + rate + "× · " : "") +
          (deciding(s) ? lastRound(s) : "Round " + s.round + "/" + s.roundCap);
      }
      if (!cue.hurry && !pace.hidden)
        fade ??= setTimeout(() => {
          fade = undefined;
          pace.hidden = true;
        }, timing.tag / replay.speed);
    },
  };
}
