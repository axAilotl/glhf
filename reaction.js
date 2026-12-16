import { Heart } from "lucide";
import { icon } from "./ui.js";
import "./reaction.css";

export function likeButton(
  path = location.pathname.replace(/\/$/, ""),
  initialCount,
) {
  const onCard = initialCount != null;
  const endpoint = "/api/share" + path + "/like";
  const key = "glhf-heart:" + path;
  const button = document.createElement("button");
  button.className = "like-share";
  if (!onCard) button.id = "like-share";
  button.type = "button";
  button.innerHTML = icon(Heart) + '<span aria-live="polite">…</span>';
  const label = button.querySelector("span");
  if (!onCard) label.id = "like-count";
  const subject = path.startsWith("/map/") ? "map" : "replay";

  function render(liked, count) {
    label.textContent = String(count);
    button.setAttribute("aria-pressed", String(liked));
    button.setAttribute(
      "aria-label",
      (liked ? "Unlike" : "Like") + " this " + subject,
    );
    button.title =
      (liked ? "Unlike" : "Like") +
      " this " +
      subject +
      " · " +
      count +
      (count === 1 ? " like" : " likes");
  }

  async function update(method) {
    button.disabled = true;
    try {
      // Only create an identifier when liking. It belongs to this link alone.
      let token = localStorage.getItem(key);
      if (!token && method === "PUT") {
        token = crypto.randomUUID().replaceAll("-", "");
        localStorage.setItem(key, token);
      }
      const response = await fetch(endpoint, {
        method,
        headers: token ? { "X-GLHF-Reaction": token } : {},
      });
      if (response.status === 404) {
        localStorage.removeItem(key);
        button.remove();
        return;
      }
      if (!response.ok)
        throw Error(
          response.status === 429
            ? "Try again in a minute."
            : "Likes unavailable.",
        );
      const { liked, count } = await response.json();
      render(liked, count);
    } catch (error) {
      button.title = error.message;
      label.textContent = "!";
    } finally {
      button.disabled = false;
    }
  }
  button.onclick = () =>
    update(button.getAttribute("aria-pressed") === "true" ? "DELETE" : "PUT");
  if (onCard) render(false, initialCount);
  // A new visitor can use the indexed count. Check only previously liked links.
  if (!onCard || localStorage.getItem(key)) update("GET");
  return button;
}
