// Turn a score into a mastered stereo loop.
import * as synth from "./synth.js";
const { RATE, instruments, drums } = synth;

const naturals = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pitchClass = (name) =>
  (naturals[name[0]] + ({ "#": 1, b: 11 }[name[1]] ?? 0)) % 12;
const qualities = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  7: [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  m9: [0, 3, 7, 10, 14],
  maj7: [0, 4, 7, 11],
};
function parseChord(name) {
  const [, root, quality] = name.match(/^([A-G][#b]?)(.*)$/);
  if (!qualities[quality]) throw Error("Unknown chord " + name);
  return { root: pitchClass(root), tones: qualities[quality] };
}
const above = (pc, low) => low + ((((pc - low) % 12) + 12) % 12);

function degree(n, { root, tones }, scale, low) {
  const octave = Math.floor((n - 1) / 7),
    step = ((n - 1) % 7) + 1;
  const odd = tones[(step - 1) >> 1];
  let up = step % 2 ? odd : tones[step / 2 - 1] + 1;
  up ??= tones[2] + 2;
  if (step % 2 === 0 || odd === undefined)
    while (!scale.has((root + up) % 12)) up++;
  return above(root, low) + up + 12 * octave;
}
function voicing({ root, tones }, low) {
  return tones.map((t) => above((root + t) % 12, low)).sort((a, b) => a - b);
}
function parseTune(tune, barSteps) {
  const notes = [];
  let at = 0;
  for (const bar of tune.split("|")) {
    for (const token of bar.trim().split(/\s+/)) {
      const [, name, octave, length] = token.match(
        /^([A-G][#b]?|_)(\d?):(\d+)$/,
      );
      if (name !== "_")
        notes.push({
          at,
          length: +length,
          midi: pitchClass(name) + 12 * (+octave + 1),
        });
      at += +length;
    }
    if (at % barSteps) throw Error("Uneven bar: " + bar);
  }
  return { notes, bars: at / barSteps };
}
// Where notes start and how long they last in a string of steps.
function* marks(steps) {
  for (const m of steps.matchAll(/([^.-])(-*)/g))
    yield { at: m.index, mark: m[1], length: 1 + m[2].length };
}

// Keep the loop a whole number of samples at both 44.1 and 48 kHz, so the
// browser's resampled copy repeats exactly too. The tempo moves by <0.01%.
export function loopSeconds({ bpm, bars, beats = 4 }) {
  return Math.round(((bars * beats * 60) / bpm) * 300) / 300;
}
// Every pitched note of a song, in sixteenths from the top.
export function notes(song) {
  const { bars, beats = 4, section = 4 } = song,
    barSteps = beats * 4,
    chords = song.chords.split(" ").map(parseChord),
    scale = new Set(song.scale.split(" ").map(pitchClass)),
    list = [];
  for (const part of song.parts) {
    const on = (bar) => part.when?.[Math.floor(bar / section)] !== "0";
    const push = (bar, at, length, midi) => {
      const chord = chords[bar % chords.length];
      list.push({ part, at: bar * barSteps + at, length, midi, chord, scale });
    };
    if (part.tune) {
      const tune = parseTune(part.tune, barSteps);
      for (let bar = 0; bar < bars; bar++)
        if (on(bar))
          for (const n of tune.notes)
            if (Math.floor(n.at / barSteps) === bar % tune.bars)
              push(bar, n.at % barSteps, n.length, n.midi);
      continue;
    }
    const patterns = part.steps.split("|");
    for (let bar = 0; bar < bars; bar++) {
      if (!on(bar)) continue;
      const chord = chords[bar % chords.length],
        voices = voicing(chord, part.low);
      for (const { at, mark, length } of marks(
        patterns[bar % patterns.length],
      )) {
        const i = "abcdABCD".indexOf(mark);
        const pitches =
          mark === "x"
            ? voices
            : i < 0
              ? [degree(+mark, chord, scale, part.low)]
              : [
                  voices[(i % 4) % voices.length] +
                    12 * (Math.floor(i / 4) + (i % 4 >= voices.length)),
                ];
        for (const midi of pitches) push(bar, at, length, midi);
      }
    }
  }
  return list;
}

export function arrange(id, song) {
  const { bars, beats = 4, section = 4, swing: [unit, late] = [1, 0] } = song,
    barSteps = beats * 4,
    seconds = loopSeconds(song),
    total = Math.round(seconds * RATE),
    stepTime = total / (bars * barSteps),
    rand = synth.random([...id].reduce((n, c) => n * 31 + c.charCodeAt(0), 7)),
    dry = synth.ring(total),
    room = synth.ring(total),
    echo = synth.ring(total);
  // The second half of each pair of steps arrives late.
  function place(step) {
    const span = 2 * unit,
      pair = Math.floor(step / span),
      f = (step - pair * span) / span;
    const middle = 0.5 + late / 2;
    const bent =
      f < 0.5 ? f * 2 * middle : middle + (f - 0.5) * 2 * (1 - middle);
    return (pair + bent) * span * stepTime;
  }
  const loose = (spread) => (song.loose ? (rand() - 0.5) * spread * RATE : 0);
  for (const { part, at, length, midi } of notes(song)) {
    const start = place(at),
      held = ((place(at + length) - start) / RATE) * 0.96;
    const sound = instruments[part.play](midi, held, rand);
    const level = part.level * (0.9 + 0.2 * rand());
    const when = start + loose(0.01);
    synth.add(dry, sound, when, level, part.pan);
    if (part.room) synth.add(room, sound, when, level * part.room, part.pan);
    if (part.echo) synth.add(echo, sound, when, level * part.echo, part.pan);
  }
  for (const [name, [steps, level, pan = 0, when]] of Object.entries(
    song.drums,
  )) {
    const patterns = steps.split("|");
    for (let bar = 0; bar < bars; bar++) {
      if (when?.[Math.floor(bar / section)] === "0") continue;
      for (const { at, mark } of marks(patterns[bar % patterns.length])) {
        const power = { X: 1, x: 0.85, o: 0.4 }[mark] * (0.93 + 0.14 * rand());
        const sound = drums[name](rand);
        const start = place(bar * barSteps + at) + loose(0.006);
        synth.add(dry, sound, start, level * power, pan);
        if (!/kick|stomp|doum/i.test(name))
          synth.add(room, sound, start, level * power * 0.12, pan);
      }
    }
  }
  if (song.echo)
    synth.mix(dry, synth.echo(echo, (song.echo * stepTime) / RATE));
  synth.mix(dry, synth.reverb(room, song.room));
  return synth.brighten(dry);
}
