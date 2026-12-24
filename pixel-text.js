// Short words built from little cubes, for the moments an arena shouts about.
const rows = {
  K: ["101", "101", "110", "101", "101"],
  O: ["111", "101", "101", "101", "111"],
  // A tick, for a job that carries no points.
  "*": ["00001", "00011", "10110", "11100", "01000"],
  "+": ["000", "010", "111", "010", "000"],
  0: ["111", "101", "101", "101", "111"],
  1: ["110", "010", "010", "010", "111"],
  2: ["111", "001", "111", "100", "111"],
  3: ["111", "001", "011", "001", "111"],
  4: ["101", "101", "111", "001", "001"],
  5: ["111", "100", "111", "001", "111"],
  6: ["111", "100", "111", "101", "111"],
  7: ["111", "001", "010", "010", "010"],
  8: ["111", "101", "111", "101", "111"],
  9: ["111", "101", "111", "001", "111"],
};
// Where the cubes go, around the middle of the word, one unit apart.
export function pixels(text) {
  const spots = [];
  let left = 0;
  for (const letter of text) {
    const glyph = rows[letter];
    if (!glyph) continue;
    glyph.forEach((row, y) =>
      [...row].forEach((on, x) => {
        if (on === "1") spots.push([left + x, 2 - y]);
      }),
    );
    left += glyph[0].length + 1;
  }
  return spots.map(([x, y]) => [x - (left - 2) / 2, y]);
}
// How wide and how tall a word is, in cubes.
export function wordSize(text) {
  const wide = Math.max(...pixels(text).map(([x]) => x));
  return [2 * wide + 1, 5];
}
