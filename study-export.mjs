import { reviewCases } from "./study-review.js";
// Offline only. Accept published GLHF replay records, never a player's work directory.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { assembleStudy } from "./study-service.js";
import { summarize } from "./study-summary.js";
const games = new Map();
const paths = process.argv.slice(2);
const folder = paths[0] === "--review" ? paths.splice(0, 2)[1] : null;
const cases = [];
for (const path of paths) {
  const raw = fs.readFileSync(path);
  const record = JSON.parse(raw);
  if (
    record.auto !== true ||
    record.kind !== "replay" ||
    record.data?.version !== 4
  )
    throw Error("Expected an automatic public multiplayer replay");
  const { report } = assembleStudy(record.data);
  const sha256 = createHash("sha256").update(raw).digest("hex");
  if (games.has(report.id) && games.get(report.id).sha256 !== sha256)
    throw Error("Conflicting replay records");
  if (folder && !games.has(report.id))
    cases.push(...reviewCases(record.data, report));
  games.set(report.id, { ...report, sha256 });
}
if (!games.size) throw Error("Pass public replay JSON files as arguments.");
const reports = [...games.values()].sort((a, b) =>
  a.created.localeCompare(b.created),
);
if (folder) {
  fs.mkdirSync(folder, { recursive: true });
  cases.sort((a, b) => a.item.key.localeCompare(b.item.key));
  for (const field of ["item", "lookup"])
    fs.writeFileSync(
      folder + "/" + field + ".json",
      JSON.stringify(
        cases.map((c) => c[field]),
        null,
        2,
      ),
      { flag: "wx", mode: 0o600 },
    );
}
console.log(JSON.stringify({ summary: summarize(reports), reports }, null, 2));
