import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Trash2,
  Share2,
} from "lucide";
import { $, icon, modal, safe, show } from "./ui.js";
import "./sharing.css";

const prefix = "glhf-link-";
const route = (kind, id) => "/" + kind + "/" + id;
function linkTo(path, step) {
  const url = new URL(path, location.origin);
  url.search = "";
  if (step > 0) url.searchParams.set("at", String(step));
  return url.href;
}

function owned(kind) {
  const saved = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const entry = JSON.parse(localStorage[key]);
      if (entry.kind === kind && /^[0-9a-f]{32}$/.test(entry.id))
        saved.push(entry);
    } catch {}
  }
  return saved.sort((a, b) => b.created - a.created);
}

function backButton(onBack) {
  if (!onBack) return;
  const back = document.createElement("button");
  back.className = "textbtn share-back";
  back.innerHTML = icon(ArrowLeft) + " Back";
  back.onclick = () => onBack();
  $("article").append(back);
}

function linkDialog(kind, { title, url, step, onBack }) {
  show(
    kind === "replay" ? "Replay link" : "Map link",
    `
 <div class="sharing">
 <h3>${safe(title)}</h3>
 ${step > 0 ? `<label><input id="at-step" type="checkbox" checked> Start at action ${step}</label>` : ""}
 <input id="shared-url" aria-label="Share link" readonly>
 <button id="copy-share" class="dark">${icon(Copy)} Copy link</button>
 ${navigator.share ? `<button id="device-share" class="outline">${icon(Share2)} Share via…</button>` : ""}
 <a id="open-share" target="_blank" rel="noopener noreferrer">Open in new tab ${icon(ExternalLink)}</a>
 <p>${kind === "map" ? "Anyone with the link can play or remix a copy." : "Anyone with the link can watch or download the replay."}</p>
 </div>`,
  );
  const field = $("#shared-url");
  const copy = $("#copy-share");
  const open = $("#open-share");
  const at = $("#at-step");
  function update() {
    field.value = open.href = linkTo(url, at?.checked ? step : 0);
    copy.innerHTML = icon(Copy) + " Copy link";
  }
  update();
  if (at) at.onchange = update;
  field.onclick = () => field.select();
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      copy.innerHTML = icon(Check) + " Copied";
    } catch {
      field.focus();
      field.select();
      copy.textContent = "Select and copy the link above";
    }
  };
  if ($("#device-share"))
    $("#device-share").onclick = async () => {
      try {
        await navigator.share({ title, url: field.value });
      } catch (e) {
        if (e.name !== "AbortError") field.select();
      }
    };
  backButton(onBack);
}

export function share(
  kind,
  data,
  { title = "Untitled", onBack, url, step = 0 } = {},
) {
  if (url) return linkDialog(kind, { title, onBack, url, step });
  const film = kind === "replay";
  show(
    film ? "Share replay" : "Share map",
    `
 <form class="sharing" id="new-share">
 <label for="share-name">Title</label>
 <input id="share-name" required maxlength="60" autocomplete="off">
 <p>${film ? "Anyone with the link can watch and download this run, including robot and picketer dialogue." : "Anyone with the link can play or remix a copy of this map. Your loadout and brief stay private."}</p>
 ${film && data.initial.brief ? '<label><input id="include-brief" type="checkbox"> Include the mission brief</label>' : ""}
 ${film && data.events.some((e) => e.note) ? '<label><input id="include-notes" type="checkbox" checked> Include action notes</label>' : ""}
 ${step > 0 ? `<label><input id="include-step" type="checkbox" checked> Start at action ${step}</label>` : ""}
 <p>The link is unlisted. Remove it from <b>My links</b> in this browser.</p>
 <div class="share-error" role="alert"></div>
 <button class="dark" id="publish">${icon(Link2)} Create link</button>
 </form>`,
  );
  const name = $("#share-name"),
    form = $("#new-share"),
    button = $("#publish");
  name.value = title.slice(0, 60);
  name.focus();
  name.select();
  backButton(onBack);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (button.disabled) return;
    const label = name.value.trim();
    const start = $("#include-step")?.checked ? step : 0;
    const error = form.querySelector(".share-error");
    error.textContent = "";
    if (!label) {
      error.textContent = "Add a title first.";
      return;
    }
    const snapshot = structuredClone(data);
    if (film) {
      if (!$("#include-brief")?.checked) snapshot.initial.brief = "";
      if (!$("#include-notes")?.checked)
        for (const event of snapshot.events) delete event.note;
    }
    button.disabled = true;
    button.textContent = "Creating link…";
    try {
      const res = await fetch("/api/share/" + kind, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: label, data: snapshot }),
      });
      const saved = await res.json();
      if (!res.ok) throw Error(saved.error || "Could not create the link.");
      const entry = {
        ...saved,
        title: label,
        kind,
        created: Date.now(),
        step: start,
      };
      try {
        localStorage.setItem(prefix + entry.id, JSON.stringify(entry));
      } catch {
        await revoke(entry);
        throw Error(
          "Storage is full. Free some space so you can manage this link.",
        );
      }
      if (form.isConnected && modal.open)
        linkDialog(kind, {
          title: label,
          url: route(kind, entry.id),
          step: start,
          onBack,
        });
    } catch (e) {
      error.textContent = e.message;
      button.disabled = false;
      button.textContent = "Try again";
    }
  };
}

async function revoke({ kind, id, owner }) {
  const res = await fetch("/api/share" + route(kind, id), {
    method: "DELETE",
    headers: { "X-GLHF-Owner": owner },
  });
  if (!res.ok && res.status !== 404)
    throw Error("Unable to remove the link. Try again.");
  localStorage.removeItem(prefix + id);
}

export function openLinks(kind, onBack) {
  const entries = owned(kind);
  show(
    "My links",
    `
 <div class="sharing">
 <p>${kind === "map" ? "Map" : "Replay"} links created in this browser. Removing a link leaves local copies intact.</p>
 <div class="published-list">${
   entries
     .map(
       (item, i) => `<div class="row">
 <button data-view-link="${i}">${icon(Link2)}<span>${safe(item.title)}<small>${new Date(item.created).toLocaleString()}</small></span></button>
 <button data-remove-link="${i}" aria-label="Remove link">${icon(Trash2)}</button>
 </div>`,
     )
     .join("") || "No links yet."
 }</div></div>`,
  );
  const refresh = () => openLinks(kind, onBack);
  entries.forEach((item, i) => {
    $(`[data-view-link="${i}"]`).onclick = () =>
      linkDialog(kind, { ...item, url: route(kind, item.id), onBack: refresh });
    $(`[data-remove-link="${i}"]`).onclick = () => {
      show(
        "Remove link?",
        `<p>People with the link to <b>${safe(item.title)}</b> will lose access. Downloaded copies stay available.</p><div class="share-error" role="alert"></div><button id="revoke" class="dark">Remove link</button>`,
      );
      backButton(refresh);
      const button = $("#revoke");
      button.onclick = async () => {
        button.disabled = true;
        try {
          await revoke(item);
          if (button.isConnected && modal.open) refresh();
        } catch (e) {
          button.disabled = false;
          $(".share-error").textContent = e.message;
        }
      };
    };
  });
  backButton(onBack);
}
