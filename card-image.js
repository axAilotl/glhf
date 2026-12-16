import { Resvg, initWasm } from "@resvg/resvg-wasm";
import wasm from "@resvg/resvg-wasm/index_bg.wasm";
import { cardUrl } from "./card-url.js";
import { selectedLink, shareHeaders } from "./share-page.js";
import { cardDetails, cardSvg } from "./card-layout.js";

// Only a PNG request needs the typesetter, portraits and fonts. Do not
// share response streams or any publication data between requests.
let ready, assets;
async function loadAssets(env, url) {
  const res = await env.ASSETS.fetch(new URL("/card-assets.json", url));
  if (!res.ok) throw Error("Missing card assets");
  const data = await res.json();
  data.fonts = data.fonts.map((font) =>
    Uint8Array.from(atob(font), (c) => c.charCodeAt(0)),
  );
  return data;
}

async function renderCard(record, selected, env) {
  ready ??= initWasm(wasm);
  assets ??= await loadAssets(env, selected.url);
  await ready;
  const svg = cardSvg(cardDetails(record, selected), assets);
  const renderer = new Resvg(svg, { font: { fontBuffers: assets.fonts } });
  let image;
  try {
    image = renderer.render();
    return image.asPng();
  } finally {
    image?.free();
    renderer.free();
  }
}

// Cache immutable renders behind the publication check. A revoked link
// must disappear even if its image was served just a moment ago.
export async function sharedImage(req, env, post) {
  const png = { ...shareHeaders, "Content-Type": "image/png" };
  const missing = () =>
    new Response(null, { status: 404, headers: shareHeaders });
  if (!(await post.preview())) return missing();
  if (req.method === "HEAD") return new Response(null, { headers: png });
  const key = new URL(req.url);
  key.pathname = "/_cards/v1" + key.pathname;
  const cache = caches.default;
  const hit = await cache.match(key.href);
  if (hit) return new Response(hit.body, { headers: png });

  const record = JSON.parse(await post.read());
  if (!record) return missing();
  const selected = selectedLink(req.url, record);
  const bytes = await renderCard(record, selected, env);
  if (cardUrl(selected.url) === req.url) {
    const saved = new Response(bytes, {
      headers: {
        "Cache-Control": "public, max-age=86400",
        "Content-Type": "image/png",
      },
    });
    await cache
      .put(key.href, saved)
      .catch(() => console.warn("Skipping social image cache"));
  }
  return new Response(bytes, { headers: png });
}
