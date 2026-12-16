// A small offline synthesiser. A song is rendered into a ring: anything past
// the last bar wraps to the first one, so echoes and tails cross the loop
// point untouched. Effects run around the ring twice to reach a steady state.
export const RATE = 44100;
const TAU = 2 * Math.PI;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Round off the corners of saw and square waves to keep high notes clean.
function blep(t, dt) {
  if (t < dt) return 2 * (t / dt) - (t / dt) ** 2 - 1;
  if (t > 1 - dt) return ((t - 1) / dt) ** 2 + (2 * (t - 1)) / dt + 1;
  return 0;
}
const waves = {
  sine: (t) => Math.sin(TAU * t),
  triangle: (t) => 1 - 4 * Math.abs(t - 0.5),
  saw: (t, dt) => 2 * t - 1 - blep(t, dt),
  square: (t, dt) => (t < 0.5 ? 1 : -1) + blep(t, dt) - blep((t + 0.5) % 1, dt),
};

// Low-pass whose cutoff can move every sample.
function lowpass(resonance = 0.8) {
  let a = 0,
    b = 0;
  return (x, cutoff) => {
    const g = Math.tan((Math.PI * Math.min(cutoff, RATE * 0.45)) / RATE);
    const high =
      (x - (1 / resonance + g) * a - b) / (1 + g / resonance + g * g);
    const band = g * high + a;
    const low = g * band + b;
    a = g * high + band;
    b = g * band + low;
    return low;
  };
}
function highpass(cutoff) {
  const low = lowpass(0.7);
  return (x) => x - low(x, cutoff);
}

// Each instrument returns one mono note. `len` is how long the key is held.
function envelope(t, len, { attack = 0.004, decay = 0, sustain = 1, release }) {
  const on = Math.min(1, t / attack);
  const fall = decay
    ? sustain + (1 - sustain) * Math.exp(-Math.max(0, t - attack) / decay)
    : 1;
  return on * fall * (t > len ? Math.exp((-5 * (t - len)) / release) : 1);
}
function subtractive(options) {
  const {
    wave = "saw",
    detune = 0,
    voices = 1,
    cutoff = 2000,
    sweep = 0,
    sweepTime = 0.2,
    resonance = 0.8,
    vibrato = 0,
    breath = 0,
    release = 0.1,
  } = options;
  return (midi, len, rand) => {
    const n = Math.ceil((len + release) * RATE),
      out = new Float32Array(n),
      filter = lowpass(resonance),
      phases = Array.from({ length: voices }, rand);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const bend =
        vibrato * Math.sin(TAU * 5.2 * t) * clamp((t - 0.18) / 0.3, 0, 1);
      let x = breath * (rand() * 2 - 1);
      for (let v = 0; v < voices; v++) {
        const spread = voices > 1 ? (2 * v) / (voices - 1) - 1 : 0;
        const dt = hz(midi + spread * detune + bend) / RATE;
        x += waves[wave](phases[v], dt) / voices;
        phases[v] = (phases[v] + dt) % 1;
      }
      out[i] =
        filter(x, cutoff + sweep * Math.exp(-t / sweepTime)) *
        envelope(t, len, { ...options, release });
    }
    return out;
  };
}
// Two-operator FM covers electric pianos, bells and mallets.
function fm({
  ratio,
  depth,
  bite = 0.2,
  ring = 0.8,
  partial = 0,
  release = 0.2,
}) {
  return (midi, len) => {
    const f = hz(midi),
      tail = ring * (60 / midi) ** 1.4,
      n = Math.ceil((Math.min(len, tail * 5) + release) * RATE),
      out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const mod = depth * Math.exp(-t / bite) * Math.sin(TAU * f * ratio * t);
      out[i] =
        (Math.sin(TAU * f * t + mod) +
          partial * Math.sin(TAU * f * 4 * t) * Math.exp(-t / 0.05)) *
        envelope(t, len, { attack: 0.003, decay: tail, sustain: 0, release });
    }
    return out;
  };
}
// Karplus-Strong string. The fractional delay keeps it in tune.
function string({ damp = 0.5, ring = 2.2, release = 0.12 }) {
  return (midi, len, rand) => {
    const period = RATE / hz(midi) - damp,
      size = Math.floor(period),
      part = period - size,
      n = Math.ceil((len + release) * RATE),
      out = new Float32Array(n),
      line = new Float32Array(size + 2),
      loss = 10 ** (-3 / (ring * hz(midi)));
    const soft = lowpass(0.7);
    for (let i = 0; i <= size; i++) line[i] = soft(rand() * 2 - 1, 5200);
    const mean = line.reduce((a, b) => a + b, 0) / line.length;
    for (let i = 0; i < line.length; i++) line[i] -= mean;
    let at = 0,
      last = 0;
    for (let i = 0; i < n; i++) {
      const m = line.length;
      const a = line[(at - size + m) % m],
        b = line[(at - size - 1 + m) % m];
      const x = a * (1 - part) + b * part;
      const y = loss * ((1 - damp) * x + damp * last);
      last = x;
      line[at] = i < size ? line[at] : y;
      out[i] =
        line[at] * 1.6 * envelope(i / RATE, len, { attack: 0.001, release });
      at = (at + 1) % m;
    }
    return out;
  };
}
function organ(midi, len) {
  const n = Math.ceil((len + 0.08) * RATE),
    out = new Float32Array(n),
    f = hz(midi);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const wobble = 0.35 * Math.sin(TAU * 6.1 * t);
    let x = 0;
    for (const [h, level] of [
      [1, 0.5],
      [2, 0.32],
      [3, 0.2],
      [4, 0.1],
    ])
      x += level * Math.sin(TAU * f * h * t + wobble);
    out[i] = x * envelope(t, len, { attack: 0.006, release: 0.08 });
  }
  return out;
}

export const instruments = {
  epiano: fm({ ratio: 1, depth: 1.5, bite: 0.35, ring: 1.1 }),
  vibes: fm({ ratio: 4, depth: 0.5, bite: 0.08, ring: 1.3, release: 0.5 }),
  bell: fm({ ratio: 3.5, depth: 1.3, bite: 0.5, ring: 1.8, release: 1.2 }),
  marimba: fm({ ratio: 1, depth: 0.3, bite: 0.05, ring: 0.28, partial: 0.35 }),
  nylon: string({ damp: 0.5, ring: 2 }),
  steel: string({ damp: 0.28, ring: 3 }),
  oud: string({ damp: 0.42, ring: 1.1 }),
  organ,
  pad: subtractive({
    voices: 5,
    detune: 0.13,
    cutoff: 1300,
    attack: 0.5,
    release: 1.1,
  }),
  glass: subtractive({
    wave: "triangle",
    voices: 3,
    detune: 0.08,
    cutoff: 3600,
    attack: 0.7,
    release: 1.6,
  }),
  lead: subtractive({
    voices: 3,
    detune: 0.09,
    cutoff: 1900,
    sweep: 1800,
    vibrato: 0.18,
    attack: 0.012,
    release: 0.16,
  }),
  chip: subtractive({
    wave: "square",
    cutoff: 2400,
    sweep: 2200,
    sweepTime: 0.05,
    decay: 0.16,
    sustain: 0.12,
    release: 0.05,
  }),
  flute: subtractive({
    wave: "triangle",
    cutoff: 3200,
    vibrato: 0.2,
    breath: 0.05,
    attack: 0.045,
    release: 0.12,
  }),
  stab: subtractive({
    voices: 3,
    detune: 0.12,
    cutoff: 900,
    sweep: 2600,
    sweepTime: 0.09,
    decay: 0.18,
    sustain: 0.1,
    release: 0.1,
  }),
  upright: fm({ ratio: 1, depth: 1.1, bite: 0.09, ring: 0.5, release: 0.07 }),
  roundBass: subtractive({
    wave: "triangle",
    cutoff: 620,
    sweep: 500,
    sweepTime: 0.06,
    release: 0.06,
  }),
  sawBass: subtractive({
    voices: 2,
    detune: 0.06,
    cutoff: 320,
    sweep: 1500,
    sweepTime: 0.08,
    resonance: 1.6,
    decay: 0.25,
    sustain: 0.55,
    release: 0.04,
  }),
};

// Drums. A `tone` falls from one pitch to another. `noise` is band-limited.
function hit({ tone, noise, partials = [1], drive = 1 }) {
  return (rand) => {
    const length = Math.max(tone?.[3] ?? 0, noise?.[3] ?? 0) * 6,
      out = new Float32Array(Math.ceil(length * RATE)),
      low = lowpass(0.9),
      high = highpass(noise?.[0] ?? 100);
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / RATE;
      let x = 0;
      if (tone) {
        const [from, to, slide, decay, level = 1] = tone;
        phase += (to + (from - to) * Math.exp(-t / slide)) / RATE;
        for (const p of partials)
          x += (Math.sin(TAU * phase * p) / partials.length) * level;
        x *= Math.exp(-t / decay);
      }
      if (noise) {
        const [floor, ceiling, level, decay, claps = 0] = noise;
        const burst =
          t < claps * 0.011
            ? Math.exp(-(t % 0.011) / 0.004)
            : Math.exp(-(t - claps * 0.011) / decay);
        x += low(high(rand() * 2 - 1, floor), ceiling) * level * burst;
      }
      out[i] = Math.tanh(x * drive) * Math.min(1, t / 0.0007);
    }
    return out;
  };
}
const metal = [1, 1.48, 2.13, 2.87, 3.61];
export const drums = {
  kick: hit({
    tone: [150, 50, 0.028, 0.13],
    noise: [900, 5000, 0.2, 0.006],
    drive: 1.6,
  }),
  softKick: hit({ tone: [105, 52, 0.03, 0.12], drive: 1.1 }),
  stomp: hit({
    tone: [130, 42, 0.045, 0.2],
    noise: [200, 1500, 0.5, 0.05],
    drive: 2.4,
  }),
  snare: hit({
    tone: [240, 185, 0.02, 0.06, 0.6],
    noise: [1100, 8500, 0.85, 0.075],
  }),
  bigSnare: hit({
    tone: [220, 170, 0.03, 0.09, 0.6],
    noise: [700, 7500, 0.9, 0.15],
    drive: 1.6,
  }),
  brush: hit({ noise: [1800, 7000, 0.5, 0.07] }),
  clap: hit({ noise: [900, 4800, 0.95, 0.07, 3] }),
  rim: hit({
    tone: [1750, 1650, 0.01, 0.014, 0.8],
    noise: [1500, 6000, 0.3, 0.008],
  }),
  hat: hit({ noise: [7200, 14000, 0.6, 0.022] }),
  openHat: hit({ noise: [6500, 13000, 0.5, 0.11] }),
  ride: hit({
    tone: [3100, 3100, 1, 0.16, 0.22],
    partials: metal.slice(0, 3),
    noise: [6000, 12000, 0.2, 0.09],
  }),
  shaker: hit({ noise: [4800, 10500, 0.4, 0.035] }),
  conga: hit({
    tone: [330, 265, 0.015, 0.085, 0.9],
    noise: [900, 3500, 0.15, 0.01],
  }),
  doum: hit({
    tone: [140, 88, 0.02, 0.15],
    noise: [300, 1600, 0.2, 0.015],
    drive: 1.3,
  }),
  tek: hit({
    tone: [620, 540, 0.01, 0.035, 0.6],
    noise: [2200, 7500, 0.5, 0.022],
  }),
  block: hit({ tone: [880, 820, 0.01, 0.04, 0.8], partials: [1, 2.4] }),
  clank: hit({
    tone: [610, 590, 0.02, 0.12, 0.8],
    partials: metal,
    noise: [2500, 8000, 0.3, 0.02],
    drive: 1.5,
  }),
  hiss: hit({ noise: [2600, 8500, 0.45, 0.13] }),
  blip: hit({ tone: [2100, 1900, 0.02, 0.022, 0.5] }),
};

export function ring(length) {
  return [new Float32Array(length), new Float32Array(length)];
}
export function add([left, right], note, at, level, pan = 0) {
  const n = left.length,
    angle = ((pan + 1) * Math.PI) / 4,
    l = level * Math.cos(angle) * Math.SQRT2,
    r = level * Math.sin(angle) * Math.SQRT2;
  for (let i = 0, j = ((Math.round(at) % n) + n) % n; i < note.length; i++) {
    left[j] += note[i] * l;
    right[j] += note[i] * r;
    if (++j === n) j = 0;
  }
}
export function mix(into, from, level = 1) {
  for (const c of [0, 1])
    for (let i = 0; i < into[c].length; i++) into[c][i] += from[c][i] * level;
}
// Once around the ring fills the delay lines. The second lap is the result.
function laps(send, step) {
  const n = send[0].length,
    out = ring(n);
  for (let lap = 0; lap < 2; lap++)
    for (let i = 0; i < n; i++)
      [out[0][i], out[1][i]] = step(send[0][i], send[1][i]);
  return out;
}
export function echo(send, seconds, feedback = 0.4) {
  const size = Math.round(seconds * RATE),
    lines = ring(size),
    tone = [lowpass(0.7), lowpass(0.7)];
  let at = 0;
  return laps(send, (l, r) => {
    const a = lines[0][at],
      b = lines[1][at];
    lines[0][at] = tone[0]((l + r) / 2 + b * feedback, 3200);
    lines[1][at] = tone[1](a, 3200);
    at = (at + 1) % size;
    return [a, b];
  });
}
// Eight mixed delay lines make a smooth room.
export function reverb(send, seconds, brightness = 4200) {
  const sizes = [1117, 1361, 1583, 1823, 2083, 2341, 2633, 2953];
  const lines = sizes.map((n) => new Float32Array(n)),
    heads = sizes.map(() => 0),
    gains = sizes.map((n) => 10 ** ((-3 * n) / (seconds * RATE))),
    tone = sizes.map(() => lowpass(0.7)),
    trim = [highpass(180), highpass(180)];
  return laps(send, (l, r) => {
    const taps = lines.map((line, i) => line[heads[i]]);
    const shared = taps.reduce((a, b) => a + b, 0) / 4;
    const input = [trim[0](l), trim[1](r)];
    for (let i = 0; i < 8; i++) {
      const back = tone[i](taps[i] - shared, brightness) * gains[i];
      lines[i][heads[i]] = input[i % 2] * 0.35 + back;
      heads[i] = (heads[i] + 1) % sizes[i];
    }
    return [
      taps[0] + taps[2] + taps[4] + taps[6],
      taps[1] + taps[3] + taps[5] + taps[7],
    ];
  });
}

// Trim the sub-bass and open up the top, so grooves read on small speakers.
export function brighten(channels) {
  const bands = [0, 1].map(() => [highpass(32), lowpass(0.7), lowpass(0.7)]);
  const shape = ([clean, bass, body], x) => {
    const y = clean(x);
    return y - 0.3 * bass(y, 120) + 1.3 * (y - body(y, 2400));
  };
  return laps(channels, (l, r) => [shape(bands[0], l), shape(bands[1], r)]);
}

// BS.1770 integrated loudness for a 44.1 kHz stereo ring.
const weighting = [
  [1.5308412, -2.6509799, 1.169079, -1.6636551, 0.7125954],
  [1, -2, 1, -1.9891697, 0.9891991],
];
export function loudness(channels) {
  const block = Math.round(RATE * 0.1),
    power = new Float64Array(Math.floor(channels[0].length / block));
  for (const samples of channels) {
    const state = weighting.map(() => [0, 0]);
    for (let i = 0; i < power.length * block; i++) {
      let x = samples[i];
      weighting.forEach(([b0, b1, b2, a1, a2], s) => {
        const z = state[s],
          y = b0 * x + z[0];
        z[0] = b1 * x - a1 * y + z[1];
        z[1] = b2 * x - a2 * y;
        x = y;
      });
      power[Math.floor(i / block)] += (x * x) / block;
    }
  }
  const blocks = [];
  for (let i = 0; i + 4 <= power.length; i++)
    blocks.push((power[i] + power[i + 1] + power[i + 2] + power[i + 3]) / 4);
  const lufs = (list) =>
    -0.691 + 10 * Math.log10(list.reduce((a, b) => a + b, 0) / list.length);
  const loud = blocks.filter((p) => lufs([p]) > -70);
  const gate = lufs(loud) - 10;
  return lufs(loud.filter((p) => lufs([p]) > gate));
}

// Look ahead for peaks, then ease the gain down and back around them.
function limit(channels, ceiling, seconds) {
  const n = channels[0].length,
    w = Math.round(seconds * RATE),
    need = new Float32Array(n),
    gain = new Float32Array(n),
    out = ring(n);
  for (let i = 0; i < n; i++)
    need[i] = Math.min(
      1,
      ceiling / Math.max(Math.abs(channels[0][i]), Math.abs(channels[1][i])),
    );
  // Sliding minimum over w samples, kept in a monotonic queue.
  const queue = new Int32Array(n + 2 * w);
  let head = 0,
    tail = 0;
  for (let i = 0; i < n + w; i++) {
    while (tail > head && need[queue[tail - 1] % n] >= need[i % n]) tail--;
    queue[tail++] = i;
    if (queue[head] <= i - w) head++;
    if (i >= w) gain[i % n] = need[queue[head] % n];
  }
  let sum = 0;
  for (let i = 0; i < w; i++) sum += gain[i];
  for (let i = 0; i < n; i++) {
    // gain[j] covers j-w+1..j, so averaging i..i+w-1 always includes i.
    for (const c of [0, 1]) out[c][i] = (channels[c][i] * sum) / w;
    sum += gain[(i + w) % n] - gain[i];
  }
  return out;
}
export function master(channels, target, ceiling) {
  let drive = 10 ** ((target - loudness(channels)) / 20),
    out;
  for (let pass = 0; pass < 6; pass++) {
    const hot = channels.map((c) => c.map((x) => x * drive));
    out = limit(limit(hot, ceiling * 1.35, 0.09), ceiling, 0.005);
    drive *= 10 ** ((target - loudness(out)) / 20);
  }
  return out;
}
