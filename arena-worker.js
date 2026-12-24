import { buildInfo } from "./build-info.js";
import { playChain } from "./play-chain.js";
import {
  recordRejection,
  warningAt,
  warnOpenTurn,
} from "./session-activity.js";
import {
  countPlayIssue,
  countRejectedPlay,
  privateRejections,
  turnReport,
} from "./turn-report.js";
import { ChangeWaiters, waitDuration, waitUntil } from "./change-wait.js";
import { feedbackReply } from "./feedback-worker.js";
import { feedbackTool } from "./feedback-schema.js";
import { DurableObject } from "cloudflare:workers";
import {
  randomKey,
  lobbyState,
  seatRequest,
  seatView,
  expireTurn,
} from "./match-room.js";
import { BroadcastDesk } from "./broadcast-desk.js";
import { requestDirector } from "./director-worker.js";
import {
  buildRoomPayload,
  keepsWaiting,
  seatCursor,
  SentReplies,
} from "./compact-view.js";
import { rememberRejection } from "./escort-issues.js";
import { matchTape } from "./match-tape.js";
import { unratedReason } from "./ranked-participation.js";
import { instructions, matchTools } from "./match-protocol.js";
import { publicLobby, privateLobby, privateDetails } from "./agent-games.js";
import { readUpload, publishAgentReplay } from "./share-worker.js";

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
    // Keep existing shared daily-show links, including their archive date.
    if (url.searchParams.has("highlights")) {
      const target = new URL("/community?kind=highlight", url);
      const day = url.searchParams.get("day");
      if (day) target.searchParams.set("day", day);
      return Response.redirect(target, 302);
    }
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
  await schedule(db, r);
}
const needsSettlement = (r) =>
  r.publicMatch === true &&
  r.state.phase === "ended" &&
  !r.replayUrl &&
  !r.settled;
function schedule(db, r) {
  const retry = needsSettlement(r)
    ? (r.retryAt ?? Date.now() + 3000)
    : Infinity;
  return db.setAlarm(
    Math.min(r.expiresAt, warningAt(r), r.deadline ?? Infinity, retry),
  );
}
async function recording(db, r) {
  return matchTape(
    r,
    Array.from((await db.list({ prefix: prefix(r) })).values()),
  );
}
// Store the terminal move and arm the retry before invoking either service.
// The stable run ID and the matchmaker's completion transaction make both
// operations safe to repeat even after a process restart.
async function settle(db, r, env) {
  if (!needsSettlement(r) || r.retryAt > Date.now()) return;
  try {
    const tape = r.noContest ? null : await recording(db, r);
    const performance = tape && turnReport(r, tape);
    const replayUrl = tape
      ? await publishAgentReplay(env, r, tape, performance)
      : null;
    const { winner, score, reason } = r.state;
    await env.MATCHMAKER.getByName("public").finish(r.matchId, {
      winner,
      score,
      reason,
      noContest: !!r.noContest,
      interface: r.interface,
      startBuild: r.startBuild,
      finishBuild: buildInfo(env),
      unratedSeats: r.unratedSeats,
      unratedReason: unratedReason(r),
      ...(tape && {
        performance,
        privateRejections: privateRejections(r),
      }),
      replayUrl,
    });
    r.settled = true;
    r.replayUrl = replayUrl;
    delete r.retryAt;
    delete r.retries;
  } catch (e) {
    console.error("Public result will retry", e.name);
    r.retries = (r.retries ?? 0) + 1;
    r.retryAt = Date.now() + Math.min(300000, 1000 * 2 ** r.retries);
  }
  await save(db, r);
}
async function load(db, waiters, desk, notify, alarm = false) {
  const r = await db.get("room");
  if (!r) return;
  if (r.expiresAt <= Date.now()) {
    await db.deleteAll();
    return;
  }
  const previous = r.alertVersion;
  const deltas = expireTurn(r);
  const updated = desk.drain(r);
  const warned = warnOpenTurn(r, Date.now());
  if (deltas.length || updated || warned) {
    await save(db, r, { deltas });
    notify(r, previous);
    if (deltas.length) waiters.wakeAll();
  } else if (alarm) await schedule(db, r);
  return r;
}
export class MatchRoom extends DurableObject {
  #waiters = new ChangeWaiters();
  #desk = new BroadcastDesk();
  #sent = new SentReplies();

  // Send only committed changes, away from the player's response path.
  // Delivery is idempotent, including a retry after a lost acknowledgement.
  #notify = (room, previous) => {
    if (
      !room.session ||
      room.alertVersion === previous ||
      room.state.phase !== "playing"
    )
      return;
    const { matchId, alertVersion } = room;
    const alerts = Object.values(room.alerts);
    const send = () =>
      this.env.MATCHMAKER.getByName("public").reportActivity(
        matchId,
        alertVersion,
        alerts,
      );
    this.ctx.waitUntil(
      send()
        .catch(send)
        .catch(() => console.error("Could not deliver session activity")),
    );
  };

  startPublic(setup) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const db = this.ctx.storage;
      const existing = await db.get("room");
      if (existing) {
        if (!existing.publicMatch) throw Error("Arena in use.");
        return Date.parse(existing.created);
      }
      const { room, initial } = publicLobby(setup);
      room.matchId = setup.id;
      room.startBuild = buildInfo(this.env);
      await save(db, room, { initial });
      return Date.parse(room.created);
    });
  }
  // Ends a public round early, without a result or a recording.
  stopPublic(reason) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const db = this.ctx.storage;
      const r = await load(db, this.#waiters, this.#desk, this.#notify);
      if (!r?.publicMatch) return null;
      if (r.noContest) return { score: r.state.score };
      if (r.state.phase !== "playing") return { finished: true };
      r.state = { ...r.state, phase: "ended", winner: null, reason };
      r.noContest = true;
      r.deadline = null;
      r.revision++;
      await save(db, r);
      this.#waiters.wakeAll();
      return { score: r.state.score };
    });
  }
  startPrivate(args, origin) {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (await this.ctx.storage.get("room")) throw Error("Arena in use.");
      let room;
      try {
        room = privateLobby(args);
      } catch (e) {
        return { error: e.message };
      }
      await save(this.ctx.storage, room);
      return privateDetails(origin, this.ctx.id.name, room);
    });
  }

  alarm() {
    return this.ctx.blockConcurrencyWhile(async () => {
      const r = await load(
        this.ctx.storage,
        this.#waiters,
        this.#desk,
        this.#notify,
        true,
      );
      if (r) await settle(this.ctx.storage, r, this.env);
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
    // What this request waits for, set by its first read of the room.
    let wait;
    const serve = async (step) => {
      const db = this.ctx.storage;
      let r = await load(db, this.#waiters, this.#desk, this.#notify);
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
      await settle(db, r, this.env);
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
        if (body.method === "tools/list")
          return reply({ tools: [...matchTools, feedbackTool] });
        if (body.method !== "tools/call")
          return json({
            jsonrpc: "2.0",
            id: body.id,
            error: { code: -32601, message: "Unknown method" },
          });
      }
      if (mcp && body.params?.name === feedbackTool.name)
        return reply(await feedbackReply(req, this.env, body.params.arguments));
      const name = step ? "play" : mcp ? body.params?.name : body.name;
      const args = step ?? (mcp ? (body.params?.arguments ?? {}) : body);
      let refusedChain;
      if (mcp && name === "play_chain") {
        const fields = matchTools.find((t) => t.name === name).inputSchema
          .properties.commands.items.properties;
        try {
          // Re-enter the ordinary command path for each step under this
          // request's lock. Save each accepted action and check the clock.
          const batch = await playChain(
            args,
            async (command) => {
              const result = await serve(command);
              if (result instanceof Response) throw Error("Seat unavailable");
              return result;
            },
            fields,
          );
          return reply({
            content: [{ type: "text", text: JSON.stringify(batch) }],
            isError: !!batch.error,
          });
        } catch (e) {
          // Nothing was sent. Answer with the seat's view, like a refused play.
          refusedChain = e;
        }
      }
      let result = {},
        waitMs = 0,
        error,
        duplicate = false,
        sentLine;
      try {
        if (refusedChain) throw refusedChain;
        if (!args || typeof args !== "object")
          throw Error("Provide an object.");
        if (name === "replay" && !mcp && r.state.phase === "ended") {
          return json(await recording(db, r));
        }
        if (name === "observe" && mcp) {
          if (!wait) {
            const until = waitUntil(args.until);
            waitMs = waitDuration(args.waitMs);
            wait = {
              // A lobby has no turns, so any change there ends the wait.
              until: r.state.phase === "playing" ? until : "change",
              endsAt: Date.now() + waitMs,
              start: seatCursor(r, who),
              // As it stood then, so one answer can't put a second call for
              // the same seat back to sleep.
              sent: this.#sent.to(r, who),
            };
          } else if (wait.until !== "change")
            waitMs = Math.max(0, wait.endsAt - Date.now());
          if (wait.until !== "change") {
            if (waitMs && keepsWaiting(r, who, args, wait))
              return { pending: this.#waiters.wait(who[0], waitMs) };
            waitMs = 0;
          }
        }
        if (name !== "observe") {
          const previous = r.alertVersion;
          const before = r.state;
          result = await seatRequest(r, who, mcp, name, args, (input) =>
            requestDirector(this.env, req, (d) => d.escort(input)),
          );
          if (!result.preview) {
            if (name === "play") {
              if (result.moveResult?.omitted) countPlayIssue(r, who, "omitted");
              await this.#desk.play(
                r,
                before,
                result.deltas,
                (card) =>
                  requestDirector(
                    this.env,
                    req,
                    (d) => d.booth(card),
                    "booth:",
                  ),
                (job) => this.ctx.waitUntil(job),
              );
            }
            await save(db, r, result);
            this.#notify(r, previous);
            const line = name === "say" && r.comms.at(-1);
            sentLine = line || undefined;
            if (line?.channel === "Team") {
              this.#waiters.wake(line.seat[0]);
              // Spectators of a broadcast read both teams.
              if (r.broadcast) this.#waiters.wake("w");
            } else this.#waiters.wakeAll();
            await settle(db, r, this.env);
          }
        }
      } catch (e) {
        error = e.message;
        duplicate = !!e.duplicate;
        // A rejected configuration must not leak partially changed room state.
        r = await db.get("room");
        // Count rejected plays and remember the first failed interaction without
        // adding a frame, changing the deadline or waking other clients.
        const counted =
          name === "play" &&
          r.state.phase === "playing" &&
          countRejectedPlay(r, who, args);
        const previous = r.alertVersion;
        const changed = name === "play" && recordRejection(r, who);
        if (rememberRejection(r, e) || counted || changed)
          await db.put("room", r);
        this.#notify(r, previous);
      }
      const built = await buildRoomPayload({
        r,
        who,
        mcp,
        name,
        args,
        result,
        error,
        duplicate,
        sentLine,
        waitMs,
        sent: wait?.sent,
        seatView,
        listFrames: async (afterSeq) =>
          Array.from(
            (
              await db.list({ prefix: prefix(r), startAfter: key(r, afterSeq) })
            ).values(),
          ),
      });
      if (built.waitTeam)
        return { pending: this.#waiters.wait(built.waitTeam, waitMs) };
      const payload = refusedChain
        ? { chain: refusedChain.chain, ...built.payload }
        : built.payload;
      // A say receipt repeats neither steps nor lines.
      if (mcp && name !== "say")
        this.#sent.note(r, who, name, args ?? {}, payload);
      if (step) return payload;
      return mcp
        ? reply({
            content: [{ type: "text", text: JSON.stringify(payload) }],
            isError: !!error,
          })
        : json(payload, error ? 409 : 200);
    };
    // Register under the lock so no move can slip between reading and
    // subscribing. Release it before waiting so players and alarms can act.
    // until "message" and "turn" can wait again for the time left.
    while (true) {
      const response = await this.ctx.blockConcurrencyWhile(() => serve());
      if (!response.pending) return response;
      await response.pending;
    }
  }
}
