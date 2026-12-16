// Grand ground plans alternate between two kinds of room. Avenues stay clear
// for ranged gear and long sprints. Stacks are packed harder than any room on
// a smaller board, so the way across is fast and watched or slow and covered.
const stacks = [
  ["##.+#", "#....", "#.##.", "....#"],
  ["#.##.", "#...#", "..+.#", "##..."],
  ["##..#", "...##", "#+...", "##.#."],
  [".##+.", "....#", "##..#", "#..+."],
  ["##...", "#.+##", "....#", ".##.."],
  ["#.#.#", "+.#..", "#...#", ".##.+"],
];
export const roomSize = [6, 5];

// One avenue runs the full width, the other from edge to edge on each side.
export function avenues({ pick, b, versus }) {
  const columns = b.width / roomSize[0];
  const half = versus ? columns / 2 : columns;
  const row = pick([1, 2, 3]);
  const first = pick([...Array(versus ? half : half - 2).keys()]);
  const column = versus ? [first] : [first, first + 2];
  return (i, j) => j === row || column.includes(i);
}

export function fitDistricts(plan) {
  const { b, pick, rng, put, pair, doors, versus, density, x } = plan;
  const open = avenues(plan);
  const end = versus ? x : b.width;
  for (let j = 0; (j + 1) * roomSize[1] <= b.height; j++)
    for (let i = 0; i * roomSize[0] < end; i++) {
      const pattern = pick(stacks),
        flip = rng() < 0.5,
        reverse = rng() < 0.5,
        fill = rng() < 0.55 + 0.45 * density;
      if (!fill || open(i, j)) continue;
      for (const [v, row] of pattern.entries())
        for (const [u, mark] of [...row].entries()) {
          const layer = { "#": "walls", "+": "crates" }[mark];
          if (!layer) continue;
          const p = [
            i * roomSize[0] + 1 + (flip ? 4 - u : u),
            j * roomSize[1] + 1 + (reverse ? 3 - v : v),
          ];
          const group = versus ? pair(p) : [p];
          if (!group.some((q) => doors.has(String(q)))) put(layer, group);
        }
    }
}
