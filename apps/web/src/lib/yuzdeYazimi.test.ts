import { afterEach, expect, it } from 'vitest';

import { setLanguage } from '../i18n';
import { fmtPct } from './format';
import { regionLabels } from './queries';
import { cellText } from './salesReports';

afterEach(() => setLanguage('tr', { remember: false }));

it('rapor yüzdesi eksi işaretini öne alır, yüzde işareti dile göre durur', async () => {
  expect([cellText('percent', 12), cellText('percent', -100), cellText('percent', null)]).toEqual(['%12,0', '-%100,0', '–']);
  // Yuvarlama bölmeden önce: 4,85 / 100 ikilik yazımda 4,85'in altına düşer.
  expect([4.85, 2.05, 9.95, -4.85].map((n) => cellText('percent', n))).toEqual(['%4,9', '%2,1', '%10,0', '-%4,9']);
  expect(fmtPct(4.85)).toBe('%4,9');
  await setLanguage('en', { remember: false });
  expect(cellText('percent', -12.5)).toBe('-12.5%');
});

it('sorumlu olunan bölge şubelerin yanında yazar; eski sunucuda yoktur', () => {
  expect(regionLabels(['Ege'])).toEqual(['Ege bölgesi']);
  expect(regionLabels(['Ege Bölgesi'])).toEqual(['Ege Bölgesi']);
  expect(regionLabels(undefined)).toEqual([]);
});
