import { describe, expect, it } from 'vitest';

import { reportPeriodLimits } from './salesReports';

const cap = (slug: string, query = '') => reportPeriodLimits(slug, new URLSearchParams(query)).cap;

describe('rapor aralığının gün sınırı', () => {
  // Hiçbiri sunucudaki sınırdan büyük olmamalı. Büyük olursa ekran, reddedilecek istek gönderir.
  it.each<[string, string, number]>([
    ['removed', '', 90],
    ['removed', 'groupBy=product&line=waste', 90],
    ['price-changes', '', 365],
    ['discounts', '', 365],
    ['ledger', '', 92],
    ['matrix', '', 92],
    ['matrix', 'bucket=day', 92],
    ['matrix', 'bucket=hour', 366],
    ['matrix', 'bucket=weekday', 366],
    ['matrix', 'bucket=week', 731],
    ['matrix', 'bucket=month', 731],
    ['matrix', 'bucket=year', 731],
    ['covers', '', 366],
    ['covers', 'bucket=month', 731],
    ['sell-counts', 'groupBy=category', 731],
    ['option-sales', '', 730],
    ['product-options', '', 730],
    ['set-components', '', 730],
    ['option-groups', '', 730],
    ['register', '', 366],
    ['staff-matrix', '', 366],
    ['branches', '', 366],
  ])('%s (%s) en fazla %i gün', (slug, query, days) => {
    expect(cap(slug, query)).toBe(days);
  });

  it('7 günlük ürün tablosu yalnız günlük ürün görünümünde geçerlidir', () => {
    expect(reportPeriodLimits('matrix', new URLSearchParams('bucket=day&dim=product&weekly=yes'))).toMatchObject({ cap: 7, weekly: true });
    expect(reportPeriodLimits('matrix', new URLSearchParams('bucket=day&dim=total&weekly=yes'))).toMatchObject({ cap: 92, weekly: false });
    expect(reportPeriodLimits('sell-counts', new URLSearchParams('bucket=day&dim=product&weekly=yes'))).toMatchObject({ cap: 731, weekly: false });
  });
});
