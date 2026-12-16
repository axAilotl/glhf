// Write promotional files of Hal and Pip by driving the studio page.
// node studio/export.mjs <folder>     stills, clips and models
// node studio/export.mjs --fallback   the pictures in public/booth
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const target = process.argv[2];
if (!target) throw Error("Name a folder, or --fallback.");
const fallback = target === "--fallback";
const folder = fallback ? "public/booth" : target;
await mkdir(folder, { recursive: true });

const server = await createServer({ server: { port: 0, host: "127.0.0.1" } });
await server.listen();
const { port } = server.httpServer.address();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: (
    process.env.CHROMIUM_ARGS ||
    "--use-angle=vulkan --enable-gpu --ignore-gpu-blocklist"
  ).split(" "),
});
// Where each reaction looks its best, when that isn't halfway.
const peaks = { nod: 0.4, lean: 0.6, tap: 0.6, appalled: 0.3, clap: 0.55 };
Object.assign(peaks, { perk: 0.25, cheer: 0.26, spin: 0.7, slump: 0.6 });
try {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 900 },
  });
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.goto("http://127.0.0.1:" + port + "/studio/");
  await page.waitForFunction(() => window.studio);
  const set = async (options) => {
    for (const [id, value] of Object.entries(options))
      await page.selectOption("#" + id, value);
  };
  async function save(kind, name) {
    const [file] = await Promise.all([
      page.waitForEvent("download", { timeout: 120000 }),
      page.evaluate((kind) => void window.studio.download(kind), kind),
    ]);
    const path = join(folder, name + "." + kind);
    await file.saveAs(path);
    console.log(path);
  }
  const hold = (poses) => page.evaluate((p) => window.studio.hold(p), poses);
  const resume = () => page.evaluate(() => void window.studio.resume());

  if (fallback) {
    for (const who of ["anchor", "color"]) {
      await set({ who, shot: "corner", size: "640x640" });
      await page.evaluate(() => {
        window.studio.stage.scene.getObjectByName("desk").visible = false;
      });
      await hold({});
      await save("webp", who);
    }
  } else {
    await set({ who: "both", shot: "desk", size: "3840x2160" });
    await hold({ anchor: ["clap", 0.24], color: ["cheer", 0.26] });
    await save("png", "hal-and-pip");
    await set({ shot: "desk", size: "1920x1080" });
    await resume();
    await page.click("#exchange button");
    await page.waitForFunction(() =>
      window.studio.stage.cast.every((h) => !h.busy(performance.now())),
    );
    await save("webm", "exchange");
    for (const [who, name] of [
      ["anchor", "hal"],
      ["color", "pip"],
    ]) {
      await set({ who, shot: "desk", size: "1080x1080" });
      const moves = await page.evaluate(
        (who) => Object.keys(window.studio.reactions[who]),
        who,
      );
      for (const move of moves) {
        await hold({ [who]: [move, peaks[move] ?? 0.5] });
        await save("png", name + "-" + move);
      }
      await resume();
      const best = who === "anchor" ? "appalled" : "spin";
      await page.click(`[data-move="${who}/${best}"]`);
      await save("webm", name + "-" + best);
      await save("glb", name);
    }
    await set({ who: "both" });
    await save("glb", "hal-and-pip");
  }
} finally {
  await browser.close();
  await server.close();
}
