import { describe, expect, it } from 'vitest';

import { contrastRatio } from '../design/tokens';
import { RULE_COLORS } from '../pages/panel/pos/settingsLayers';
import { payButtonSx, shownPayButtons } from './payButtonLook';

describe('ödeme düğmesinin görünümü', () => {
  const all = { name: 'Herkes', steps: [] }, role = { name: 'Müdür', steps: [], roleIds: ['r'] };
  const names = (ops: Parameters<typeof shownPayButtons>[1]) => shownPayButtons([all, role], ops)?.map(b => b.name);

  it('role ayrılan düğme yalnız kişiye açıksa görünür; yetkiler gelmeden gösterilmez', () => {
    expect(names({ closedPayButtons: [] })).toEqual(['Herkes', 'Müdür']);
    expect(names({ closedPayButtons: ['Müdür'] })).toEqual(['Herkes']);
    expect(names(null)).toEqual(['Herkes']);
    expect(names({})).toEqual(['Herkes']);
    expect(shownPayButtons(undefined, null)).toBeUndefined();
  });

  it('hazır renklerin hepsinde yazı okunur; büyük düğme daha yüksektir', () => {
    for (const color of [...RULE_COLORS, '#777777', '#FFFFFF', '#000000']) {
      const sx = payButtonSx({ color }) as unknown as Record<string, { color: string }>;
      expect(contrastRatio(color, sx['&:not(.Mui-disabled)'].color)).toBeGreaterThanOrEqual(4.5);
    }
    expect(payButtonSx({ wide: true }).minHeight).toBeGreaterThan(payButtonSx({}).minHeight);
    expect(payButtonSx({})).not.toHaveProperty('&:not(.Mui-disabled)');
  });
});
