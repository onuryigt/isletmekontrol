import { afterEach, expect, it } from 'vitest';

import { setLanguage } from '../i18n';
import { regionLabels } from './queries';
import { cellText } from './salesReports';

afterEach(() => setLanguage('tr', { remember: false }));

it('rapor yüzdesi eksi işaretini öne alır, yüzde işareti dile göre durur', async () => {
  expect([cellText('percent', 12), cellText('percent', -100), cellText('percent', null)]).toEqual(['%12,0', '-%100,0', '–']);
  await setLanguage('en', { remember: false });
  expect(cellText('percent', -12.5)).toBe('-12.5%');
});

it('sorumlu olunan bölge şubelerin yanında yazar; eski sunucuda yoktur', () => {
  expect(regionLabels(['Ege'])).toEqual(['Ege bölgesi']);
  expect(regionLabels(undefined)).toEqual([]);
});
