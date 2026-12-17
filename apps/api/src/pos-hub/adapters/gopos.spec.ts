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
    const nextCtx = context(response([{ ...sale, id: 121, closedAt: '2025-10-01T21:00:00Z' }]));
    const last = await adapter.pull({ ...nextCtx, state: result.state });
    expect(last.sales.map(s => s.externalId)).toEqual(['gopos:branch-A:121']);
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
    expect(preview.message).toContain('1 satış (235.30 TL), 1 iade (235.30 TL), 1 iptal');
    expect(preview.requests).toBe(2);
    await expect(adapter.test(context({ success: true, catalog: [] }))).rejects.toMatchObject({ code: 'PACKAGE' });
  });

  test('uses the same overnight shift as Z reconciliation for preview and each resumed day', async () => {
    const dayShift = 120;
    const late = { ...sale, closedAt: '2025-10-02T01:59:59+03:00' };
    const boundary = { ...sale, id: 121, closedAt: '2025-10-02T02:00:00+03:00' };
    const ctx = { ...context(response([late, boundary])), dayShift };
    ctx.fetch.mockResolvedValueOnce(Response.json({ success: true, catalog: names.map(name => ({ name })) }));
    const preview = await adapter.test(ctx);
    expect(preview.message).toContain('1 adisyon, net 235.30 TL');
    expect(preview.message).toContain('02:00 (Europe/Istanbul)');
    const result = await adapter.pull(ctx);
    expect(result.sales.map(r => r.externalId)).toEqual(['gopos:branch-A:120']);
    expect(ctx.fetch.mock.calls[1][1]?.body).toEqual(ctx.fetch.mock.calls[2][1]?.body);
    const [order] = JSON.parse(String(ctx.fetch.mock.calls[2][1]?.body));
    expect(order.parameters).toEqual({ startDate: '2025-09-30T23:00:00.000Z', endDate: '2025-10-01T23:00:00.000Z' });
    const next = { ...context(response([boundary])), state: result.state, dayShift };
    await expect(adapter.pull({ ...next, dayShift: 0 })).rejects.toMatchObject({ code: 'CONFIG' });
    await expect(adapter.pull({ ...next, timeZone: 'UTC' })).rejects.toMatchObject({ code: 'CONFIG' });
    expect(next.fetch).not.toHaveBeenCalled();
    expect((await adapter.pull(next)).sales.map(r => r.externalId)).toEqual(['gopos:branch-A:121']);
  });

  test('an overnight workday remains open past midnight until the configured closing hour', async () => {
    const ctx = { ...context(response([])), dayShift: 120, now: new Date('2025-10-03T01:59:59+03:00') };
    await expect(adapter.pull(ctx)).rejects.toMatchObject({ code: 'CONFIG' });
    expect(ctx.fetch).not.toHaveBeenCalled();
    await expect(adapter.pull({ ...ctx, now: new Date('2025-10-03T02:00:00+03:00') })).resolves.toMatchObject({ done: false });
  });

  test('never passes non-mobile phone data as a loyalty plaintext identifier', async () => {
    const data = response(['02120000000', 'ABCD1234', 5000000000, '+90 (500) 000 00 00']
      .map((customerPhone, i) => ({ ...sale, id: i + 1, customerPhone })));
    const result = await adapter.pull(context(data));
    expect(result.sales.map(s => s.customer)).toEqual([null, null, '905000000000', '905000000000']);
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

  test('rejects duplicated order, item or payment IDs even when amounts balance', async () => {
    const item = { ...sale.items[0], quantity: 0.5, total: '117.65', orderItemId: 12 };
    const payment = { paymentId: 9, paymentTypeId: 2, amount: 117.65 };
    const boundary = { ...sale, closedAt: '2025-10-01T21:00:00Z' };
    for (const orders of [
      [sale, boundary], [boundary, boundary],
      [{ ...sale, items: [item, { ...item, orderItemId: '12' }] }],
      [{ ...sale, payments: [payment, payment] }],
    ]) await expect(adapter.pull(context(response(orders)))).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    const split = { ...sale, items: [item, { ...item, orderItemId: 13 }], payments: [payment, { ...payment, paymentId: 10 }] };
    expect((await adapter.pull(context(response([split])))).sales[0].items).toHaveLength(2);
  });

  test('will not overwrite any earlier day on a repeated source identifier', async () => {
    const known = jest.fn(async () => new Map([['gopos:branch-A:120', new Date()]]));
    await expect(adapter.pull({ ...context(), known })).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    expect(known).toHaveBeenCalledWith(['gopos:branch-A:120']);
  });

  test('halts if a deferred receipt is missing from the next day or the saved cursor is inconsistent', async () => {
    const boundary = { ...sale, id: 121, closedAt: '2025-10-01T21:00:00Z' };
    const { state } = await adapter.pull(context(response([sale, boundary])));
    expect(state.boundaryHash).toMatch(/^[0-9a-f]{64}$/);
    for (const orders of [[], [{ ...boundary, id: 122 }], [{ ...boundary, closedAt: '2025-10-01T21:00:01Z' }]])
      await expect(adapter.pull({ ...context(response(orders)), state })).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    const ctx = context();
    for (const patch of [{ nextDay: '2025-09-29' }, { nextDay: '2025-10-03' }, { nextDay: '2025-10-17', complete: true },
      { startDate: '2025-09-30' }, { complete: true }, { storeGoId: null }])
      await expect(adapter.pull({ ...ctx, state: { ...state, ...patch } })).rejects.toMatchObject({ code: 'CONFIG' });
    expect(ctx.fetch).not.toHaveBeenCalled();
  });

  test('uses exact half-up rounding in kuruş before line discounts, service charge and receipt discount', async () => {
    const line = { name: 'Pide', unitPrice: '1.00', quantity: '1.005', discountTotal: '0.02', total: '0.99' };
    const order = { ...sale, items: [line], total: '1.01', discountTotal: '0.01', serviceCharge: '0.03',
      payments: [{ paymentTypeId: 2, amount: '1.01' }] };
    const { sales } = await adapter.pull(context(response([order])));
    expect(sales[0]).toMatchObject({ total: 101, items: [{ grossTotal: 101, total: 99, discountTotal: 2 }] });
    for (const patch of [{ quantity: 1 }, { unitPrice: '0.99' }, { discountTotal: 0 }, { totalAmount: 1.01 }]) {
      const invalid = { ...order, items: [{ ...line, ...patch }] };
      await expect(adapter.pull(context(response([invalid])))).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    }
  });

  test('fails the entire day on contradictory shop, business day, line ownership or totals', async () => {
    for (const patch of [
      { storeGoId: 'branch-B' }, { businessDate: '2025-10-02' }, { closedAt: '2025-09-30T23:59:59+03:00' },
      { closedAt: '2025-10-02T00:00:00.001+03:00' }, { closedAt: '2025-10-01T24:00:00+03:00' },
      { items: [{ ...sale.items[0], orderId: 999 }] }, { orderItems: [] }, { totalAmount: 235.31 },
      { payments: sale.payments.map(p => ({ ...p, storeGoId: 'branch-B' })) },
    ]) await expect(adapter.pull(context(response([sale, { ...sale, id: 121, ...patch }])))).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  test('does not advance the day on partial or paginated data', async () => {
    for (const patch of [{ nextCursor: 'next' }, { partial: true }, { hasMore: true }, { truncated: true }]) {
      await expect(adapter.pull(context({ ...response(), ...patch }))).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    }
    await expect(adapter.pull(context(response(), 206))).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  test.each([[401, 'AUTH'], [402, 'PACKAGE'], [429, 'RATE_LIMIT'], [500, 'NETWORK']] as const)(
    'maps HTTP %i without leaking response text', async (status, code) => {
      await expect(adapter.pull(context({ message: secret.apiKey }, status))).rejects.toMatchObject({
        code, message: expect.not.stringContaining(secret.apiKey),
      });
    });
});
