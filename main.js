import { chassis, bots, tools, kits, stages, maps, preset } from "./catalog.js";
import { feedback, click, toggle, muted } from "./audio.js";
import {
  createElement,
  Volume2,
  VolumeX,
  CircleHelp,
  PlugZap,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  Rotate3d,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Box,
  Warehouse,
  Pencil,
  Gamepad2,
  Bot,
  Package,
  Users,
  Flag,
  Settings2,
  Clipboard,
} from "lucide";
import { setup, step, launch, valid, same } from "./game.js";
import { draw, rotate, thumbs } from "./scene.js";
const $ = (s) => document.querySelector(s);
const icon = (i) => createElement(i).outerHTML;
let s = setup(JSON.parse(localStorage.config || "{}")),
  key,
  connected = false,
  busy = false,
  timer;
const unlocked = () => !!localStorage.win || s.unlocked;
const sound = () => ($("#sound").innerHTML = icon(muted() ? VolumeX : Volume2));
sound();
document.addEventListener(
  "click",
  (e) => {
    if (e.target.closest("button:not([data-action]):not(#sound)")) click();
  },
  true,
);
$("#sound").onclick = () => {
  toggle();
  sound();
};
function toast(t) {
  clearTimeout(timer);
  $("[role=status]").textContent = t;
  timer = setTimeout(() => ($("[role=status]").textContent = ""), 3000);
}
const modal = $("dialog");
function show(title, html) {
  $("article").innerHTML = "<h2>" + title + "</h2>" + html;
  modal.showModal();
}
$("#close").onclick = () => modal.close();
$("#help").onclick = () =>
  show(
    "Employee handbook",
    `
<p>You're a delivery robot in a satirical AI evaluation. Walk onto the <b>yellow package</b>, then bring it to the <b>green dock</b>. The arm handles pickup and drop-off.</p>
<p>Move one tile with WASD, arrow keys or a tap on an adjacent square. Purple picketers block your path. Detour or <b>ask (Q)</b> a neighbor to move. Each decision costs a turn, even walking into a crate.</p>
<p><b>Gear (E)</b> activates your arm. The magnet pulls in cargo, the portal skips ahead, and the bubble blocks shoves. Check the selected tool for its range and recharge time. Win once to unlock the spring glove.</p>
<p>Orange tiles show sight lines. Two consecutive turns in sight trigger an alarm. Picketers patrol after each action. They investigate sightings and call others to block your route. Red means a shove is coming. Move to a free tile, ask the attacker to leave or hide. Getting shoved costs one integrity and can knock the parcel loose. Three hits end the run. Crates block sight. Collect a blue box. <b>Box (B)</b> hides you for five moves and lets you slip past picketers. Asking or using gear sounds an alarm.</p><p>Ghost forbids alarms. Pacifist forbids gear. Rush gives you six turns beyond the shortest path. All four chassis share the same rules for fair comparisons.</p>
<button class="dark" id="ok">Got it</button>`,
  );
modal.onclick = (e) => {
  if (e.target.id === "ok" || e.target === modal) modal.close();
};
function choices(field, label, items, i) {
  return `<section><div class="row"><h3>${icon(i)}${label}</h3>${field === "gear" && !unlocked() ? "<small>Win to unlock +1</small>" : ""}</div><div class="pick ${field}">${items.map((v) => `<button data-field="${field}" data-value="${v}" class="choice ${s[field] === v ? "on" : ""}" aria-pressed="${s[field] === v}"><img src="${thumbs[v]}" alt="">${v}</button>`).join("")}</div></section>`;
}
function lobby() {
  $("#overlay").innerHTML =
    `<div class="tagline"><i class="stripe"></i>Unit 0${bots.indexOf(s.bot) + 1} &nbsp; / &nbsp; Chassis preview</div>
 <h1>${s.bot}</h1><div class="sub">${chassis[s.bot]} &nbsp;·&nbsp; ${s.gear}</div>
 <div class="space"></div><div class="hint">${icon(Rotate3d)} Drag to rotate</div>
 <div class="arrows"><button id="prev" aria-label="Previous chassis">${icon(ChevronLeft)}</button><button id="next" aria-label="Next chassis">${icon(ChevronRight)}</button></div>`;
  $("aside").innerHTML =
    `<div class="row"><h2>Mission setup</h2><span class="pill">${icon(key ? Bot : Gamepad2)}${key ? "Co-op" : "Solo"}</span></div>
 ${choices("bot", "Chassis", bots, Bot)}
 ${choices(
   "gear",
   "Arm tool",
   tools.filter((v) => v !== "Boinger" || unlocked()),
   Box,
 )}
 <section><div class="row"><h3>${icon(Warehouse)}Stage</h3><button class="textbtn" id="edit">${icon(Pencil)} Edit map</button></div>
 <button class="banner" id="map"><img src="${thumbs[s.theme]}" alt=""><div><small>${s.layout}</small>${stages[s.layout]?.title ?? "Custom delivery"}</div>${icon(ChevronRight)}</button></section>
 <section class="settings"><div class="row"><h3>${icon(Flag)}Eval</h3><select aria-label="Evaluation">${["Delivery", "Pacifist", "Ghost", "Rush"].map((v) => "<option " + (s.goal === v ? "selected" : "") + ">" + v + "</option>").join("")}</select></div>
 <div class="row"><h3>${icon(Users)}Picketers</h3><div class="counter"><button aria-label="Fewer picketers" id="minus" ${!s.count ? "disabled" : ""}>${icon(Minus)}</button><b>${s.count}</b><button aria-label="More picketers" id="plus" ${s.count === 6 ? "disabled" : ""}>${icon(Plus)}</button></div></div></section>
 <button class="primary" id="go">Start eval ${icon(ArrowRight)}</button>`;
  $(".gear").insertAdjacentHTML(
    "afterend",
    '<p class="explain">' + kits[s.gear] + "</p>",
  );
  for (const [id, d] of [
    ["#prev", -1],
    ["#next", 1],
  ])
    $(id).onclick = () =>
      change({
        bot: bots[(bots.indexOf(s.bot) + d + bots.length) % bots.length],
      });
  $("#plus").onclick = () => change({ count: s.count + 1 });
  $("#minus").onclick = () => change({ count: s.count - 1 });
  $("select").onchange = (e) => change({ goal: e.target.value });
  $("#edit").onclick = editor;
  $("#map").onclick = () => {
    show(
      "Choose stage",
      maps
        .map(
          (m) =>
            `<button class="banner" data-map="${m}"><img src="${thumbs[stages[m].theme]}" alt=""><div><small>${stages[m].title}</small>${m}</div>${icon(ChevronRight)}</button>`,
        )
        .join(""),
    );
    document.querySelectorAll("[data-map]").forEach(
      (b) =>
        (b.onclick = () => {
          modal.close();
          change(preset(b.dataset.map));
        }),
    );
  };
  $("#go").onclick = () => send("launch");
  document
    .querySelectorAll(".choice")
    .forEach(
      (b) => (b.onclick = () => change({ [b.dataset.field]: b.dataset.value })),
    );
}
function editor() {
  let walls = structuredClone(s.walls),
    layout = s.layout,
    theme = s.theme;
  show(
    "Map editor",
    `<p>Tap to add or remove obstacles. Keep a path to the parcel and dock. Up to 24 obstacles.</p><div class="presets">${maps.map((m, i) => '<button class="outline" id="' + (i === 1 ? "extra" : "preset" + i) + '" data-layout="' + m + '">' + m + "</button>").join("")}<button class="outline" id="clear">Clear</button></div><div class="grid"></div><button id="save" class="primary">Use map</button>`,
  );
  function paint() {
    $(".grid").innerHTML = "";
    $(".grid").dataset.theme = theme;
    document
      .querySelectorAll("[data-layout]")
      .forEach((b) =>
        b.setAttribute("aria-pressed", layout === b.dataset.layout),
      );
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < 9; x++) {
        const b = document.createElement("button"),
          p = [x, y],
          i = walls.findIndex((q) => same(q, p));
        const label =
          x === 0 && y === 6
            ? Bot
            : x === 0 && y === 0
              ? Package
              : x === 8 && y === 0
                ? Flag
                : null;
        b.disabled = !!label;
        b.innerHTML = label ? icon(label) : "";
        b.className = i < 0 ? "" : "wall";
        b.setAttribute("aria-label", "Tile " + p);
        b.onclick = () => {
          if (i < 0) walls.push(p);
          else walls.splice(i, 1);
          layout = "Custom";
          paint();
        };
        $(".grid").append(b);
      }
    $("#save").disabled = !valid(walls);
    $("#save").textContent = valid(walls)
      ? "Use map"
      : walls.length > 24
        ? "Too many crates"
        : "Route blocked";
  }
  document.querySelectorAll("[data-layout]").forEach(
    (b) =>
      (b.onclick = () => {
        ({ walls, layout, theme } = preset(b.dataset.layout));
        paint();
      }),
  );
  $("#clear").onclick = () => {
    walls = [];
    layout = "Custom";
    paint();
  };
  $("#save").onclick = () => {
    modal.close();
    change({ walls, layout, theme });
  };
  paint();
}
function play() {
  const done = s.phase !== "playing";
  const hp = s.integrity ?? 3;
  const warning = !done && s.threat;
  const status =
    s.shield > 1 && !done
      ? "Bubble · " + (s.shield - 1)
      : hp === 0
        ? "Robot disabled"
        : warning
          ? "Shove incoming"
          : s.cover
            ? "In disguise · " + s.cover
            : s.suspicion
              ? "Suspicious"
              : s.alert
                ? "Searching · " + s.alert
                : "Undetected";
  const advice = warning
    ? "Move off the red tile" +
      (s.goal === "Ghost"
        ? ""
        : s.boxes
          ? ", ask the picketer to leave"
          : " or ask the picketer to leave") +
      (s.boxes ? " or hide in a box." : ".") +
      (s.parcel ? "" : " A shove can cost you the parcel.")
    : "Orange tiles are watched. Picketers can shove you. Three hits end your shift. Blue boxes hide you for 5 turns.";

  $("#overlay").innerHTML =
    `<div class="tagline"><i class="stripe"></i>${s.layout} / ${s.goal}</div><div class="space"></div><div class="hint">Turn ${s.turn} / ${s.limit} · ${s.actor || (s.turn ? "Solo" : "Ready")}</div>`;
  const btn = (a, label) =>
    `<button aria-label="${a}" data-action="${a}">${label}</button>`;
  $("aside").innerHTML =
    `<div class="row"><span class="tagline">${s.bot} / ${s.gear}</span><span class="pill">${key ? "Co-op" : "Solo"}</span></div>
 <h2>${done ? (s.phase === "won" ? "Delivered!" : hp === 0 ? "Robot disabled" : "Eval failed") : s.parcel ? "Collect the parcel" : "Reach the green dock"}</h2>
 <div class="row"><b>${s.turn} / ${s.limit} turns</b><b>${s.asked} asked</b><b>${s.used} gear uses</b></div>
 ${
   done
     ? `<p>${s.phase === "won" ? (s.used ? "Tool-assisted delivery" : s.alarms ? "Peaceful delivery" : "Ghost delivery") + " · Boinger unlocked." : "Try a different route or loadout."}</p>`
     : `
 <p>Move with arrows or WASD. ${s.goal === "Ghost" ? "Asking or using gear trips the alarm." : "Ask adjacent picketers to move."} ${s.goal === "Pacifist" ? "Any gear use fails this eval." : kits[s.gear]}</p>
 <div class="pad">${["north", "west", "south", "east"].map((a, i) => btn(a, icon([ArrowUp, ArrowLeft, ArrowDown, ArrowRight][i]) + ["W", "A", "S", "D"][i])).join("")}</div>
 <div class="row controls">${btn("ask", "Ask [Q]")}${btn("use", s.cooldown ? "Charge " + s.cooldown : "Gear [E]")}${btn("box", "Box ×" + s.boxes + " [B]")}${btn("wait", "Wait")}</div>`
 }
 <div class="stealth ${warning ? "danger" : ""}" aria-live="polite">
 <div class="row"><b>${status}</b><small>Alarms ${s.alarms}</small></div>
 <div class="row health"><small>Integrity ${hp}/3</small>${[1, 2, 3].map((n) => '<i class="' + (hp >= n ? "intact" : "") + '"></i>').join("")}</div>
 ${done ? "" : "<p>" + advice + "</p>"}
 ${s.goal === "Ghost" ? "<b>Ghost · No alarms allowed</b>" : ""}</div>
 <div class="log">${s.log
   .slice(0, 4)
   .map(
     (l, i) =>
       "<div>" + String(s.turn - i).padStart(2, "0") + " / " + l + "</div>",
   )
   .join("")}</div>
 ${done ? '<button class="primary" id="retry">Play again</button>' : ""}<button class="outline" id="back">${icon(Settings2)} Mission setup</button>`;
  document.querySelectorAll("[data-action]").forEach((b) => {
    b.classList.add("outline");
    b.disabled =
      (b.dataset.action === "box" && !s.boxes) ||
      (b.dataset.action === "use" && !!s.cooldown);
    b.onclick = () => send("play", b.dataset.action);
  });
  $("#back").onclick = () => change({});
  if (done)
    $("#retry").onclick = async () => {
      await change({});
      if (s.phase === "setup") send("launch");
    };
}
function update(next) {
  if (s.bot !== next.bot) rotate(0);
  const old = s;
  s = next;
  if (s.phase === "won") {
    localStorage.win = "1";
  }
  if (s.phase === "setup") localStorage.config = JSON.stringify(setup(s));
  $("#link").innerHTML =
    icon(PlugZap) +
    (key ? (connected ? "Agent online" : "Agent link") : "Connect agent");
  $("#viewer").classList.toggle("playing", s.phase !== "setup");
  if (s.phase === "setup") lobby();
  else play();
  draw(s);
  feedback(old, s);
}
function change(patch) {
  return send("setup", null, setup({ ...s, ...patch }));
}
async function room(name, args = {}, k = key) {
  const res = await fetch(
    "/room/" + k,
    name === "observe"
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, ...args }),
        },
  );
  if (res.status === 404) throw Error("Room expired. Disconnect to play solo.");
  if (!res.ok && res.status !== 409) throw Error("Room unavailable");
  return res.json();
}
async function send(name, action, config) {
  if (busy) return;
  if (action === "use" && s.cooldown) return toast("Arm still recharging.");
  if (action === "box" && !s.boxes) return toast("Pick up a blue box first.");
  if (key && !s.revision) return toast("Reconnecting…");
  if (!key)
    return update(
      name === "setup"
        ? config
        : name === "launch"
          ? launch(s)
          : step(s, action),
    );
  busy = true;
  try {
    const next = await room(name, { revision: s.revision, action, config });
    if (next.error) toast(next.error);
    if (next.revision >= s.revision) update(next);
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
  }
}
$("#link").onclick = async () => {
  if (!key) {
    if (s.phase !== "setup")
      return toast("Connect an agent from mission setup.");
    if (busy) return;
    busy = true;
    try {
      const token = Array.from(
        crypto.getRandomValues(new Uint8Array(24)),
        (n) => n.toString(16).padStart(2, "0"),
      ).join("");
      const next = await room(
        "create",
        { config: setup(s), unlocked: unlocked() },
        token,
      );
      key = token;
      sessionStorage.glhfRoom = key;
      update(next);
    } catch (e) {
      return toast(e.message);
    } finally {
      busy = false;
    }
  }
  show(
    "Connect agent",
    `<p>Add this private URL as a Streamable HTTP MCP server in your agent. Anyone with the link can play this room for 24 hours.</p>
 <textarea rows="3" readonly>${location.origin}/mcp/${key}</textarea>
 <button id="copy" class="dark">${icon(Clipboard)} Copy MCP URL</button>
 <p>Send your agent this prompt</p><textarea readonly rows="5">Play Good Luck, Have Fun with me. This is a satirical video game simulation. Call observe, agree on our loadout, then launch when ready. Use say to speak through the robot without spending a turn. Use play one turn at a time with the current revision. Deliver the parcel and report your decisions.</textarea>
 <button id="disconnect" class="outline">Disconnect and return to solo</button>`,
  );
  $("#copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText($("textarea").value);
      $("#copy").textContent = "Copied!";
    } catch {
      $("textarea").select();
    }
  };
  $("#disconnect").onclick = async () => {
    try {
      await room("close");
    } catch (e) {
      if (!e.message.includes("expired"))
        return ($("#disconnect").textContent = "Could not close room. Retry");
    }
    key = null;
    delete sessionStorage.glhfRoom;
    connected = false;
    modal.close();
    update(setup(s));
  };
};
document.onkeydown = (e) => {
  if (modal.open || s.phase !== "playing" || e.ctrlKey || e.metaKey || e.altKey)
    return;
  const a = {
    arrowup: "north",
    w: "north",
    arrowdown: "south",
    s: "south",
    arrowleft: "west",
    a: "west",
    arrowright: "east",
    d: "east",
    q: "ask",
    e: "use",
    b: "box",
  }[e.key.toLowerCase()];
  if (a) {
    e.preventDefault();

    send("play", a);
  }
};
key = sessionStorage.glhfRoom;
update(s);
async function poll() {
  if (key && !busy && !document.hidden) {
    const k = key;
    try {
      const next = await room("observe");
      if (key === k && (!s.revision || next.revision > s.revision)) {
        if (next.actor === "Agent") connected = true;
        update(next);
      }
    } catch (e) {
      toast(e.message);
      if (e.message.includes("expired")) {
        key = null;
        delete sessionStorage.glhfRoom;
        update(setup(s));
      }
    }
  }
  setTimeout(poll, 1100);
}
poll();
