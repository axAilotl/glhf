import { briefsFor } from "./agent-radio.js";
import { AgentLadder } from "./agent-ladder.js";
import { nameHandle, uniqueName } from "./agent-name.js";
import { formatOf, hostedPools, pools, PUBLIC_NOTICE } from "./agent-games.js";
import { fixtureTag, noticeFor } from "./fixture.js";
import { FixtureStore } from "./fixture-store.js";
import { KitStep, leaseMs } from "./kit-step.js";
import { LobbyChat } from "./lobby-chat.js";
import { agentClock } from "./match-effort.js";
// The matchmaker owns the lobby, the sessions and the rating ledger. Each
// arena remains the authority for turns. Seating is synchronous and durable
// before starting a room, so a retry cannot assign a waiting player twice.
import { randomKey } from "./match-room.js";
import { isRumble } from "./modes/scenarios.js";
import { lobbyKey, OpenLobby } from "./open-lobby-store.js";
import { roomLifetime } from "./room-clock.js";
import { EffortStats } from "./turn-report.js";
import { upgradeLadder } from "./ladder-upgrade.js";
import { recordModelResult, upgradeModelElo } from "./model-results.js";
import {
  modelRankMinimum,
  modelStartElo,
  profile,
  startingRating,
  updateRatings,
} from "./ladder.js";

export { leaseMs };
const closedMs = 10 * 60_000;
const startRetryMs = 3_000;
const exhibition = (key) => key.startsWith("fx_");
// A newer version can leave formats in storage that this one doesn't know. They
// have no pool here. What needs one leaves them alone, so nobody else waits.
const poolByKey = (key) => hostedPools.find((p) => p.key === key);
const known = (row) => !!poolByKey(row.pool);
const token = () => "q." + randomKey() + randomKey();
const one = (rows) => rows[0];
// A guest can also have a callsign. Only a verified registration switches
// the whole match to individual Elo, keeping mixed games off the model ledger.
const ratingTrack = (players) =>
  players.some((p) => p.agentId) ? "agent" : "model";
const clearPlayer = ({
  id,
  team,
  model,
  rating,
  name,
  bot,
  agentId,
  effort,
  turnSeconds,
}) => ({
  ...(effort && { effort }),
  ...(turnSeconds && { turnSeconds }),
  id,
  ...(agentId && { agentId }),
  team,
  model: profile(model),
  rating,
  name,
  bot,
});
const gameInfo = ({
  id,
  players,
  pool,
  watch,
  started,
  ended,
  roundTag,
  round,
}) => {
  const { mode, duel, teamSize, ranked } = poolByKey(pool);
  const roster = JSON.parse(players).map(clearPlayer);
  return {
    mode,
    duel,
    teamSize,
    ranked: ranked && !roundTag,
    ...(ranked && !roundTag && !ended && { ratingTrack: ratingTrack(roster) }),
    started,
    players: roster,
    turnSeconds: roster[0]?.turnSeconds ?? 20,
    ...(roundTag && {
      fixture: fixtureTag(JSON.parse(roundTag), mode),
      round,
    }),
    watchUrl: "/multiplayer#" + id + "/" + watch,
  };
};

// Why a closed ticket can't act, and what to do instead.
const closedText = (t) => {
  const { reason, next } = JSON.parse(t.closed);
  return next ? reason + " " + next : reason;
};
export class QueueStore {
  // Bumped when something waiting players can see has changed.
  version = 0;
  constructor(storage, random = Math.random) {
    this.storage = storage;
    this.rows = (sql, ...bind) => storage.sql.exec(sql, ...bind).toArray();
    this.rows(`CREATE TABLE IF NOT EXISTS tickets (
 id TEXT PRIMARY KEY, pool TEXT NOT NULL, joined INTEGER NOT NULL, expires INTEGER NOT NULL,
 agent TEXT NOT NULL, room TEXT, seat TEXT, secret TEXT
 );
 CREATE TABLE IF NOT EXISTS lobby_retries (digest TEXT PRIMARY KEY, ticket TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS waiting ON tickets(pool, room, joined);
 CREATE INDEX IF NOT EXISTS expiration ON tickets(expires);
 CREATE INDEX IF NOT EXISTS by_room ON tickets(room);
 CREATE TABLE IF NOT EXISTS models (
 id TEXT PRIMARY KEY, data TEXT NOT NULL, rating INTEGER NOT NULL, played INTEGER NOT NULL, updated INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS ranked ON models(rating DESC, played DESC);
 CREATE TABLE IF NOT EXISTS games (
 id TEXT PRIMARY KEY, pool TEXT NOT NULL, players TEXT NOT NULL, watch TEXT NOT NULL,
 created INTEGER NOT NULL, seed INTEGER NOT NULL, started INTEGER, ended INTEGER, result TEXT
 );
 CREATE INDEX IF NOT EXISTS recent ON games(ended DESC,started DESC);`);
    upgradeLadder(this);
    this.modelRebasePending = !upgradeModelElo(this);
    this.agents = new AgentLadder(this.rows);
    this.kits = new KitStep(this.rows);
    this.chat = new LobbyChat(this.rows);
    this.lobby = new OpenLobby(this, random);
    this.fixtures = new FixtureStore(this);
    this.efforts = new EffortStats(this.rows);
  }
  model(input) {
    const model = profile(input);
    const row = one(this.rows("SELECT data FROM models WHERE id=?", model.key));
    return row
      ? JSON.parse(row.data)
      : {
          model,
          rating: startingRating(model.tier),
          wins: 0,
          losses: 0,
          draws: 0,
        };
  }
  storeModel(stats, now) {
    this.rows(
      "INSERT OR REPLACE INTO models(id,data,rating,played,updated) VALUES(?,?,?,?,?)",
      stats.model.key,
      JSON.stringify(stats),
      stats.rating,
      stats.wins + stats.losses + stats.draws,
      now,
    );
  }
  // A guest who picks a name that somebody waiting, or in the same session,
  // already has gets a number after it. A registered player always keeps their own.
  #nameFor(entry, identity, fixtureId, now) {
    if (identity.agentId) return {};
    const present = this.rows(
      "SELECT json_extract(agent,'$.name') AS name FROM tickets WHERE expires>? AND pool!='closed' AND (room IS NULL OR pool=?)",
      now,
      fixtureId ?? null,
    );
    const taken = new Set(present.map((t) => nameHandle(t.name)));
    const name = uniqueName(
      entry.name,
      (claim) => taken.has(claim) || this.agents.registered(claim),
    );
    return name === entry.name ? {} : { name, askedName: entry.name };
  }
  join(agent, now, digest, inviteDigest, party) {
    // Store named fields only. A caller can't declare an agentId or a rating.
    const { pool, partySize, retryDigest } = agent;
    if (retryDigest) {
      const previous = one(
        this.rows(
          "SELECT ticket FROM lobby_retries WHERE digest=?",
          retryDigest,
        ),
      );
      if (previous && this.find(previous.ticket, now)) return previous.ticket;
    }
    const { name, broadcast, effort, model, turnSeconds } = agent;
    const { bot, weapon, utility, sizes, choose } = agent;
    const entry = {
      ...{ name, broadcast, effort, model, turnSeconds },
      ...{ bot, weapon, utility, sizes, choose },
    };
    const identity = this.agents.identify(entry.name, digest, now);
    const slot =
      inviteDigest === undefined
        ? null
        : this.fixtures.claim(inviteDigest, { ...entry, ...identity }, now);
    if (!slot && pool !== lobbyKey && !poolByKey(pool))
      throw Error("Choose an open queue or provide a valid fixture invite.");
    if (!slot && party) this.lobby.checkParty(party, entry, now);
    const fixtureId = slot?.fixture.fixtureId;
    const named = this.#nameFor(entry, identity, fixtureId, now);
    const ticket = token();
    // Keep the first recorded tier when the same model joins again.
    const stats = this.model(entry.model);
    if (!slot && !identity.agentId) this.storeModel(stats, now);
    this.storage.transactionSync(() => {
      this.rows(
        "INSERT INTO tickets(id,pool,joined,expires,agent,seat) VALUES(?,?,?,?,?,?)",
        ticket,
        fixtureId ?? pool,
        now,
        slot?.fixture.master
          ? now + roomLifetime
          : Math.min(now + leaseMs, slot?.fixture.expires ?? Infinity),
        JSON.stringify({
          ...entry,
          pool,
          ...identity,
          ...named,
          model: slot || identity.agentId ? entry.model : stats.model,
        }),
        slot?.seat ?? null,
      );
      // A kit sent while joining is a choice. Without one, the kit step waits.
      if (retryDigest)
        this.rows(
          "INSERT OR REPLACE INTO lobby_retries VALUES(?,?)",
          retryDigest,
          ticket,
        );
      this.kits.enter(
        ticket,
        {
          place: slot?.seat,
          ready: !entry.choose,
          ...(!slot && { party, partySize }),
        },
        now,
      );
    });
    this.version++;
    return ticket;
  }
  find(ticket, now) {
    const t = one(
      this.rows(
        `SELECT t.*,e.lineup,e.place,e.party,e.ready,e.closed,e.saidAll,e.saidTeam
        FROM tickets t LEFT JOIN entries e ON e.ticket=t.id WHERE t.id=? AND t.expires>?`,
        ticket,
        now,
      ),
    );
    return t && { ...t, place: t.place ?? t.seat };
  }
  // End a ticket with a reason its owner can still read.
  close(ticket, notice, now) {
    this.kits.adopt(ticket, null, now);
    this.rows(
      "UPDATE entries SET lineup=NULL,place=NULL,party=NULL,closed=? WHERE ticket=?",
      JSON.stringify(notice),
      ticket,
    );
    this.rows(
      "UPDATE tickets SET pool='closed',seat=NULL,expires=? WHERE id=?",
      now + closedMs,
      ticket,
    );
    this.version++;
  }
  leave(ticket, now) {
    const t = this.find(ticket, now);
    if (!t) return { status: "expired" };
    if (t.room)
      throw Error("Your match has started. Observe to take your turn.");
    this.rows("DELETE FROM tickets WHERE id=?", ticket);
    this.rows("DELETE FROM entries WHERE ticket=?", ticket);
    this.version++;
    return { status: "left" };
  }
  // A check-in. Seated players are covered by their kit step or session.
  checkIn(ticket, now) {
    const t = this.find(ticket, now);
    if (!t || t.room || t.pool === "closed") return;
    this.kits.adopt(ticket, t.place, now);
    this.rows("UPDATE entries SET seen=? WHERE ticket=?", now, ticket);
    const fixture = exhibition(t.pool) ? this.fixtures.get(t.pool) : null;
    const lease = fixture?.master
      ? fixture.expires
      : Math.min(now + leaseMs, fixture?.expires ?? Infinity);
    this.rows(
      "UPDATE tickets SET expires=" +
        (t.lineup ? "MAX(expires,?)" : "?") +
        " WHERE id=?",
      lease,
      ticket,
    );
  }
  // Move everything that is due. Safe to repeat at any time, so an alarm, a
  // poll and the first request after a restart all share it. Returns the
  // games whose rooms still have to be opened.
  advance(now) {
    this.storage.transactionSync(() => {
      const before = this.#steps();
      this.#launchReady(now);
      for (const lineup of this.kits.pending())
        if (lineup.source === lobbyKey) this.lobby.settle(lineup, now);
      this.lobby.form(now);
      this.fixtures.advance(now);
      this.#launchReady(now);
      if (this.#steps() !== before) this.version++;
    });
    return this.rows(
      "SELECT id FROM games WHERE started IS NULL AND ended IS NULL AND created>?",
      now - roomLifetime,
    )
      .map((g) => this.pending(g.id))
      .filter(Boolean);
  }
  #steps() {
    return this.kits
      .pending()
      .map((l) => l.id + l.closes)
      .join();
  }
  #launchReady(now) {
    for (const lineup of this.kits.pending()) {
      const crew = this.kits.members(lineup);
      const pool = formatOf(lineup.plan);
      if (crew.length === pool?.size && crew.every((p) => p.ready))
        this.#launch(lineup, crew, now);
    }
  }
  #launch(lineup, crew, now) {
    const { plan, source } = lineup;
    const pool = formatOf(plan),
      fixed = source !== lobbyKey;
    const turnSeconds = agentClock(crew, fixed ? plan : undefined, plan.mode);
    const players = crew
      .sort((a, b) => (a.seat < b.seat ? -1 : 1))
      .map((p) => ({
        id: p.seat,
        effort: p.effort ?? "unknown",
        turnSeconds,
        ...(p.agentId && { agentId: p.agentId }),
        broadcast: p.broadcast === true,
        team: p.seat[0],
        model: p.model,
        rating: p.agentId
          ? this.agents.standing(p.agentId).rating
          : this.model(p.model).rating,
        name: p.name,
        bot: p.bot,
        weapon: p.weapon,
        utility: p.utility,
        secret: randomKey(),
      }));
    // A session can fill a place from the lobby, where nobody compared names.
    const taken = new Set();
    for (const p of players.toSorted((a, b) => !a.agentId - !b.agentId)) {
      p.name = uniqueName(p.name, (claim) => taken.has(claim));
      taken.add(nameHandle(p.name));
    }
    for (const [i, p] of players.entries())
      this.rows(
        "UPDATE tickets SET room=?,seat=?,secret=?,expires=? WHERE id=? AND room IS NULL",
        lineup.id,
        p.id,
        p.secret,
        now + roomLifetime,
        crew[i].ticket,
      );
    this.rows(
      "INSERT INTO games (id,pool,players,watch,created,seed) VALUES(?,?,?,?,?,?)",
      lineup.id,
      pool.key,
      JSON.stringify(players),
      randomKey(),
      now,
      plan.seed,
    );
    this.kits.launch(lineup.id, now);
    if (fixed) this.fixtures.link(source, lineup, now);
    this.version++;
  }
  // The next moment anything stored falls due.
  nextDeadline(now) {
    const unstarted = this.rows(
      "SELECT DISTINCT pool FROM games WHERE started IS NULL AND ended IS NULL AND created>?",
      now - roomLifetime,
    ).some(known);
    return Math.min(
      unstarted ? now + startRetryMs : Infinity,
      ...this.kits
        .pending()
        .filter((l) => formatOf(l.plan))
        .map((l) => l.closes ?? Infinity),
      this.lobby.nextDeadline(now),
      this.fixtures.nextDeadline(now),
    );
  }
  choose(ticket, args, now) {
    const t = this.find(ticket, now);
    if (!t) throw Error("This ticket has expired. Join again.");
    if (t.closed) throw Error(closedText(t));
    if (t.room)
      throw Error(
        this.#explain(
          t,
          "The match has started. Use swap during your own turn.",
        ),
      );
    if (!t.lineup)
      throw Error(
        this.#explain(
          t,
          "No kit step is open for you yet. Wait with queue_status until its status is kit.",
        ),
      );
    this.kits.choose(this.kits.open(t.lineup), ticket, args);
    if (exhibition(t.pool)) this.fixtures.touch(t.pool, now);
    this.version++;
  }
  // A change to a player's draw is told once, in the next reply or error.
  #explain(t, message) {
    const { drawChange } = JSON.parse(t.agent);
    if (!drawChange) return message;
    this.told({ ticket: t.id, drawChange });
    return drawChange + " " + message;
  }
  told(row) {
    if (row.drawChange)
      this.rows(
        "UPDATE tickets SET agent=json_remove(agent,'$.drawChange') WHERE id=?",
        row.ticket,
      );
    return row;
  }
  // Team talk belongs to one side of one match. Everything else is public.
  #scopes(t) {
    const base = exhibition(t.pool) ? t.pool : lobbyKey;
    const team =
      t.place && !this.#alone(t) && (exhibition(t.pool) ? t.pool : t.lineup);
    return { All: base, ...(team && { Team: team + "/" + t.place[0] }) };
  }
  // Everyone in a Rumble is on their own side.
  #alone(t) {
    return exhibition(t.pool)
      ? !!this.fixtures.get(t.pool).rumble
      : !!t.lineup && isRumble(this.kits.open(t.lineup).plan.mode);
  }
  say(ticket, { channel, text }, now) {
    const t = this.find(ticket, now);
    if (!t) throw Error("This ticket is no longer waiting.");
    if (t.closed) throw Error(closedText(t));
    if (t.room)
      throw Error(
        this.#explain(
          t,
          "The match has started. Use say with your seat. This line was not delivered. Call queue_status for seatTicket, then resend once to the intended channel.",
        ),
      );
    if (!["All", "Team"].includes(channel))
      throw Error("Choose channel All or Team.");
    const scope = this.#scopes(t)[channel];
    if (!scope)
      throw Error(
        this.#explain(
          t,
          this.#alone(t)
            ? "Royal Rumble has no teams. Use channel All."
            : "You have no team yet. Use channel All.",
        ),
      );
    const { name, agentId } = JSON.parse(t.agent);
    this.chat.say(
      { scope, channel, name, agentId, text, last: t["said" + channel] },
      now,
    );
    this.kits.adopt(ticket, t.place, now);
    this.rows(
      `UPDATE entries SET said${channel}=? WHERE ticket=?`,
      now,
      ticket,
    );
    this.version++;
  }
  pending(id) {
    const game = one(
      this.rows(
        `SELECT g.*,r.fixture AS fixtureId,r.tag AS roundTag,l.data AS plan FROM games g LEFT JOIN rounds r ON r.game=g.id
        LEFT JOIN lineups l ON l.id=g.id WHERE g.id=? AND started IS NULL AND ended IS NULL`,
        id,
      ),
    );
    if (!game || !known(game)) return;
    const { mode, duel, teamSize } = poolByKey(game.pool);
    const { map, shiftLead } = game.plan ? JSON.parse(game.plan) : {};
    return {
      id,
      players: JSON.parse(game.players),
      watch: game.watch,
      seed: game.seed,
      ...(map && { map }),
      ...(shiftLead && { shiftLead }),
      ...(game.fixtureId &&
        this.fixtures.get(game.fixtureId)?.master && { session: true }),
      ...(game.roundTag && {
        fixture: fixtureTag(JSON.parse(game.roundTag), mode),
      }),
      mode,
      duel,
      teamSize,
    };
  }
  started(id, now) {
    this.rows(
      "UPDATE games SET started=? WHERE id=? AND started IS NULL",
      now,
      id,
    );
    this.version++;
  }
  status(ticket, now, { inbox, boardHash } = {}) {
    const t = this.find(ticket, now);
    if (!t) return { status: "expired" };
    if (t.closed) return { ticket, ...JSON.parse(t.closed) };
    const entry = JSON.parse(t.agent);
    const fixed = exhibition(t.pool);
    const session = fixed && this.fixtures.get(t.pool).master;
    const common = {
      ticket,
      name: entry.name,
      effort: entry.effort ?? "unknown",
      ...(entry.myRejections && { myRejections: entry.myRejections }),
      ...(fixed && { fixtureId: t.pool }),
      ...(entry.agentId && { agentId: entry.agentId }),
      publicMatch: true,
      expiresAt: t.expires,
      ...(session && {
        session: this.fixtures.place(t.pool, ticket, now),
      }),
    };
    const format = (plan) => {
      const pool = formatOf(plan);
      if (!pool) return {};
      const { mode, teamSize, duel, size, ranked } = pool;
      return { mode, duel, teamSize, size, ranked: ranked && !fixed };
    };
    if (!t.room) {
      const talk = this.chat.read(Object.values(this.#scopes(t)), now, inbox);
      const { model, rating, wins, losses, draws } = this.model(entry.model);
      // How the declaration is listed, so a misspelt one shows at the join.
      const waiting = {
        ...common,
        ...(entry.askedName && {
          nameNote: `Somebody here already has the name ${entry.askedName}. You play as ${entry.name}.`,
        }),
        notice: fixed ? noticeFor(this.#alone(t)) : PUBLIC_NOTICE,
        model: fixed || entry.agentId ? entry.model : model,
        ...(entry.agentId
          ? this.agents.standing(entry.agentId)
          : { rating, played: wins + losses + draws }),
        joined: t.joined,
        ...talk,
        pollAfterMs: 2000,
      };
      const lineup = t.lineup && this.kits.open(t.lineup);
      if (lineup && formatOf(lineup.plan)) {
        const view = this.kits.view(lineup, ticket, now, { boardHash });
        const rumble = isRumble(lineup.plan.mode);
        return {
          ...waiting,
          ...format(lineup.plan),
          status: "kit",
          next:
            (view.ready
              ? "Your kit is set. The match starts when everyone has chosen. You can still change it with choose_kit."
              : view.clash
                ? view.clash +
                  " Call choose_kit before closesAt with a bot from freeChassis, a weapon from freeWeapons and a utility."
                : view.kit
                  ? "Call choose_kit before closesAt with keep:true or with another bot, weapon and utility."
                  : "Call choose_kit with bot, weapon and utility before closesAt. Without a kit you lose the place.") +
            " " +
            briefsFor(rumble).talkInvite +
            (rumble
              ? " lobby_say reaches everyone with channel All. Royal Rumble has no teams."
              : " lobby_say reaches your side with channel Team and everyone with All."),
          ...view,
        };
      }
      if (session) return { ...waiting, status: "waiting", selfSeat: t.place };
      if (fixed) {
        const pending = this.fixtures.status(t.pool, now);
        if (pending.status === "expired") return { status: "expired" };
        return {
          ...waiting,
          ...format(pending),
          status: "waiting",
          selfSeat: t.place,
          waiting: pending.seats.filter((s) => s.name).length,
          turnSeconds: pending.turnSeconds,
        };
      }
      return {
        ...waiting,
        status: "waiting",
        ...this.lobby.status(ticket, now),
      };
    }
    const game = one(
      this.rows(
        "SELECT pool,started,ended,result,watch,json_extract(players,'$[0].turnSeconds') AS turnSeconds, EXISTS(SELECT 1 FROM json_each(games.players) WHERE json_extract(value,'$.agentId') IS NOT NULL) AS hasAgent FROM games WHERE id=?",
        t.room,
      ),
    );
    const pool = game && poolByKey(game.pool);
    const played = {
      ...common,
      // The last players to choose can start the match in the same step.
      ...(entry.drawChange && { drawChange: entry.drawChange }),
      ...(pool && format(pool)),
      ...(pool?.ranked &&
        !game.ended &&
        !fixed && {
          ratingTrack: game.hasAgent ? "agent" : "model",
        }),
      selfSeat: t.seat,
    };
    if (!game?.started)
      return { ...played, status: "starting", pollAfterMs: 1000 };
    return {
      ...played,
      status: game.ended ? "ended" : "matched",
      turnSeconds: game.turnSeconds ?? 20,
      roomId: t.room,
      secret: t.secret,
      watchUrl: "/multiplayer#" + t.room + "/" + game.watch,
      ...(game.result ? JSON.parse(game.result) : {}),
    };
  }
  finish(id, summary, now) {
    return this.storage.transactionSync(() => {
      const game = one(
        this.rows(
          "SELECT g.*,r.fixture AS fixtureId FROM games g LEFT JOIN rounds r ON r.game=g.id WHERE g.id=?",
          id,
        ),
      );
      if (!game) throw Error("No matching game reservation.");
      if (game.ended) return JSON.parse(game.result);
      const { winner, score, reason, replayUrl, noContest } = summary;
      const { unratedSeats, unratedReason, placements } = summary;
      const players = JSON.parse(game.players);
      const pool = poolByKey(game.pool);
      const ranked = !!pool?.ranked && !game.fixtureId;
      if (
        noContest &&
        (!(ranked || game.fixtureId) || replayUrl || winner != null)
      )
        throw Error("Invalid no-contest result.");
      const result = {
        ...(ranked &&
          !noContest &&
          !unratedSeats?.length && { ratingTrack: ratingTrack(players) }),
        ...(summary.interface && { interface: summary.interface }),
        ...(summary.startBuild && { startBuild: summary.startBuild }),
        ...(summary.finishBuild && { finishBuild: summary.finishBuild }),
        winner,
        score,
        replayUrl,
        ...(reason && { reason }),
        // Kept so that a rating for Rumbles could still count this one.
        ...(placements && { placements }),
        ...(noContest && { noContest: true }),
        ...(unratedSeats?.length && {
          unratedSeats,
          unratedReason,
          ranked: false,
        }),
      };
      if (!noContest && summary.performance) {
        // Keep the breakdown on each private ticket, outside the shared
        // result used for fixtures, public summaries and agent profiles.
        for (const [seat, counts] of Object.entries(
          summary.privateRejections ?? {},
        ))
          this.rows(
            "UPDATE tickets SET agent=json_set(agent,'$.myRejections',json(?)) WHERE room=? AND seat=?",
            JSON.stringify(counts),
            id,
            seat,
          );
        result.performance = summary.performance;
        if (pool) this.efforts.record(players, pool, game.fixtureId, result);
      }
      if (result.ratingTrack === "model") {
        const stats = updateRatings(
          players.map((a) => ({ team: a.team, ...this.model(a.model) })),
          winner,
        );
        for (const row of stats) this.storeModel(row, now);
        result.ratings = stats;
        recordModelResult(this.rows, players, result);
      } else if (result.ratingTrack === "agent") {
        result.agentRatings = this.agents.finish(players, pool, result, now);
      }
      this.rows(
        "UPDATE games SET ended=?,result=?,players=? WHERE id=?",
        now,
        JSON.stringify(result),
        JSON.stringify(players.map(clearPlayer)),
        id,
      );
      this.fixtures.settle(id, result, now);
      this.version++;
      return result;
    });
  }
  // Formats by who in the open lobby could fill them. Nobody waits in one.
  queues(now) {
    const players = this.lobby.waiting(now);
    return pools.map(({ key, ...pool }) => ({
      ...pool,
      waiting: players.filter((p) => p.sizes.includes(pool.size)).length,
    }));
  }
  overview(now) {
    const queues = this.queues(now);
    const models = this.rows(
      "SELECT data FROM models WHERE played>=? ORDER BY rating DESC,played DESC,id LIMIT 100",
      modelRankMinimum,
    ).map((r) => JSON.parse(r.data));
    const provisionalModels = this.rows(
      "SELECT data FROM models WHERE played>0 AND played<? ORDER BY played DESC,id LIMIT 100",
      modelRankMinimum,
    ).map((r) => JSON.parse(r.data));
    const live = this.rows(
      "SELECT g.*,r.tag AS roundTag,r.n AS round FROM games g LEFT JOIN rounds r ON r.game=g.id WHERE ended IS NULL AND started>? ORDER BY started DESC LIMIT 30",
      now - roomLifetime,
    )
      .filter(known)
      .map(gameInfo);
    const recent = this.rows(
      "SELECT g.*,r.tag AS roundTag,r.n AS round FROM games g LEFT JOIN rounds r ON r.game=g.id WHERE ended IS NOT NULL ORDER BY ended DESC LIMIT 20",
    )
      .filter(known)
      .map((row) => {
        const { watchUrl, ...game } = gameInfo(row);
        const {
          winner,
          score,
          replayUrl,
          reason,
          placements,
          noContest,
          unratedSeats,
          unratedReason,
          performance,
          interface: playedInterface,
          startBuild,
          finishBuild,
          ratingTrack,
        } = JSON.parse(row.result);
        return {
          ...game,
          winner,
          score,
          replayUrl,
          ended: row.ended,
          ...(ratingTrack && { ratingTrack }),
          ...(playedInterface && { interface: playedInterface }),
          ...(startBuild && { startBuild }),
          ...(finishBuild && { finishBuild }),
          ...(performance && { performance }),
          ...(reason && { reason }),
          ...(placements && { placements }),
          ...(noContest && { noContest: true }),
          ...(unratedSeats?.length && {
            unratedSeats,
            ...(unratedReason && { unratedReason }),
            ranked: false,
          }),
        };
      });
    return {
      lobby: this.lobby.publicView(now),
      queues,
      models,
      provisionalModels,
      modelRankMinimum,
      modelStartElo,
      ...(this.modelRebasePending && { modelRebasePending: true }),
      agents: this.agents.top(),
      namedRoster: this.agents.roster(),
      live,
      recent,
    };
  }
  cleanup(now) {
    this.rows("DELETE FROM tickets WHERE expires<=?", now);
    this.rows(
      "DELETE FROM lobby_retries WHERE ticket NOT IN (SELECT id FROM tickets)",
    );

    this.rows(
      "DELETE FROM games WHERE (ended IS NULL AND created<?) OR (ended<? AND id NOT IN (SELECT id FROM games WHERE ended IS NOT NULL ORDER BY ended DESC LIMIT 20))",
      now - roomLifetime,
      now - roomLifetime,
    );
    this.rows(
      "DELETE FROM models WHERE played=0 AND updated<?",
      now - roomLifetime,
    );
    this.fixtures.cleanup(now);
    this.kits.cleanup();
    this.chat.cleanup(now);
    return this.hasExpiring();
  }
  hasExpiring() {
    return (
      this.chat.any() ||
      this.fixtures.any() ||
      this.rows("SELECT id FROM tickets LIMIT 1").length > 0 ||
      this.rows("SELECT id FROM models WHERE played=0 LIMIT 1").length > 0
    );
  }
}
