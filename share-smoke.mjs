import assert from "node:assert/strict";

const published = new Set();

async function publish(page, title) {
  await page.fill("#share-name", title);
  await page.click("#publish");
  await page.waitForSelector("#shared-url");
  const link = await page.inputValue("#shared-url");
  published.add(link);
  await page.click("#close");
  return link;
}

const mapName = "Forklift & friends";
const replayName = "Union break <3";

export async function agentMap(page, call) {
  const edit = {
    base: "blank",
    theme: "server",
    walls: [
      [4, 3],
      [4, 4],
    ],
    spawns: [
      [7, 3],
      [9, 4],
    ],
    count: 2,
  };
  const preview = await call("edit_map", { ...edit, preview: true });
  assert.equal(preview.layout, "Dock 01");
  assert.deepEqual(preview.mapPreview.walls, edit.walls);
  const applied = await call("edit_map", edit);
  assert.equal(applied.revision, preview.revision + 1);
  assert.equal(applied.goal, "Ghost");
  await call("edit_map", { packageAt: [4, 3] }, true);
  await page.locator("#map").getByText("Custom", { exact: true }).waitFor();
  await page.click("#edit");
  assert.equal(
    await page.getAttribute('[data-cell="4,3"]', "data-kind"),
    "walls",
  );
  await page.fill("#map-name", mapName);
  await page.click("#save-map");
  await page.click("#share-map");
  const link = await publish(page, mapName);
  await page.click("#my-maps");
  await page.getByText(mapName, { exact: true }).waitFor();
  await page.click("#close");
  return link;
}

export async function shareMoment(page) {
  await page.click("#share-replay");
  assert.equal(await page.isChecked("#include-brief"), false);
  const link = await publish(page, replayName);
  assert.equal(new URL(link).searchParams.get("at"), "1");
  return link;
}

async function like(page, liked = true) {
  await page.waitForSelector(`#like-share[aria-pressed="${!liked}"]:enabled`);
  await page.click("#like-share");
  await page.waitForSelector(`#like-share[aria-pressed="${liked}"]:enabled`);
  assert.equal(await page.textContent("#like-count"), liked ? "1" : "0");
}

async function remove(page, kind, link) {
  await page.click(kind === "map" ? "#my-maps" : "#history");
  await page.click(kind === "map" ? "#map-links" : "#replay-links");
  await page.click("[data-remove-link]");
  await page.click("#revoke");
  await page.waitForSelector("#revoke", { state: "detached" });
  await page.click("#close");
  assert.equal((await page.request.get(link)).status(), 404);
  published.delete(link);
}

// If a later assertion fails during play, the host may still be in a run.
// Open the library in the same disposable profile before it closes.
export async function cleanupShares(context) {
  if (!published.size) return;
  const page = await context.newPage();
  for (const link of published) {
    const url = new URL(link);
    await page.goto(url.origin);
    await remove(page, url.pathname.split("/")[1], link);
  }
}

export async function visitShares(browser, host, map, replay) {
  const visitor = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  const errors = [];
  visitor.on("pageerror", (e) => errors.push(e));
  try {
    await visitor.goto(replay);
    await visitor.waitForSelector("#replay-title");
    assert.equal(await visitor.textContent("#replay-title"), replayName);
    assert.equal(await visitor.inputValue("#seek"), "1");
    assert.equal(await visitor.locator(".brief").count(), 0);
    await like(visitor);
    await visitor
      .getByText(/Union approved delivery service/)
      .first()
      .waitFor();
    await visitor.click("#moments");
    assert.equal(
      await visitor.locator('.timeline [data-step="0"]').isVisible(),
      false,
    );
    await visitor
      .getByText("Wait for the patrol", { exact: true })
      .first()
      .click();
    assert.ok(Number(await visitor.inputValue("#seek")) > 1);
    await visitor.click("#share-replay");
    await visitor.waitForSelector("#shared-url");
    assert.equal(
      new URL(await visitor.inputValue("#shared-url")).pathname,
      new URL(replay).pathname,
    );
    await visitor.click("#close");
    await visitor.click("#exit");
    assert.equal(new URL(visitor.url()).pathname, "/");
    assert.equal(await visitor.evaluate(() => localStorage.win), undefined);

    await visitor.goto(map);
    await visitor.waitForSelector("#copy-map");
    assert.equal(await visitor.textContent(".shared-map strong"), mapName);
    await like(visitor);
    await visitor.click("#copy-map");
    await visitor.click("#remix-map");
    await visitor.click('[data-tool="crates"]');
    await visitor.click('[data-cell="8,7"]');
    await visitor.fill("#map-name", "My remix");
    await visitor.click("#save-map");
    await visitor.click("#save");
    await visitor.waitForSelector("dialog", { state: "hidden" });
    assert.equal(new URL(visitor.url()).pathname, "/");
    await visitor.reload();
    await visitor.click("#my-maps");
    assert.equal(await visitor.locator("[data-load-map]").count(), 2);
    await visitor.click('[data-load-map="1"]');
    await visitor.waitForSelector("dialog", { state: "hidden" });
    const original = await visitor.evaluate(() =>
      JSON.parse(localStorage.config),
    );
    assert.equal(original.theme, "server");
    assert.equal(original.brief, "");
    assert.equal(original.count, 2);
    assert.deepEqual(original.crates, []);
    await visitor.click("#go");
    await visitor.waitForSelector('[data-action="north"]');
    await visitor.goto(map);
    await like(visitor, false);
    await visitor.click("#play-map");
    await visitor.waitForSelector("dialog", { state: "hidden" });
    assert.equal(
      await visitor.evaluate(() => sessionStorage.glhfRoom),
      undefined,
    );
    assert.deepEqual(errors, []);
  } finally {
    await visitor.close();
    await remove(host, "map", map);
    await remove(host, "replay", replay);
  }
  console.log(
    "Agent-authored map, local save, link preview, independent remix, replay moment, notes, likes and both link removals passed",
  );
}
