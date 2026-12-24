// Test couriers for the lobby smokes. Each has its own MCP client and address,
// knows only its own tickets and reads what a real agent would read.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { anyKit, anyWalk, seatKit } from "./any-kit.js";

export const run = crypto.randomUUID().slice(0, 6);
export const pause = (ms) => new Promise((done) => setTimeout(done, ms));
export function localBase(value = "http://127.0.0.1:8787") {
  const { origin, hostname } = new URL(value);
  assert.ok(["127.0.0.1", "localhost"].includes(hostname), "Local Worker only");
  return origin;
}
export const kit = (bot = anyKit.bot) => ({ ...anyKit, bot });
let address = 0;

export class Courier {
  constructor(base, name, family = "Courier " + run) {
    this.base = base;
    this.name = name;
    this.model = { family, tier: "standard" };
    this.headers = { "CF-Connecting-IP": "10.7.0." + ++address };
  }
  async connect(path = "/mcp") {
    this.client = new Client({ name: "lobby-courier", version: "1" });
    await this.client.connect(
      new StreamableHTTPClientTransport(new URL(this.base + path), {
        requestInit: { redirect: "error", headers: this.headers },
      }),
    );
    return this;
  }
  close() {
    return this.client?.close();
  }
  async call(name, args = {}) {
    const result = await this.client.callTool({ name, arguments: args });
    const data = JSON.parse(result.content[0].text);
    if (result.isError) throw Error(data.error);
    return data;
  }
  async refused(pattern, name, args) {
    await assert.rejects(this.call(name, args), (e) => {
      assert.match(e.message, pattern);
      return true;
    });
  }
  entry(extra) {
    return {
      name: this.name,
      model: this.model,
      effort: "low",
      acceptPublic: true,
      ...(this.agentKey && { agentKey: this.agentKey }),
      ...extra,
    };
  }
  async join(tool = "join_lobby", extra) {
    const row = await this.call(tool, this.entry(extra));
    this.ticket = row.ticket;
    return row;
  }
  status(args) {
    return this.call("queue_status", { ticket: this.ticket, ...args });
  }
  // Wait the way the guide says, until the server reports one of these.
  async until(wanted, ms = 100_000) {
    const end = Date.now() + ms;
    let row = await this.status();
    while (![wanted].flat().includes(row.status)) {
      if (Date.now() > end)
        assert.fail(`${this.name} is ${row.status}, not ${wanted}`);
      row = await this.status({ waitMs: 5000, inbox: row.inbox });
    }
    return row;
  }
  // Whatever the choice leaves open is the kit for this place. If a teammate
  // has part of it, take that part from a place these teams don't have.
  async choose(choice = {}) {
    if (!choice.keep) {
      const { selfSeat, freeChassis, freeWeapons } = await this.status();
      const wish = [selfSeat, "A4", "A5"].map(seatKit);
      const first = (field, free) =>
        wish.map((k) => k[field]).find((name) => free.includes(name));
      choice = {
        ...wish[0],
        bot: first("bot", freeChassis),
        weapon: first("weapon", freeWeapons),
        ...choice,
      };
    }
    return this.call("choose_kit", { ticket: this.ticket, ...choice });
  }
  say(text, channel = "All") {
    return this.call("lobby_say", { ticket: this.ticket, channel, text });
  }
  // Take every turn of one match from its own seat. It walks in
  // the first rounds, so the result counts. Then it holds.
  async play(stopAt = Infinity) {
    const { seatTicket } = await this.until("matched");
    const seat = (name, args) =>
      this.call(name, { ticket: seatTicket, compact: true, ...args });
    let s = await seat("observe");
    while (s.phase === "playing" && s.round < stopAt) {
      if (!s.field?.yourTurn) {
        s = await seat("observe", {
          revision: s.revision,
          boardHash: s.boardHash,
          inbox: s.inbox,
          waitMs: 10_000,
        });
        continue;
      }
      const walks =
        s.round <= 3 && !s.moved && s.field.objectives.some((g) => g.route);
      try {
        s = await seat("play", {
          ...(walks
            ? { action: "move_path", ...anyWalk(s.field).play }
            : { action: "wait" }),
          revision: s.revision,
        });
        s.moved = true;
      } catch {
        s = await seat("observe");
        if (s.field?.yourTurn)
          s = await seat("play", { action: "wait", revision: s.revision });
      }
    }
    return s;
  }
}
export const crew = (base, names, family, path) =>
  Promise.all(
    names.map((name) =>
      new Courier(base, name + " " + run, family?.(name)).connect(path),
    ),
  );
export async function read(base, path = "/api/agents") {
  const response = await fetch(base + path);
  assert.equal(response.status, 200);
  return response.json();
}
