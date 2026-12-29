import { expect, it } from 'vitest';
import { documentRate } from './documentRate';

it.each(['', '0', '-2', '1e3', '0,0000001', '1,23.4', '100000.000001', '  ', 'NaN'])('geçersiz kuru reddeder [%s]', input => {
  expect(documentRate(input)).toBeNull();
});

it.each([['40,56', 40.56], [' 40.56 ', 40.56], ['0,000001', 0.000001], ['100000', 100000]] as const)('kuru yuvarlamadan okur [%s]', (input, value) => {
  expect(documentRate(input)).toBe(value);
});
