// 45 seconds leaves 15 for the network under the 60 that the MCP TypeScript
// SDK allows a call by default.
export const waitField = {
  type: "integer",
  minimum: 0,
  maximum: 45_000,
  default: 0,
  description:
    "Wait up to this many milliseconds for an update. Omit for an immediate response.",
};

export const untilField = {
  type: "string",
  enum: ["change", "message", "turn"],
  default: "change",
  description:
    "What ends the wait during play. change: any accepted step or visible message. message: your turn or a new line or ping you can see. turn: your turn. The match end and a new alert for your seat end every wait.",
};

export function waitDuration(ms = 0) {
  const { maximum } = waitField;
  if (!Number.isInteger(ms) || ms < 0 || ms > maximum)
    throw Error(`waitMs must be a whole number from 0 to ${maximum}.`);
  return ms;
}
export function waitUntil(until = untilField.default) {
  if (!untilField.enum.includes(until))
    throw Error("until must be change, message or turn.");
  return until;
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
