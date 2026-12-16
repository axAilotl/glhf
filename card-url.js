// Cards are children of the original link. The shared start action or
// highlight belongs to both URLs, independent of tracking parameters.
export function cardUrl(link) {
  const url = new URL(link);
  url.pathname = url.pathname.replace(/\/$/, "") + "/card.png";
  return url.href;
}
