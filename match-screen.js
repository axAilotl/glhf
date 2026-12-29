import { playPoint, cameraSweep } from "./highlight-camera.js";
import {
  RotateCcw,
  RotateCw,
  Minus,
  Plus,
  Scan,
  Radio,
  Layers,
  Route,
  X,
} from "lucide";
import { boardTargets, pushLabel } from "./board-targets.js";
import { floorKey } from "./board-guide.js";
import { throwDamage } from "./catalog.js";
import { occupied, surface, unitAt } from "./match-world.js";
import { $, icon, safe, modal, toast } from "./ui.js";
import { floorOf, same, connectorAt, has } from "./board.js";
import { beltAt, isRubble, rampTeam } from "./ground.js";
import { inside } from "./board-size.js";
import { linkLabels } from "./decks.js";
import {
  areaText,
  blastNotes,
  blastTiles,
  greaseTiles,
  markOf,
} from "./blast.js";
import { keyboardRoutes, routeKey, routeText } from "./route-layer.js";
import { BOTH, createViewport } from "./match-viewport.js";
import {
  seat,
  actor,
  patrolLabel,
  objectives,
  titleBar,
  turnClock,
  mission,
  activeLabel,
  showProgress,
  syncPlayback,
  endControls,
  caption,
  tileName,
  badge,
} from "./match-hud.js";
import { single, controls, createChat, actionName } from "./match-controls.js";
import { noTargets } from "./gear-status.js";
import { createResults } from "./match-result.js";
import { matchCamera } from "./match-camera.js";
import { matchEffects } from "./match-sound.js";
import { asShown } from "./match-vitals.js";
import { returnNote } from "./match-return.js";
import { kitStats, specialAction } from "./match-kit.js";
import { isRumble } from "./modes/scenarios.js";
import { areaNote } from "./rumble-hud.js";
import "./match-screen.css";

// Spectators and replays open on both floors. A player opens on their own floor
// until they pick, and the pick holds for later matches.
const choice = "glhf-match-floors";
function savedFloors() {
  try {
    return localStorage.getItem(choice);
  } catch {
    return null;
  }
}
function saveFloors(view) {
  try {
    localStorage.setItem(choice, view);
  } catch {
    // Private browsing may refuse. The pick still holds for this match.
  }
}

let screen;
export function closeMatch() {
  screen?.destroy();
  screen = null;
}
export function renderMatch(s, callbacks) {
  if (!screen || !$("#mp-board") || screen.hash !== s.board.hash) {
    closeMatch();
    screen = createScreen(s);
  }
  screen.update(s, callbacks);
}
function clock(s) {
  const el = $("#match-time");
  if (!el) return;
  const { text, urgent } = turnClock(s, Date.now());
  el.classList.toggle("urgent", urgent);
  el.querySelector("span").textContent = text;
}
const camera = () =>
  [
    [RotateCcw, "Rotate left"],
    [RotateCw, "Rotate right"],
    [Minus, "Zoom out"],
    [Plus, "Zoom in"],
    [Scan, "Reset camera"],
  ]
    .map(
      ([i, label], index) =>
        `<button title="${label}" aria-label="${label}" data-camera="${index}">${icon(i)}</button>`,
    )
    .join("");

function createScreen(initial) {
  const main = $("main");
  main.className = "match-screen";
  main.classList.toggle("rumble", isRumble(initial.mode));
  main.innerHTML = `<section id="mp-field">
    <div id="mp-head"></div>
    <div class="board-frame">
     <div id="mp-board"></div>
     <div class="mp-camera">${camera()}</div>
     <div id="mp-floors"></div>
     <div id="mp-caption" hidden></div>
     <div id="mp-hint" aria-live="polite"></div>
    </div>
    <div id="mp-bottom"></div>
   </section>
   <aside id="mp-actions">
    <div id="mp-objectives"></div>
    <div id="mp-roster"></div>
    <div id="mp-command"></div>
    <div id="mp-playback"></div>
    <div id="mp-report" aria-live="polite"></div>
    <section id="mp-chat"></section>
    <div id="mp-tools"></div>
   </aside>`;
  if (!initial.selfSeat) {
    main.classList.add("watching");
    $("#mp-roster").before($("#mp-playback"), $("#mp-chat"));
  }
  let state,
    api,
    me,
    pins,
    canMove,
    choices = [],
    aim,
    ping,
    sprint,
    selected,
    offered,
    follow,
    point,
    cancelSweep,
    press,
    health,
    toolBar,
    manualDeck = false;
  let floor =
    initial.board.floors > 1 && (!initial.selfSeat || savedFloors() === BOTH)
      ? BOTH
      : floorOf(seat(initial, initial.selfSeat ?? initial.activeSeat)?.pos);
  // Change floors with the play. Both floors are already in view otherwise.
  const goTo = (p) => {
    if (floor !== BOTH) floor = floorOf(p);
  };
  const results = createResults();
  const viewport = createViewport(
    $("#mp-board"),
    initial.board,
    {
      inspect,
      hover,
      focusChanged: (id) => {
        follow = id;
      },
      stepped(before, after) {
        const { hurry, tempo, slow } = api.replay ?? api;
        // Footsteps would rattle. Every play worth hearing has its full time.
        if (!hurry) matchEffects(before, after, 0, tempo, slow);
        if (!after.selfSeat) chat.stepped(before, after);
      },
      // Watching a broadcast, the panel pays out a hit when the board does. An
      // instant replay doesn't take it back.
      showed(run, clock) {
        const { cue, again } = api.replay ?? {};
        if (cue && !again) panel(asShown(state, run, clock, cue.at));
      },
      settled: () => results.settled(state, api),
      grabbed: () => broadcast.release(),
    },
    {
      watching: !initial.selfSeat,
      sides: initial.seats.map((a) => a.team),
      buttons: () => main.querySelectorAll("#mp-floors, .mp-camera"),
    },
  );
  const broadcast = matchCamera(viewport, main);
  const chat = createChat({
    send: (args) => api.say(args),
    ping: (p) => {
      ping = p;
      aim = null;
      paint();
    },
    mute: refreshMessages,
    focus: (at) => center(at),
  });
  const interval = setInterval(() => {
    clock(state);
    if (api.replay) showProgress($("#mp-playback"), api.replay);
  }, 210);
  const routes = () => (canMove && !aim && !ping ? state.options.routes : []);
  const choicesFor = (key) =>
    boardTargets(me, state.options, occupied(state), key);
  const choiceAt = (p) => choices.find((c) => same(c.at, p));
  const targets = () => choices.map((c) => c.at);
  const choiceLabel = (choice) => {
    if (!choice) return "";
    if (choice.action === "throw") {
      const landing = surface(state, choice.at);
      const hit = unitAt(state, landing);
      const drop = same(landing, choice.at) ? "" : " · ↓ L0";
      const effect = hit
        ? pushLabel(state.board, me.pos, landing) + " · both"
        : "passenger";
      return `Throw${drop} · ${effect} −${throwDamage} HP`;
    }
    return actionName(me, choice.action);
  };
  const routeAt = (p) => routes().find((r) => same(r.to, p));
  const cost = (r) => routeText(me, r);
  function submit(args) {
    if (!canMove && args.action !== "accept") return;
    if (press) return;
    const sent = api.play(args);
    press = sent;
    Promise.resolve(sent).finally(() => {
      if (press === sent) press = null;
    });
  }
  function move(route) {
    if (!routes().includes(route)) return;
    submit({
      action: "move_path",
      steps: route.steps,
      allowSprint: route.sprint,
    });
  }
  function center(at, id) {
    if (!at) return;
    broadcast.release();
    if (id || api.replay) manualDeck = !id;
    goTo(at);
    viewport.lookAt(at, id);
    paint();
  }
  function tip(p) {
    const b = state.board;
    const unit = unitAt(state, p);
    const link = connectorAt(b, p),
      owner = rampTeam(b, p),
      belt = beltAt(b, p),
      crate = state.crates.findIndex((q) => same(p, q));
    const marker = pins.find(
      (pin) => same(pin.at, p) || has(pin.tiles ?? [], p),
    );
    const effect = state.fires.some((f) => same(f.at, p))
      ? "Hot sauce"
      : has(greaseTiles(state), p)
        ? "Grease"
        : "";
    return [
      marker?.label ?? b.landmarks.find((l) => same(l.at, p))?.name,
      unit
        ? (unit.kind === "picketer"
            ? patrolLabel(state, unit)
            : (unit.name ?? "Double")) +
          " · " +
          unit.hp +
          " HP"
        : "",
      link ? linkLabels[link] : owner ? "Team " + owner + " ramp" : "",
      belt ? "Belt " + belt : isRubble(b, p) ? "Rubble" : "",
      has(b.fence ?? [], p) ? "Chain link · blocks walking" : "",
      crate >= 0 ? "Crate · " + state.crateHP[crate] + " HP" : "",
      has(state.pickups, p)
        ? "Box"
        : has(state.boosts, p)
          ? "Boost"
          : has(state.repairs, p)
            ? "Repair"
            : has(state.ammoPacks, p)
              ? "Ammo"
              : "",
      effect,
      ...blastNotes(b, state.marks, p),
      isRumble(state.mode) ? areaNote(state, p) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  // A blast or a patch covers more than the tile it is aimed at, so show that
  // first.
  const markAt = (p) =>
    choiceAt(p)?.action === "use" && kitStats[me.gear].splash
      ? markOf(me.gear, p)
      : null;
  // What a tap on a tile would do now.
  const acts = (p) => !!ping || !!choiceAt(p) || !!routeAt(p);
  // Two floors can share a spot on screen. Take the tile that does something,
  // then one with something on it, then the floor being played on.
  function meant(tiles) {
    const seen = tiles.filter((p) => inside(state.board, p));
    const live = seen.filter(acts);
    if (live.length) return live;
    const home = floorOf((me ?? seat(state, state.activeSeat))?.pos);
    return [seen.find(tip) ?? seen.find((p) => floorOf(p) === home) ?? seen[0]];
  }
  function hover(tiles) {
    if (selected || offered) return;
    const [p, other] = meant(tiles);
    viewport.highlightGrid(other ? null : p);
    if (other) {
      viewport.highlight(null);
      $("#mp-hint").textContent =
        "Two floors here · " + [p, other].map(tileName).join(" or ");
      return;
    }
    const r = routeAt(p);
    const mark = markAt(p);
    if (mark) viewport.aim(blastTiles(state.board, mark));
    else viewport.highlight(r);
    const contextual = ping
      ? ping + " · choose a tile"
      : aim
        ? actionName(me, aim) + " · choose a red tile"
        : "";
    const label =
      p && inside(state.board, p)
        ? [
            tileName(p),
            r
              ? cost(r)
              : choiceLabel(choiceAt(p)) || (aim ? "Out of range" : ""),
            mark ? areaText(mark) : "",
            tip(p),
          ]
            .filter(Boolean)
            .join(" · ")
        : contextual;
    $("#mp-hint").textContent = label;
  }
  // Both floors have a move under one tap, or the one upstairs has been cleared
  // away to show a unit. Name the floor and ask.
  function offer(tiles, pointer) {
    preview(null);
    offered = true;
    const hint = $("#mp-hint");
    hint.textContent = tiles.length > 1 ? "Choose a floor" : "Upper floor";
    for (const p of tiles) {
      const button = document.createElement("button");
      const r = !ping && !aim && routeAt(p);
      button.textContent =
        tileName(p) +
        (r
          ? " · " + (r.sprint ? "Sprint" : "Walk")
          : " · " + (ping || choiceLabel(choiceAt(p))));
      button.onpointerdown = (e) => e.preventDefault();
      button.onpointerenter = () => viewport.highlight(r || null);
      button.onclick = () => inspect([p], pointer);
      hint.append(button);
    }
  }
  function preview(route) {
    offered = false;
    selected = route;
    viewport.highlight(route);
    const hint = $("#mp-hint");
    if (!route) return hover([]);
    hint.textContent = tileName(route.to) + " · " + cost(route);
    commit((route.sprint ? "Sprint" : "Walk") + " here", () => move(route));
  }
  function commit(label, act) {
    const button = document.createElement("button");
    button.id = "mp-go";
    button.textContent = label;
    button.onpointerdown = (e) => e.preventDefault();
    button.onclick = act;
    $("#mp-hint").append(button);
  }
  function previewArea(p) {
    const mark = markAt(p);
    selected = p;
    viewport.aim(blastTiles(state.board, mark));
    $("#mp-hint").textContent = tileName(p) + " · " + areaText(mark);
    commit("Fire here", () => submit({ action: "use", target: p }));
  }
  function inspect(tiles, pointer, opened) {
    const [p, other] = meant(tiles);
    if (other) return offer([p, other], pointer);
    // A touch on a route previews it first, which already names the floor.
    const previews = !aim && !ping && pointer !== "mouse";
    if (opened && p && floorOf(p) === 1 && acts(p) && !previews)
      return offer([p], pointer);
    if (!p) return preview(null);
    if (ping) {
      const call = ping;
      ping = null;
      paint();
      return api.say({ channel: "Team", ping: call, at: p });
    }
    const choice = choiceAt(p);
    if (choice) {
      if (markAt(p) && pointer !== "mouse" && !same(selected, p))
        return previewArea(p);
      return submit({ action: choice.action, target: choice.target });
    }
    const r = routeAt(p);
    if (r) {
      if (pointer !== "mouse" && selected !== r) return preview(r);
      return move(r);
    }
    preview(null);
    hover([p]);
  }
  function step(dir, shift = false) {
    if (!canMove) return;
    const r = single(state.options, dir);
    if (!r || (r.sprint && !shift && !sprint && !me.sprintLeft)) return;
    submit({ action: "move_path", steps: [dir], allowSprint: r.sprint });
  }
  function focusTargets(options) {
    if (options.length && !options.some(({ at }) => floorOf(at) === floor))
      goTo(options[0].at);
  }
  function action(key) {
    const t = state.options?.targets[key];
    if (key === "accept" && t)
      return submit({ action: key, accept: !me.accept });
    if (!canMove || (key !== "gear" && !t?.length)) return;
    if (
      t?.length === 1 &&
      (same(t[0], me.pos) ||
        !["use", "use_utility", "throw", "jump", "grapple", "trample"].includes(
          key,
        ))
    )
      return submit({ action: key, target: t[0] });
    const options = choicesFor(key);
    if (!options.length)
      return toast(
        noTargets(state.options, key === "gear" ? "use" : key) + ".",
      );
    ping = null;
    aim = aim === key ? null : key;
    if (aim) focusTargets(options);
    paint();
  }
  function deckBar() {
    const both =
      state.board.floors > 1
        ? `<button data-deck="${BOTH}" aria-pressed="${floor === BOTH}" aria-keyshortcuts="2" title="Show both floors [2]">Both</button>`
        : "";
    return (
      both +
      [0, 1]
        .slice(0, state.board.floors)
        .map((z) => {
          const all = state.seats.filter((a) => a.pos && floorOf(a.pos) === z);
          // A button has room for six badges. Past that it counts them.
          const crowd = state.seats.length > 6;
          const here = crowd
            ? all.filter((a) => [me?.id, state.activeSeat].includes(a.id))
            : all;
          const enemies = state.patrol.filter(
            (u) => u.pos && u.hp && floorOf(u.pos) === z,
          ).length;
          const count = aim && targets().filter((p) => floorOf(p) === z).length;
          return `<button data-deck="${z}" aria-keyshortcuts="${z}" title="Focus L${z} [${z}]" aria-pressed="${floor === z}">${icon(Layers)}L${z}
      ${enemies ? `<span class="mp-enemy-count" title="${enemies} picketers" aria-label="${enemies} picketers">!${enemies}</span>` : ""}
      ${count ? "<b>" + count + " targets</b>" : here.map((a) => badge(a.id)).join("") + (crowd ? `<span title="${all.length} robots on this floor">×${all.length}</span>` : "")}
      </button>`;
        })
        .join("")
    );
  }
  function bottomBar(note) {
    const focus =
      !state.activeSeat && !follow
        ? ""
        : `<button title="Follow the active seat" id="mp-follow" aria-pressed="${follow === "active"}">${icon(Radio)}${follow ? "Following " + (follow === "active" ? "turn" : safe(actor(state, follow)?.chaser ? "Chaser" : follow)) : "Follow turn"}</button>`;
    if (aim || ping)
      return `<b>${ping || actionName(me, aim)} · ${ping ? "Pick a tile" : "Pick a red tile"}</b>
      ${
        aim
          ? `<select aria-label="Choose target" id="mp-target"><option value="">${targets().length} targets</option>${targets()
              .map(
                (p, i) =>
                  `<option value="${i}">${tileName(p)} · ${safe(choiceLabel(choices[i]))} ${safe(tip(p))}</option>`,
              )
              .join("")}</select>`
          : ""
      }
      <button id="mp-cancel">${icon(X)}Cancel</button>`;
    if (note)
      return `<div class="mp-note">${badge(note.seat)}<span><strong>${safe(seat(state, note.seat)?.name)} · Note</strong> ${safe(note.text)}</span></div>${focus}`;
    return `${canMove ? routeKey({ ...me, sprintEnabled: true, sprintReason: state.options.sprintReason }) + '<button id="mp-route" aria-label="Preview routes">' + icon(Route) + "Routes</button>" : "<span>Drag to rotate · Shift-drag to pan · Pinch to zoom</span>"}${focus}`;
  }
  function report() {
    const e = state.lastEvent,
      back = returnNote(state, tileName);
    return `<small>Match feed</small><p>${safe(caption(state))}</p>${back ? "<p>" + safe(back) + "</p>" : ""}${me && e?.note ? "<p>" + safe(e.note) + "</p>" : ""}${e?.announcement ? "<b>" + safe(e.announcement) + "</b>" : ""}`;
  }
  // Everything on the page that tells who is still up, and who has won.
  function panel(s) {
    const now = [...s.seats, ...s.patrol].map((u) => [u.hp, u.shieldHP]);
    const known = now.join() + s.phase;
    if (known === health) return;
    if (!health?.endsWith(s.phase)) goals(s);
    health = known;
    $("#mp-head").innerHTML = titleBar(s, api.replay);
    $("#mp-roster").innerHTML = activeLabel(s, follow);
  }
  function goals(s) {
    const briefOpen = $("#mp-objectives details")?.open;
    $("#mp-objectives").innerHTML =
      mission(s, pins) +
      (s.brief
        ? `<details ${briefOpen ? "open" : ""}><summary>Public brief</summary><p>${safe(s.brief)}</p></details>`
        : "");
  }
  function paint(frames) {
    const replay = api.replay;
    canMove =
      !!me &&
      me.control === "Human" &&
      state.phase === "playing" &&
      state.activeSeat === me.id &&
      !replay;
    if (!canMove) aim = null;
    choices = canMove && !ping ? choicesFor(aim) : [];
    if (aim && !choices.length) {
      aim = null;
      choices = choicesFor(null);
    }
    pins = objectives(state);
    selected = null;
    offered = false;
    health = null;
    panel(state);
    clock(state);
    $("#mp-command").innerHTML = controls(state, {
      canMove,
      sprint,
      aim,
      replay,
    });
    $("#mp-report").innerHTML = report();
    syncPlayback($("#mp-playback"), replay);
    // A press must not lose its button to a step of another robot.
    const bar = endControls(
      state.phase === "ended" && !replay
        ? { ...api, results: true }
        : replay
          ? api
          : { exit: api.exit, tools: api.tools },
    );
    if (bar !== toolBar) $("#mp-tools").innerHTML = toolBar = bar;
    const { pings, note } = chat.update(state, ping, replay, frames);
    $("#mp-bottom").innerHTML = bottomBar(note);
    $("#mp-floors").innerHTML = deckBar();
    $("#mp-hint").replaceChildren();
    const button = $("#mp-route");
    if (button)
      keyboardRoutes(
        button,
        routes().filter((r) => floor === BOTH || floorOf(r.to) === floor),
        preview,
        move,
      );
    if ($("#mp-target"))
      $("#mp-target").onchange = (e) => {
        const i = e.target.value;
        if (i === "") return preview(null);
        const { action, at, target } = choices[Number(i)];
        if (markAt(at)) previewArea(at);
        else submit({ action, target });
      };
    viewport.update(state, {
      floor,
      replayFocus: follow === "active" ? point : null,
      pins,
      pings,
      routes: routes(),
      targets: targets(),
      frames,
      speed: (replay ?? api).tempo,
      slow: replay?.slow,
    });
    if (aim || ping) hover([]);
  }
  function click(e) {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.camera != null || d.deck != null || d.follow || b.id === "mp-follow")
      broadcast.release();
    if (d.matchTool === "results") return results.show(state, api);
    if (d.matchTool) return api[d.matchTool]();
    if (d.extra) {
      // Space ends the turn. After a click it must not press this again.
      if (e.detail) b.blur();
      return api.tools[d.extra].run();
    }
    if (d.camera != null) {
      if (d.camera === "4") {
        manualDeck = false;
        if (point) goTo(point);
        viewport.lookAt(null);
        paint();
        return;
      }
      return [
        () => viewport.rotate(-Math.PI / 4),
        () => viewport.rotate(Math.PI / 4),
        () => viewport.zoom(0.8),
        () => viewport.zoom(1.25),
      ][d.camera]();
    }
    if (d.deck != null) {
      const both = d.deck === BOTH;
      // Nothing is out of view with both floors up, so keep following.
      if (follow && !both) viewport.lookAt(null);
      manualDeck = !both;
      floor = both ? BOTH : Number(d.deck);
      if (me) saveFloors(both ? BOTH : "one");
      return paint();
    }
    if (d.follow) {
      if (follow === d.follow) {
        viewport.lookAt(null);
        return paint();
      }
      return center(actor(state, d.follow)?.pos, d.follow);
    }
    if (d.pin != null) return center(pins[d.pin].at);
    if (d.do) return action(d.do);
    if (d.stepDir) return step(d.stepDir, e.shiftKey);
    const r = api.replay;
    if (r) {
      if (d.step) return r.step(Number(d.step));
      if (d.seek != null) return r.seek(Number(d.seek));
      if (d.view) return r.watchAs(d.view);
      if (b.id === "mp-toggle") return r.toggle();
      if (b.id === "mp-rate") return r.rate(r.speed >= 4 ? 0.5 : r.speed * 2);
    }
    if (b.id === "mp-sprint") {
      sprint = !sprint;
      return paint();
    }
    if (b.id === "mp-cancel") {
      aim = ping = null;
      return paint();
    }
    if (b.id === "mp-follow") {
      if (follow) {
        viewport.lookAt(null);
        return paint();
      }
      center(point ?? seat(state, state.activeSeat)?.pos, "active");
    }
  }
  function keydown(e) {
    if (
      e.defaultPrevented ||
      modal.open ||
      results.open ||
      e.repeat ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.target.closest("input,textarea,select,[contenteditable]")
    )
      return;
    if (floorKey(e)) return;
    if (e.key === "Escape") {
      aim = ping = null;
      paint();
      return;
    }
    if (!canMove) return;
    const key = e.key.toLowerCase();
    const dir = {
      w: "north",
      a: "west",
      s: "south",
      d: "east",
      arrowleft: "west",
      arrowright: "east",
      arrowup: "north",
      arrowdown: "south",
      c: "climb",
    }[key];
    if (dir) {
      e.preventDefault();
      return step(dir, e.shiftKey);
    }
    if (key === " " && e.target.closest("button")) return;
    const k = {
      " ": "wait",
      e: "use",
      v: "shove",
      q: "ask",
      x: "swap",
      h: "help",
      t: "throw",
      f: specialAction(me.bot) ?? "special",
      b: "box",
      r: "break",
    }[key];
    if (k) {
      e.preventDefault();
      action(k);
    }
  }
  function seek(e) {
    if (e.target.id === "mp-seek") api.replay.seek(Number(e.target.value));
  }
  function refreshMessages() {
    const { pings } = chat.update(state, ping, api.replay);
    viewport.updateMessages(pins, pings);
  }
  // Go with a courier that changes floors, by any route. Players only ride
  // along with themselves, and spectators stay on a floor they picked.
  function rode(before, next) {
    const id = next.lastEvent?.seat;
    if (me ? id !== me.id : manualDeck) return false;
    const from = before && seat(before, id)?.pos,
      to = seat(next, id)?.pos;
    return !!from && !!to && floorOf(from) !== floorOf(to);
  }
  function update(next, callbacks) {
    // Comms have their own cursor. Keep the selected path, target and input
    // focus attached to this board revision when a line or team ping arrives.
    if (
      !callbacks.replay &&
      state &&
      state.runId === next.runId &&
      state.selfSeat === next.selfSeat &&
      next.revision != null &&
      state.revision === next.revision
    ) {
      state = { ...state, comms: next.comms, booth: next.booth };
      api = callbacks;
      refreshMessages();
      return;
    }
    const changed =
      !state ||
      next.runId !== state.runId ||
      next.turnIndex !== state.turnIndex ||
      next.phase !== state.phase;
    if (changed || callbacks.frames?.length) {
      aim = null;
      sprint = false;
      press = null;
    }
    if (
      changed ||
      next.comms?.some(
        (c) => c.seat === next.selfSeat && c.round === next.round && c.ping,
      )
    )
      ping = null;
    const changedFrame = state?.seq !== next.seq;
    const before = state;
    const { replay } = callbacks;
    point =
      replay && playPoint(next, replay.clip && replay.index === replay.start);
    if (!state && replay?.clip && point && !replay.cue) {
      viewport.lookAt(point, "active");
      cancelSweep = cameraSweep(viewport.rotate);
    }
    if (!replay?.playing) cancelSweep?.();
    state = next;
    api = callbacks;
    me = seat(state, state.selfSeat);
    if (callbacks.replay?.focusSeat) {
      const target = actor(state, callbacks.replay.focusSeat);
      if (target?.pos) {
        viewport.lookAt(target.pos);
        goTo(target.pos);
      }
    } else if (!follow && changedFrame) {
      if (point && !manualDeck && !me) goTo(point);
      else if (rode(before, next)) goTo(seat(next, next.lastEvent.seat).pos);
    }
    if (follow === "active" && point) goTo(point);
    else if (follow) {
      const tracked = actor(
        state,
        follow === "active" ? state.activeSeat : follow,
      );
      if (tracked?.pos) goTo(tracked.pos);
      else if (follow !== "active") viewport.lookAt(null);
    }
    if (
      !replay &&
      me &&
      changedFrame &&
      !changed &&
      state.lastEvent?.action === "swap" &&
      state.lastEvent.seat === me.id
    ) {
      ping = null;
      const options = choicesFor("gear");
      aim = options.length ? "gear" : null;
      focusTargets(options);
    }
    broadcast.direct(replay);
    paint(callbacks.frames ?? (callbacks.replay?.animated ? [next] : []));
  }
  const stopSweep = () => cancelSweep?.();
  main.addEventListener("pointerdown", stopSweep);
  main.addEventListener("wheel", stopSweep, { passive: true });
  main.addEventListener("click", click);
  main.addEventListener("input", seek);
  document.addEventListener("keydown", keydown);
  function destroy() {
    stopSweep();
    main.removeEventListener("pointerdown", stopSweep);
    main.removeEventListener("wheel", stopSweep);
    main.removeEventListener("click", click);
    main.removeEventListener("input", seek);
    document.removeEventListener("keydown", keydown);
    clearInterval(interval);
    results.destroy();
    viewport.destroy();
    chat.destroy();
    main.classList.remove("match-screen", "watching", "rumble");
  }
  return { hash: initial.board.hash, update, destroy };
}
