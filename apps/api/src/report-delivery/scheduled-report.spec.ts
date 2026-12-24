import { reportFilters, reportQuery } from './scheduled-report';

const scope = { businessId: 'b1', branchId: null };
const period = { from: '2026-11-01', to: '2026-11-30' };

describe('abonelikteki rapor süzgeci', () => {
  it('tarih alanları saklanmaz, aboneliğin kapsamı yinelenmez', async () => {
    expect(await reportFilters({ from: '2020-01-01', to: '2020-01-02', days: '2020-01-01', limit: '5', format: 'csv', businessId: 'b1', orderType: 'DELIVERY', products: '' }, scope)).toEqual({ orderType: 'DELIVERY' });
  });

  it('kapsamla çelişen şube, bilinmeyen alan ve metin olmayan değer reddedilir', async () => {
    await expect(reportFilters({ branchId: 'baska' }, scope)).rejects.toThrow('kapsamından');
    await expect(reportFilters({ gizli: '1' }, scope)).rejects.toThrow('gizli');
    await expect(reportFilters({ orderType: ['a'] }, scope)).rejects.toThrow('orderType');
  });

  it('dönem raporun kendi tarih alanlarına yazılır', () => {
    expect(reportQuery('ledger', { orderType: 'DELIVERY' }, scope, period, '2026-12-01')).toMatchObject({ orderType: 'DELIVERY', from: period.from, to: period.to, businessId: 'b1' });
    expect(reportQuery('day-compare', {}, { businessId: 'b1', branchId: 's1' }, period, '2026-12-01')).toMatchObject({ day: '2026-11-30', day2: '2026-11-23', branchId: 's1' });
    expect(reportQuery('days-side', {}, scope, period, '2026-12-01').days).toBe('2026-11-24,2026-11-25,2026-11-26,2026-11-27,2026-11-28,2026-11-29,2026-11-30');
    // Bitmemiş dönemin önizlemesi gelecek günü istemez.
    expect(reportQuery('day-compare', {}, scope, period, '2026-11-20')).toMatchObject({ day: '2026-11-20', day2: '2026-11-13', to: period.to });
  });
});
