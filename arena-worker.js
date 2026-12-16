import { DurableObject } from "cloudflare:workers";
import {
  randomKey,
  lobbyState,
  seatRequest,
  seatView,
  expireTurn,
} from "./match-room.js";
import { matchTape } from "./match-tape.js";
import { instructions, matchTools } from "./match-protocol.js";
import { readUpload } from "./share-worker.js";

const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};
const json = (data, status = 200) => Response.json(data, { status, headers });
const roomPath = /^\/(mcp\/)?arena\/([a-f0-9]{32})\/([a-f0-9]{32})$/;
export async function routeArena(req, env, url) {
  if (
    /^\/multiplayer\/?$/.test(url.pathname) &&
    ["GET", "HEAD"].includes(req.method)
  ) {
    const shell = await env.ASSETS.fetch(new Request(new URL("/", req.url)));
    return new Response(req.method === "HEAD" ? null : shell.body, {
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    });
  }
  const create = url.pathname === "/arena" && req.method === "POST";
  const path = roomPath.exec(url.pathname);
  if (!create && !path) return;
  if (req.headers.has("Origin") && req.headers.get("Origin") !== url.origin)
    return json({}, 403);
  if (req.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const id = create ? randomKey() : path[2];
  return env.ARENA.getByName(id).fetch(req);
}
const prefix = (r) => "clip/" + r.runId + "/";
const key = (r, i) => prefix(r) + String(i).padStart(5, "0");
async function save(db, r, { initial, deltas } = {}) {
  const data = { room: r };
  if (initial) data[key(r, 0)] = { delta: initial };
  for (const f of deltas ?? []) data[key(r, f.event.seq)] = f;
  await db.put(data);
  await db.setAlarm(Math.min(r.expiresAt, r.deadline ?? Infinity));
}
async function load(db, alarm = false) {
  const r = await db.get("room");
  if (!r) return;
  if (r.expiresAt <= Date.now()) {
    await db.deleteAll();
    return;
  }
  const deltas = expireTurn(r);
  if (deltas.length) await save(db, r, { deltas });
  else if (alarm)
    await db.setAlarm(Math.min(r.expiresAt, r.deadline ?? Infinity));
  return r;
}
export class MatchRoom extends DurableObject {
  alarm() {
    return this.ctx.blockConcurrencyWhile(async () => {
      await load(this.ctx.storage, true);
    });
  }
  async fetch(req) {
    const path = roomPath.exec(new URL(req.url).pathname),
      mcp = !!path?.[1];
    let body;
    try {
      body = await readUpload(req, 250000);
      if (!body || typeof body !== "object") throw Error();
    } catch {
      return json({ error: "Invalid room request." }, 400);
    }
    return this.ctx.blockConcurrencyWhile(async () => {
      const db = this.ctx.storage;
      let r = await load(db);
      if (!path && !r) {
        try {
          r = lobbyState(body);
          await save(db, r);
          return json({
            id: this.ctx.id.name,
            key: r.keys.host,
            ...seatView(r, "host"),
          });
        } catch (e) {
          return json({ error: e.message }, 400);
        }
      }
      if (!r) return json({ error: "This room has expired." }, 404);
      let who = Object.keys(r.keys).find((k) => r.keys[k] === path?.[3]);
      if (!who || (mcp && who === "host"))
        return json({ error: "Unavailable invitation." }, 403);
      const reply = (result) => json({ jsonrpc: "2.0", id: body.id, result });
      if (mcp) {
        if (body.method === "initialize")
          return reply({
            protocolVersion: [
              "2025-03-26",
              "2025-06-18",
              "2025-11-25",
            ].includes(body.params?.protocolVersion)
              ? body.params.protocolVersion
              : "2025-06-18",
            serverInfo: { name: "glhf-multiplayer", version: "1.0.0" },
            capabilities: { tools: {} },
            instructions,
          });
        if (body.id === undefined) return new Response(null, { status: 202 });
        if (body.method === "ping") return reply({});
        if (body.method === "tools/list") return reply({ tools: matchTools });
        if (body.method !== "tools/call")
          return json({
            jsonrpc: "2.0",
            id: body.id,
            error: { code: -32601, message: "Unknown method" },
          });
      }
      const name = mcp ? body.params?.name : body.name;
      const args = mcp ? (body.params?.arguments ?? {}) : body;
      let result = {},
        error;
      try {
        if (!args || typeof args !== "object")
          throw Error("Provide an object.");
        if (name === "replay" && !mcp && r.state.phase === "ended") {
          const entries = Array.from(
            (await db.list({ prefix: prefix(r) })).values(),
          );
          return json(matchTape(r, entries));
        }
        if (name !== "observe") {
          result = seatRequest(r, who, mcp, name, args);
          if (!result.preview) await save(db, r, result);
        }
      } catch (e) {
        error = e.message;
        // A rejected configuration must not leak partially changed room state.
        r = await db.get("room");
      }
      const cursor = args && typeof args === "object" ? args : {};
      const view = seatView(r, who, {
        ...cursor,
        revision:
          name === "observe" || name === "say" ? cursor.revision : undefined,
      });
      if (result.moveResult) view.moveResult = result.moveResult;
      if (result.mapPreview) view.mapPreview = result.mapPreview;
      const since = cursor.since;
      if (
        !cursor.full &&
        Number.isInteger(since) &&
        since >= 0 &&
        since < r.seq &&
        r.seq - since <= 48 &&
        (!cursor.runId || cursor.runId === r.runId)
      ) {
        view.changes = Array.from(
          (
            await db.list({ prefix: prefix(r), startAfter: key(r, since) })
          ).values(),
        );
      } else if (result.deltas) view.changes = result.deltas;
      if (error) view.error = error;
      return mcp
        ? reply({
            content: [{ type: "text", text: JSON.stringify(view) }],
            isError: !!error,
          })
        : json(view, error ? 409 : 200);
    });
  }
}
