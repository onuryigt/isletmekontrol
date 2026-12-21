import { describe, expect, it } from 'vitest';

import { ownerAccess } from '../../../test/fakeApi';
import { pagesOpenedBy, pagesSummary } from './modulePages';

describe('ek paketin açtığı sayfalar', () => {
  it('menüden türer; başka modüle bağlı satırı karıştırmaz', () => {
    const sales = pagesOpenedBy('SALES', ownerAccess()).map((p) => p.label);
    expect(sales).toEqual(expect.arrayContaining(['Satışlar', 'Fişler']));
    expect(sales).not.toContain('Cari bakiyeleri');
    expect(pagesOpenedBy('POS', ownerAccess()).map((p) => p.label)).toContain('Cari bakiyeleri');
    expect(pagesOpenedBy('YOK', ownerAccess())).toEqual([]);
  });

  it('kart özeti ilk üç sayfa ve kalan sayısı', () => {
    const p = (label: string) => ({ to: '/' + label, label, group: 'G' });
    expect(pagesSummary([p('A'), p('B')])).toBe('A, B');
    expect(pagesSummary([p('A'), p('B'), p('C'), p('D'), p('E')])).toBe('A, B, C +2');
    expect(pagesSummary([])).toBe('');
  });
});
