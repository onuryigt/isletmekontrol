import { expect, it } from 'vitest';
import { cashDenominations } from './cashDenominations';

it('TRY listesinde geçerli tutarlar sıralarını korur, geçersizler ve tekrarlar atılır', () => {
  const units = [20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5, 1];
  const raw = [50000, ...units, 20000, 0, 3, -100, 0.1];
  expect(cashDenominations(raw)).toEqual(units);
  expect(cashDenominations(raw, 'TRY')).toEqual(units);
  expect(cashDenominations([50000])).toEqual([]);
  expect(cashDenominations([50000], 'HUF')).toEqual([50000]);
  expect(raw[0]).toBe(50000);
});
