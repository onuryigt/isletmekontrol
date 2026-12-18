import { QTY_SCALE, toMilli } from './money';

type Counter = { remaining: number | null; remainingMilli: number };

/** Existing whole-unit counters retain their value. The remainder is grams for KG. */
export function counterFields(quantity: number | null): Counter {
  if (quantity === null) return { remaining: null, remainingMilli: 0 };
  const milli = toMilli(quantity);
  return { remaining: Math.floor(milli / QTY_SCALE), remainingMilli: milli % QTY_SCALE };
}

export function counterState(row: Counter) {
  const remaining = row.remaining === null ? null : (row.remaining * QTY_SCALE + row.remainingMilli) / QTY_SCALE;
  return { remaining, soldOut: remaining === null || remaining <= 0 };
}
