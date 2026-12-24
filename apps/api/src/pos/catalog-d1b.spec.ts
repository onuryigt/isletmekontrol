import { I18N_LANGS, i18nOf, normalizeI18n } from './catalog-extras';
import { applyTenantFilter, TenantContextError } from '../db/tenant-filter';
import { copyName, salesPeriod } from './catalog-d1b.service';
import { saleItems, ticketToSale } from './mirror';

describe('D1b katalog yardımcıları', () => {
  it('toplu fiyat sorgusu ve yazımı hesabın dışına çıkamaz', () => {
    const ctx = { accountId: 'ilk' };
    expect(applyTenantFilter('PosPriceBatch', 'findFirst', {}, ctx)).toEqual({ where: ctx });
    expect(applyTenantFilter('PosPriceBatch', 'updateMany', { where: { id: 'toplu' } }, ctx)?.where).toEqual({ id: 'toplu', ...ctx });
    expect(() => applyTenantFilter('PosPriceBatch', 'create', { data: { accountId: 'ikinci' } }, ctx)).toThrow(TenantContextError);
    expect(() => applyTenantFilter('PosPriceBatch', 'findMany', {}, undefined)).toThrow(TenantContextError);
  });

  it('son gün işletmenin takvimine göre seçilir ve iki sınır da dahildir', () => {
    const now = new Date('2024-02-29T21:30:00Z');
    expect(salesPeriod(now, 30, 'Europe/Istanbul')).toEqual({ from: '2024-02-01', today: '2024-03-01' });
    expect(salesPeriod(now, 1, 'UTC')).toEqual({ from: '2024-02-29', today: '2024-02-29' });
  });

  it('ciro dışı menünün bileşeni ve seçeneği de ciro dışıdır', () => {
    const base = { name: 'Örnek', categoryName: null, code: null, productKey: 'n:ornek', quantity: 1, taxRateBp: 0, unitPrice: 200, addedByMembershipId: null, addedByName: 'Kasa', removedAt: null };
    const rows = saleItems([
      { ...base, id: 'm', kind: 'SET', nonRevenue: true },
      { ...base, id: 'u', parentLineId: 'm', kind: 'COMPONENT', nonRevenue: false },
      { ...base, id: 's', parentLineId: 'u', kind: 'OPTION', asSaleLine: true },
    ]);
    expect(rows.map((i) => i.nonRevenue)).toEqual([true, true]);
  });

  it('Hollandaca (nl) içerik dili kabul edilir ve okunur', () => {
    expect(I18N_LANGS).toContain('nl');
    expect(normalizeI18n({ nl: ' Koffie ', en: 'Coffee' })).toEqual({ nl: 'Koffie', en: 'Coffee' });
    expect(i18nOf({ nl: 'Thee', xx: 'y' })).toEqual({ nl: 'Thee' });
    expect(() => normalizeI18n({ xx: 'Kaffee' })).toThrow('Desteklenmeyen dil');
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
      { id: 't', number: 1, branchId: 'b', status: 'PAID', orderType: 'TAKEAWAY', openedAt: new Date('2026-11-01T22:00:00Z'), closedAt: new Date('2026-11-01T22:03:00Z'), openedByMembershipId: null, openedByName: 'K', closedByName: null, customerRef: null },
      lines,
      [],
      null,
    );
    expect(sale.total).toBe(1000 + 200 + 2000);
    expect(sale.items.filter((i) => i.nonRevenue).reduce((a, i) => a + i.total, 0)).toBe(1200);
  });
});
