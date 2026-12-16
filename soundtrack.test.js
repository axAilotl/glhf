import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { songs } from "./soundtrack/songs.js";
import { loopSeconds, notes } from "./soundtrack/arrange.js";
import { LEAD, tracks, trackFor, trackURL } from "./tracks.js";
import { themeIds } from "./themes.js";
import { bots } from "./catalog.js";
import { courierVoice, hostVoices } from "./voices.js";

const file = (id) => new URL("public" + trackURL(id), import.meta.url);

test("every theme resolves to a track and an unknown one falls back to the warehouse", () => {
  for (const id of themeIds) assert.ok(Object.hasOwn(tracks, trackFor(id)));
  for (const id of Object.keys(tracks)) assert.equal(trackFor(id), id);
  for (const id of [undefined, null, "", "moon", "toString", ["city"]])
    assert.equal(trackFor(id), "warehouse");
  assert.equal(trackURL("warehouse"), "/overtime.mp3");
});

test("each rendered file holds its whole loop and stays near 1 MB", () => {
  assert.deepEqual(Object.keys(songs), Object.keys(tracks).slice(1));
  assert.deepEqual(
    readdirSync(new URL("public/music", import.meta.url)).sort(),
    Object.keys(songs)
      .map((id) => id + ".mp3")
      .sort(),
  );
  const titles = Object.values(tracks).map((t) => t.title);
  assert.equal(new Set(titles).size, titles.length);
  for (const [id, song] of Object.entries(songs)) {
    const { seconds } = tracks[id];
    assert.ok(Math.abs(seconds - loopSeconds(song)) < 1e-5, id);
    assert.ok(seconds >= 60 && seconds <= 90, id);
    const { size } = statSync(file(id));
    assert.ok(size < 1.05e6, id + " " + size);
    // Constant 96 kbps, so the size gives the length.
    assert.ok(size / 12000 > seconds + 2 * LEAD, id);
    assert.ok(readFileSync(file(id)).includes("GLHF"));
  }
});

test("songs differ in tempo and key, and every note fits its scale or chord", () => {
  const list = Object.values(songs);
  for (const name of ["bpm", "key"])
    assert.equal(new Set(list.map((s) => s[name])).size, list.length);
  for (const [id, song] of Object.entries(songs))
    for (const { midi, scale, chord } of notes(song)) {
      const pc = midi % 12;
      assert.ok(
        scale.has(pc) || chord.tones.some((t) => (chord.root + t) % 12 === pc),
        id + " " + midi,
      );
    }
});

test("voices run from small and high to large and low, with room between twins", () => {
  const heard = (v) => v.pitch * v.rate;
  const order = "Dusty Biscuit Faxwell Reboot Otto Tread Stampede".split(" ");
  for (const bot of bots) assert.ok(courierVoice(bot).voice, bot);
  const pitches = order.map((bot) => heard(courierVoice(bot)));
  for (let i = 1; i < order.length; i++)
    assert.ok(pitches[i] < pitches[i - 1] * 0.95, order[i]);
  for (const bot of order) {
    const same = [0, 1, 2, 3, 4, 5].map((n) => heard(courierVoice(bot, n)));
    assert.equal(new Set(same).size, 6);
  }
  // Couriers using the same recordings never meet, whoever their twins are.
  const speaker = (v) => v.voice.replace("16", "");
  for (const a of order)
    for (const b of order)
      if (a < b && speaker(courierVoice(a)) === speaker(courierVoice(b)))
        for (const i of [0, 1, 2, 3, 4, 5])
          for (const j of [0, 1, 2, 3, 4, 5]) {
            const pair = [courierVoice(a, i), courierVoice(b, j)].map(heard);
            assert.ok(Math.max(...pair) > Math.min(...pair) * 1.04, a + b);
          }
  const [small, medium, large] = ["small", "medium", "large"].map((size) =>
    heard(courierVoice("Later", 0, size)),
  );
  assert.ok(small > medium && medium > large);
  assert.deepEqual(courierVoice("Later"), courierVoice("Later", 0, "medium"));
});

test("the hosts are far apart and share no voice with a courier near their pitch", () => {
  const { anchor, color } = hostVoices;
  // Flite's rms speaks at about 98 Hz whatever it is asked.
  const heard = { anchor: 98 * anchor.rate, color: color.pitch * color.rate };
  assert.ok(heard.color > heard.anchor * 2);
  assert.ok(color.stretch / color.rate < anchor.stretch / anchor.rate);
  for (const bot of bots)
    for (let twin = 0; twin < 6; twin++) {
      const v = courierVoice(bot, twin);
      assert.notEqual(v.voice, anchor.voice);
      assert.equal(v.swing, undefined);
      if (v.voice === color.voice)
        assert.ok(v.pitch * v.rate * 2 < heard.color, bot);
    }
});
