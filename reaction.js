import { Heart } from "lucide";
import { icon } from "./ui.js";
import "./reaction.css";

export function likeButton() {
  const path = location.pathname.replace(/\/$/, "");
  const endpoint = "/api/share" + path + "/like";
  const key = "glhf-heart:" + path;
  const button = document.createElement("button");
  button.id = "like-share";
  button.type = "button";
  button.innerHTML =
    icon(Heart) + '<span id="like-count" aria-live="polite">…</span>';
  const label = button.querySelector("span");
  const subject = path.startsWith("/map/") ? "map" : "replay";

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
      label.textContent = String(count);
      button.setAttribute("aria-pressed", String(liked));
      button.setAttribute("aria-label", "Like this " + subject);
      button.title =
        (liked ? "Unlike" : "Like") +
        " this " +
        subject +
        " · " +
        count +
        (count === 1 ? " like" : " likes");
    } catch (error) {
      button.title = error.message;
      label.textContent = "!";
    } finally {
      button.disabled = false;
    }
  }
  button.onclick = () =>
    update(button.getAttribute("aria-pressed") === "true" ? "DELETE" : "PUT");
  update("GET");
  return button;
}
