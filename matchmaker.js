import { ChangeWaiters } from "./change-wait.js";
import { DurableObject } from "cloudflare:workers";
import { QueueStore } from "./matchmaking-store.js";
import { sidesAmong } from "./session-rules.js";

const cleanupMs = 3600000;
const statusWaitMs = 10_000;

export class Matchmaker extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.queue = new QueueStore(ctx.storage);
    this.waiters = new ChangeWaiters();
    this.version = this.queue.version;
  }
  overview() {
    return this.queue.overview(Date.now());
  }
  async finish(id, summary) {
    const result = this.queue.finish(id, summary, Date.now());
    await this.sync();
    return result;
  }
  async leave(ticket) {
    const status = this.queue.leave(ticket, Date.now());
    await this.sync();
    return status;
  }
  register(name, id, digest) {
    this.queue.agents.register(name, id, digest);
  }
  agentProfile(query) {
    return this.queue.agents.lookup(query);
  }
  async createFixture(args) {
    const fixture = await this.queue.fixtures.create(args, Date.now());
    await this.sync();
    return fixture;
  }
  fixtureStatus(id, inbox) {
    return this.queue.fixtures.status(id, Date.now(), { inbox });
  }
  async createSession(args, master, digest) {
    const now = Date.now();
    const { agentId } = this.queue.agents.owner(args.name, digest);
    const session = await this.queue.fixtures.createSession(
      args,
      master,
      agentId,
      now,
    );
    await this.sync();
    return session;
  }
  reportActivity(game, version, alerts) {
    const id = this.queue.fixtures.reportActivity(game, version, alerts);
    if (id) this.waiters.wake(id);
  }
  // The authenticated game master also sees current attendance alerts.
  async runSession(master, args, ms = 0) {
    const { fixtures } = this.queue;
    const s = fixtures.command(master, args, Date.now());
    if (args.action === "restart_round") await this.restart(s.fixtureId);
    await this.sync();
    const view = () => fixtures.masterStatus(s.fixtureId, Date.now(), args);
    const row = view();
    const unread = args.inbox !== undefined && row.inbox > args.inbox;
    const changed =
      args.alertCursor == null
        ? row.alerts.length
        : args.alertCursor !== row.alertCursor;
    if (!ms || args.action !== "status" || unread || changed || s.ended)
      return row;
    await this.waiters.wait(s.fixtureId, ms);
    await this.sync();
    return view();
  }
  // Stop the room before recording anything. If that fails the round goes on.
  // The room settles the same no contest itself, should this be interrupted.
  async restart(fixtureId) {
    const { id, players } = this.queue.fixtures.running(fixtureId);
    const reason = "The game master restarted the round.";
    const stopped = await this.env.ARENA.getByName(id).stopPublic(reason);
    if (stopped?.finished)
      throw Error("That round has already finished. Its result stands.");
    const sides = sidesAmong(JSON.parse(players).map((p) => p.id));
    this.queue.finish(
      id,
      {
        winner: null,
        score:
          stopped?.score ?? Object.fromEntries(sides.map((side) => [side, 0])),
        reason,
        replayUrl: null,
        noContest: true,
      },
      Date.now(),
    );
  }
  effortStats(offset) {
    return this.queue.efforts.list(offset);
  }
  async join(agent, digest, inviteDigest, party) {
    const ticket = this.queue.join(
      agent,
      Date.now(),
      digest,
      inviteDigest,
      party,
    );
    return this.status(ticket);
  }
  async chooseKit(ticket, args) {
    this.queue.choose(ticket, args, Date.now());
    return this.status(ticket, 0, args);
  }
  async say(ticket, args) {
    this.queue.say(ticket, args, Date.now());
    return this.status(ticket, 0, args);
  }
  // Settle whatever is due, open the rooms that are ready, tell everyone who
  // is waiting and set the one alarm. Alarms, polls and the first request
  // after a restart all come through here.
  async sync() {
    for (const setup of this.queue.advance(Date.now())) {
      try {
        // A provisioned seat is never re-matched. If a request is interrupted
        // the next one can finish launching this same idempotent reservation.
        const started = await this.env.ARENA.getByName(setup.id).startPublic(
          setup,
        );
        this.queue.started(setup.id, started);
      } catch (e) {
        console.error("Arena start will retry", e.name);
      }
    }
    if (this.version !== this.queue.version) {
      this.version = this.queue.version;
      this.waiters.wakeAll();
    }
    const now = Date.now();
    const cleanup = this.queue.lobby.clock("cleanup");
    if (cleanup == null && this.queue.hasExpiring())
      this.queue.lobby.setClock("cleanup", now + cleanupMs);
    const next = Math.min(
      this.queue.nextDeadline(now),
      this.queue.lobby.clock("cleanup") ?? Infinity,
    );
    const alarm = await this.ctx.storage.getAlarm();
    if (next < Infinity && (alarm == null || alarm > next || alarm < now))
      await this.ctx.storage.setAlarm(Math.max(next, now + 50));
  }
  async status(ticket, ms = 0, cursor = {}) {
    this.queue.checkIn(ticket, Date.now());
    await this.sync();
    // A change to the draw is told once, in the reply that returns it. A look
    // that no player reads leaves it for the next one.
    const read = () => {
      const row = this.queue.status(ticket, Date.now(), cursor);
      return cursor.peek ? row : this.queue.told(row);
    };
    const row = read();
    if (!ms || !row.pollAfterMs) return row;
    // Unread talk, a changed draw or an unmade choice is worth an answer now.
    const unread = cursor.inbox == null ? false : row.inbox > cursor.inbox;
    const undecided = row.status === "kit" && !row.ready;
    if (unread || undecided || row.drawChange) return row;
    // The lease of a waiting ticket counts from the start of the call, so the
    // answer comes while most of it is left.
    await this.waiters.wait(
      ticket,
      Math.min(ms, row.status === "starting" ? row.pollAfterMs : statusWaitMs),
    );
    // Deadlines can pass while waiting. A failed start can also retry.
    await this.sync();
    return read();
  }
  async alarm() {
    const now = Date.now();
    if (this.queue.lobby.clock("cleanup") <= now) {
      this.queue.lobby.setClock("cleanup", null);
      this.queue.cleanup(now);
    }
    await this.sync();
  }
}
