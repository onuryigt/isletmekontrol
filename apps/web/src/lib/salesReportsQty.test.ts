import { describe, expect, it } from 'vitest';

import { qtyImpactText, type SalesReport, withQtyImpact } from './salesReports';

const report = (over: Partial<SalesReport> = {}): SalesReport => ({
  slug: 'price-changes',
  title: 'Fiyat değişiklikleri',
  description: '',
  paged: false,
  limit: 100,
  offset: 0,
  branchCount: 1,
  generatedAt: '2026-12-13T09:00:00Z',
  columns: [{ key: 'name', label: 'Ürün', kind: 'text' }],
  rows: [
    { name: 'Latte', qtyBefore7: 12, qtyAfter7: 18, qtyChangePercent: 50, partial: false },
    { name: 'Çay', qtyBefore7: 40, qtyAfter7: 10, qtyChangePercent: -75, partial: true },
    { name: 'Eski', qtyBefore7: null, qtyAfter7: null },
  ],
  ...over,
});

describe('fiyat değişikliği raporu: 7 günlük adet etkisi (POS-4b)', () => {
  it('metin: önce → sonra, yüzde, sürüyor', () => {
    expect(qtyImpactText({ qtyBefore7: 12, qtyAfter7: 18, qtyChangePercent: 50, partial: false })).toBe('12 → 18 adet (+%50)');
    expect(qtyImpactText({ qtyBefore7: 40, qtyAfter7: 10, qtyChangePercent: -75, partial: true })).toBe('40 → 10 adet (−%75) · sürüyor');
    expect(qtyImpactText({ qtyBefore7: null })).toBeNull();
  });

  it('yalnız price-changes raporuna sütun ekler; sunucu sütun verdiyse dokunmaz', () => {
    const r = withQtyImpact(report());
    expect(r.columns.at(-1)).toEqual({ key: 'qtyImpact7', label: '7 günlük adet etkisi', kind: 'text' });
    expect(r.rows.map((x) => x.qtyImpact7)).toEqual(['12 → 18 adet (+%50)', '40 → 10 adet (−%75) · sürüyor', '—']);
    expect(withQtyImpact(report({ slug: 'removed' })).columns).toHaveLength(1);
    const own = report({ columns: [{ key: 'qtyAfter7', label: 'Sonra', kind: 'number' }] });
    expect(withQtyImpact(own)).toBe(own);
  });
});
