// Single steps cut out of recorded matches, as [before, after], for tests of
// what a step looks like. Players are named after their seats.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const steps = JSON.parse(
  gunzipSync(readFileSync(new URL("moments.json.gz", import.meta.url))),
);
export const moments = Object.fromEntries(
  Object.entries(steps).map(([name, [before, after]]) => [
    name,
    [before, { ...after, board: before.board }],
  ]),
);
