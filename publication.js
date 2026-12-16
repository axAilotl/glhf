import { normalizeArena, modes } from "./arenas.js";
import { normalizeMatchTape } from "./match-tape.js";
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
    kind === "map"
      ? body.data?.mode
        ? normalizeArena(body.data)
        : normalizeMap(body.data)
      : body.data?.version === 4
        ? normalizeMatchTape(body.data)
        : normalizeTape(body.data);
  const record = { kind, title, data };
  if (
    /\/(?:arena\/|multiplayer#)[0-9a-f]{32}\/[0-9a-f]{32}/i.test(
      JSON.stringify(record),
    )
  )
    throw Error("Remove the private invitation before sharing.");
  if (/\/(mcp|room)\/[0-9a-f]{48}/i.test(JSON.stringify(record)))
    throw Error("Remove the private room link before sharing.");
  return record;
}

export function overview({ kind, title, data }) {
  const board = kind === "map" ? data : data.initial.board;
  if (board?.mode)
    return {
      title,
      arena: true,
      description: [
        modes[board.mode],
        board.title,
        board.width + " × " + board.height,
        kind === "map"
          ? "Host or remix in Map Foundry."
          : "Watch the " + data.events.length + "-action match.",
      ].join(" · "),
    };
  const description =
    kind === "map"
      ? `Custom ${data.theme} map · ${data.count} picketers · Play or remix this delivery in GLHF.`
      : `${data.initial.bot} in ${data.initial.layout} · ${data.initial.goal} · Watch the ${data.events.length}-action replay in GLHF.`;
  return { title, description };
}
