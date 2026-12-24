import { hostNames } from "./broadcast.js";
import { boothEye } from "./booth-reactions.js";
import { boothRenderer } from "./booth-renderer.js";
import { onScreen } from "./match-pace.js";
import "./booth-overlay.css";

export function boothOverlay() {
  const root = document.createElement("div");
  root.id = "mp-booth";
  root.hidden = true;
  // The Comms log already announces each line for screen readers.
  root.setAttribute("aria-hidden", "true");
  document.querySelector("#mp-board").after(root);
  const hosts = Object.entries(hostNames).map(([role, name]) => {
    const host = document.createElement("div");
    host.className = "booth-host " + role;
    host.innerHTML = `<div class="booth-mic">
      <canvas></canvas>
      <b><i></i>${name}</b>
    </div><p hidden></p>`;
    root.append(host);
    return {
      role,
      host,
      canvas: host.querySelector("canvas"),
      bubble: host.querySelector("p"),
    };
  });
  // Without WebGL this is called back before there is a stage to assign.
  let stage;
  stage = boothRenderer(hosts, () => {
    stage = null;
    for (const { role, canvas } of hosts) {
      const picture = new Image();
      picture.src = "/booth/" + role + ".webp";
      picture.alt = "";
      canvas.replaceWith(picture);
    }
  });
  const eye = boothEye();
  let speed = 1,
    slow,
    current,
    pending,
    timer;
  function land() {
    clearTimeout(timer);
    if (pending) stage?.react(pending, Math.min(2, Math.max(0.5, speed)));
    pending = null;
  }
  return {
    show(enabled) {
      root.hidden = !enabled;
      stage?.show(enabled);
    },
    // A new frame is up. Arriving by any way but playing it leaves no play to
    // react to, so wear the faces that go with it.
    frame(s, replay) {
      speed = replay?.tempo ?? 1;
      slow = replay?.slow;
      stage?.hold(!!replay && !replay.playing);
      const jumped = replay && !replay.animated && current !== s.seq;
      current = s.seq;
      if (!jumped) return;
      clearTimeout(timer);
      pending = null;
      eye.reset();
      stage?.settle(replay.before && eye.step(replay.before, s));
    },
    // The board starts showing this step now. React when the play lands, or at
    // once if a fast-forward has already moved on to the next one.
    stepped(before, after) {
      land();
      pending = eye.step(before, after);
      if (pending) timer = setTimeout(land, onScreen(pending.at, slow) / speed);
    },
    caption(lines, talking, level) {
      for (const { role, host, bubble } of hosts) {
        const text = lines.find((c) => c.host === role)?.text ?? "";
        if (bubble.textContent !== text) bubble.textContent = text;
        bubble.hidden = !text;
        host.classList.toggle("speaking", talking === role);
      }
      stage?.speak(talking, level);
    },
    destroy() {
      clearTimeout(timer);
      stage?.destroy();
    },
  };
}
