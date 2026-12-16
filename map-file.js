import { publication } from "./publication.js";

// Downloads use the same validated, board-only snapshot as a shared map.
export function mapFile(title, board) {
  return publication("map", { title, data: board });
}

export function downloadMap(title, board) {
  const record = mapFile(title, board);
  const slug = record.title
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  const link = document.createElement("a");
  link.download = "GLHF-map-" + (slug || "custom") + ".json";
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(record)], { type: "application/json" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

export async function readMapFile(file) {
  if (file.size > 3000000) throw Error("Choose a map file under 3 MB.");
  let record;
  try {
    record = JSON.parse(await file.text());
  } catch {
    throw Error("Could not read this file. Choose a GLHF map in JSON format.");
  }
  if (record?.kind !== "map") throw Error("Choose a GLHF map file.");
  return mapFile(record.title, record.data);
}
