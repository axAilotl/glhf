// How open a mouth should be at each moment of a spoken line, from 0 to 1.
// Read from the decoded voice itself, so it matches at any speed or volume.
const perSecond = 50;

export function loudness(buffer) {
  const samples = buffer.getChannelData(0);
  const size = Math.round(buffer.sampleRate / perSecond);
  const levels = [];
  for (let i = 0; i < samples.length; i += size) {
    let sum = 0;
    const end = Math.min(i + size, samples.length);
    for (let k = i; k < end; k++) sum += samples[k] ** 2;
    levels.push(Math.sqrt(sum / (end - i)));
  }
  // Recordings differ in level. Measure against this one's loud syllables.
  const loud = levels.toSorted((a, b) => a - b)[
    Math.floor(levels.length * 0.92)
  ];
  const open = levels.map((v) =>
    loud ? Math.min(1, Math.max(0, v / loud - 0.08)) ** 0.8 : 0,
  );
  return (seconds) => {
    const x = seconds * perSecond,
      i = Math.floor(x);
    if (!(x >= 0) || i >= open.length) return 0;
    return open[i] + ((open[i + 1] ?? 0) - open[i]) * (x - i);
  };
}
