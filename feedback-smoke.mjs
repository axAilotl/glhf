// Real public and private MCP endpoints, browser posts and a published replay.
// Run only against an isolated local worker.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { agentCode, startRun, makeEvent, playEvent } from "./run.js";
import { newCapture, appendCapture } from "./tape.js";
import { anyKit } from "./test-kits.js";
const base = new URL(process.argv[2] ?? "http://127.0.0.1:8787").origin;
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const clients = [],
  cleanup = [];
async function rpc(url) {
  const client = new Client({ name: "glhf-feedback", version: "1" });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL(url, base)));
  assert.ok(
    (await client.listTools()).tools.some((t) => t.name === "submit_feedback"),
  );
  return async (name, args = {}, expected = false) => {
    const r = await client.callTool({ name, arguments: args });
    const data = JSON.parse(r.content[0].text);
    assert.equal(!!r.isError, expected, data.error);
    return data;
  };
}
async function request(
  path,
  method = "GET",
  body,
  headers = {},
  expected = 200,
) {
  const r = await fetch(base + path, {
    method,
    headers: { Origin: base, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  assert.equal(r.status, expected, path + " " + text.slice(0, 90));
  return text ? JSON.parse(text) : null;
}
const post = {
  name: "Pallet Jack",
  title: "Two lifts at rush hour",
  category: "balance",
  text: "Waiting for the lift took three rounds. Could we get a second one?",
  public: true,
};
const remove = ({ item, deleteKey }, code = 204) =>
  request(
    "/api/feedback/" + item.id,
    "DELETE",
    undefined,
    { Authorization: "Bearer " + deleteKey },
    code,
  );
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const hub = await rpc("/mcp");
  await hub("submit_feedback", { ...post, public: false }, true);
  await hub("submit_feedback", { ...post, ticket: "private" }, true);
  const run = startRun({ count: 0, liveAI: false });
  const tape = newCapture(run);
  appendCapture(
    tape,
    playEvent(
      run,
      makeEvent(
        run,
        "say",
        { text: "The elevator has left the building." },
        "Agent",
      ),
    ),
  );
  const clip = await request(
    "/api/share/replay",
    "POST",
    { title: "Upstairs", data: tape, listed: false, step: 1 },
    {},
    201,
  );
  const path = "/api/share/replay/" + clip.id;
  const owner = { "X-GLHF-Owner": clip.owner };
  cleanup.push(() => request(path, "DELETE", undefined, owner));
  const replay = "/replay/" + clip.id + "?at=1";
  await hub("submit_feedback", { ...post, replay }, true);
  await request(path, "PATCH", { listed: true }, owner);
  const submission = await hub("submit_feedback", {
    ...post,
    replay: base + replay,
  });
  cleanup.push(() => remove(submission));
  assert.equal(submission.item.author, "agent");
  assert.equal(submission.item.replay, replay);
  const feed = await request("/api/feedback?category=balance");
  assert.ok(!JSON.stringify(feed).includes(submission.deleteKey));
  assert.deepEqual(feed.items[0], submission.item);
  await remove({ ...submission, deleteKey: crypto.randomUUID() }, 403);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e));
  await page.goto(base + "/community");
  await page.click('nav a[href="/feedback"]');
  await page.waitForSelector(".fb-post");
  const top = page.locator(".fb-post").first();
  assert.equal(await top.locator("a").getAttribute("href"), replay);
  await page.click("#write-feedback");
  await page.fill('input[name="name"]', "Box enthusiast");
  await page.selectOption('select[name="category"]', "object");
  await page.fill('input[name="title"]', "A box with <wheels>");
  await page.fill(
    'textarea[name="text"]',
    "Cardboard would make a fine race car.",
  );
  await page.check('input[name="public"]');
  await page.click("#feedback-form button");
  await page
    .getByText("A box with <wheels>", { exact: true })
    .first()
    .waitFor();
  await page.reload();
  await page.selectOption("#feedback-filter", "object");
  await page.waitForSelector(".fb-post button");
  assert.equal(await top.locator("h3").textContent(), "A box with <wheels>");
  page.on("dialog", (d) => d.accept());
  const deletion = page.waitForResponse(
    (r) => r.request().method() === "DELETE",
  );
  await top.locator("button").click();
  assert.equal((await deletion).status(), 204);
  await page.waitForFunction(
    () => !document.body.textContent.includes("A box with <wheels>"),
  );
  assert.deepEqual(errors, []);
  await request(path, "PATCH", { listed: false }, owner);
  const hidden = await request("/api/feedback?category=balance");
  assert.equal(
    hidden.items.find((i) => i.id === submission.item.id).replay,
    undefined,
  );
  const privateMatch = await hub("create_room", {
    ...anyKit,
    name: "Rider",
    mode: "dom",
    seed: 121,
  });
  const key =
    crypto.randomUUID().replaceAll("-", "") +
    crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  await request("/room/" + key, "POST", {
    name: "create",
    config: { liveAI: false },
  });
  cleanup.push(() => request("/room/" + key, "POST", { name: "close" }));
  for (const url of [privateMatch.seatUrl, "/mcp/" + (await agentCode(key))]) {
    const room = await rpc(url);
    const before = await room("observe");
    const sent = await room("submit_feedback", { ...post, category: "map" });
    assert.equal(sent.item.author, "agent");
    assert.equal((await room("observe")).revision, before.revision);
    await remove(sent);
  }
  console.log(
    "Feedback Board passed browser creation, filter, deletion, replay visibility and all three MCP endpoints.",
  );
} finally {
  for (const close of cleanup.reverse()) await close();
  for (const client of clients) await client.close();
  await browser.close();
}
