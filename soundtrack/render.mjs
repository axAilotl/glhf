// Render the soundtrack to public/music. Needs lame.
// node soundtrack/render.mjs [theme ...]
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { LEAD, tracks } from "../tracks.js";
import { arrange, loopSeconds } from "./arrange.js";
import { songs } from "./songs.js";
import { RATE, loudness, master } from "./synth.js";

// Unauthorized Overtime measures -8.8 LUFS. Sit just below it with headroom.
const TARGET = -9.5,
  CEILING = 0.72;
const folder = new URL("../public/music/", import.meta.url);
mkdirSync(folder, { recursive: true });
const picked = process.argv.slice(2);
for (const id of picked.length ? picked : Object.keys(songs)) {
  const song = songs[id],
    seconds = loopSeconds(song);
  const loop = master(arrange(id, song), TARGET, CEILING);
  const n = loop[0].length,
    lead = Math.round(LEAD * RATE);
  const pcm = Buffer.alloc((n + 2 * lead) * 4);
  for (let i = 0; i < n + 2 * lead; i++)
    for (const c of [0, 1])
      pcm.writeInt16LE(
        Math.round(loop[c][(i - lead + n) % n] * 32767),
        i * 4 + c * 2,
      );
  const { status, stderr } = spawnSync(
    "lame",
    [
      ..."-r -s 44.1 --bitwidth 16 --signed --little-endian -m j --cbr -b 96 -q 0 --scale 1 --quiet".split(
        " ",
      ),
      ...["--tt", tracks[id].title, "--ta", "GLHF"],
      "-",
      new URL(id + ".mp3", folder).pathname,
    ],
    { input: pcm },
  );
  if (status) throw Error(String(stderr));
  console.log(
    id,
    seconds + " s",
    song.bpm + " bpm",
    song.key,
    loudness(loop).toFixed(1) + " LUFS",
  );
}
