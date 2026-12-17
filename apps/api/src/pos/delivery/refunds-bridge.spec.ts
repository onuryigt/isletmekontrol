import 'reflect-metadata';
import { MarketplaceBridge } from './bridge';
import type { Connection } from './drivers';

const config: Connection = {
  platform: 'GETIR', remoteBranch: 'A1', driver: 'bridge', enabled: true, secret: 'sealed',
  mappings: [], autoAccept: false, minutes: 10, alertMinutes: 10, commissionBp: 0,
};
const externalId = 'A/1?#&x=8+ ç';
const row = { reference: 'R1', amount: 1, state: 'SUCCEEDED' };
const reply = (extra: object = {}) => Response.json({
  ok: true, platform: 'GETIR', remoteBranch: 'A1', complete: true, externalId,
  count: 1, refunds: [row], ...extra,
});
const client = (send: typeof fetch) => new MarketplaceBridge(config, 'private-token', send);

describe('Pazaryeri köprüsü · iade bilgisi', () => {
  beforeEach(() => { jest.replaceProperty(process, 'env', {
    ...process.env, DELIVERY_BRIDGE_ORIGIN: 'https://partner.example',
  }); });
  afterEach(() => jest.restoreAllMocks());

  it('tek GET isteğinde yalnız seçilen siparişi sorgular, durumları birbirinden ayırır', async () => {
    const refunds = [row, { ...row, reference: 'R2', state: 'PENDING' }, { ...row, reference: 'R3', state: 'FAILED' }];
    const send = jest.fn(async () => reply({ count: 3, refunds }));
    expect(await client(send).refunds(externalId)).toEqual(refunds);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('https://partner.example/v1/GETIR/A1/refunds?' + new URLSearchParams({ externalId }),
      expect.objectContaining({ method: 'GET', redirect: 'error', cache: 'no-store', body: undefined,
        headers: expect.objectContaining({ Authorization: 'Bearer private-token' }), signal: expect.any(AbortSignal) }));
  });

  it.each([0, 100])('%i satırlı eksiksiz listeyi kabul eder', async count => {
    const refunds = Array.from({ length: count }, (_, i) => ({ ...row, reference: String(i) }));
    await expect(client(async () => reply({ count, refunds })).refunds(externalId)).resolves.toEqual(refunds);
  });

  it.each([
    { ok: false }, { platform: 'MIGROS' }, { remoteBranch: 'B' }, { externalId: 'other' },
    { complete: false }, { complete: undefined }, { complete: 'true' }, { count: 2 }, { count: 0 },
    { count: '1' }, { count: undefined }, { refunds: null }, { customer: 'private-name' },
    { count: 2, refunds: [row, { ...row, state: 'FAILED' }] },
    { count: 101, refunds: Array.from({ length: 101 }, (_, i) => ({ ...row, reference: String(i) })) },
  ])('eksik, yinelenmiş veya kapsam dışı yanıtı reddeder %#', async extra => {
    await expect(client(async () => reply(extra)).refunds(externalId)).rejects.toMatchObject({ status: 502 });
  });

  it.each([
    { reference: '' }, { reference: 'R2 ' }, { reference: 'x'.repeat(101) }, { reference: 'R\n2' },
    { reference: 'R\u202e2' }, { reference: 2 }, { amount: 0 }, { amount: -1 }, { amount: 1.2 },
    { amount: '100' }, { amount: Number.MAX_SAFE_INTEGER + 1 }, { state: 'OK' }, { state: null },
    { customerId: 'private-id' },
  ])('tek bozuk kayıtta dahi kısmi sonuç vermez %#', async extra => {
    const refunds = [row, { ...row, reference: 'R2', ...extra }];
    await expect(client(async () => reply({ count: 2, refunds })).refunds(externalId)).rejects.toMatchObject({ status: 502 });
  });

  it('yanlış kimlik veya kapalı kanal için istek göndermez', async () => {
    const send = jest.fn();
    await expect(client(send).refunds(' id')).rejects.toMatchObject({ status: 400 });
    const closed = new MarketplaceBridge({ ...config, enabled: false }, 'token', send);
    await expect(closed.refunds(externalId)).rejects.toMatchObject({ status: 409 });
    expect(send).not.toHaveBeenCalled();
  });
});
