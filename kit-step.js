import { leadView } from "./shift-lead.js";
// Between seating and launch. Everyone sees the mode, map, sides and turn
// order, then chooses a kit. Deadlines and choices are stored, so a restart
// resumes the same step. Nothing here starts a room.
import { makeArena } from "./arenas.js";
import {
  clashes,
  customFree,
  freeChassis,
  freeUtilities,
  freeWeapons,
  kitProblem,
  requireFree,
  tierLimit,
  usesTier2,
} from "./crew-rules.js";
import { requireKit } from "./gear-facts.js";
import { agentClock } from "./match-effort.js";
import { profile } from "./ladder.js";
import { isRumble } from "./modes/scenarios.js";
import { firstRound, kitMs, publicMap } from "./open-lobby.js";
import { rosterFor } from "./roster.js";

export const leaseMs = 60000;
// If the Worker was away at the deadline, players get this long to return.
const recoveryMs = 20_000;
const latenessMs = 5_000;
const rival = { A: "B", B: "A" };
// Only the open lobby balances tiers. One of each chassis and weapon applies
// everywhere.
const limitFor = ({ source, plan }) =>
  source === "lobby" ? tierLimit(plan.mode, plan.teamSize) : null;
const matesOf = (crew, me) =>
  crew.filter((p) => p !== me && p.seat[0] === me.seat[0] && p.ready);

export class KitStep {
  #boards = new Map();
  constructor(rows) {
    this.rows = rows;
    // An entry extends a ticket. Tickets stored before this table have none
    // and count as ready, since they chose a kit when they joined.
    rows(`CREATE TABLE IF NOT EXISTS entries(
      ticket TEXT PRIMARY KEY, lineup TEXT, place TEXT, ready INTEGER NOT NULL DEFAULT 0,
      seen INTEGER NOT NULL, party TEXT, partySize INTEGER,
      saidAll INTEGER NOT NULL DEFAULT 0, saidTeam INTEGER NOT NULL DEFAULT 0, closed TEXT
    );
    CREATE INDEX IF NOT EXISTS entries_lineup ON entries(lineup);
    CREATE TABLE IF NOT EXISTS lineups(
      id TEXT PRIMARY KEY, source TEXT NOT NULL, data TEXT NOT NULL,
      closes INTEGER, launched INTEGER
    );
    CREATE INDEX IF NOT EXISTS lineups_open ON lineups(launched,closes);`);
  }
  enter(ticket, { place = null, ready, party, partySize }, now) {
    this.rows(
      "INSERT INTO entries(ticket,place,ready,seen,party,partySize) VALUES(?,?,?,?,?,?)",
      ticket,
      place,
      Number(ready),
      now,
      party ?? null,
      partySize ?? null,
    );
  }
  // Create the missing half of a ticket from before this table.
  adopt(ticket, place, now) {
    this.rows(
      "INSERT OR IGNORE INTO entries(ticket,place,ready,seen) VALUES(?,?,1,?)",
      ticket,
      place,
      now,
    );
  }
  open(id) {
    const [row] = this.rows("SELECT * FROM lineups WHERE id=?", id);
    return row && { ...row, plan: JSON.parse(row.data) };
  }
  pendingFor(source) {
    const [row] = this.rows(
      "SELECT id FROM lineups WHERE source=? AND launched IS NULL",
      source,
    );
    return row && this.open(row.id);
  }
  pending() {
    return this.rows(
      "SELECT id FROM lineups WHERE launched IS NULL ORDER BY rowid",
    ).map((row) => this.open(row.id));
  }
  create(id, source, plan, now) {
    this.rows(
      "INSERT INTO lineups(id,source,data,closes) VALUES(?,?,?,?)",
      id,
      source,
      JSON.stringify(plan),
      now + kitMs,
    );
    return this.open(id);
  }
  // Seat a ticket. Its lease now covers the whole step.
  seat(lineup, ticket, place) {
    this.rows(
      "UPDATE entries SET lineup=?,place=? WHERE ticket=?",
      lineup.id,
      place,
      ticket,
    );
  }
  members({ id, plan }) {
    return this.rows(
      `SELECT t.id AS ticket,t.joined,t.agent,e.place,e.ready,e.party,e.seen
      FROM entries e JOIN tickets t ON t.id=e.ticket WHERE e.lineup=? ORDER BY t.joined,t.id`,
      id,
    ).map(({ agent, ...row }) => ({
      ...JSON.parse(agent),
      ...row,
      seat: seatFor(row.place, plan.swap),
    }));
  }
  // Give everyone the same fresh window, for example after a replacement.
  extend(lineup, now) {
    lineup.closes = now + kitMs;
    this.#reschedule(lineup);
  }
  // A deadline that passed while nothing was running isn't a missed window.
  recover(lineup, now) {
    if (now - lineup.closes < latenessMs || lineup.plan.recovered) return false;
    lineup.plan.recovered = true;
    lineup.closes = now + recoveryMs;
    this.#reschedule(lineup);
    return true;
  }
  // Fewer players in a Rumble, on the same map. Whoever sits past the end moves
  // up to a free seat, so the sides stay the first letters.
  shrink(lineup, size) {
    lineup.plan.teamSize = size;
    this.#reschedule(lineup);
    const crew = this.members(lineup);
    const ids = rosterFor(lineup.plan.mode, size);
    const free = ids.filter((id) => !crew.some((p) => p.seat === id));
    for (const p of crew)
      if (!ids.includes(p.seat)) this.seat(lineup, p.ticket, free.shift());
  }
  // Past the window, but the session keeps these players' places.
  hold(lineup) {
    lineup.closes = null;
    this.#reschedule(lineup);
  }
  #reschedule({ id, plan, closes }) {
    this.rows(
      "UPDATE lineups SET closes=?,data=? WHERE id=?",
      closes,
      JSON.stringify(plan),
      id,
    );
    if (closes)
      this.rows(
        "UPDATE tickets SET expires=MAX(expires,?) WHERE id IN (SELECT ticket FROM entries WHERE lineup=?)",
        closes + leaseMs,
        id,
      );
  }
  launch(id, now) {
    this.rows("UPDATE lineups SET launched=?,closes=NULL WHERE id=?", now, id);
    this.rows("UPDATE entries SET lineup=NULL WHERE lineup=?", id);
    this.#boards.delete(id);
  }
  // A kit that this draw set aside is as good as new for the next one.
  dissolve(id) {
    for (const { ticket, setAside } of this.members(this.open(id)))
      if (setAside) this.#count(ticket, true);
    this.rows("UPDATE entries SET lineup=NULL WHERE lineup=?", id);
    this.rows("DELETE FROM lineups WHERE id=?", id);
    this.#boards.delete(id);
  }
  // Kits chosen in advance may not fit together on one side. The earliest
  // arrivals keep theirs. The rest are set aside, and their owners choose again
  // unless the reason goes away first. A kit that counts already comes before
  // one set aside, and someone who takes a place in an open step comes last.
  settleKits(lineup, newcomers = []) {
    const rank = (p) => (newcomers.includes(p.ticket) ? 2 : p.ready ? 0 : 1);
    const crew = this.members(lineup)
      .filter((p) => p.ready || p.setAside)
      .sort((a, b) => rank(a) - rank(b));
    for (const side of new Set(crew.map((p) => p.seat[0]))) {
      const kits = crew.filter((p) => p.seat[0] === side);
      const out = clashes(kits, limitFor(lineup), lineup.plan.mode);
      for (const p of kits) this.#count(p.ticket, !out.includes(p));
    }
  }
  // Kits set aside count again as soon as no teammate's kit rules them out.
  recount(lineup) {
    for (const { ticket } of this.members(lineup)) {
      const crew = this.members(lineup);
      const me = crew.find((p) => p.ticket === ticket);
      const mates = matesOf(crew, me);
      const { mode } = lineup.plan;
      if (me.setAside && !kitProblem(me, mates, limitFor(lineup), mode))
        this.#count(ticket, true);
    }
  }
  // Whether a chosen kit counts. The mark on one set aside tells it from a kit
  // that is only on offer again, such as last round's.
  #count(ticket, counts) {
    this.rows("UPDATE entries SET ready=? WHERE ticket=?", +counts, ticket);
    const mark = counts
      ? "json_remove(agent,'$.setAside')"
      : "json_set(agent,'$.setAside',1)";
    this.rows(`UPDATE tickets SET agent=${mark} WHERE id=?`, ticket);
  }
  // Runs in one synchronous turn with the read of the side's other kits.
  choose(lineup, ticket, args) {
    const crew = this.members(lineup);
    const me = crew.find((p) => p.ticket === ticket);
    if (args.keep !== undefined && args.keep !== true)
      throw Error(
        "keep takes only true, for the kit you already have. For a new kit leave keep out.",
      );
    if (args.keep && !me.bot)
      throw Error("You have no kit yet. Choose a bot, a weapon and a utility.");
    const { bot, build, weapon, utility } = args;
    if (args.keep && [bot, build, weapon, utility].some(Boolean))
      throw Error("Send keep or a new kit, not both.");
    const kit = requireKit(args.keep ? me : args);
    requireFree(kit, matesOf(crew, me), limitFor(lineup), lineup.plan.mode);
    this.rows(
      "UPDATE tickets SET agent=json_set(agent,'$.bot',?,'$.weapon',?,'$.utility',?) WHERE id=?",
      kit.bot,
      kit.weapon,
      kit.utility,
      ticket,
    );
    this.#count(ticket, true);
    // A teammate may have been waiting for what this player just gave up.
    this.recount(lineup);
  }
  board({ id, plan }) {
    if (!this.#boards.has(id)) this.#boards.set(id, makeArena(publicMap(plan)));
    return this.#boards.get(id);
  }
  // Kits show only to the same side until the match starts.
  view(lineup, ticket, now, { boardHash } = {}) {
    const crew = this.members(lineup);
    const me = crew.find((p) => p.ticket === ticket);
    const { mode, teamSize, seed } = lineup.plan;
    const limit = limitFor(lineup);
    const mates = matesOf(crew, me);
    const clash = !me.ready && me.bot && kitProblem(me, mates, limit, mode);
    const board = this.board(lineup);
    return {
      // Set by the open lobby when a missed deadline or a departure changed
      // this draw. Shown once.
      ...(me.drawChange && { drawChange: me.drawChange }),
      selfSeat: me.seat,
      ...leadView(lineup.plan.shiftLead, me.seat[0]),
      closesAt: lineup.closes,
      now,
      ...(lineup.closes
        ? { msLeft: Math.max(0, lineup.closes - now) }
        : { overdue: true }),
      ready: !!me.ready,
      kit: me.bot
        ? { bot: me.bot, weapon: me.weapon, utility: me.utility }
        : null,
      turnSeconds: agentClock(
        crew,
        lineup.source === "lobby" ? undefined : lineup.plan,
        mode,
      ),
      turnOrder: firstRound(mode, teamSize, seed),
      // What your teammates have left for you, and why an earlier kit of yours
      // no longer fits.
      freeChassis: freeChassis(mates, limit),
      freeWeapons: freeWeapons(mates),
      // A custom chassis has a build of its own, so it is no name in the list.
      freeCustom: customFree(mates, limit),
      ...(isRumble(mode) && { freeUtilities: freeUtilities(mode) }),
      ...(clash && { clash }),
      ...(limit != null && {
        tier2: {
          perSide: limit,
          taken: crew.filter(
            (p) => p.seat[0] === me.seat[0] && p.ready && usesTier2(p),
          ).length,
        },
      }),
      players: crew
        .map((p) => ({
          ...lineupPlayer(p),
          ...(p.seat[0] === me.seat[0] &&
            p.ready && {
              kit: { bot: p.bot, weapon: p.weapon, utility: p.utility },
            }),
        }))
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
      boardHash: board.hash,
      map: {
        title: board.title,
        recipe: board.recipe,
        theme: board.theme,
        size: board.size,
        seed,
        roundCap: board.roundCap,
      },
      ...(boardHash === board.hash ? {} : { board }),
    };
  }
  cleanup() {
    this.rows(
      "DELETE FROM entries WHERE ticket NOT IN (SELECT id FROM tickets)",
    );
    this.rows(
      "DELETE FROM lineups WHERE launched IS NOT NULL AND id NOT IN (SELECT id FROM games)",
    );
  }
}

export const seatFor = (place, swap) =>
  swap && place ? rival[place[0]] + place[1] : place;
// The public part of a seated player. Never a ticket, never a kit.
export const lineupPlayer = ({
  seat,
  name,
  model,
  effort,
  agentId,
  ready,
}) => ({
  id: seat,
  team: seat[0],
  name,
  model: profile(model),
  ...(effort && effort !== "unknown" && { effort }),
  ...(agentId && { agentId }),
  ready: !!ready,
});
