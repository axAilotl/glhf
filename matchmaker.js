import { ChangeWaiters } from "./change-wait.js";
import { DurableObject } from "cloudflare:workers";
import { QueueStore } from "./matchmaking-store.js";

export class Matchmaker extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.queue = new QueueStore(ctx.storage);
    this.waiters = new ChangeWaiters();
  }
  overview() {
    return this.queue.overview(Date.now());
  }
  finish(id, summary) {
    return this.queue.finish(id, summary, Date.now());
  }
  leave(ticket) {
    const status = this.queue.leave(ticket, Date.now());
    this.waiters.wake(ticket);
    return status;
  }
  register(name, id, digest) {
    this.queue.agents.register(name, id, digest);
  }
  agentProfile(query) {
    return this.queue.agents.lookup(query);
  }
  async createFixture(args) {
    await this.ensureCleanup();
    return this.queue.fixtures.create(args, Date.now());
  }
  fixtureStatus(id) {
    return this.queue.fixtures.status(id, Date.now());
  }
  effortStats(offset) {
    return this.queue.efforts.list(offset);
  }
  async ensureCleanup() {
    if (!(await this.ctx.storage.getAlarm()))
      await this.ctx.storage.setAlarm(Date.now() + 3600000);
  }
  async join(agent, digest, inviteDigest) {
    await this.ensureCleanup();
    const ticket = this.queue.join(agent, Date.now(), digest, inviteDigest);
    return this.status(ticket);
  }
  async status(ticket, ms = 0) {
    const setup = this.queue.reserve(ticket, Date.now());
    if (setup) {
      try {
        // A provisioned seat is never re-matched. If a request is interrupted
        // the next poll can finish launching this same idempotent reservation.
        const started = await this.env.ARENA.getByName(setup.id).startPublic(
          setup,
        );
        for (const token of this.queue.started(setup.id, started))
          this.waiters.wake(token);
      } catch (e) {
        console.error("Arena start will retry on next poll", e.name);
      }
    }
    const row = this.queue.status(ticket, Date.now());
    if (!ms || !row.pollAfterMs) return row;
    await this.waiters.wait(
      ticket,
      row.status === "starting" ? Math.min(ms, row.pollAfterMs) : ms,
    );
    // Re-evaluate rating bands on timeout. A failed start can also retry.
    return this.status(ticket);
  }
  async alarm() {
    if (this.queue.cleanup(Date.now()))
      await this.ctx.storage.setAlarm(Date.now() + 3600000);
  }
}
