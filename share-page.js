import { linkedClip } from "./feature-clips.js";
import { clipLabel, openClipTitle } from "./highlight-picks.js";
import { cardUrl } from "./card-url.js";
import { escapeText } from "./card-layout.js";

export const shareHeaders = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};

// Use only the selection a viewer can open on this recording. Never copy
// arbitrary query strings, chat or notes into text served to a crawler.
export function selectedLink(input, record) {
  const url = new URL(input);
  const selection = url.searchParams.get("clip");
  const at = Number(url.searchParams.get("at"));
  url.pathname = url.pathname.replace(/(\/card\.png)?\/?$/, "");
  url.search = url.hash = "";
  const tape = record?.kind === "replay" && record.data;
  const clip = tape?.version === 4 && selection && linkedClip(tape, selection);
  const step =
    !clip && Number.isInteger(at) && at > 0 && at <= tape?.events?.length
      ? at
      : 0;
  if (clip) url.searchParams.set("clip", selection);
  if (step) url.searchParams.set("at", step);
  return { url, clip, step };
}

export function metadata(kind, preview, { url, clip, step }) {
  const suffix = clip ? "highlight" : kind;
  const name = clip ? openClipTitle(clip) : preview.title;
  const title = name + " · GLHF " + suffix;
  const description =
    (clip
      ? clipLabel(clip) +
        " · Round " +
        clip.round +
        " · " +
        preview.title +
        " · "
      : step
        ? "Start at action " + step + " · "
        : "") + preview.description;
  const image = cardUrl(url);
  const art = kind === "map" ? "Isometric map" : "GLHF robot";
  const shared = {
    title,
    description,
    image,
    "image:alt": art + " beside the title “" + name + "”. " + description,
  };
  // A tab must not give the result away. The page puts the names in it.
  const tab = kind === "replay" && preview.arena && !clip;
  const tags = (name, prefix, values) =>
    Object.entries(values)
      .map(
        ([key, value]) =>
          `<meta ${name}="${prefix}:${key}" content="${escapeText(value)}">`,
      )
      .join("\n");
  return `<title>${tab ? "Match replay · GLHF" : escapeText(title)}</title>
    ${preview.arena ? '<meta name="glhf" content="multiplayer">' : ""}
    <meta name="description" content="${escapeText(description)}">
    ${tags("property", "og", { ...shared, type: "website", site_name: "Good Luck, Have Fun", url: url.href, "image:type": "image/png", "image:width": "1200", "image:height": "630" })}
    ${tags("name", "twitter", { card: "summary_large_image", ...shared })}`;
}

export async function sharedPage(req, env, kind, post) {
  const input = new URL(req.url);
  const selected =
    kind === "replay" &&
    (input.searchParams.has("clip") || input.searchParams.has("at"));
  const [shell, preview, record] = await Promise.all([
    env.ASSETS.fetch(new Request(new URL("/", req.url))),
    post.preview(),
    selected ? post.read() : null,
  ]);
  const html = (await shell.text()).replace(/<title>.*?<\/title>/, () =>
    preview
      ? metadata(kind, preview, selectedLink(input, JSON.parse(record)))
      : "<title>Link unavailable · GLHF</title>",
  );
  return new Response(req.method === "HEAD" ? null : html, {
    status: preview ? 200 : 404,
    headers: { ...shareHeaders, "Content-Type": "text/html; charset=utf-8" },
  });
}
