// The Practice page: the setup, the match and its extra controls. The room is
// in this page (practice-room.js), and match-client.js plays it like any other.
import {
  ArrowLeft,
  CircleHelp,
  FastForward,
  Film,
  Link2,
  PanelsTopLeft,
  Play,
  RotateCw,
  Undo2,
  Wrench,
  X,
} from "lucide";
import { arenaPicker } from "./arena-picker.js";
import { matchModes } from "./arenas.js";
import { buildText } from "./bot-builder.js";
import { chassisLabel, isCustom } from "./drives.js";
import { openFoundry } from "./foundry.js";
import { localStore } from "./local-store.js";
import { createMatchClient } from "./match-client.js";
import {
  badge,
  button,
  formatPicker,
  kitForm,
  kitText,
  mapSheet,
  modeList,
} from "./match-lobby.js";
import {
  matchLibrary,
  practiceFilms,
  remember,
  saveMatch,
  watchMatch,
} from "./match-replay.js";
import { randomKey } from "./match-room.js";
import { installMixer } from "./mixer.js";
import { isScenario } from "./modes/scenarios.js";
import { localTool } from "./navigation.js";
import {
  createPractice,
  playsProblem,
  practiceSeat,
  resumePractice,
} from "./practice-room.js";
import {
  allProblem,
  changeSetup,
  checkSetup,
  firstSetup,
  kitSeats,
  linkQuery,
  pageSetup,
  readLink,
  roomSetup,
} from "./practice-setup.js";
import { formatProblem } from "./roster.js";
import { drawSketch } from "./setup-map.js";
import { $, icon, modal, show, toast } from "./ui.js";
import "./routes.css";
import "./practice.css";

document.body.classList.add("arena-page", "practice-page");
document.title = "Practice · Good Luck, Have Fun";
localTool("foundry", "#open-foundry");
$("#close").onclick = () => modal.close();
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.close();
});
$("#help").innerHTML = icon(CircleHelp);
$("#help").onclick = () =>
  show(
    "Practice",
    `<p>Play any multiplayer mode by yourself. The rules, maps and gear are the ones of a real match, and everything is open from the start. The match runs in this browser. It is not rated or published.</p>
<p><b>Other robots.</b> <b>Computer</b> plays the match. <b>Stands still</b> ends each turn at once. <b>None</b> leaves the seat empty. Set all of them together or each by itself, and choose a kit for any of them. A robot without a chosen kit gets a random one.</p>
<p><b>No turn clock.</b> Take as long as you like. <b>Skip</b> finishes the other robots' turns at once.</p>
<p><b>Undo turn</b> goes back to the start of your turn. Press it again for the turn before. Dice are rolled again. <b>Restart</b> plays the same setup from the start. <b>Change kit</b> also starts again, on the same map against the same robots.</p>
<p><b>Leaving.</b> A reload brings the match back. Finished matches are under Practice matches, where you can watch or download them. <b>Copy link</b> opens this setup in another browser. A map you painted cannot go in a link.</p>
<p>The controls are the same as in <a href="/multiplayer" target="_blank" rel="noopener">Multiplayer</a>, where the help lists them.</p>`,
  );
installMixer();

const setupKey = "glhf-practice-setup";
// Matches in progress, so that a reload or a later visit can go on. Each tab
// plays its own.
const unfinished = localStore("glhf-practice-open");
let setup, game, matchId, left;

function keepSetup() {
  try {
    localStorage.setItem(setupKey, JSON.stringify(setup));
  } catch {
    // Private browsing may refuse. The setup still holds for this visit.
  }
}
function lastSetup() {
  try {
    const saved = JSON.parse(localStorage.getItem(setupKey));
    if (saved) return checkSetup(saved);
  } catch (e) {
    console.warn("The last practice setup could not be read", e);
  }
  return firstSetup();
}

// What the player did is written at once, so a reload can't take it back. A big
// match is a few hundred kB, so the steps of the others wait for each other, and
// for a page that closes.
let pending,
  timer,
  warned = false;
function store(save, own) {
  pending = {
    id: matchId,
    updated: Date.now(),
    customBoard: setup.customBoard,
    save,
  };
  if (own) flush();
  else timer ??= setTimeout(flush, 700);
}
async function flush() {
  clearTimeout(timer);
  timer = undefined;
  const record = pending;
  pending = null;
  if (!record) return;
  try {
    await unfinished("put", record);
  } catch (e) {
    console.warn("Could not save the practice match", e);
    if (!warned) toast("This browser can't save the match. A reload loses it.");
    warned = true;
  }
}
addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) flush();
});
async function openMatches() {
  const records = await unfinished("getAll").catch(() => []);
  return records.sort((a, b) => b.updated - a.updated);
}
// The newest match somebody left before its end, for the setup page. Older ones
// make room, but other tabs may still play a few.
async function findLeft() {
  const records = await openMatches();
  left = records.find(
    ({ save }) => save.room.seq && save.room.state.phase === "playing",
  );
  for (const { id } of records.slice(4))
    unfinished("delete", id).catch(() => {});
}

// Which match this tab plays. It survives a reload, unlike a variable.
function setMatch(id) {
  matchId = id;
  history.replaceState({ ...history.state, practice: id }, "", "/practice");
}
const observe = () => game.request({ name: "observe" });
const start = () =>
  client.act(async () => {
    game = createPractice(roomSetup(setup), { store });
    setMatch(randomKey());
    store(game.save(), true);
    keepSetup();
    return observe();
  }, toast);
async function resume({ id, save, customBoard }) {
  try {
    game = resumePractice(save, { store });
  } catch (e) {
    unfinished("delete", id).catch(() => {});
    throw e;
  }
  setup = pageSetup(save.game, { customBoard });
  setMatch(id);
  await client.act(observe, toast);
}
async function leave() {
  const mine = game;
  await mine.stop();
  await flush();
  if (client.state.phase === "ended")
    await unfinished("delete", matchId).catch(() => {});
  await findLeft();
  // A second press on Exit has nothing left to do.
  if (game !== mine) return;
  game = null;
  setMatch(undefined);
  client.open(setup);
}

function change(next) {
  setup = changeSetup(setup, next);
  keepSetup();
  // The address bar must not promise another setup than the one shown.
  if (location.search) history.replaceState(history.state, "", "/practice");
  client.open(setup);
}
// Chooses a kit for the player or another robot, beside its teammates.
function chooseKit(id, title, save, any) {
  const { board } = setup;
  const seats = kitSeats(setup);
  const seat = seats.find((a) => a.id === id);
  kitForm({ title, seats, seat, mode: board.mode, board, save, any });
}
const setOther = (id, patch) =>
  change({
    others: setup.others.map((o) => (o.id === id ? { ...o, ...patch } : o)),
  });

const playsText = {
  computer: "Computer",
  still: "Stands still",
  none: "None",
};
const plays = Object.keys(playsText);
const gearText = ({ bot, weapon, utility }) =>
  [...(isCustom(bot) ? [buildText(bot)] : []), weapon, utility].join(" / ");
const kitPicture = (bot) =>
  `<img src="/community-art/${chassisLabel(bot)}.webp" width="58" height="54" alt="">`;
function otherRow({ id, plays: now, kit }) {
  const { board, others } = setup;
  return `<div class="other-robot">${badge(id)}
    <select data-plays="${id}" aria-label="${id} is played by">${plays
      .map(
        (p) =>
          `<option value="${p}" ${p === now ? "selected" : ""} ${playsProblem(board.mode, others, id, p) ? "disabled" : ""}>${playsText[p]}</option>`,
      )
      .join("")}</select>
    ${now === "none" ? "" : `<button type="button" class="outline" data-kit="${id}" aria-label="${id} kit" title="Choose a kit">${kit ? kitText(kit) : "Random kit"}</button>`}</div>`;
}
function robots() {
  const { board, others } = setup;
  const { mode } = board;
  const reasons = new Set(
    plays.flatMap((p) => [
      allProblem(mode, others, p),
      ...others.map((o) => playsProblem(mode, others, o.id, p)),
    ]),
  );
  reasons.delete(null);
  const same = others.every((o) => o.plays === others[0].plays);
  const rows = others.map(otherRow).join("");
  return `<h4>${others.length > 1 ? "Other robots" : "Other robot"}</h4>
    <div class="format-picker" role="group" aria-label="What the other robots do">${plays
      .map(
        (p) =>
          `<button type="button" id="all-${p}" data-all="${p}" aria-pressed="${same && others[0].plays === p}" ${allProblem(mode, others, p) ? "disabled" : ""}>${playsText[p]}</button>`,
      )
      .join("")}</div>
    ${[...reasons].map((text) => `<p>${text}</p>`).join("")}
    <details id="each-robot" ${$("#each-robot")?.open ? "open" : ""}><summary>${others.length > 1 ? "Set each robot" : "Choose its kit"}</summary>${rows}</details>`;
}
function leftMatch() {
  if (!left) return "";
  const { mode, round } = left.save.room.state;
  return `<div class="format-notice left-match"><p><b>Unfinished match.</b> ${matchModes[mode]}, round ${round}.</p>${button("resume-match", "Continue", Play, "dark")}<button id="drop-match" class="outline" aria-label="Delete the unfinished match">${icon(X)}</button></div>`;
}
function renderSetup() {
  const { board, teamSize, kit, others } = setup;
  const active = document.activeElement?.id;
  const picker = arenaPicker(setup, (board, teamSize, customBoard = false) =>
    change({ board, teamSize, customBoard }),
  );
  const main = $("main");
  const painted = !isScenario(board.mode);
  // Read before the page is replaced.
  const otherRobots = robots();
  main.className = "arena-lobby practice-setup";
  main.innerHTML = `<div class="arena-heading"><div><a href="/">${icon(ArrowLeft)} Solo missions</a><h1>Practice</h1>
    <p>Every multiplayer mode, map and robot, on your own.</p></div>
    <div class="arena-tools">${button("open-tapes", "Practice matches", Film)}${painted ? button("open-foundry", "Map Foundry", PanelsTopLeft) : ""}</div></div>
   ${leftMatch()}
   <div class="arena-grid">${modeList(board, teamSize, { setup: true })}
   ${mapSheet(board, others.length + 1, {
     picker,
     clock: "<b>No limit</b> per turn",
     tools: button("copy-setup", "Copy link to this setup", Link2),
   })}
   <section class="ready-panel mp-form">
    ${formatPicker(board, teamSize)}
    <h4>Your robot</h4>
    <button type="button" id="own-kit" class="own-kit">${kitPicture(kit.bot)}<span><b>${chassisLabel(kit.bot)}</b><small>${gearText(kit)}</small></span><i>Change</i></button>
    ${otherRobots}
    <div class="practice-start">${button("start-practice", "Start match", Play, "dark")}</div>
    <p>Runs in this browser. Not rated or published.</p>
   </section></div>`;
  drawSketch(board);
  picker.bind();
  $("#start-practice").disabled = !!formatProblem(board, teamSize);
  $("#start-practice").onclick = start;
  $("#open-tapes").onclick = () => matchLibrary(practiceFilms, client.watch);
  if (painted)
    $("#open-foundry").onclick = () =>
      openFoundry(board, (board) => change({ board, customBoard: true }));
  $("#copy-setup").onclick = copyLink;
  $("#own-kit").onclick = () =>
    chooseKit(practiceSeat, "Your robot", (kit) => {
      change({ kit });
      return true;
    });
  for (const b of main.querySelectorAll("[data-all]"))
    b.onclick = () =>
      change({ others: others.map((o) => ({ ...o, plays: b.dataset.all })) });
  for (const el of main.querySelectorAll("[data-plays]"))
    el.onchange = () => setOther(el.dataset.plays, { plays: el.value });
  for (const b of main.querySelectorAll("[data-kit]"))
    b.onclick = () => {
      const { kit: id } = b.dataset;
      chooseKit(
        id,
        "Kit for " + id,
        (kit) => {
          setOther(id, { kit });
          return true;
        },
        () => setOther(id, { kit: undefined }),
      );
    };
  if (left) {
    $("#resume-match").onclick = () =>
      resume(left).catch(async (e) => {
        toast(e.message);
        await findLeft();
        client.open(setup);
      });
    $("#drop-match").onclick = async () => {
      await unfinished("delete", left.id).catch(() => {});
      await findLeft();
      client.open(setup);
    };
  }
  if (active) document.getElementById(active)?.focus({ preventScroll: true });
}
async function copyLink() {
  const query = linkQuery(setup);
  if (!query) return toast("A map you painted cannot go in a link.");
  const url = location.origin + "/practice?" + query;
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied.");
  } catch {
    show(
      "Link to this setup",
      '<textarea readonly rows="5" aria-label="Link"></textarea>',
    );
    $("article textarea").value = url;
    $("article textarea").select();
  }
}

const tools = ({ phase, activeSeat, selfSeat, seats }) => [
  {
    ...{ icon: RotateCw, text: "Restart" },
    run: () => client.act(() => game.restart()),
  },
  {
    ...{ icon: Undo2, text: "Undo turn", disabled: !game.canUndo },
    run: () => client.act(() => game.undo()),
  },
  {
    ...{ icon: Wrench, text: "Change kit" },
    run: () =>
      chooseKit(practiceSeat, "Change kit and restart", async (kit) => {
        const done = await client.act(() => game.changeKit(kit));
        if (done) {
          setup = { ...setup, kit };
          keepSetup();
        }
        return done;
      }),
  },
  ...(phase === "playing"
    ? [
        {
          ...{ icon: FastForward, text: "Skip" },
          disabled: activeSeat === selfSeat,
          run() {
            if (seats.length > 4) toast("Playing the other turns…");
            client.act(() => game.skip());
          },
        },
      ]
    : []),
];

const client = createMatchClient({
  request: (body) => game.request(body),
  connected: () => !!game,
  lost(e) {
    toast(e.message);
    leave();
  },
  header: () => ($("#link").hidden = true),
  lobby: renderSetup,
  exit: leave,
  exitLabel: "Back to setup",
  films: {
    keep: (tape) => remember(practiceFilms, tape),
    save: saveMatch,
    watch: (tape, done) => watchMatch(tape, done, { shareable: false }),
  },
  local: true,
  tools,
});

async function open() {
  const id = history.state?.practice;
  if (id) {
    const saved = await unfinished("get", id).catch(() => null);
    try {
      if (saved) return await resume(saved);
      toast("The last match was not saved.");
    } catch (e) {
      toast(e.message);
    }
    setMatch(undefined);
  }
  try {
    setup = readLink(new URLSearchParams(location.search));
  } catch (e) {
    show(
      "This link does not work",
      "<p id='link-problem'></p><p>Practice opened with your last setup.</p>",
    );
    $("#link-problem").textContent = e.message;
  }
  setup ??= lastSetup();
  await findLeft();
  client.open(setup);
}
open();
client.listen(100);
