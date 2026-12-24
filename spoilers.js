// Results stay hidden in lists of replays until a viewer asks for them. Both
// wordings are on the page and one attribute picks, so a list never has to be
// drawn again. The choice holds on every page.
import { Eye, EyeOff } from "lucide";
import { icon, safe } from "./ui.js";
import "./spoilers.css";

const key = "glhf-results";
const root = document.documentElement;
const buttons = new Set();

function saved() {
  try {
    return localStorage.getItem(key) === "shown";
  } catch {
    return false;
  }
}
function apply(shown) {
  root.dataset.results = shown ? "shown" : "hidden";
  for (const button of buttons)
    button.innerHTML = shown
      ? icon(EyeOff) + " Hide results"
      : icon(Eye) + " Show results";
}
apply(saved());
addEventListener("storage", (e) => {
  if (e.key === key || e.key === null) apply(saved());
});

export function resultsButton(button) {
  buttons.add(button);
  button.classList.add("results-button");
  button.onclick = () => {
    const shown = root.dataset.results !== "shown";
    try {
      localStorage.setItem(key, shown ? "shown" : "hidden");
    } catch {
      // Private browsing may refuse. The choice still holds on this page.
    }
    apply(shown);
  };
  apply(root.dataset.results === "shown");
}

// `open` is what the list says with the results hidden.
export const spoiler = (full, open = "") =>
  full === open
    ? safe(full)
    : `<span data-result="shown">${safe(full)}</span>${open ? `<span data-result="hidden">${safe(open)}</span>` : ""}`;
