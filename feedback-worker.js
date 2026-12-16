import { DurableObject } from "cloudflare:workers";
import { categories, feedbackPost } from "./feedback-schema.js";
import { readUpload } from "./share-worker.js";

const pageSize = 12;
const board = (env) => env.FEEDBACK.getByName("public");
export class FeedbackBoard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL,
      item TEXT NOT NULL, owner TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_topic ON feedback(category,id DESC);`);
  }
  post(entry) {
    const deleteKey = crypto.randomUUID();
    const item = { ...entry, created: new Date().toISOString() };
    const { id } = this.sql
      .exec(
        "INSERT INTO feedback(category,item,owner) VALUES (?,?,?) RETURNING id",
        item.category,
        JSON.stringify(item),
        deleteKey,
      )
      .one();
    return { item: { id, ...item }, deleteKey };
  }
  browse(category, before) {
    const rows = this.sql
      .exec(
        "SELECT id,item FROM feedback WHERE id < ?" +
          (category ? " AND category = ?" : "") +
          " ORDER BY id DESC LIMIT ?",
        before,
        ...(category ? [category] : []),
        pageSize + 1,
      )
      .toArray();
    const items = rows
      .slice(0, pageSize)
      .map(({ id, item }) => ({ id, ...JSON.parse(item) }));
    return { items, next: rows.length > pageSize ? items.at(-1).id : null };
  }
  remove(id, key) {
    return (
      this.sql.exec("DELETE FROM feedback WHERE id = ? AND owner = ?", id, key)
        .rowsWritten > 0
    );
  }
}

// A replay can become unlisted or revoked after the suggestion is posted.
// Check the whole page against the public index in one call.
const replayId = (entry) => entry.replay.slice("/replay/".length).split("?")[0];
const publicReplays = (env, entries) =>
  env.COMMUNITY.getByName("replay").listedIds(entries.map(replayId));

export async function submitFeedback(req, env, args, agent = true) {
  const entry = feedbackPost(args, new URL(req.url).origin, agent);
  const { success } = await env.FEEDBACK_LIMIT.limit({
    key: req.headers.get("CF-Connecting-IP") || "local",
  });
  if (!success)
    throw Object.assign(Error("Too many posts. Try again in a minute."), {
      status: 429,
    });
  if (entry.replay) {
    if (!(await publicReplays(env, [entry])).length)
      throw Error(
        "Choose a replay published to Community or leave out the link.",
      );
  }
  return board(env).post(entry);
}

// Keep posts out of the room's observations, revisions and replay log.
export async function feedbackReply(req, env, args) {
  try {
    const posted = await submitFeedback(req, env, args);
    return { content: [{ type: "text", text: JSON.stringify(posted) }] };
  } catch (e) {
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ error: e.message }) }],
    };
  }
}
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export async function routeFeedback(req, env, url) {
  const read = req.method === "GET" || req.method === "HEAD";
  if (read && /^\/feedback\/?$/.test(url.pathname)) {
    const shell = await env.ASSETS.fetch(new Request(new URL("/", req.url)));
    const html = (await shell.text()).replace(
      /<title>.*?<\/title>/,
      "<title>Feedback · Good Luck, Have Fun</title>",
    );
    return new Response(req.method === "HEAD" ? null : html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  }
  const path = /^\/api\/feedback(?:\/([1-9]\d{0,14}))?\/?$/.exec(url.pathname);
  if (!path) return;
  if (
    !read &&
    req.headers.has("Origin") &&
    req.headers.get("Origin") !== url.origin
  )
    return json({ error: "Origin not permitted." }, 403);
  if (!path[1] && read) {
    const category = url.searchParams.get("category"),
      before = url.searchParams.get("before");
    if (
      (category !== null && !Object.hasOwn(categories, category)) ||
      (before !== null && !/^[1-9]\d{0,14}$/.test(before))
    )
      return json({ error: "Invalid topic or page." }, 400);
    const page = await board(env).browse(
      category,
      before ? Number(before) : Number.MAX_SAFE_INTEGER,
    );
    const linked = page.items.filter((item) => item.replay);
    if (linked.length) {
      const listed = await publicReplays(env, linked);
      for (const item of linked)
        if (!listed.includes(replayId(item))) delete item.replay;
    }
    return json(page);
  }
  if (!path[1] && req.method === "POST") {
    let body;
    try {
      if (!req.headers.get("Content-Type")?.startsWith("application/json"))
        throw Error();
      body = await readUpload(req, 12000);
    } catch {
      return json({ error: "Send a JSON post under 12 KB." }, 400);
    }
    try {
      return json(await submitFeedback(req, env, body, false), 201);
    } catch (e) {
      return json({ error: e.message }, e.status ?? 400);
    }
  }
  if (path[1] && req.method === "DELETE") {
    const key = /^Bearer ([a-f0-9-]{36})$/.exec(
      req.headers.get("Authorization"),
    )?.[1];
    if (!key || !(await board(env).remove(Number(path[1]), key)))
      return json({ error: "Use the delete key from the original post." }, 403);
    return new Response(null, { status: 204 });
  }
  return json({ error: "Unsupported request." }, 405);
}
