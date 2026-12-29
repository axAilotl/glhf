// Chance in a match or a mission. A roller is a function of a number of sides
// that returns a whole number from 1 to that. The room passes the real one to
// playMatch or playEvent, which hands it to every rule that can move or hurt a
// unit. A preview runs the same rules without one, so it can neither roll nor
// give a result away.
const range = 2 ** 32;

// The real one. Nothing a player can see predicts it, not the seed and not
// earlier rolls.
export function rollDie(sides) {
  const fair = range - (range % sides);
  let n;
  do [n] = crypto.getRandomValues(new Uint32Array(1));
  while (n >= fair);
  return 1 + (n % sides);
}

// What a play uses when the caller has no dice. One that needs a roll must not
// go on as if nothing had happened.
export function noDice() {
  throw Error("This play needs a roll, and no roller was given.");
}

// The one way a rule rolls. Null means a preview, where the result is unknown.
export function cast(roll, sides) {
  if (!roll) return null;
  const n = roll(sides);
  if (!Number.isInteger(n) || n < 1 || n > sides)
    throw Error(`A roller returned ${n} for ${sides} sides.`);
  return n;
}

// A roller for each time the same play is worked out. All of them see the same
// rolls for as long as they ask for the same dice.
export function sameDice(roll) {
  const thrown = [];
  return () => {
    let i = 0;
    return (sides) => {
      const n = i++;
      if (thrown[n]?.sides !== sides) thrown[n] = { sides, value: roll(sides) };
      return thrown[n].value;
    };
  };
}

// The rolls of one mission event. Whoever plays it first rolls, and the list
// goes on the event. Every other copy of the run reads that list, in the same
// order, and has to use all of it.
export function eventDice({ rolls }, roll) {
  const thrown = [];
  return {
    roll(sides) {
      if (rolls && thrown.length === rolls.length)
        throw Error("The rolls of this event ran out.");
      const n = cast(rolls ? () => rolls[thrown.length] : roll, sides);
      thrown.push(n);
      return n;
    },
    thrown() {
      if (rolls && thrown.length !== rolls.length)
        throw Error("This event has rolls that nothing used.");
      return thrown;
    },
  };
}
