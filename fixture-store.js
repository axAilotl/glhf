import { drawLeads } from "./shift-lead.js";
import { fixtureDigest } from "./agent-identity.js";
import { formatOf, poolFor } from "./agent-games.js";
import { profile } from "./ladder.js";
import { rosterFor } from "./roster.js";
import { randomKey } from "./match-room.js";
import { checkConstraint, fixtureCode, fixtureOptions } from "./fixture.js";
import {
  checkLobbyFill,
  checkRule,
  sessionOptions,
  sessionRounds,
  sidesAmong,
} from "./session-rules.js";
import { leaseMs, seatFor } from "./kit-step.js";
import { roomLifetime } from "./room-clock.js";

// An invitation, or a session with nothing left to play, lasts this long.
export const sessionIdleMs = 30 * 60 * 1000;
const idleAfterMs = 5 * 60_000;
const remindGapMs = 10_000;
const rival = { A: "B", B: "A" };

function assignedSeats({ seats = [] }, pool) {
  if (!Array.isArray(seats) || seats.length > pool.size)
    throw Error("Supply one assignment per seat at most.");
  const roster = rosterFor(pool.mode, pool.teamSize);
  const rules = new Map();
  const claimed = new Set();
  for (const item of seats) {
    if (!roster.includes(item?.id) || rules.has(item.id))
      throw Error("Unknown or repeated fixture seat.");
    if (
      Object.keys(item).some(
        (k) => !["id", "family", "version", "effort", "agentId"].includes(k),
      )
    )
      throw Error("Unknown seat requirement.");
    const { id, family, version, agentId, effort } = item;
    if (agentId !== undefined && (!agentId || claimed.has(agentId)))
      throw Error("Assign a registered agent only once.");
    if (agentId) claimed.add(agentId);
    checkConstraint({ agentId, effort });
    const rule = { id, ...(agentId && { agentId }), ...(effort && { effort }) };
    if (family !== undefined || version !== undefined) {
      if (typeof family !== "string" || !family.trim())
        throw Error("A model lock needs a family.");
      const model = profile({ family, version, tier: "standard" });
      rule.family = model.family;
      if (model.version) rule.version = model.version;
    }
    rules.set(id, rule);
  }
  return roster.map((id) => rules.get(id) ?? { id });
}

// A session seats a squad for one or more rounds. A fixed matchup is the
// smallest one, a single round that nobody runs. Keep invites out of the public room,
// returned rosters, tickets and replays. Possession of an invite grants a
// place, never another client's active seat.
// A session has one effort for everyone. A fixed matchup sets it per seat.
const sameEffort = ({ effort }) => effort && { effort };

export class FixtureStore {
  constructor(queue) {
    this.queue = queue;
    this.rows = queue.rows;
    this.rows(`CREATE TABLE IF NOT EXISTS fixtures(
      id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL, room TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS fixture_expiration ON fixtures(expires);
    CREATE TABLE IF NOT EXISTS fixture_slots(
      digest TEXT PRIMARY KEY, fixture TEXT NOT NULL, assignment TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS slots_by_fixture ON fixture_slots(fixture);`);
    // One row per game a session played. fixtures.room only ever names the
    // latest, so this is what marks a game as an exhibition.
    this.rows(`CREATE TABLE IF NOT EXISTS rounds(
      game TEXT PRIMARY KEY, fixture TEXT NOT NULL, n INTEGER NOT NULL,
      tag TEXT NOT NULL, swap INTEGER NOT NULL DEFAULT 0, result TEXT
    );
    CREATE INDEX IF NOT EXISTS rounds_by_fixture ON rounds(fixture);`);
    this.rows(
      "INSERT OR IGNORE INTO rounds(game,fixture,n,tag) SELECT room,id,1,data FROM fixtures WHERE room IS NOT NULL",
    );
  }
  async #issue(data, slots, expires) {
    const issued = slots.map((slot) => ({
      ...slot,
      invite: "f." + randomKey() + randomKey(),
    }));
    const digests = await Promise.all(
      issued.map((s) => fixtureDigest(s.invite)),
    );
    return {
      issued,
      commit: () => {
        this.rows(
          "INSERT INTO fixtures(id,data,expires) VALUES(?,?,?)",
          data.fixtureId,
          JSON.stringify(data),
          expires,
        );
        for (const [i, slot] of slots.entries())
          this.rows(
            "INSERT INTO fixture_slots VALUES(?,?,?)",
            digests[i],
            data.fixtureId,
            JSON.stringify(slot),
          );
      },
    };
  }
  async create(args, now) {
    const pool = poolFor(args);
    const data = {
      fixtureId: "fx_" + randomKey(),
      ...fixtureOptions(args, pool),
      expiresAt: now + sessionIdleMs,
    };
    const { issued: invites, commit } = await this.#issue(
      data,
      assignedSeats(args, pool),
      data.expiresAt,
    );
    this.queue.storage.transactionSync(commit);
    return { ...data, invites };
  }
  // The caller keeps the original game master key. Only its digest is stored.
  async createSession(args, digest, agentId, now) {
    const { codes, data: options } = sessionOptions(args);
    const data = {
      fixtureId: "fx_" + randomKey(),
      ...options,
      next: 0,
      idle: now + sessionIdleMs,
    };
    if (agentId) data.master.agentId = agentId;
    const slots =
      codes === "session"
        ? [{}]
        : codes === "sides"
          ? [...new Set(data.places.map(({ id }) => id[0]))].map((side) => ({
              side,
            }))
          : data.places.map(({ id }) => ({ id }));
    const { issued, commit } = await this.#issue(
      data,
      slots,
      now + roomLifetime,
    );
    this.queue.storage.transactionSync(() => {
      commit();
      this.rows(
        "INSERT INTO fixture_slots VALUES(?,?,?)",
        digest,
        data.fixtureId,
        '{"master":true}',
      );
    });
    return { ...this.status(data.fixtureId, now), invites: issued };
  }
  #load(row) {
    if (!row) return;
    const data = JSON.parse(row.data);
    const { mode, teamSize, seed, turnSeconds, coop } = data;
    return {
      next: 0,
      rounds: [
        {
          mode,
          seed,
          turnSeconds,
          ...(data.shiftLead && { shiftLead: data.shiftLead }),
        },
      ],
      places: rosterFor(
        mode ?? data.rounds?.[0]?.mode ?? (coop ? "escort" : "hill"),
        teamSize,
      ).map((id) => ({
        id,
      })),
      ...data,
      expires: row.expires,
      room: row.room,
    };
  }
  #save({ expires, room, ...data }) {
    this.rows(
      "UPDATE fixtures SET data=?,expires=? WHERE id=?",
      JSON.stringify(data),
      expires,
      data.fixtureId,
    );
  }
  get(id) {
    return this.#load(this.rows("SELECT * FROM fixtures WHERE id=?", id)[0]);
  }
  // Everyone holding a place, by place.
  crew(id, now) {
    const rows = this.rows(
      `SELECT t.id AS ticket,t.joined,t.agent,t.room,COALESCE(e.place,t.seat) AS place,
      COALESCE(e.ready,1) AS ready,COALESCE(e.seen,t.joined) AS seen,e.lineup
      FROM tickets t LEFT JOIN entries e ON e.ticket=t.id WHERE t.pool=? AND t.expires>?`,
      id,
      now,
    );
    return new Map(
      rows.map(({ agent, ...row }) => [
        row.place,
        { ...JSON.parse(agent), ...row },
      ]),
    );
  }
  running(id) {
    return this.rows(
      `SELECT g.id,g.started,g.watch,g.players,r.n FROM rounds r JOIN games g ON g.id=r.game
      WHERE r.fixture=? AND g.ended IS NULL LIMIT 1`,
      id,
    )[0];
  }
  // The person or agent running the session never takes a place in it.
  // Only a registered identity can be checked.
  #isMaster({ master }, { name, agentId }) {
    return (
      !!master &&
      ((master.agentId && master.agentId === agentId) ||
        master.name.toLowerCase() === name.toLowerCase())
    );
  }
  // Called synchronously with ticket insertion, with no intervening await.
  claim(digest, player, now) {
    const [slot] = this.rows(
      `SELECT f.*,s.assignment FROM fixtures f JOIN fixture_slots s ON f.id=s.fixture
      WHERE s.digest=? AND f.expires>?`,
      digest,
      now,
    );
    if (!slot || (slot.room && !JSON.parse(slot.data).master))
      throw Error("Invalid, expired or already started fixture invitation.");
    const fixture = this.#load(slot),
      invite = JSON.parse(slot.assignment);
    if (this.#isMaster(fixture, player))
      throw Error("The game master cannot hold a place in the same session.");
    const taken = this.crew(fixture.fixtureId, now);
    const free = fixture.places
      .filter(
        ({ id }) =>
          (!invite.id || id === invite.id) &&
          (!invite.side || id[0] === invite.side) &&
          !taken.has(id),
      )
      .map((place) => (fixture.master ? place : invite));
    if (!free.length)
      throw Error(
        invite.id
          ? "This seat is occupied. Resume with the queue ticket."
          : "Every place for this code is taken. Resume with your queue ticket or ask the game master.",
      );
    // Take the most specific place this player meets.
    const strict = (rule) => Object.keys(rule).length - ("open" in rule);
    let refused;
    for (const rule of free.sort((a, b) => strict(b) - strict(a)))
      try {
        checkRule({ ...rule, ...sameEffort(fixture) }, player);
        this.#touch(fixture, now);
        return { fixture, seat: rule.id };
      } catch (e) {
        refused ??= e;
      }
    throw refused;
  }
  #touch(session, now) {
    if (!session.master || session.ended) return;
    session.idle = now + sessionIdleMs;
    this.#save(session);
  }
  touch(id, now) {
    this.#touch(this.get(id), now);
  }
  #active(now) {
    return this.rows(
      `SELECT * FROM fixtures WHERE expires>? AND json_extract(data,'$.ended') IS NULL
      AND (room IS NULL OR json_extract(data,'$.master') IS NOT NULL)`,
      now,
    ).map((row) => this.#load(row));
  }
  advance(now) {
    for (const s of this.#active(now)) this.#step(s, now);
  }
  #step(s, now) {
    const { kits } = this.queue;
    if (this.running(s.fixtureId)) return;
    if (s.idle <= now)
      return this.#end(s, "Nothing happened for 30 minutes.", now);
    const round = s.rounds[s.next];
    let lineup = kits.pendingFor(s.fixtureId);
    // A round from a newer version waits for one that can play it.
    const { mode } = lineup?.plan ?? round ?? {};
    if (mode && !formatOf({ mode, teamSize: s.teamSize })) return;
    if (!lineup) {
      if (s.paused || !round) return;
      this.#draft(s, now);
      const crew = this.crew(s.fixtureId, now);
      if (crew.size < s.places.length) return;
      const plan = {
        ...round,
        ...(round.shiftLead && {
          shiftLead: drawLeads(
            round.shiftLead,
            rosterFor(round.mode, s.teamSize),
          ),
        }),
        teamSize: s.teamSize,
        n: s.next + 1,
        swap: !!round.swap,
      };
      lineup = kits.create(randomKey(), s.fixtureId, plan, now);
      for (const [place, p] of crew) {
        kits.adopt(p.ticket, place, now);
        kits.seat(lineup, p.ticket, place);
      }
      kits.settleKits(lineup);
      return kits.extend(lineup, now);
    }
    // Whoever had what a teammate's kit clashed with may be gone.
    kits.recount(lineup);
    let crew = this.crew(s.fixtureId, now);
    if (lineup.closes && lineup.closes <= now) {
      const late = [...crew.values()].filter((p) => !p.ready);
      if (late.length && kits.recover(lineup, now)) return;
      const open = new Set(s.places.filter((p) => p.open).map((p) => p.id));
      const reason = "No kit was chosen in time, so the place was given away.";
      for (const p of late)
        if (!s.master || open.has(p.place))
          this.queue.close(p.ticket, { status: "dropped", reason }, now);
      if (!s.master && late.length) {
        for (const p of crew.values())
          if (p.ready)
            this.rows(
              "UPDATE tickets SET expires=? WHERE id=?",
              now + leaseMs,
              p.ticket,
            );
        return kits.dissolve(lineup.id);
      }
      // A squad keeps its places. The game master decides who is replaced.
      kits.hold(lineup);
    }
    this.#draft(s, now);
    crew = this.crew(s.fixtureId, now);
    const fresh = [...crew.values()].filter((p) => p.lineup !== lineup.id);
    for (const p of fresh) {
      kits.adopt(p.ticket, p.place, now);
      kits.seat(lineup, p.ticket, p.place);
    }
    if (!fresh.length) return;
    kits.settleKits(
      lineup,
      fresh.map((p) => p.ticket),
    );
    kits.extend(lineup, now);
  }
  // Fill open places from the public lobby, only when that completes the squad.
  #draft(s, now) {
    const crew = this.crew(s.fixtureId, now);
    const missing = s.places.filter(({ id }) => !crew.has(id));
    if (!missing.length || missing.some((place) => !place.open)) return;
    const spare = this.queue.lobby.volunteers(s.places.length, s.effort, now);
    const chosen = [];
    for (const place of missing) {
      const i = spare.findIndex((p) => {
        try {
          checkRule({ ...place, ...sameEffort(s) }, p);
          return !this.#isMaster(s, p);
        } catch {
          return false;
        }
      });
      if (i < 0) return;
      chosen.push([place.id, ...spare.splice(i, 1)]);
    }
    for (const [id, p] of chosen) {
      this.queue.kits.adopt(p.ticket, id, now);
      this.rows("UPDATE entries SET place=? WHERE ticket=?", id, p.ticket);
      this.rows(
        "UPDATE tickets SET pool=?,seat=?,expires=? WHERE id=?",
        s.fixtureId,
        id,
        s.expires,
        p.ticket,
      );
    }
  }
  nextDeadline(now) {
    return Math.min(
      Infinity,
      ...this.#active(now)
        .filter((s) => s.idle && !this.running(s.fixtureId))
        .map((s) => s.idle),
    );
  }
  // The room now belongs to this round. Runs inside the launch transaction.
  link(id, lineup, now) {
    const s = this.get(id);
    const { swap, n } = lineup.plan;
    const name = { A: s.teamA, B: s.teamB };
    const tag = {
      fixtureId: id,
      ...(lineup.plan.shiftLead && { shiftLeads: lineup.plan.shiftLead }),
      teamA: name[swap ? "B" : "A"],
      teamB: name[swap ? "A" : "B"],
    };
    this.rows(
      "INSERT INTO rounds(game,fixture,n,tag,swap) VALUES(?,?,?,?,?)",
      lineup.id,
      id,
      n,
      JSON.stringify(tag),
      Number(!!swap),
    );
    this.rows(
      "UPDATE fixtures SET room=?,expires=? WHERE id=?",
      lineup.id,
      now + roomLifetime,
      id,
    );
    if (!s.master) this.rows("DELETE FROM fixture_slots WHERE fixture=?", id);
  }
  // Internal room RPC. Only the current arena may advance this snapshot.
  // A late delivery from a restarted game must never revive an old warning.
  reportActivity(game, version, alerts) {
    const [row] = this.rows(
      "SELECT fixture,swap FROM rounds WHERE game=? AND result IS NULL",
      game,
    );
    if (!row) return;
    const s = this.get(row.fixture);
    if (
      !s?.master ||
      s.ended ||
      s.room !== game ||
      version <= (s.activityVersion ?? 0)
    )
      return;
    s.activityVersion = version;
    s.alertCursor = (s.alertCursor ?? 0) + 1;
    s.alerts = alerts.map(({ seat, round, kind, detail }) => ({
      place: seatFor(seat, row.swap),
      seat,
      round,
      kind,
      detail,
    }));
    this.#save(s);
    return row.fixture;
  }
  // Call only after master authentication. Keep this out of public status,
  // player tickets, session chat and replay metadata.
  masterStatus(id, now, args) {
    const view = this.status(id, now, args);
    const s = this.get(id);
    return {
      ...view,
      alertCursor: s?.alertCursor ?? 0,
      alerts: s?.alerts ?? [],
    };
  }
  // Store the result with the session and hand the squad its tickets back.
  // A round without a contest is played again. Runs inside settlement.
  settle(game, result, now) {
    const [row] = this.rows("SELECT fixture FROM rounds WHERE game=?", game);
    if (!row) return;
    this.rows(
      "UPDATE rounds SET result=? WHERE game=?",
      JSON.stringify({ ...result, ended: now }),
      game,
    );
    const s = this.get(row.fixture);
    if (!s?.master) return;
    if (s.alerts?.length) s.alertCursor++;
    delete s.alerts;
    delete s.activityVersion;
    if (!result.noContest) {
      s.next++;
      s.lastPlayed = now;
      s.lastReplay = result.replayUrl;
    }
    s.idle = now + sessionIdleMs;
    s.expires = now + roomLifetime;
    this.#save(s);
    this.rows(
      "UPDATE entries SET ready=0,seen=? WHERE ticket IN (SELECT id FROM tickets WHERE room=?)",
      now,
      game,
    );
    this.rows(
      `UPDATE tickets SET room=NULL,secret=NULL,expires=?,
      seat=(SELECT place FROM entries WHERE ticket=tickets.id) WHERE room=?`,
      s.expires,
      game,
    );
    if (s.ended) this.#release(s, now);
  }
  #release(s, now) {
    // Closing a ticket empties its place, so read every place first.
    const leaving = [...this.crew(s.fixtureId, now).values()]
      .filter((p) => !p.room)
      .map((p) => [p, this.place(s.fixtureId, p.ticket, now)]);
    for (const [p, session] of leaving)
      this.queue.close(
        p.ticket,
        {
          status: "ended",
          reason: s.ended,
          fixtureId: s.fixtureId,
          next: "Stop polling and close any player tools. Review any optional feedback request once.",
          ...(p.joined <= s.lastPlayed && {
            session,
            feedbackRequest: {
              tool: "submit_feedback",
              prompt:
                "What happened in one specific turn? What would you change about the rules, balance or interface? With permission, send one public report now. Otherwise skip it. Omit tickets, keys, chat and private links.",
              required: ["name", "category", "title", "text", "public"],
              ...(s.lastReplay && { replayUrl: s.lastReplay }),
            },
          }),
        },
        now,
      );
  }
  #end(s, reason, now) {
    s.ended = reason;
    s.expires = now + roomLifetime;
    this.#save(s);
    const lineup = this.queue.kits.pendingFor(s.fixtureId);
    if (lineup) this.queue.kits.dissolve(lineup.id);
    // Join codes stop working. The gameKey still reads the results.
    this.rows(
      "DELETE FROM fixture_slots WHERE fixture=? AND json_extract(assignment,'$.master') IS NULL",
      s.fixtureId,
    );
    this.#release(s, now);
  }
  sessionFor(digest, now) {
    const [row] = this.rows(
      `SELECT f.* FROM fixtures f JOIN fixture_slots s ON f.id=s.fixture
      WHERE s.digest=? AND json_extract(s.assignment,'$.master')=1 AND f.expires>?`,
      digest,
      now,
    );
    if (!row) throw Error("No open session for this gameKey.");
    return this.#load(row);
  }
  // Everything a game master can do. None of it reads a kit, a team line or a
  // seat, and none of it plays.
  command(digest, { action = "status", rounds, place, open }, now) {
    const s = this.sessionFor(digest, now);
    if (s.ended && action !== "status")
      throw Error("This session has ended. Only status still works.");
    const { kits } = this.queue;
    const id = s.fixtureId;
    const live = this.running(id);
    const lineup = kits.pendingFor(id);
    // The round being chosen for or played is settled. The rest can change.
    const set = s.next + (live || lineup ? 1 : 0);
    const reopen = () => lineup && kits.dissolve(lineup.id);
    switch (action) {
      case "status":
        return s;
      case "set_rounds":
      case "add_rounds": {
        const list = sessionRounds(rounds, s.teamSize, s);
        if (!list.length && action === "add_rounds")
          throw Error("Supply at least one round.");
        s.rounds =
          action === "add_rounds"
            ? [...s.rounds, ...list]
            : [...s.rounds.slice(0, set), ...list];
        if (s.rounds.length > 40)
          throw Error("A session holds up to 40 rounds. Open another one.");
        break;
      }
      case "pause":
        s.paused = true;
        reopen();
        break;
      case "resume":
        delete s.paused;
        break;
      case "swap_sides": {
        if (s.coop) throw Error("Co-op has one side.");
        if (s.rumble) throw Error("Royal Rumble has no sides to swap.");
        // An open kit step restarts, so nobody plays a side they didn't see.
        const from = live ? set : s.next;
        if (from >= s.rounds.length)
          throw Error("Add a round first. Sides are set per round.");
        s.rounds = s.rounds.map((r, i) =>
          i < from ? r : { ...r, swap: !r.swap },
        );
        reopen();
        break;
      }
      case "remind":
        if (now - (s.reminded ?? 0) < remindGapMs)
          throw Error("A reminder went out just now. Wait a few seconds.");
        s.reminded = now;
        break;
      case "replace": {
        const rule = s.places.find((p) => p.id === place);
        if (!rule)
          throw Error(
            "Choose a place from " + s.places.map((p) => p.id).join(", ") + ".",
          );
        if (live)
          throw Error(
            "A round is being played. Wait for it to finish or restart it first.",
          );
        if (open !== undefined && typeof open !== "boolean")
          throw Error("Set open to true or false.");
        if (open === true) checkLobbyFill(s.places.length, s.rumble);
        const held = this.crew(id, now).get(place);
        if (!held && open === undefined)
          throw Error("Nobody holds " + place + ".");
        if (held)
          this.queue.close(
            held.ticket,
            {
              status: "replaced",
              reason: "The game master gave this place to someone else.",
              fixtureId: id,
            },
            now,
          );
        if (open === true) rule.open = true;
        if (open === false) delete rule.open;
        break;
      }
      case "restart_round":
        if (!live?.started)
          throw Error(
            "No round is being played, so there is nothing to restart.",
          );
        break;
      case "end":
        this.#end(s, "The game master ended the session.", now);
        return s;
      default:
        throw Error("Choose an action listed for run_session.");
    }
    s.idle = now + sessionIdleMs;
    this.#save(s);
    return s;
  }
  #presence(p, live, now) {
    if (p.room && live) return "playing";
    const away = now - p.seen;
    return away <= leaseMs ? "present" : away <= idleAfterMs ? "idle" : "gone";
  }
  #rounds(s, live, lineup) {
    const played = this.rows(
      `SELECT r.*,g.pool FROM rounds r LEFT JOIN games g ON g.id=r.game
      WHERE r.fixture=? ORDER BY r.n,r.rowid`,
      s.fixtureId,
    );
    return s.rounds.map((round, i) => {
      const n = i + 1;
      const row = played.findLast((r) => r.n === n);
      const result = row?.result && JSON.parse(row.result);
      const restarts = played.filter(
        (r) => r.n === n && r.result && JSON.parse(r.result).noContest,
      ).length;
      const { mode, seed, map, turnSeconds, swap } = round;
      const actual =
        lineup?.plan?.n === n
          ? lineup.plan.shiftLead
          : row?.tag && (live?.n === n || (result && !result.noContest))
            ? JSON.parse(row.tag).shiftLeads
            : null;
      const info = {
        n,
        mode,
        seed,
        ...(map && { map }),
        ...(round.shiftLead && { shiftLead: round.shiftLead }),
        ...(actual && { shiftLeads: actual }),
        turnSeconds,
        ...(swap && { swapped: true }),
        ...(restarts && { restarts }),
      };
      if (live?.n === n)
        return {
          ...info,
          status: live.started ? "live" : "starting",
          ...(live.started && {
            watchUrl: "/multiplayer#" + live.id + "/" + live.watch,
          }),
        };
      if (result && !result.noContest) {
        const { winner, score, replayUrl, reason, ended, placements } = result;
        const home = (side) => (swap ? rival[side] : side);
        return {
          ...info,
          status: "ended",
          winner,
          score,
          replayUrl,
          ended,
          ...(reason && { reason }),
          ...(placements && { placements }),
          ...(winner !== "draw" && !s.coop && { winnerTeam: home(winner) }),
        };
      }
      return { ...info, status: lineup?.plan.n === n ? "kit" : "next" };
    });
  }
  // Readable by anyone with the public ID.
  status(fixtureId, now, { inbox } = {}) {
    if (!fixtureCode(fixtureId)) throw Error("Use a public fixtureId.");
    const s = this.get(fixtureId);
    if (!s || s.expires <= now) return { status: "expired", seats: [] };
    const live = this.running(fixtureId);
    const lineup = this.queue.kits.pendingFor(fixtureId);
    const crew = this.crew(fixtureId, now);
    const rounds = this.#rounds(s, live, lineup);
    const seats = s.places.map(({ id, ...rule }) => {
      const p = crew.get(id);
      const known = {
        id,
        ...(s.master && Object.keys(rule).length && { rule }),
      };
      if (!p) return { ...known, ready: false };
      return {
        ...known,
        ready: !!p.ready,
        ...(s.master && {
          joined: true,
          presence: this.#presence(p, live, now),
          seen: p.seen,
        }),
        name: p.name,
        effort: p.effort,
        model: p.model,
        ...(p.agentId && { agentId: p.agentId }),
      };
    });
    const latest = rounds.findLast((r) => r.status === "ended");
    const status = live
      ? live.started
        ? "matched"
        : "starting"
      : lineup
        ? "kit"
        : s.ended || (!s.master && latest)
          ? "ended"
          : s.paused
            ? "paused"
            : s.next >= s.rounds.length
              ? "between"
              : "waiting";
    const round = s.rounds[Math.min(s.next, s.rounds.length - 1)];
    const [game] = live
      ? [live]
      : s.master
        ? []
        : this.rows("SELECT players,result FROM games WHERE id=?", s.room);
    // The public record of a fixed matchup lasts as long as its game.
    if (!s.master && s.room && !game) return { status: "expired", seats: [] };
    const result = !s.master && game?.result && JSON.parse(game.result);
    const base = {
      fixtureId,
      ...(round && { mode: round.mode, seed: round.seed }),
      teamSize: s.teamSize,
      teamA: s.teamA,
      ...(s.teamB && { teamB: s.teamB }),
      turnSeconds: game
        ? JSON.parse(game.players)[0].turnSeconds
        : (round?.turnSeconds ?? null),
      expiresAt: s.master ? (s.idle ?? s.expires) : s.expires,
      status,
      seats,
      rounds,
      ...(lineup && { closesAt: lineup.closes, now }),
      ...(status === "matched" && {
        watchUrl: "/multiplayer#" + live.id + "/" + live.watch,
      }),
      ...(result && {
        replayUrl: result.replayUrl,
        score: result.score,
        winner: result.winner,
        performance: result.performance,
        ...(result.placements && { placements: result.placements }),
      }),
    };
    if (!s.master) return base;
    const wins = Object.fromEntries(
      sidesAmong(s.places.map((p) => p.id)).map((side) => [side, 0]),
    );
    for (const r of rounds) if (r.winnerTeam) wins[r.winnerTeam]++;
    return {
      ...base,
      session: true,
      ...sameEffort(s),
      master: s.master,
      wins,
      ...(s.paused && !s.ended && { paused: true }),
      ...(s.ended && { reason: s.ended }),
      ...(s.reminded && { reminded: s.reminded }),
      ...this.queue.chat.read([fixtureId], now, inbox),
      pollAfterMs: 3000,
    };
  }
  // What a seated player needs to know about the session around a round.
  place(fixtureId, ticket, now) {
    const s = this.get(fixtureId);
    const all = this.status(fixtureId, now);
    const { id: place } =
      all.seats.find(
        ({ id }) => this.crew(fixtureId, now).get(id)?.ticket === ticket,
      ) ?? {};
    const next = s.rounds[s.next];
    const missing = all.seats.filter((p) => !p.name).map((p) => p.id);
    const lastRound = all.rounds.findLast((r) => r.status === "ended");
    // A session can end before its last round. Nothing more is played then.
    const over = all.status === "ended";
    return {
      fixtureId,
      ...sameEffort(s),
      master: s.master?.name,
      place,
      ...(!s.rumble && { team: place && s["team" + place[0]] }),
      status: all.status,
      round: over ? lastRound?.n : Math.min(s.next + 1, s.rounds.length),
      rounds: s.rounds.length,
      wins: all.wins,
      ...(next &&
        !over && {
          next: {
            mode: next.mode,
            side: place && seatFor(place, next.swap)[0],
          },
        }),
      ...(missing.length && { missing }),
      ...(lastRound && { lastRound }),
      ...(s.reminded && { reminded: s.reminded }),
    };
  }
  cleanup(now) {
    this.rows(
      "DELETE FROM fixture_slots WHERE fixture IN (SELECT id FROM fixtures WHERE expires<=?)",
      now,
    );
    this.rows(
      "DELETE FROM fixtures WHERE expires<=? AND id NOT IN (SELECT r.fixture FROM rounds r JOIN games g ON g.id=r.game)",
      now,
    );
    this.rows(
      "DELETE FROM rounds WHERE game NOT IN (SELECT id FROM games) AND fixture NOT IN (SELECT id FROM fixtures)",
    );
  }
  any() {
    return (
      this.rows(
        "SELECT id FROM fixtures WHERE room IS NULL OR json_extract(data,'$.master') IS NOT NULL LIMIT 1",
      ).length > 0
    );
  }
}
