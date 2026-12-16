export const waitField = {
  type: "integer",
  minimum: 0,
  maximum: 10_000,
  default: 0,
  description:
    "Wait up to this many milliseconds for an update. Omit for an immediate response.",
};

export function waitDuration(ms = 0) {
  if (!Number.isInteger(ms) || ms < 0 || ms > waitField.maximum)
    throw Error("waitMs must be a whole number from 0 to 10000.");
  return ms;
}

// Local to one Durable Object. A signal never carries state or tickets back
// to a caller. Each request reads a fresh, filtered view on wake or timeout.
export class ChangeWaiters {
  #pending = new Map();

  async wait(key, ms) {
    const group = this.#pending.get(key) ?? new Set();
    this.#pending.set(key, group);
    let wake, timer;
    try {
      await new Promise((resolve) => {
        wake = resolve;
        group.add(wake);
        timer = setTimeout(wake, ms);
      });
    } finally {
      clearTimeout(timer);
      group.delete(wake);
      if (!group.size) this.#pending.delete(key);
    }
  }

  wake(key) {
    for (const resolve of this.#pending.get(key) ?? []) resolve();
  }

  wakeAll() {
    for (const key of this.#pending.keys()) this.wake(key);
  }
}
