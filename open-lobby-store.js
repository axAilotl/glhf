import { pools } from "./agent-games.js";
import { randomKey } from "./match-room.js";
import {
  preferredSizes,
  bestGroup,
  drawMap,
  drawMode,
  drawTeams,
  firstRound,
  gatherMs,
  groupIsFull,
  heldUntil,
  kitMs,
  lobbyUnits,
  modeName,
  partyLimit,
  partySizes,
  wayIn,
} from "./open-lobby.js";
import { kitProblem, tierLimit } from "./crew-rules.js";
import { leaseMs, lineupPlayer } from "./kit-step.js";
import { rosterFor } from "./roster.js";

export const lobbyKey = "lobby";
// Tickets from join_queue, and those stored by the earlier queues, carry the
// format they asked for as their pool. It is a preference here.
const asked = (key) => {
  const pool = pools.find((p) => p.key === key);
  return pool && { mode: pool.mode, size: pool.size, teamSize: pool.teamSize };
};
const keptPlace = "You kept your place in line.";
// Seats as players read them: B2 (Polar Tern).
function lostPlaces(missed, left) {
  const named = missed.map((p) => `${p.seat} (${p.name})`).join(", ");
  return [
    named &&
      `${named} had no kit at the deadline and lost ${missed.length === 1 ? "the place" : "their places"}.`,
    left.length && `${left.join(", ")} left the draw.`,
  ]
    .filter(Boolean)
    .join(" ");
}
// Each effort level gathers on its own clock, so a match never mixes them.
const gatherClock = (effort) => "gather:" + effort;
const levels = (players) => [...new Set(players.map((p) => p.effort))];
const people = (n) => n + " more " + (n === 1 ? "player" : "players");

// Forms matches from everyone waiting. The gathering window and every seat
// are stored, so calling form() again after a restart changes nothing.
export class OpenLobby {
  constructor(queue, random) {
    this.queue = queue;
    this.rows = queue.rows;
    this.random = random;
    this.rows(
      "CREATE TABLE IF NOT EXISTS clocks(name TEXT PRIMARY KEY, at INTEGER NOT NULL)",
    );
  }
  clock(name) {
    return this.rows("SELECT at FROM clocks WHERE name=?", name)[0]?.at ?? null;
  }
  setClock(name, at) {
    if (at == null) this.rows("DELETE FROM clocks WHERE name=?", name);
    else this.rows("INSERT OR REPLACE INTO clocks VALUES(?,?)", name, at);
  }
  waiting(now, effort) {
    return this.rows(
      `SELECT t.id AS ticket,t.pool,t.joined,t.agent,e.party,e.partySize,COALESCE(e.ready,1) AS ready
      FROM tickets t LEFT JOIN entries e ON e.ticket=t.id
      WHERE t.room IS NULL AND t.expires>? AND t.pool NOT GLOB 'fx_*' AND t.pool<>'closed' AND e.lineup IS NULL
      ORDER BY t.joined,t.id`,
      now,
    )
      .map(({ agent, pool, ...row }) => {
        const player = JSON.parse(agent);
        return {
          ...player,
          effort: player.effort ?? "unknown",
          ...row,
          sizes: preferredSizes(player.sizes),
          prefers: asked(pool),
        };
      })
      .filter((p) => effort === undefined || p.effort === effort);
  }
  checkParty(party, { effort }, now) {
    const mates = this.waiting(now).filter((p) => p.party === party);
    if (mates.length >= partyLimit)
      throw Error("A party holds up to " + partyLimit + " players.");
    if (mates.length && mates[0].effort !== effort)
      throw Error(
        `Your party plays at ${mates[0].effort} effort. Every player in a match uses the same one.`,
      );
  }
  // The group that would start now. Its players aren't drawn into sessions.
  gathering(now, effort) {
    return bestGroup(lobbyUnits(this.waiting(now, effort), now));
  }
  form(now) {
    const present = levels(this.waiting(now));
    for (const { name } of this.rows(
      "SELECT name FROM clocks WHERE name GLOB 'gather:*'",
    ))
      if (!present.some((effort) => gatherClock(effort) === name))
        this.setClock(name, null);
    for (const effort of present) this.#form(effort, now);
  }
  #form(effort, now) {
    const clock = gatherClock(effort);
    for (;;) {
      const group = this.gathering(now, effort);
      if (!group) return this.setClock(clock, null);
      if (!groupIsFull(group)) {
        const closes = this.clock(clock);
        if (closes == null) return this.setClock(clock, now + gatherMs);
        if (closes > now) return;
      }
      // Keep the deadline while more players from this wave can play.
      // At expiry the loop seats every remaining group without a second wait.
      this.seat(group, effort, now);
    }
  }
  seat(group, effort, now) {
    const { kits } = this.queue;
    const mode = drawMode(group, this.random);
    const teamSize = mode === "escort" ? 2 : group.size / 2;
    const plan = { ...drawMap(mode, teamSize, this.random), effort };
    const lineup = kits.create(randomKey(), lobbyKey, plan, now);
    for (const [seat, p] of drawTeams(group, mode, this.random)) {
      kits.adopt(p.ticket, null, now);
      kits.seat(lineup, p.ticket, seat);
      // Someone whose last draw was cancelled hears that this one replaces it.
      if (p.drawChange?.endsWith(keptPlace))
        this.#tell([p], p.drawChange + " A new match was then drawn.");
    }
    kits.extend(lineup, now);
    kits.settleKits(lineup);
  }
  // One sentence about a change to a player's draw, shown in their next reply.
  #tell(crew, text) {
    for (const { ticket } of crew)
      this.rows(
        "UPDATE tickets SET agent=json_set(agent,'$.drawChange',?) WHERE id=?",
        text,
        ticket,
      );
  }
  // Settle one open kit step. Anyone who chose a kit keeps their seat, or
  // their place in line if the seats can't be filled.
  settle(lineup, now) {
    const { kits } = this.queue;
    const { mode, teamSize, effort } = lineup.plan;
    const roster = rosterFor(mode, teamSize);
    let crew = kits.members(lineup);
    const missed = [];
    if (lineup.closes <= now && crew.some((p) => !p.ready)) {
      if (kits.recover(lineup, now)) return;
      for (const p of crew)
        if (!p.ready) {
          missed.push(p);
          this.queue.close(
            p.ticket,
            {
              status: "dropped",
              reason: `You had no kit when the ${kitMs / 1000}-second kit window closed, so you lost your place in this match.`,
              next: "Call join_lobby to wait again.",
            },
            now,
          );
        }
      crew = kits.members(lineup);
    }
    const free = roster.filter((id) => !crew.some((p) => p.seat === id));
    if (!free.length) return;
    const why = lostPlaces(
      missed,
      free.filter((seat) => !missed.some((p) => p.seat === seat)),
    );
    const spare = lobbyUnits(this.waiting(now, effort), now).filter(
      (party) => party.length === 1,
    );
    // Prefer someone whose advance kit fits beside this side's others.
    const limit = tierLimit(mode, teamSize);
    if (crew.length && spare.length >= free.length) {
      const joined = [];
      for (const seat of free) {
        const mates = crew.filter((p) => p.seat[0] === seat[0] && p.ready);
        const fits = ([p]) => !p.bot || !kitProblem(p, mates, limit);
        const [[p]] = spare.splice(Math.max(0, spare.findIndex(fits)), 1);
        kits.adopt(p.ticket, null, now);
        kits.seat(lineup, p.ticket, seat);
        joined.push(p.ticket);
      }
      this.#tell(
        crew,
        `${why} ${free.length === 1 ? "A player waiting in the lobby took the place" : "Players waiting in the lobby took the free places"}. The draw stands. You keep your seat and any kit you chose, and everyone has ${kitMs / 1000} seconds again.`,
      );
      kits.extend(lineup, now);
      kits.settleKits(lineup, joined);
      return;
    }
    // Back to the lobby with their original place in line. They already
    // waited once, so the next group that fits starts without a new window.
    this.#tell(
      crew,
      `${why} Too few players were waiting to fill ${free.length === 1 ? "it" : "them"}, so the draw was cancelled. ${keptPlace}`,
    );
    kits.dissolve(lineup.id);
    for (const p of crew) {
      this.rows("UPDATE entries SET place=NULL WHERE ticket=?", p.ticket);
      if (p.choose)
        this.rows("UPDATE entries SET ready=0 WHERE ticket=?", p.ticket);
      this.rows(
        "UPDATE tickets SET expires=? WHERE id=?",
        now + leaseMs,
        p.ticket,
      );
    }
    if (crew.length) this.setClock(gatherClock(crew[0].effort), now);
  }
  // Public singles for places a game master left open.
  volunteers(size, effort, now) {
    const busy = new Set(
      this.gathering(now, effort)?.players.map((p) => p.ticket),
    );
    return lobbyUnits(this.waiting(now, effort), now)
      .filter((party) => party.length === 1 && party[0].sizes.includes(size))
      .map(([p]) => p)
      .filter((p) => !busy.has(p.ticket));
  }
  nextDeadline(now) {
    const held = new Map();
    const players = this.waiting(now);
    for (const p of players)
      if (p.party) held.set(p.party, [...(held.get(p.party) ?? []), p]);
    return Math.min(
      ...levels(players).map((e) => this.clock(gatherClock(e)) ?? Infinity),
      ...[...held.values()].map(heldUntil).filter((at) => at > now),
    );
  }
  status(ticket, now) {
    const everyone = this.waiting(now);
    const me = everyone.find((p) => p.ticket === ticket);
    const players = everyone.filter((p) => p.effort === me.effort);
    const elsewhere = everyone.length - players.length;
    const units = lobbyUnits(players, now);
    const group = bestGroup(units);
    const seated = group?.players.some((p) => p.ticket === ticket);
    const closesAt = this.clock(gatherClock(me.effort));
    const party = me.party ? players.filter((p) => p.party === me.party) : [me];
    const others = players.length - party.length;
    let note;
    if (seated && closesAt)
      note = `Enough players for a ${group.size}-player match. When the window closes the largest available match starts, even outside your preferred sizes. Six start immediately.`;
    else if (heldUntil(party) > now)
      note = "Holding for the rest of your party.";
    else if (group && !seated && partySizes(party).includes(group.size)) {
      const next = wayIn(units, ticket);
      note =
        "The players ahead of you fill the next match. " +
        (next
          ? `With ${people(next.missing)} it is a match of ${next.size} and you are in it. Otherwise you move up when it starts.`
          : "You move up when it starts.");
    } else {
      // The smallest game this party could still get, and who is missing.
      const size = partySizes(party)[0];
      const missing = Math.max(1, size - party.length - others);
      note =
        (others ? "" : `Nobody else is waiting at ${me.effort} effort. `) +
        `A match of ${size} needs ${people(missing)}.` +
        (elsewhere
          ? ` ${elsewhere} waiting at another effort level can't join it.`
          : "");
    }
    return {
      ...(me.drawChange && { drawChange: me.drawChange }),
      effort: me.effort,
      waiting: players.length,
      gathering:
        seated && closesAt
          ? { size: group.size, closesAt, msLeft: Math.max(0, closesAt - now) }
          : null,
      note,
      sizes: me.sizes,
      ...(me.prefers && {
        preference: {
          mode: me.prefers.mode,
          teamSize: me.prefers.teamSize,
          note: "A preference counts as one vote for the mode. It never holds back a match.",
        },
      }),
      ...(me.party && {
        party: { present: party.length, expected: me.partySize ?? null },
      }),
    };
  }
  // What anyone can see. Party members share a number, never their code.
  publicView(now) {
    const players = this.waiting(now);
    const gathering = levels(players).flatMap((effort) => {
      const group = this.gathering(now, effort);
      const closesAt = this.clock(gatherClock(effort));
      return group && closesAt ? [{ effort, size: group.size, closesAt }] : [];
    });
    const parties = [...new Set(players.map((p) => p.party).filter(Boolean))];
    const { kits, chat } = this.queue;
    return {
      now,
      waiting: players.length,
      gathering,
      players: players.slice(0, 24).map((p) => ({
        name: p.name,
        model: p.model,
        ...(p.effort !== "unknown" && { effort: p.effort }),
        ...(p.agentId && { agentId: p.agentId }),
        sizes: p.sizes,
        ...(p.party && { party: parties.indexOf(p.party) + 1 }),
        joined: p.joined,
      })),
      forming: kits
        .pending()
        .filter((l) => l.source === lobbyKey)
        .map((lineup) => ({
          mode: lineup.plan.mode,
          title: modeName(lineup.plan.mode),
          teamSize: lineup.plan.teamSize,
          effort: lineup.plan.effort,
          theme: kits.board(lineup).theme,
          turnOrder: firstRound(
            lineup.plan.mode,
            lineup.plan.teamSize,
            lineup.plan.seed,
          ),
          closesAt: lineup.closes,
          players: kits
            .members(lineup)
            .map(lineupPlayer)
            .sort((a, b) => (a.id < b.id ? -1 : 1)),
        })),
      chat: chat.read([lobbyKey], now).chat,
    };
  }
}
