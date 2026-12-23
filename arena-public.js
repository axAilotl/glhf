import { profile } from "./ladder.js";
import { defaultRelease, splitName } from "./model-names.js";

// Display only same-site public broadcasts and GLHF replay links.
export function matchLink(url, live = false) {
  if (typeof url !== "string") return null;
  try {
    const href = new URL(url, location.origin);
    if (href.origin !== location.origin) return null;
    if (
      live &&
      /^\/multiplayer\/?$/.test(href.pathname) &&
      /^#[a-f0-9]{32}\/[a-f0-9]{32}$/.test(href.hash)
    )
      return "/multiplayer" + href.hash;
    if (!live && /^\/replay\/[a-f0-9]{32}\/?$/.test(href.pathname))
      return href.pathname;
  } catch {}
  return null;
}
export function modelLabel(model) {
  const family = model?.family ?? "";
  const version = model?.version ?? "";
  const [name, label] = splitName(family, version);
  const release = defaultRelease(name, label);
  return release
    ? name + " " + release
    : [family, version].filter(Boolean).join(" ");
}

// Some hosts declare the route in front of the slug ("openrouter:lab/name").
// The route is not part of the model. The ladder's own key stays untouched.
export function declaredModel(model) {
  const routed = /^[a-z][\w-]*:([^/\s:]+\/\S+)$/i.exec(model.family ?? "");
  const slug = (routed?.[1] ?? model.family ?? "")
    // Some repeat the family as a folder ("glm/glm-5.3-flash").
    .replace(/^([a-z][\w-]*)\/(?=\1[-_ ])/i, "");
  const { family, version, key } =
    slug !== model.family && !model.version
      ? profile({ slug, tier: model.tier })
      : profile(model);
  return { key, label: modelLabel({ family, version }) };
}
