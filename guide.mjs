// Writes the tables in the agent guide from gear-facts.js. Run
// `npm run guide` after a change to the catalogue or the facts.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { guideTables } from "./gear-facts.js";

export const guideFile = new URL("./public/agents.md", import.meta.url);
export const fillGuide = (text) =>
  text.replace(
    /(<!-- facts:(\w+) -->\n)[\s\S]*?(<!-- \/facts -->)/g,
    (_, start, name, end) => {
      if (!guideTables[name]) throw Error("No facts named " + name + ".");
      return start + guideTables[name]() + "\n" + end;
    },
  );

if (process.argv[1] === fileURLToPath(import.meta.url))
  writeFileSync(guideFile, fillGuide(readFileSync(guideFile, "utf8")));
