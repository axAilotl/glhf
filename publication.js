import { normalizeMap } from "./shared-map.js";
import { normalizeTape } from "./tape.js";

export function publication(kind, body) {
  if (kind !== "map" && kind !== "replay") throw Error("Unknown link type.");
  const title =
    typeof body?.title === "string"
      ? body.title.trim().replace(/\s+/g, " ")
      : "";
  if (!title || title.length > 60)
    throw Error("Use a title of 1–60 characters.");
  const data =
    kind === "map" ? normalizeMap(body.data) : normalizeTape(body.data);
  const record = { kind, title, data };
  if (/\/(mcp|room)\/[0-9a-f]{48}/i.test(JSON.stringify(record)))
    throw Error("Remove the private room link before sharing.");
  return record;
}

export function overview({ kind, title, data }) {
  const description =
    kind === "map"
      ? `Custom ${data.theme} map · ${data.count} picketers · Play or remix this delivery in GLHF.`
      : `${data.initial.bot} in ${data.initial.layout} · ${data.initial.goal} · Watch the ${data.events.length}-action replay in GLHF.`;
  return { title, description };
}
