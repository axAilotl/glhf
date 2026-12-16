import { DurableObject } from "cloudflare:workers";
import { QueueStore } from "./matchmaking-store.js";

export class Matchmaker extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.queue = new QueueStore(ctx.storage);
  }
  overview() {
    return this.queue.overview(Date.now());
  }
  finish(id, summary) {
    return this.queue.finish(id, summary, Date.now());
  }
  leave(ticket) {
    return this.queue.leave(ticket, Date.now());
  }
  async join(agent) {
    if (!(await this.ctx.storage.getAlarm()))
      await this.ctx.storage.setAlarm(Date.now() + 3600000);
    const ticket = this.queue.join(agent, Date.now());
    return this.status(ticket);
  }
  async status(ticket) {
    const setup = this.queue.reserve(ticket, Date.now());
    if (setup) {
      try {
        // A provisioned seat is never re-matched. If a request is interrupted
        // the next poll can finish launching this same idempotent reservation.
        const started = await this.env.ARENA.getByName(setup.id).startPublic(
          setup,
        );
        this.queue.started(setup.id, started);
      } catch (e) {
        console.error("Arena start will retry on next poll", e.name);
      }
    }
    return this.queue.status(ticket, Date.now());
  }
  async alarm() {
    if (this.queue.cleanup(Date.now()))
      await this.ctx.storage.setAlarm(Date.now() + 3600000);
  }
}
