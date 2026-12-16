import {
  dailyShow,
  highlightSchema,
  storeFeatures,
  unindexed,
} from "./highlight-index.js";
import { modelLabel } from "./arena-public.js";
import { modes } from "./arenas.js";
import { recordedName } from "./agent-name.js";
import { DurableObject } from "cloudflare:workers";
import { maps } from "./board.js";
import { mapThemes, normalizeMap } from "./shared-map.js";

const pageSize = 12;
const fold = (text) => text.trim().normalize("NFKC").toLowerCase();

export function communityQuery(params) {
  const kind = params.get("kind") ?? "replay";
  const sort = params.get("sort") ?? "new";
  const q = fold(params.get("q") ?? "");
  const cursor = params.get("cursor");
  if (
    !["map", "replay", "highlight"].includes(kind) ||
    !["new", "top"].includes(sort) ||
    q.length > 120
  )
    return null;
  if (!cursor) return { kind, sort, q };
  const match = /^(\d{1,15})-(\d{1,15})-([0-9a-f]{32})$/.exec(cursor);
  if (!match) return null;
  const [, likes, created, id] = match;
  return { kind, sort, q, after: { likes: +likes, created: +created, id } };
}

// Build the card from the validated, saved snapshot only. No dialogue, notes,
// mission briefs, replay IDs, room details or owner keys belong in the index.
export function listing({ kind, title, data, auto }, id, step) {
  const replay = kind === "replay";
  const source = replay ? data.initial : data;
  const board = replay ? source.board : source;
  if (board?.mode) {
    const card = {
      kind,
      id,
      title,
      board,
      step: 0,
      goal: modes[board.mode],
      layout: board.title,
    };
    if (replay) {
      card.actions = data.events.length;
      const seats = Object.values(data.deltas[0].seats);
      if (auto === true) {
        card.auto = true;
        card.models = seats
          .filter((a) => a.model)
          .map(({ model }) => modelLabel(model));
      }
      card.agentName = seats.map((a) => a.name).join(" · ");
      if (Number.isInteger(step) && step > 0 && step <= card.actions)
        card.step = step;
    }
    return card;
  }
  const card = { kind, id, title, board: normalizeMap(source), step: 0 };
  if (replay) {
    const name = recordedName(data);
    if (name) card.agentName = name;
    card.bot = source.bot;
    card.goal = source.goal;
    card.layout = maps.includes(source.layout) ? source.layout : "Custom";
    card.actions = data.events.length;
    if (Number.isInteger(step) && step > 0 && step <= card.actions)
      card.step = step;
  }
  return card;
}

// One searchable feed per kind. Full records and reaction identities stay
// with their individual Publication objects.
export class CommunityIndex extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY, created INTEGER NOT NULL, likes INTEGER NOT NULL,
        keywords TEXT NOT NULL, card TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS recent ON posts(created DESC, id DESC);
      CREATE INDEX IF NOT EXISTS popular ON posts(likes DESC, created DESC, id DESC);
      ${highlightSchema}
    `);
  }

  publish(card, likes, picks) {
    const keywords = fold(
      [
        card.title,
        card.board.theme,
        mapThemes[card.board.theme],
        card.layout,
        card.goal,
        card.bot,
        card.agentName,
        ...(card.models ?? []),
      ].join(" "),
    );
    this.sql.exec(
      `INSERT INTO posts(id, created, likes, keywords, card) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET likes=excluded.likes, card=excluded.card, keywords=excluded.keywords`,
      card.id,
      Date.now(),
      likes,
      keywords,
      JSON.stringify(card),
    );
    if (card.auto && picks) this.updateFeatures(card.id, picks);
  }

  updateFeatures(id, picks) {
    storeFeatures(this.sql, id, picks);
  }

  // A single shared scan handles concurrent first visits. Process old
  // public Arena matches in small batches without calling the AI director.
  #scanning;
  #scan() {
    return (this.#scanning ??= this.#backfill().finally(() => {
      this.#scanning = null;
    }));
  }
  async #backfill() {
    const batch = 8;
    const ids = unindexed(this.sql, batch + 1);
    if (!ids.length) return false;
    const jobs = await Promise.allSettled(
      ids.slice(0, batch).map(async (id) => {
        const picks = await this.env.SHARES.getByName(
          "replay/" + id,
        ).archiveFeatures();
        storeFeatures(this.sql, id, picks, false);
      }),
    );
    // Failed reads remain eligible on the next visit. Avoid keeping an
    // alarm alive forever if old storage can't be reached.
    const more =
      ids.length > batch && jobs.some((r) => r.status === "fulfilled");
    if (more) await this.ctx.storage.setAlarm(Date.now() + 1000);
    return more;
  }
  async alarm() {
    await this.#scan();
  }
  async gallery(query) {
    const indexing = await this.#scan();
    return { ...this.browse(query), indexing };
  }

  shows(day) {
    return dailyShow(this.sql, day);
  }

  remove(id) {
    this.sql.exec("DELETE FROM posts WHERE id = ?", id);
    this.sql.exec("DELETE FROM highlights WHERE id = ?", id);
  }

  listedIds(ids) {
    const placeholders = ids.map(() => "?").join(",");
    return this.sql
      .exec("SELECT id FROM posts WHERE id IN (" + placeholders + ")", ...ids)
      .toArray()
      .map((row) => row.id);
  }

  updateLikes(id, likes) {
    // A reaction can never create a listing.
    this.sql.exec("UPDATE posts SET likes = ? WHERE id = ?", likes, id);
  }

  browse({ kind, sort, q, after }) {
    const clips = kind === "highlight";
    const top = sort === "top";
    const order = top
      ? "likes DESC, created DESC, id DESC"
      : "created DESC, id DESC";
    const filters = [],
      args = [];
    if (clips)
      filters.push(
        "json_extract(card,'$.auto')=1 AND json_extract(picks,'$[0].round') IS NOT NULL",
      );
    if (after) {
      filters.push(
        top ? "(likes, created, id) < (?, ?, ?)" : "(created, id) < (?, ?)",
      );
      if (top) args.push(after.likes);
      args.push(after.created, after.id);
    }
    if (q) {
      filters.push(
        clips
          ? "(instr(keywords, ?) > 0 OR EXISTS (SELECT 1 FROM json_each(picks) WHERE instr(lower(json_extract(value,'$.category') || ' ' || json_extract(value,'$.title')),?) > 0))"
          : "instr(keywords, ?) > 0",
      );
      if (clips) args.push(q);
      args.push(q);
    }
    const where = filters.length ? "WHERE " + filters.join(" AND ") : "";
    const source = clips ? "posts JOIN highlights USING(id)" : "posts";
    const rows = this.sql
      .exec(
        `SELECT id, created, likes, card ${clips ? ",picks" : ""} FROM ${source} ${where} ORDER BY ${order} LIMIT ?`,
        ...args,
        pageSize + 1,
      )
      .toArray();
    const more = rows.length > pageSize;
    if (more) rows.pop();
    const tail = rows.at(-1);
    return {
      items: rows.map(({ created, likes, card, picks }) => {
        const item = JSON.parse(card);
        if (item.auto && item.models)
          item.models = item.models.map((family) => modelLabel({ family }));
        return {
          ...item,
          created,
          likes,
          ...(clips && { kind: "highlight", clips: JSON.parse(picks) }),
        };
      }),
      next: more ? [tail.likes, tail.created, tail.id].join("-") : null,
    };
  }
}
