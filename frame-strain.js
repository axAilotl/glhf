// Tells a machine without a real GPU from one that only hiccuped: several slow
// drawings in a row. Whoever draws then gives up what the picture can do
// without, starting with the stadium. A gap of a second is a hidden tab.
const slowMs = 120;
const asleepMs = 1000;
const inARow = 6;

// Feed it the time since the last drawing. Once slow, it stays slow.
export function createStrain() {
  let strained = 0;
  return (ms) => {
    if (strained < inARow)
      strained = ms > slowMs && ms < asleepMs ? strained + 1 : 0;
    return strained >= inARow;
  };
}
