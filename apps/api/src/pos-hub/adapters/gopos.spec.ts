import { goposAdapter as adapter } from './gopos';
import { getAdapter } from './index';

const config = { storeGoId: 'branch-A', startDate: '2025-10-01', endDate: '2025-10-02' };
const secret = { apiKey: 'synthetic-test-key' };
const sale = {
  id: 120, status: 'PAID', total: '235.30', closedAt: '2025-10-01T00:10:00+03:00',
  items: [{ name: 'Pide', quantity: 1, unitPrice: 235.3, total: 235.3, taxId: 1 }],
  payments: [{ paymentTypeId: 2, amount: 200 }, { paymentTypeId: 3, amount: 35.3 }],
};
const names = ['pos.get-orders-by-date', 'paymenttype.getall', 'tax.get-all'];
function response(orders: unknown[] = [sale]) {
  return { success: true, storeGoId: config.storeGoId, results: {
    [names[0]]: orders,
    [names[1]]: [{ id: 2, name: 'Nakit' }, { id: 3, name: 'Kredi Kartı' }],
    [names[2]]: [{ id: 1, name: 'KDV10', ratePercent: 10 }],
  } };
}
function context(body: unknown = response(), status = 200) {
  return {
    branchId: 'our-branch', sourceId: 'go', config, secret, state: null,
    now: new Date('2025-10-03T13:00:00.000Z'), timeZone: 'Europe/Istanbul',
    fetch: jest.fn(async (_url: unknown, _options?: RequestInit) => Response.json(body, { status })),
    known: async () => new Map<string, Date>(),
  };
}

describe('GoPOS history', () => {
  test('registers and parses only closed-range settings with a separate, masked secret', () => {
    expect(getAdapter('GOPOS')).toBe(adapter);
    expect(adapter.publicConfig(adapter.parseConfig({ ...config, ...secret }))).toEqual(config);
    expect(adapter.secretHint(adapter.parseSecret(secret))).toBe('••••-key');
    for (const invalid of [{ endDate: null }, { storeGoId: '' }, { startDate: '2025-02-30' }, { endDate: '2024-12-01' }])
      expect(() => adapter.parseConfig({ ...config, ...invalid })).toThrow();
    expect(() => adapter.parseSecret({ apiKey: 'short' })).toThrow();
  });

  test('uses a fixed host, shop time zone and a resumable cursor without midnight double counting', async () => {
    const ctx = context(response([sale, { ...sale, id: 121, closedAt: '2025-10-01T21:00:00Z' }]));
    const result = await adapter.pull(ctx);
    expect(ctx.fetch).toHaveBeenCalledWith('https://data.gopos.com.tr/v2/integration/data/fetch', expect.objectContaining({
      method: 'POST', redirect: 'error', headers: { 'X-Api-Key': secret.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ name: names[0], parameters: {
        startDate: '2025-09-30T21:00:00.000Z', endDate: '2025-10-01T21:00:00.000Z',
      } }, names[1], names[2]]),
    }));
    expect(result.sales).toHaveLength(1);
    expect(result.sales[0]).toMatchObject({
      branchId: ctx.branchId, externalId: 'gopos:branch-A:120', total: 23530, items: [{ taxRateBp: 1000 }],
      payments: [{ method: 'CASH', amount: 20000 }, { method: 'CARD', amount: 3530 }],
    });
    expect(result.done).toBe(false);
    const nextCtx = context(response([]));
    const last = await adapter.pull({ ...nextCtx, state: result.state });
    expect(last.state).toMatchObject({ complete: true, nextDay: '2025-10-03' });
    expect((await adapter.pull({ ...nextCtx, state: last.state })).requests).toBe(0);
    expect(nextCtx.fetch).toHaveBeenCalledTimes(1);
  });

  test('tests grants before previewing net sales, excluding cancellations and subtracting refunds', async () => {
    const ctx = context(response([sale, { ...sale, id: 121, status: 'REFUNDED' }, { ...sale, id: 122, status: 'CANCELLED' }]));
    ctx.fetch.mockResolvedValueOnce(Response.json({ success: true, catalog: names.map(name => ({ name })) }));
    const preview = await adapter.test(ctx);
    expect(ctx.fetch.mock.calls[0][1]?.body).toBe('[]');
    expect(preview.message).toContain('3 adisyon, net 0.00 TL');
    expect(preview.requests).toBe(2);
    await expect(adapter.test(context({ success: true, catalog: [] }))).rejects.toMatchObject({ code: 'PACKAGE' });
  });

  test('halts on wrong branch, an open day, partial failures, invalid money or unsupported shapes', async () => {
    for (const invalid of [
      { ...response(), storeGoId: 'branch-B' }, { ...response(), errors: { orders: {} } }, response([sale, sale]),
      response([{ ...sale, total: '' }]), response([{ ...sale, status: 'UNKNOWN' }]),
      response([{ ...sale, payments: [] }]), response([{ ...sale, total: 123.456 }]), response([{}]),
    ]) await expect(adapter.pull(context(invalid))).rejects.toThrow();
    const ctx = context();
    await expect(adapter.pull({ ...ctx, now: new Date('2025-10-02') })).rejects.toMatchObject({ code: 'CONFIG' });
    expect(ctx.fetch).not.toHaveBeenCalled();
  });

  test.each([[401, 'AUTH'], [402, 'PACKAGE'], [429, 'RATE_LIMIT'], [500, 'NETWORK']] as const)(
    'maps HTTP %i without leaking response text', async (status, code) => {
      await expect(adapter.pull(context({ message: secret.apiKey }, status))).rejects.toMatchObject({
        code, message: expect.not.stringContaining(secret.apiKey),
      });
    });
});
