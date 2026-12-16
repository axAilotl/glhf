import { cardUrl } from "./card-url.js";
import { recordedName } from "./agent-name.js";
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Globe,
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
  const clip = url.searchParams.get("clip");
  url.search = "";
  if (!step && clip) url.searchParams.set("clip", clip);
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

function linkDialog(kind, { title, url, step, listed, onBack }) {
  const clip =
    kind === "replay" && new URL(url, location.origin).searchParams.has("clip");
  show(
    clip ? "Highlight link" : kind === "replay" ? "Replay link" : "Map link",
    `
 <div class="sharing">
 <h3>${safe(title)}</h3>
 <img id="shared-preview" width="1200" height="630" alt="Social link preview">
 ${listed ? `<a class="listed-on" href="/community?kind=${kind}" target="_blank" rel="noopener">${icon(Globe)} Published to Community ${icon(ExternalLink)}</a>` : listed === false ? "<small>Unlisted · Anyone with the link</small>" : ""}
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
  const preview = $("#shared-preview");
  preview.onerror = () => {
    preview.hidden = true;
  };
  function update() {
    field.value = open.href = linkTo(url, at?.checked ? step : 0);
    preview.hidden = false;
    preview.src = cardUrl(field.value);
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
  const agent = film && data.version !== 4 && recordedName(data);
  show(
    film ? "Share replay" : "Share map",
    `
 <form class="sharing" id="new-share">
 <label for="share-name">Title</label>
 <input id="share-name" required maxlength="60" autocomplete="off">
 <p>${film && data.version === 4 ? (data.initial.broadcast ? "This recording includes names, both team channels, pings, All chat and decision notes." : "This recording includes names, All chat and public notes.") : film ? "Anyone with the link can watch and download this run, including robot and picketer dialogue." : "Anyone with the link can play, download or remix this map. Your loadout and brief stay private."}</p>
 ${agent ? `<p>The agent name <b>${safe(agent)}</b> is included. Publishing to Community makes it searchable.</p>` : ""}
 ${film && data.initial.brief ? '<label><input id="include-brief" type="checkbox"> Include the mission brief</label>' : ""}
 ${film && data.events.some((e) => e.note) ? '<label><input id="include-notes" type="checkbox" checked> Include action notes</label>' : ""}
 ${step > 0 ? `<label><input id="include-step" type="checkbox" checked> Start at action ${step}</label>` : ""}
 <label class="publish-option">
   <input id="list-public" type="checkbox" autocomplete="off" aria-describedby="visibility-help">
   <span><b>Publish to Community</b><span id="visibility-help">Leave unchecked for an unlisted link. Only people with the link can open it.</span></span>
 </label>
 <p class="manage-hint">Change visibility or remove the link in <b>My links</b> on this browser.</p>
 <div class="share-error" role="alert"></div>
 <button class="dark" id="publish">${icon(Link2)} Create link</button>
 </form>`,
  );
  const name = $("#share-name"),
    form = $("#new-share"),
    button = $("#publish");
  const toggle = $("#list-public");
  toggle.checked = false;
  toggle.onchange = () => {
    $("#visibility-help").textContent = toggle.checked
      ? "Anyone can find and download this " + kind + " on the Community page."
      : "Leave unchecked for an unlisted link. Only people with the link can open it.";
    button.innerHTML = toggle.checked
      ? icon(Globe) + " Publish to Community"
      : icon(Link2) + " Create link";
  };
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
    const listed = toggle.checked;
    button.disabled = toggle.disabled = true;
    button.textContent = listed ? "Publishing…" : "Creating link…";
    try {
      const res = await fetch("/api/share/" + kind, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: label,
          data: snapshot,
          step: start,
          listed,
        }),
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
          listed: saved.listed === true,
          onBack,
        });
    } catch (e) {
      error.textContent = e.message;
      button.disabled = toggle.disabled = false;
      if (form.isConnected) toggle.onchange();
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

async function changeVisibility(item, listed) {
  const res = await fetch("/api/share" + route(item.kind, item.id), {
    method: "PATCH",
    headers: { "X-GLHF-Owner": item.owner, "Content-Type": "application/json" },
    body: JSON.stringify({ listed, step: item.step }),
  });
  const update = await res.json();
  if (!res.ok) throw Error(update.error || "Could not change visibility.");
  localStorage.setItem(
    prefix + item.id,
    JSON.stringify({ ...item, listed: update.listed, step: update.step }),
  );
}

function confirmChange(item, remove, refresh) {
  const publish = !item.listed;
  const label = remove
    ? "Remove link"
    : publish
      ? "Publish to Community"
      : "Unlist from Community";
  const warning = remove
    ? "This removes it from Community and disables the link. Copies already downloaded stay available."
    : publish
      ? "Anyone will be able to find and download this " +
        item.kind +
        " from Community." +
        (item.kind === "replay"
          ? " The agent name is searchable. Anyone can read the dialogue, notes and any brief saved in this link."
          : "")
      : "This hides it from Community. Anyone with the link can still open it.";
  show(
    label + "?",
    `<div class="sharing"><h3>${safe(item.title)}</h3><p>${warning}</p>
    <a href="${linkTo(route(item.kind, item.id), item.step)}" target="_blank" rel="noopener noreferrer">Review ${item.kind} ${icon(ExternalLink)}</a>
    <div class="share-error" role="alert"></div><button id="${remove ? "revoke" : "confirm-visibility"}" class="dark">${label}</button></div>`,
  );
  backButton(refresh);
  const button = $(".sharing button"),
    error = $(".share-error");
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (remove) await revoke(item);
      else await changeVisibility(item, publish);
      window.dispatchEvent(new Event("shares-changed"));
      if (button.isConnected && modal.open) refresh();
    } catch (e) {
      button.disabled = false;
      error.textContent = e.message;
    }
  };
}

export function openLinks(kind, onBack) {
  const entries = owned(kind);
  show(
    "My links",
    `
 <div class="sharing">
 <p>${kind === "map" ? "Map" : "Replay"} links created in this browser. Unlisted links work for anyone with the URL.</p>
 <div class="published-list">${
   entries
     .map(
       (item, i) => `<div class="row">
 <button data-view-link="${i}">${icon(item.listed ? Globe : Link2)}<span>${safe(item.title)}<small>${item.listed ? "Public" : "Unlisted"} · ${new Date(item.created).toLocaleDateString()}</small></span></button>
 <button class="outline" data-visibility="${i}">${item.listed ? "Unlist" : "Publish"}</button>
 <button data-remove-link="${i}" aria-label="Remove link" title="Remove link">${icon(Trash2)}</button>
 </div>`,
     )
     .join("") || "No links yet."
 }</div></div>`,
  );
  const refresh = () => openLinks(kind, onBack);
  entries.forEach((item, i) => {
    $(`[data-view-link="${i}"]`).onclick = () =>
      linkDialog(kind, {
        ...item,
        listed: !!item.listed,
        url: route(kind, item.id),
        onBack: refresh,
      });
    $(`[data-visibility="${i}"]`).onclick = () =>
      confirmChange(item, false, refresh);
    $(`[data-remove-link="${i}"]`).onclick = () =>
      confirmChange(item, true, refresh);
  });
  backButton(onBack);
}
