import { hostNames } from "./broadcast.js";
import { portraits } from "./booth-portraits.js";
import "./booth-overlay.css";

export function boothOverlay() {
  const root = document.createElement("div");
  root.id = "mp-booth";
  root.hidden = true;
  // The Comms log already announces each line for screen readers.
  root.setAttribute("aria-hidden", "true");
  document.querySelector("#mp-board").after(root);
  const hosts = Object.entries(portraits).map(([role, art]) => {
    const host = document.createElement("div");
    host.className = "booth-host " + role;
    host.innerHTML = `<div class="booth-mic">
      <svg viewBox="0 0 100 100" stroke="#111b2c" stroke-linecap="round" stroke-linejoin="round">${art}</svg>
      <b><i></i>${hostNames[role]}</b>
    </div><p hidden></p>`;
    root.append(host);
    return { role, host, bubble: host.querySelector("p") };
  });
  return {
    show(enabled) {
      root.hidden = !enabled;
    },
    caption(lines, talking) {
      for (const { role, host, bubble } of hosts) {
        const text = lines.find((c) => c.host === role)?.text ?? "";
        if (bubble.textContent !== text) bubble.textContent = text;
        bubble.hidden = !text;
        host.classList.toggle("speaking", talking === role);
      }
    },
  };
}
