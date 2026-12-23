import { assembleStudy, shadowReview } from "./study-service.js";
import { applySegmentScript, segmentCueCard } from "./parcel-ai.js";
import { archiveRecord, showRecord } from "./parcel-index.js";
import { draftSegment } from "./parcel-segment.js";
import { storyCueCard, storyScript } from "./story-ai.js";

import { buildInfo } from "./build-info.js";
import { shareHeaders as headers, sharedPage } from "./share-page.js";
import { sharedImage } from "./card-image.js";
import { dailyPath } from "./clip-link.js";
import { featureIndex } from "./feature-clips.js";
import { chooseMoment } from "./highlight-editor.js";
import { validDay } from "./highlight-index.js";
import { DurableObject } from "cloudflare:workers";
import { publication, overview, agentPublication } from "./publication.js";
import { communityQuery, listing } from "./community-index.js";

const json = (data, status = 200) => Response.json(data, { headers, status });
const problem = (status, error) => json({ error }, status);
const missing = () => problem(404, "This link is unavailable.");

// Stable run IDs keep retries of a final turn on one publication and one
// Community row. No seat capabilities or private room IDs enter either API.
export async function publishAgentReplay(env, room, tape, performance) {
  const record = agentPublication(room, tape);
  const path = "replay/" + record.data.id;
  await env.SHARES.getByName(path).publishAgent(record, {
    performance,
    build: {
      start: room.startBuild?.id ?? null,
      finish: buildInfo(env)?.id ?? null,
    },
    retries: Object.entries(room.issues ?? {}).flatMap(([seat, v]) =>
      v.repeat ? [{ seat, ...v.repeat }] : [],
    ),
  });
  return "/" + path;
}

// Raise it when the text of a link preview changes.
const previewVersion = 2;

// Shared snapshots have their own lifetime. A room closing never deletes a link.
export class Publication extends DurableObject {
  // Listing changes, revocations and heart counts from this one link must
  // reach the index in order, even while awaiting its RPC. Reads stay free.
  #pending = Promise.resolve();
  #mutate(work) {
    const next = this.#pending.then(work);
    this.#pending = next.catch(() => {});
    return next;
  }

  async #write(record, step, metadata) {
    // Use small binary chunks so long replays don't depend on single-value sizes.
    const bytes = new TextEncoder().encode(JSON.stringify(record));
    const parts = {};
    for (let offset = 0; offset < bytes.length; offset += 100000)
      parts["part" + offset] = bytes.slice(offset, offset + 100000);
    await this.ctx.storage.put({
      ...metadata,
      preview: overview(record),
      previewVersion,
      step,
      ...parts,
    });
  }
  async publish(record, step) {
    const owner = crypto.randomUUID();
    await this.#write(record, step, { owner });
    return owner;
  }
  publishAgent(record, meta) {
    return this.#mutate(async () => {
      const kv = this.ctx.storage.kv;
      if (!record.auto || record.kind !== "replay" || kv.get("owner"))
        throw Error("Unexpected replay publication.");
      if (kv.get("listed")) return;
      // If an earlier attempt wrote the tape and lost the index reply,
      // finish publishing that same snapshot. Re-insertion keeps its likes.
      if (kv.get("auto")) record = JSON.parse(await this.read());
      else await this.#write(record, 0, { auto: true });
      const card = listing(record, record.data.id, 0);
      let picks;
      try {
        picks = featureIndex(record.data);
      } catch {
        // The studio can score the archived tape on demand. Never let
        // optional editing hold up publication, settlement or ratings.
        console.warn("Unable to index Arena clips");
      }
      const publishedAt = Date.now();
      await this.env.COMMUNITY.getByName("replay").publish(
        card,
        kv.get("hearts") ?? 0,
        picks,
      );
      kv.put("listed", true);
      // Only new automatic broadcasts reach this path. An optional
      // punchline selection must never delay settlement or the next turn.
      this.ctx.waitUntil(
        shadowReview(this.env, record.data, meta).catch(() =>
          console.warn("Study unavailable"),
        ),
      );
      this.ctx.waitUntil(this.#produce(record.data, picks, publishedAt));
    });
  }

  async #produce(tape, initialPicks, publishedAt) {
    let picks = initialPicks;
    if (this.env.AI) {
      const reviewed = await this.#review(tape);
      if (reviewed) picks = reviewed;
    }
    await this.#recordFacts(tape, publishedAt);
    try {
      let segment = draftSegment(tape, picks, publishedAt);
      if (!segment) return;
      if (this.env.AI) {
        const limit = await this.env.DIRECTOR_LIMIT.limit({
          key: "parcel-segment",
        });
        if (limit.success) {
          const script = await this.env.DIRECTOR.getByName(
            "glhf",
          ).parcelSegment(segmentCueCard(segment, tape));
          segment = applySegmentScript(segment, tape, script);
        }
      }
      await this.env.COMMUNITY.getByName("replay").storeSegment(segment);
    } catch {
      console.warn("Parcel Center segment production unavailable");
    }
  }

  // Every match counts toward the day's story, with or without a highlight.
  async #recordFacts(tape, publishedAt) {
    try {
      const community = this.env.COMMUNITY.getByName("replay");
      const { facts, cut } = showRecord(tape, publishedAt);
      const found = await community.storeFacts(tape.id, facts, cut);
      // Each story costs money. Without the switch Hal reads the local lines.
      if (!found || this.env.STORY_AI !== "on") return;
      const limit = await this.env.DIRECTOR_LIMIT.limit({
        key: "parcel-story",
      });
      if (!limit.success) return;
      const written = await this.env.DIRECTOR.getByName("glhf").parcelStory(
        storyCueCard(found.story),
      );
      const script = storyScript(found.story, found.facts, written);
      if (script) await community.storeScript(tape.id, script);
    } catch {
      // The archive job reads the recording again on the next visit.
      console.warn("Parcel Center facts unavailable");
    }
  }

  async #review(tape) {
    try {
      const mic = await chooseMoment(tape, async (input) => {
        const limit = await this.env.DIRECTOR_LIMIT.limit({
          key: "highlight-review",
        });
        if (limit.success)
          return this.env.DIRECTOR.getByName("glhf").highlight(input);
      });
      if (mic) {
        const updated = featureIndex(tape, mic);
        await this.env.COMMUNITY.getByName("replay").updateFeatures(
          tape.id,
          updated,
        );
        return updated;
      }
    } catch {
      console.warn("Highlight review unavailable");
    }
    return null;
  }

  async archiveStudy() {
    const kv = this.ctx.storage.kv;
    if (!kv.get("auto") || !kv.get("listed")) return null;
    const record = JSON.parse(await this.read());
    return record?.auto ? assembleStudy(record.data).report : null;
  }
  async archiveShow(match) {
    const kv = this.ctx.storage.kv;
    const text = kv.get("auto") && kv.get("listed") ? await this.read() : null;
    // No recording is a match without facts.
    return archiveRecord(text ?? "{}", match);
  }
  async archiveFeatures() {
    const kv = this.ctx.storage.kv;
    if (!kv.get("auto") || !kv.get("listed")) return [];
    const record = JSON.parse(await this.read());
    return record?.auto ? featureIndex(record.data) : [];
  }
  async preview() {
    const kv = this.ctx.storage.kv;
    if (kv.get("auto") && kv.get("previewVersion") !== previewVersion) {
      // Written when a link still named the winner. Write it again, once.
      const preview = overview(JSON.parse(await this.read()));
      await this.ctx.storage.put({ preview, previewVersion });
    }
    return kv.get("preview");
  }
  async read() {
    const parts = await this.ctx.storage.list({ prefix: "part" });
    if (!parts.size) return null;
    const chunks = [...parts]
      .sort(([a], [b]) => Number(a.slice(4)) - Number(b.slice(4)))
      .map(([, v]) => v);
    return new Blob(chunks, { type: "application/json" }).text();
  }
  reaction(kind, id, token, wanted) {
    return this.#mutate(async () => {
      const kv = this.ctx.storage.kv;
      if (!kv.get("owner") && !kv.get("auto")) return null;
      const key = "heart/" + token;
      let count = kv.get("hearts") ?? 0;
      let liked = !!token && !!kv.get(key);
      if (wanted != null && wanted !== liked) {
        if (wanted) kv.put(key, true);
        else kv.delete(key);
        count += wanted ? 1 : -1;
        kv.put("hearts", count);
        liked = wanted;
      }
      if (wanted != null && kv.get("listed"))
        await this.env.COMMUNITY.getByName(kind).updateLikes(id, count);
      return { count, liked };
    });
  }

  visibility(kind, id, owner, listed, step) {
    return this.#mutate(async () => {
      const kv = this.ctx.storage.kv;
      if (!owner || owner !== kv.get("owner")) return null;
      if (listed) {
        const card = listing(
          JSON.parse(await this.read()),
          id,
          step ?? kv.get("step"),
        );
        // Record the cleanup obligation before the RPC. An interrupted
        // publish can still be unlisted or revoked by this owner.
        kv.put("listed", true);
        kv.put("step", card.step);
        await this.env.COMMUNITY.getByName(kind).publish(
          card,
          kv.get("hearts") ?? 0,
        );
      } else await this.#unlist(kind, id);
      return { listed, step: kv.get("step") ?? 0 };
    });
  }

  async #unlist(kind, id) {
    const kv = this.ctx.storage.kv;
    if (!kv.get("listed")) return;
    await this.env.COMMUNITY.getByName(kind).remove(id);
    kv.delete("listed");
  }

  remove(kind, id, owner) {
    return this.#mutate(async () => {
      if (!owner || owner !== this.ctx.storage.kv.get("owner")) return false;
      await this.#unlist(kind, id);
      await this.ctx.storage.deleteAll();
      return true;
    });
  }
}

export async function readUpload(req, limit = 3000000) {
  if (Number(req.headers.get("content-length")) > limit)
    throw Error("Use a file under 3 MB.");
  const chunks = [];
  let length = 0;
  for await (const chunk of req.body) {
    length += chunk.byteLength;
    if (length > limit) throw Error("Use a file under 3 MB.");
    chunks.push(chunk);
  }
  return JSON.parse(await new Blob(chunks).text());
}

export async function routeShare(req, env, url) {
  const read = req.method === "GET" || req.method === "HEAD";
  const path = url.pathname.replace(/\/$/, "");
  if (
    (path === "/community" ||
      path === dailyPath ||
      path === "/parcel-center") &&
    read
  ) {
    const shell = await env.ASSETS.fetch(new Request(new URL("/", req.url)));
    const html = (await shell.text()).replace(
      /<title>.*?<\/title>/,
      path === "/parcel-center"
        ? "<title>Parcel Center · GLHF</title>"
        : path === dailyPath
          ? "<title>Daily top five · Community · GLHF</title>"
          : "<title>Community · GLHF</title>",
    );
    return new Response(req.method === "HEAD" ? null : html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  }
  if (path === "/api/parcel-center" && read) {
    const day = url.searchParams.get("day");
    const segment = url.searchParams.get("segment");
    if (day !== null && !validDay(day))
      return problem(400, "Use a real UTC date in YYYY-MM-DD format.");
    if (segment !== null && !/^[a-f0-9]{32}$/.test(segment))
      return problem(400, "Invalid segment identifier.");
    const show = await env.COMMUNITY.getByName("replay").parcelCenter(
      day,
      segment,
    );
    return Response.json(req.method === "HEAD" ? null : show, {
      headers,
    });
  }
  if (path === "/api/research" && read) {
    const id = url.searchParams.get("id"),
      after = Number(url.searchParams.get("after") ?? 0);
    if (
      (id !== null && !/^[a-f0-9]{32}$/.test(id)) ||
      !Number.isSafeInteger(after) ||
      after < 0 ||
      (id && after)
    )
      return problem(400, "Invalid research cursor or replay.");
    const page = await env.COMMUNITY.getByName("replay").research(after, id);
    return Response.json(req.method === "HEAD" ? null : page, {
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (url.pathname === "/api/highlights" && read) {
    const day = url.searchParams.get("day");
    if (day !== null && !validDay(day))
      return problem(400, "Use a real UTC date in YYYY-MM-DD format.");
    return json(await env.COMMUNITY.getByName("replay").shows(day));
  }
  if (/^\/api\/community\/?$/.test(url.pathname) && read) {
    const query = communityQuery(url.searchParams);
    if (!query) return problem(400, "Invalid community search.");
    if (query.kind === "highlight")
      return json(await env.COMMUNITY.getByName("replay").gallery(query));
    return json(await env.COMMUNITY.getByName(query.kind).browse(query));
  }
  const image = /^\/(replay|map)\/([a-f0-9]{32})\/card\.png$/.exec(path);
  if (image && read) {
    const [, kind, id] = image;
    return sharedImage(req, env, env.SHARES.getByName(kind + "/" + id));
  }
  const match = url.pathname.match(
    /^\/(api\/share\/)?(map|replay)(?:\/([a-f0-9]{32})(\/like)?)?\/?$/,
  );
  if (!match) return null;
  const [, api, kind, id, like] = match;
  if (!read && req.headers.get("Origin") !== url.origin)
    return problem(403, "Use the share button in GLHF.");
  if (api && !id && req.method === "POST") {
    if (
      !req.headers.get("Content-Type")?.startsWith("application/json") ||
      !req.body
    )
      return problem(400, "Expected a JSON snapshot.");
    const { success } = await env.PUBLISH_LIMIT.limit({
      key: req.headers.get("CF-Connecting-IP") || "local",
    });
    if (!success)
      return problem(429, "Too many new links. Try again in a minute.");
    let body, record;
    try {
      body = await readUpload(req);
      record = publication(kind, body);
    } catch (e) {
      return problem(
        400,
        e instanceof SyntaxError || e instanceof TypeError
          ? "Invalid snapshot."
          : e.message,
      );
    }
    const code = crypto.randomUUID().replaceAll("-", "");
    const post = env.SHARES.getByName(kind + "/" + code);
    const listed = body.listed === true;
    const step =
      kind === "replay" &&
      Number.isInteger(body.step) &&
      body.step > 0 &&
      body.step <= record.data.events.length
        ? body.step
        : 0;
    const owner = await post.publish(record, step);
    if (listed) {
      try {
        await post.visibility(kind, code, owner, true, step);
      } catch {
        await env.SHARES.getByName(kind + "/" + code).remove(kind, code, owner);
        return problem(503, "Could not publish to Community. Try again.");
      }
    }
    return json({ id: code, owner, listed, step }, 201);
  }
  if (!id) return missing();
  const post = env.SHARES.getByName(kind + "/" + id);
  if (like) {
    if (!api) return missing();
    if (!["GET", "PUT", "DELETE"].includes(req.method))
      return problem(405, "Method not allowed.");
    const token = req.headers.get("X-GLHF-Reaction");
    if ((!read || token) && !/^[0-9a-f]{32}$/.test(token))
      return problem(400, "Missing reaction key.");
    if (!read) {
      const { success } = await env.PUBLISH_LIMIT.limit({
        key: "heart:" + (req.headers.get("CF-Connecting-IP") || "local"),
      });
      if (!success) return problem(429, "Try again in a minute.");
    }
    const result = await post.reaction(
      kind,
      id,
      token,
      read ? null : req.method === "PUT",
    );
    return result ? json(result) : missing();
  }
  if (!api && read) return sharedPage(req, env, kind, post);
  if (api && req.method === "GET") {
    const value = await post.read();
    return value === null
      ? missing()
      : new Response(value, {
          headers: {
            ...headers,
            "Content-Type": "application/json; charset=utf-8",
          },
        });
  }
  const owner = req.headers.get("X-GLHF-Owner");
  if (api && req.method === "PATCH") {
    if (
      !req.headers.get("Content-Type")?.startsWith("application/json") ||
      !req.body
    )
      return problem(400, "Expected a visibility setting.");
    const body = await readUpload(req, 1024).catch(() => null);
    if (typeof body?.listed !== "boolean")
      return problem(400, "Choose whether to list this link.");
    if (body.listed) {
      const { success } = await env.PUBLISH_LIMIT.limit({
        key: req.headers.get("CF-Connecting-IP") || "local",
      });
      if (!success) return problem(429, "Try again in a minute.");
    }
    const result = await post.visibility(
      kind,
      id,
      owner,
      body.listed,
      body.step,
    );
    return result ? json(result) : missing();
  }
  if (api && req.method === "DELETE") {
    return (await post.remove(kind, id, owner))
      ? json({ removed: true })
      : missing();
  }
  return problem(405, "Method not allowed.");
}
