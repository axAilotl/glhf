import { studySchema, saveStudy, studyPage } from "./study-index.js";
import {
  parcelDay,
  parcelSchema,
  parcelSegmentById,
  storeArchive,
  storeFacts,
  storeScript,
  storeSegment,
  storyOf,
  unbuiltMatches,
} from "./parcel-index.js";
import {
  dailyShow,
  featuredClips,
  highlightSchema,
  savedPicks,
  storeFeatures,
  unindexed,
} from "./highlight-index.js";
import { browsePosts, fold } from "./community-query.js";
export { communityQuery } from "./community-query.js";
import { splitName } from "./model-names.js";
import { modelLabel } from "./arena-public.js";
import { matchModes as modes } from "./arenas.js";
import { recordedName } from "./agent-name.js";
import { DurableObject } from "cloudflare:workers";
import { maps } from "./board.js";
import { mapThemes, normalizeMap } from "./shared-map.js";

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
        const models = seats.map((a) => a.model).filter(Boolean);
        card.models = models.map(modelLabel);
        card.families = [
          ...new Set(
            models.map(({ family, version }) => splitName(family, version)[0]),
          ),
        ];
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
      ${studySchema}
      ${parcelSchema}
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

  study(report, enabled) {
    return saveStudy(this.sql, report, enabled);
  }
  reviewed(id, shadow) {
    this.sql.exec(
      "UPDATE studies SET shadow=? WHERE id=? AND trial IS NOT NULL AND json_extract(shadow,'$.status')='pending'",
      JSON.stringify(shadow),
      id,
    );
  }
  async research(after, id) {
    const page = studyPage(this.sql, after, id);
    if (id && !page.reports.length) {
      const [post] = this.sql
        .exec(
          "SELECT id FROM posts WHERE id=? AND json_extract(card,'$.auto')=1",
          id,
        )
        .toArray();
      if (post) {
        const report = await this.env.SHARES.getByName(
          "replay/" + id,
        ).archiveStudy();
        if (report)
          page.reports = [
            { ...report, trial: null, shadow: { status: "archive" } },
          ];
      }
    }
    if (!id && after === 0) this.ctx.waitUntil(this.#studyArchive());
    return page;
  }
  #indexing;
  #studyArchive() {
    return (this.#indexing ??= this.#indexBatch().finally(() => {
      this.#indexing = null;
    }));
  }
  async #indexBatch() {
    // Never submit old broadcasts to a model. Leave a grace period for
    // brand-new reports to arrive with their settlement counters.
    const batch = this.sql
      .exec(
        "SELECT p.id FROM posts p LEFT JOIN studies s ON s.id=p.id WHERE s.id IS NULL AND p.id NOT IN (SELECT id FROM study_skips) AND p.created<? AND json_extract(p.card,'$.auto')=1 ORDER BY p.created DESC LIMIT 6",
        Date.now() - 300000,
      )
      .toArray();
    const jobs = await Promise.allSettled(
      batch.map(async ({ id }) => {
        const report = await this.env.SHARES.getByName(
          "replay/" + id,
        ).archiveStudy();
        if (report) saveStudy(this.sql, report, false);
        else this.sql.exec("INSERT OR IGNORE INTO study_skips VALUES(?)", id);
        return !!report;
      }),
    );
    if (batch.length === 6 && jobs.some((j) => j.status === "fulfilled"))
      await this.ctx.storage.setAlarm(Date.now() + 2000);
  }
  updateFeatures(id, picks) {
    storeFeatures(this.sql, id, picks);
  }
  storeSegment(segment) {
    storeSegment(this.sql, segment, true);
  }
  // Returns the match's best story so far, for its one chance at a script.
  storeFacts(id, facts, cut) {
    storeFacts(this.sql, id, facts, cut);
    return storyOf(this.sql, id);
  }
  storeScript(id, script) {
    storeScript(this.sql, id, script);
  }

  #segmenting;
  #showArchive() {
    return (this.#segmenting ??= this.#buildShowBatch().finally(() => {
      this.#segmenting = null;
    }));
  }
  async #buildShowBatch() {
    const batch = 6;
    const rows = unbuiltMatches(this.sql, batch + 1);
    if (!rows.length) return false;
    const jobs = await Promise.allSettled(
      rows.slice(0, batch).map(async ({ id, created }) => {
        await this.#archiveMatch(id, created);
      }),
    );
    const more =
      rows.length > batch && jobs.some((r) => r.status === "fulfilled");
    if (more) await this.ctx.storage.setAlarm(Date.now() + 1200);
    return more;
  }

  async #archiveMatch(id, created) {
    const picks = savedPicks(this.sql, id);
    const record = await this.env.SHARES.getByName("replay/" + id).archiveShow({
      id,
      created,
      picks,
    });
    storeArchive(this.sql, id, record);
    return record.segment;
  }

  async parcelCenter(day, segmentId) {
    const indexing = await this.#showArchive();
    let requested = null;
    if (segmentId) {
      requested = parcelSegmentById(this.sql, segmentId);
      if (!requested) {
        const post = this.sql
          .exec(
            "SELECT id, created FROM posts WHERE id=? AND json_extract(card,'$.auto')=1",
            segmentId,
          )
          .toArray()[0];
        if (post) requested = await this.#archiveMatch(post.id, post.created);
      }
      if (requested && !day) day = requested.day;
    }
    return {
      ...parcelDay(this.sql, day),
      indexing,
      ...(segmentId && { requested }),
    };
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
    await this.#studyArchive();
    await this.#showArchive();
  }
  async gallery(query) {
    const indexing = await this.#scan();
    return {
      ...this.browse(query),
      indexing,
      ...(!query.q &&
        !query.after && { featured: featuredClips(this.sql, query.day) }),
    };
  }

  shows(day) {
    return dailyShow(this.sql, day);
  }

  remove(id) {
    this.sql.exec("DELETE FROM studies WHERE id = ?", id);
    this.sql.exec("DELETE FROM segments WHERE id = ?", id);
    this.sql.exec("DELETE FROM match_facts WHERE id = ?", id);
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

  browse(query) {
    return browsePosts(this.sql, query);
  }
}
