import { I18N_LANGS, i18nOf, normalizeI18n } from './catalog-extras';
import { copyName } from './catalog-d1b.service';
import { saleItems, ticketToSale } from './mirror';

describe('D1b katalog yardımcıları', () => {
  it('Hollandaca (nl) içerik dili kabul edilir ve okunur', () => {
    expect(I18N_LANGS).toContain('nl');
    expect(normalizeI18n({ nl: ' Koffie ', en: 'Coffee' })).toEqual({ nl: 'Koffie', en: 'Coffee' });
    expect(i18nOf({ nl: 'Thee', xx: 'y' })).toEqual({ nl: 'Thee' });
    expect(() => normalizeI18n({ de: 'Kaffee' })).toThrow('Desteklenmeyen dil');
  });

  it('kopya adı: "(kopya)", sonra "(kopya 2)"; uzun ad sınıra kırpılır', () => {
    expect(copyName('Latte', 1, 120)).toBe('Latte (kopya)');
    expect(copyName('Latte', 2, 120)).toBe('Latte (kopya 2)');
    const long = copyName('x'.repeat(200), 1, 60);
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith(' (kopya)')).toBe(true);
  });

  it('ciro dışı kalem satış satırına ve seçeneklerine işaretle iner', () => {
    const base = { code: null, categoryName: 'Depozito', taxRateBp: 0, addedByMembershipId: null, addedByName: 'K', removedAt: null };
    const lines = [
      { ...base, id: 'a', name: 'Şişe depozitosu', productKey: 'n:sise', unitPrice: 500, quantity: 2, nonRevenue: true },
      { ...base, id: 'b', parentLineId: 'a', kind: 'OPTION', asSaleLine: true, name: 'Büyük', productKey: 'n:buyuk', unitPrice: 100, quantity: 2 },
      { ...base, id: 'c', name: 'Çay', productKey: 'n:cay', categoryName: 'İçecek', taxRateBp: 1000, unitPrice: 2000, quantity: 1 },
    ];
    const items = saleItems(lines);
    expect(items.map((i) => [i.name, !!i.nonRevenue])).toEqual([
      ['Şişe depozitosu', true],
      ['Büyük', true],
      ['Çay', false],
    ]);
    const sale = ticketToSale(
      { id: 't', number: 1, branchId: 'b', status: 'PAID', orderType: 'TAKEAWAY', openedAt: new Date(), closedAt: new Date(), openedByMembershipId: null, openedByName: 'K', closedByName: null, customerRef: null },
      lines,
      [],
      null,
    );
    expect(sale.total).toBe(1000 + 200 + 2000);
    expect(sale.items.filter((i) => i.nonRevenue).reduce((a, i) => a + i.total, 0)).toBe(1200);
  });
});
