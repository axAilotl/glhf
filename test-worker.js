// Runs the real Workers in node, for tests that need the request path, a wait or
// an alarm. Only what the Workers runtime provides is stood in for: the base
// class, the lock and storage.
import { registerHooks } from "node:module";
import { privateLobby } from "./agent-games.js";
import { anyKit, readySeat } from "./any-kit.js";
import { memoryStorage } from "./test-storage.js";

const stubs = {
  "cloudflare:workers":
    "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
  // The typesetter of the card images takes its module as bytes too.
  wasm: `import { readFileSync } from "node:fs";
    export default readFileSync(new URL("${new URL("node_modules/@resvg/resvg-wasm/index_bg.wasm", import.meta.url)}"));`,
};
const stub = (name) =>
  Object.keys(stubs).find((key) => name === key || name.endsWith("." + key));
registerHooks({
  resolve: (name, context, next) =>
    stub(name)
      ? { url: "stub:" + stub(name), shortCircuit: true }
      : next(name, context),
  load: (url, context, next) =>
    url.startsWith("stub:")
      ? { format: "module", shortCircuit: true, source: stubs[url.slice(5)] }
      : next(url, context),
});
const { MatchRoom } = await import("./arena-worker.js");
const { Matchmaker } = await import("./matchmaker.js");
const { routeAgents } = await import("./agent-worker.js");

export function storage() {
  const rows = new Map();
  let alarm = null;
  return {
    kv: {
      get: (key) => structuredClone(rows.get(key)),
      put: (key, value) => void rows.set(key, structuredClone(value)),
    },
    async get(key) {
      return structuredClone(rows.get(key));
    },
    async put(key, value) {
      const data = typeof key === "string" ? { [key]: value } : key;
      for (const [k, v] of Object.entries(data))
        rows.set(k, structuredClone(v));
    },
    async list({ prefix, startAfter = "" }) {
      return new Map(
        [...rows]
          .filter(([k]) => k.startsWith(prefix) && k > startAfter)
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      );
    },
    async setAlarm(time) {
      alarm = time;
    },
    async getAlarm() {
      return alarm;
    },
  };
}
export function context(name, db) {
  let lock = Promise.resolve();
  return {
    id: { name },
    storage: db,
    entries: 0,
    waitUntil() {},
    blockConcurrencyWhile(fn) {
      this.entries++;
      const run = lock.then(fn);
      lock = run.catch(() => {});
      return run;
    },
  };
}
const refuse = { limit: async () => ({ success: false }) };
const allow = { limit: async () => ({ success: true }) };

// A started room, and one call per seat through the MCP request path. kits
// names a kit by seat. The other seats keep what the room gives them.
export async function openRoom({ lobby, kits = {}, ...options } = {}) {
  const room = privateLobby({
    ...anyKit,
    name: "Bell",
    mode: "ctf",
    ...options,
  });
  for (const seat of room.state.seats) Object.assign(seat, kits[seat.id]);
  if (!lobby)
    for (const { id } of room.state.seats.slice(1)) readySeat(room, id, true);
  const db = storage();
  await db.put({ room });
  const ctx = context("0".repeat(32), db);
  const object = new MatchRoom(ctx, { DIRECTOR_LIMIT: refuse });
  // Changes the stored room, to set up a position.
  async function edit(fn) {
    const r = await db.get("room");
    fn(r.state, r);
    await db.put("room", r);
  }
  // What the MCP client gets, with isError.
  async function result(who, name, args = {}) {
    const response = await object.fetch(
      new Request(
        `http://glhf.test/mcp/arena/${ctx.id.name}/${room.keys[who]}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        },
      ),
    );
    return (await response.json()).result;
  }
  return {
    result,
    entries: () => ctx.entries,
    read: () => db.get("room"),
    edit,
    async send(who, name, args) {
      const { content } = await result(who, name, args);
      return JSON.parse(content[0].text);
    },
    // Ends the open turn on its clock, with nobody calling.
    async expire() {
      await edit((_, r) => (r.deadline = Date.now() - 1));
      await object.alarm();
    },
  };
}

// One private room as the page reaches it: a POST per request, by seat key. The
// first request makes the room.
export function openPage() {
  const db = storage();
  const id = "0".repeat(32);
  const object = new MatchRoom(context(id, db), { DIRECTOR_LIMIT: refuse });
  return {
    read: () => db.get("room"),
    async request(body, key) {
      const response = await object.fetch(
        new Request("http://glhf.test/arena" + (key ? `/${id}/${key}` : ""), {
          method: "POST",
          body: JSON.stringify(body),
        }),
      );
      return { status: response.status, data: await response.json() };
    },
  };
}

// The public endpoint with its matchmaker and the rooms it starts. call sends
// one command and returns the reply. An error is a reply too.
export function openArena(t) {
  const rooms = new Map();
  const env = {
    AGENT_LIMIT: allow,
    DIRECTOR_LIMIT: refuse,
    ARENA: {
      getByName(id) {
        if (!rooms.has(id))
          rooms.set(id, new MatchRoom(context(id, storage()), env));
        return rooms.get(id);
      },
    },
  };
  const db = { ...storage(), ...memoryStorage(t) };
  const matchmaker = new Matchmaker(context("public", db), env);
  env.MATCHMAKER = { getByName: () => matchmaker };
  const url = new URL("http://glhf.test/api/agents");
  return async function call(tool, args = {}) {
    const request = new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool, arguments: args }),
    });
    return (await routeAgents(request, env, url)).json();
  };
}
