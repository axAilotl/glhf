// Run against a local Wrangler server. These snapshots are deliberately listed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const { origin, hostname } = new URL(
  process.argv[2] || "http://127.0.0.1:8787",
);
assert.ok(
  ["127.0.0.1", "localhost", "[::1]"].includes(hostname),
  "Local tests only",
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
const host = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const visitor = await browser.newPage({
  viewport: { width: 390, height: 844 },
});
const errors = [];
for (const page of [host, visitor]) page.on("pageerror", (e) => errors.push(e));
const links = new Map();
const run = crypto.randomUUID().slice(0, 8);
const title = (kind) => `Lifts & shifts <3 ${kind} ${run}`;
const brief = "Keep this test brief private";
let posts = 0;
host.on("request", (req) => {
  if (req.method() === "POST" && req.url().startsWith(origin + "/api/share/"))
    posts++;
});

async function share(kind, listed) {
  assert.equal(await host.isChecked("#list-public"), false);
  if (listed) await host.check("#list-public");
  await host.fill("#share-name", title(kind));
  await host.click("#publish");
  const url = new URL(await host.locator("#shared-url").inputValue());
  const image = host.locator("#shared-preview");
  await host.waitForFunction(
    () => document.querySelector("#shared-preview")?.naturalWidth === 1200,
  );
  assert.equal(await image.isVisible(), true);
  const preview = new URL(await image.getAttribute("src"));
  assert.equal(preview.pathname, url.pathname + "/card.png");
  assert.equal(preview.search, url.search);
  if (url.searchParams.has("at")) {
    await host.uncheck("#at-step");
    assert.equal(new URL(await image.getAttribute("src")).search, "");
    await host.check("#at-step");
    assert.equal(await image.getAttribute("src"), preview.href);
  }
  links.set(kind, url);
  await host.click("#close");
  assert.equal(posts, links.size);
}

async function manage(kind, remove = false) {
  // Reload to test that management survives closing the original dialog.
  await host.goto(origin);
  await host.click(kind === "map" ? "#my-maps" : "#history");
  await host.click(kind === "map" ? "#map-links" : "#replay-links");
  await host.click(remove ? "[data-remove-link]" : "[data-visibility]");
  const confirm = remove ? "#revoke" : "#confirm-visibility";
  await host.click(confirm);
  await host.waitForSelector(confirm, { state: "detached" });
  const response = await visitor.request.get(links.get(kind).href);
  assert.equal(response.status(), remove ? 404 : 200);
  if (remove) links.delete(kind);
}

async function checkIndex(kind, likes) {
  const res = await visitor.request.get(
    `${origin}/api/community?kind=${kind}&q=${run}`,
  );
  assert.ok(res.ok());
  const { items } = await res.json();
  if (likes == null) return assert.deepEqual(items, []);
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.title, title(kind));
  assert.equal(item.id, links.get(kind).pathname.split("/").pop());
  assert.equal(item.likes, likes);
  assert.ok(!("owner" in item) && !JSON.stringify(item).includes(brief));
}

async function openFromGallery(kind) {
  await visitor.goto(`${origin}/community?kind=${kind}`);
  const card = visitor
    .locator(".community-card")
    .filter({ hasText: title(kind) });
  await card.locator("h2").waitFor();
  const href = new URL(
    await card.locator("a[data-open]").getAttribute("href"),
    origin,
  );
  assert.equal(href.pathname, links.get(kind).pathname);
  let file;
  if (kind === "map") {
    const [download] = await Promise.all([
      visitor.waitForEvent("download"),
      card.locator("[data-download]").click(),
    ]);
    const buffer = await readFile(await download.path());
    const payload = JSON.parse(buffer);
    assert.equal(payload.title, title(kind));
    assert.deepEqual(payload.data.crates, [[6, 4]]);
    assert.ok(!buffer.toString().includes(brief));
    file = {
      name: download.suggestedFilename(),
      mimeType: "application/json",
      buffer,
    };
  }
  await card.locator("a[data-open]").click();
  await visitor.waitForURL(href.href);
  assert.match(await visitor.innerText("#nav-back"), /Back to Community/i);
  await visitor.click('#like-share[aria-pressed="false"]:enabled');
  await visitor.waitForSelector('#like-share[aria-pressed="true"]:enabled');
  await checkIndex(kind, 1);
  return file;
}

try {
  await host.goto(origin);
  assert.equal(
    await host.locator("#community").getAttribute("href"),
    "/community",
  );
  await host.click('#ai[aria-pressed="true"]');
  await host.click("#brief");
  await host.fill("#prompt textarea", brief);
  await host.click("#prompt button");
  await host.click("#edit");
  await host.click("#clear");
  await host.selectOption("#map-theme", "city");
  await host.click('[data-tool="crates"]');
  await host.click('[data-cell="6,4"]');
  await host.fill("#map-name", title("map"));
  await host.click("#save-map");
  await host.click("#save");
  await host.click("#my-maps");
  await host.click('[data-share-map="0"]');
  assert.equal(posts, 0);
  await share("map", false);
  await checkIndex("map", null);
  await manage("map");
  await checkIndex("map", 0);
  const file = await openFromGallery("map");
  await visitor.click("#close");
  await visitor.click("#my-maps");
  await visitor.setInputFiles("#import-map", file);
  await visitor
    .locator('[data-load-map="0"]')
    .getByText(title("map"), { exact: true })
    .click();
  await visitor.waitForSelector("dialog", { state: "hidden" });
  const copy = await visitor.evaluate(() => JSON.parse(localStorage.config));
  assert.equal(copy.theme, "city");
  assert.deepEqual(copy.crates, [[6, 4]]);
  assert.equal(copy.brief, "");
  console.log(
    "Unlisted map, owner opt-in, gallery, like, file download and import passed",
  );

  await host.click("#close");
  await host.click("#go");
  await host.click('[data-action="east"]');
  await host.click('[data-action="east"]');
  await host.click("#watch");
  await host.click("#ff");
  await host.click("#share-replay");
  assert.equal(posts, 1);
  assert.equal(await host.isChecked("#include-brief"), false);
  await share("replay", true);
  await checkIndex("replay", 0);
  await openFromGallery("replay");
  assert.equal(await visitor.textContent("#replay-title"), title("replay"));
  assert.equal(await visitor.inputValue("#seek"), "1");
  assert.equal(await visitor.locator(".brief").count(), 0);
  await visitor.click("#ff");
  assert.equal(await visitor.inputValue("#seek"), "2");
  await visitor.click("#exit");
  await visitor.waitForURL(origin + "/community?kind=replay");
  await visitor
    .locator(".community-card")
    .filter({ hasText: title("replay") })
    .waitFor();
  console.log(
    "Public replay opened on shared action, played forward and kept brief private",
  );

  await manage("map");
  await checkIndex("map", null);
  await manage("replay", true);
  await checkIndex("replay", null);
  assert.deepEqual(errors, []);
  console.log(
    "Unlisting preserved map URL and revocation removed replay from Community",
  );
} finally {
  try {
    for (const kind of links.keys()) await manage(kind, true);
  } finally {
    await browser.close();
  }
}
