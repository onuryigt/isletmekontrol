import 'reflect-metadata';
import { MarketplaceBridge } from './bridge';
import type { Connection } from './drivers';

const from = '2026-02-28T21:00:00.000Z';
const until = '2026-03-01T21:00:00.000Z';
const connection: Connection = {
  platform: 'GETIR', remoteBranch: 'A1', driver: 'bridge', enabled: true, secret: 'sealed',
  mappings: [], autoAccept: false, minutes: 10, alertMinutes: 10, commissionBp: 0,
};
const first = { externalId: 'A', total: 0, cancelled: false, createdAt: from };
const second = { externalId: 'B', total: 2147483647, cancelled: true, createdAt: '2026-03-01T20:59:59.999Z' };
const page = (extra: object = {}) => Response.json({
  ok: true, platform: 'GETIR', remoteBranch: 'A1', from, until, snapshot: 'opaque-v1',
  page: 1, pages: 1, count: 1, rows: [first], ...extra,
});
const client = (transport: typeof fetch) => new MarketplaceBridge(connection, 'private-token', transport);

describe('Pazaryeri köprüsü · geçmiş sipariş özeti', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, DELIVERY_BRIDGE_ORIGIN: 'https://partner.example' });
  });
  afterEach(() => jest.restoreAllMocks());

  it('iki sayfayı sırasıyla okur, başlangıcı dahil eder ve yalnız mutabakat alanlarını döndürür', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce(page({ pages: 2, count: 2 }))
      .mockResolvedValueOnce(page({ page: 2, pages: 2, count: 2, rows: [second] }));
    expect(await client(send).history(from, until)).toEqual([
      { externalId: 'A', total: 0, cancelled: false },
      { externalId: 'B', total: 2147483647, cancelled: true },
    ]);
    expect(send).toHaveBeenCalledTimes(2);
    for (const [index, [url, opts]] of send.mock.calls.entries()) {
      const query = new URLSearchParams({ from, until, page: String(index + 1) });
      expect(url).toBe('https://partner.example/v1/GETIR/A1/history?' + query);
      expect(opts).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store',
        signal: expect.any(AbortSignal), headers: { Authorization: 'Bearer private-token' } });
      expect(opts.body).toBeUndefined();
    }
  });

  it('tek sayfalık boş sonucu kabul eder', async () => {
    await expect(client(async () => page({ rows: [], count: 0 })).history(from, until)).resolves.toEqual([]);
  });

  it('beş sayfada 500 benzersiz kayıt sınırına kadar okur', async () => {
    let calls = 0;
    const driver = client(async () => {
      calls++;
      const rows = Array.from({ length: 100 }, (_, i) => ({ ...first, externalId: calls + '-' + i }));
      return page({ rows, page: calls, pages: 5, count: 500 });
    });
    expect(await driver.history(from, until)).toHaveLength(500);
    expect(calls).toBe(5);
  });

  it.each([
    { platform: 'MIGROS' }, { remoteBranch: 'A2' }, { ok: false }, { from: until }, { until: from },
    { page: 0 }, { page: '1' }, { pages: 0 }, { pages: 6 }, { pages: 1.5 }, { count: '1' },
    { count: -1 }, { count: 501 }, { count: 2 }, { count: 0 }, { rows: [] }, { rows: null },
    { pages: 2, count: 0, rows: [] }, { pages: 2, count: 102 }, { rows: Array(101).fill(first), count: 101 },
    { snapshot: '' }, { snapshot: ' ' }, { snapshot: null }, { snapshot: 's\nx' }, { snapshot: 'x'.repeat(129) },
    { customer: 'private-name' },
  ])('uyumsuz ilk sayfa reddedilir %#', async extra => {
    const send = jest.fn(async () => page(extra));
    await expect(client(send).history(from, until)).rejects.toMatchObject({ status: 502 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    { createdAt: until }, { createdAt: '2026-02-28T20:59:59.999Z' }, { createdAt: '2026-02-29T12:00:00Z' },
    { createdAt: '2026-03-01' }, { createdAt: null }, { createdAt: '2026-03-01T12:00:00' },
    { externalId: 'A ' }, { externalId: '1\u202e' }, { externalId: 'x'.repeat(101) }, { externalId: '' },
    { total: 2147483648 }, { total: -1 }, { total: 1.5 }, { total: '1' }, { cancelled: 1 }, { cancelled: null },
    { address: 'private-address' }, { phone: 'private-phone' },
  ])('geçersiz satır ve müşteri alanı içeren yanıtta tüm liste reddedilir %#', async extra => {
    const driver = client(async () => page({ rows: [first, { ...second, ...extra }], count: 2 }));
    await expect(driver.history(from, until)).rejects.toMatchObject({ status: 502 });
  });

  it.each([
    { snapshot: 'changed' }, { pages: 3 }, { page: 1 }, { count: 3 }, { from: '2026-02-28T21:00:00Z' },
    { rows: [first] }, { rows: [] }, { rows: [second, { ...second, externalId: 'C' }] },
  ])('ikinci sayfa tutarsızsa kısmi başarı dönmez %#', async extra => {
    const send = jest.fn()
      .mockResolvedValueOnce(page({ pages: 2, count: 2 }))
      .mockResolvedValueOnce(page({ page: 2, pages: 2, count: 2, rows: [second], ...extra }));
    await expect(client(send).history(from, until)).rejects.toMatchObject({ status: 502 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('ikinci isteğin zaman aşımı bilgisini, kimlikleri ve sağlayıcı verisini gizler', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce(page({ pages: 2, count: 2 }))
      .mockRejectedValueOnce(new Error('private-token private-address'));
    const error = await client(send).history(from, until).catch(err => err);
    expect(error).toMatchObject({ status: 502 });
    expect(JSON.stringify(error)).not.toContain('private-');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('kapalı kanal ve geçersiz pencere için dış istek yapmaz', async () => {
    const send = jest.fn();
    const closed = new MarketplaceBridge({ ...connection, enabled: false }, 'token', send);
    await expect(closed.history(from, until)).rejects.toMatchObject({ status: 409 });
    await expect(client(send).history(until, from)).rejects.toMatchObject({ status: 502 });
    await expect(client(send).history(from, from)).rejects.toMatchObject({ status: 502 });
    expect(send).not.toHaveBeenCalled();
  });
});
