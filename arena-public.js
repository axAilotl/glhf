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
