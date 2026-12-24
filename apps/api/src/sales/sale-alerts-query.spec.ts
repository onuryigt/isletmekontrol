import type { Access } from '../access/access';
import { SaleAlertsService } from './sale-alerts.service';

/** 300 bin fişte tutarı her koşulda yeniden hesaplayan özet, kural kapalıyken bile yarım dakika sürüyordu. */
describe('şüpheli işlem özetinin sorgusu', () => {
  const run = async (treatEnabled: boolean) => {
    const queries: string[] = [];
    const tx = {
      saleAlertSettings: { findFirst: async () => (treatEnabled ? { branchId: 'b' } : null) },
      $queryRaw: async (q: { sql: string }) => (queries.push(q.sql), []),
    };
    const reports = {
      scope: async () => ({ branches: [], branchIds: ['b'], period: { fromDay: '2027-03-01', toDay: '2027-03-31', timeZone: 'UTC' } }),
      currency: async () => ({ currency: 'TRY', currencies: ['TRY'] }),
    };
    const db = { run: (_: unknown, fn: (t: typeof tx) => unknown) => fn(tx) };
    await new SaleAlertsService(db as never, reports as never).summary({} as Access, {} as never);
    return queries.join('\n').split('FROM sale_items').length - 1;
  };

  it('hiçbir şubede kural açık değilken fiş kalemlerine bakmaz', async () => expect(await run(false)).toBe(0));
  it('kural açıkken her fişin kalemlerine bir kez bakar', async () => expect(await run(true)).toBe(1));
});
