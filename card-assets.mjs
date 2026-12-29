// The Worker rasterizer needs TrueType and PNG. Build these from the same
// fonts and robot portraits used in the gallery, with no network at runtime.
import { readFile, writeFile, copyFile } from "node:fs/promises";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import wawoff2 from "wawoff2";
import { bots } from "./catalog.js";

async function font(family, face) {
  const source = "node_modules/@fontsource/" + family;
  const woff = await readFile(
    source + "/files/" + family + "-latin-" + face + ".woff2",
  );
  const ttf = Buffer.from(await wawoff2.decompress(woff));
  await copyFile(source + "/LICENSE", "dist/" + family + "-license.txt");
  return ttf;
}
const headline = await font("barlow-condensed", "900-italic");
const label = await font("barlow", "700-normal");
const widths = (font, name) => {
  if (!GlobalFonts.register(font, name)) throw Error("Missing card font");
  const ctx = createCanvas(1, 1).getContext("2d");
  ctx.font = '1000px "' + name + '"';
  const chars =
    Array.from({ length: 224 }, (_, i) => String.fromCodePoint(32 + i)).join(
      "",
    ) + "…’‘“”–—";
  return Object.fromEntries(
    [...chars].map((c) => [c, Math.round(ctx.measureText(c).width)]),
  );
};
const art = {};
// Every custom chassis shares one portrait.
for (const bot of [...bots, "Custom"]) {
  const image = await loadImage("public/community-art/" + bot + ".webp");
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  art[bot] = canvas.toDataURL("image/png");
}
const mark = (await readFile("public/mark.svg", "utf8")).match(
  /<g .*<\/g>/s,
)[0];
await writeFile(
  "dist/card-assets.json",
  JSON.stringify({
    mark,
    art,
    fonts: [headline, label].map((f) => f.toString("base64")),
    headline: widths(headline, "Headline"),
    label: widths(label, "Label"),
  }),
);
