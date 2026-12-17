import type { INestApplication } from '@nestjs/common';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

describe('Pazaryeri siparişlerini terminalden otomatik kontrol etme', () => {
  const env = process.env;
  const skipped = { imported: 0, duplicates: 0, skipped: true };
  let app: INestApplication;
  let a: DeliveryKit;
  let other: DeliveryKit['t'];
  let otherId: string;
  let transport: jest.SpiedFunction<typeof fetch>;
  const reads: string[] = [];
  const stopped = new Set<string>();
  const enable = (terminalId: string, marketplaceWatch: boolean) =>
    a.api.patch('/pos/terminals/' + terminalId).send({ settings: { marketplaceWatch } }).expect(200);
  const inbox = async (terminal = a.t) => (await terminal.get(a.root + '/inbox').expect(200)).body.marketplace;
  const watch = (terminal: DeliveryKit['t'], platform: string, status = 201) =>
    terminal.post(a.root + '/watch/' + platform).send({}).expect(status);

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'bridge', DELIVERY_BRIDGE_ORIGIN: 'https://example.invalid' };
    transport = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      const match = /^https:\/\/example\.invalid\/v1\/([A-Z]+)\/A1\/(health|orders)$/.exec(String(url));
      if (!match || init?.method !== 'GET') throw new Error('Yalnızca yerel örnek siparişler okunabilir.');
      const [, platform, endpoint] = match;
      const base = { ok: true, remoteBranch: 'A1', platform };
      if (endpoint === 'health') return Response.json(base);
      reads.push(platform);
      const externalId = 'SAMPLE-' + platform;
      if (stopped.has(platform)) return Response.json({ ...base, orders: [], cancellations: [externalId] });
      return Response.json({ ...base, orders: [{
        externalId, total: 10000, paymentChannel: 'ONLINE', courier: 'PLATFORM',
        orderType: 'DELIVERY', items: [{ code: 'PIDE', quantity: 1 }],
      }] });
    });
    app = await createTestApp();
    a = await deliveryKit(app, 'Örnek izleme şubesi');
    const paired = await a.kit.pairedTerminal(a.owner, a.branchId, 'İkinci kasa');
    otherId = paired.id;
    other = a.kit.terminal(paired.deviceToken, await a.kit.login(paired.deviceToken, a.membershipId, '8642'));
    for (const platform of ['GETIR', 'TRENDYOL', 'MIGROS']) {
      await a.platform({ platform, remoteBranch: 'A1', key: 'mock-watch-secret', mappings: [{ code: 'PIDE', itemId: a.item }] });
    }
  });

  afterAll(async () => {
    try {
      await app?.close();
      expect(transport.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
    } finally {
      transport?.mockRestore();
      process.env = env;
    }
  });

  it('varsayılan kapalıdır, yalnız açılan terminalde kanal özeti görünür, kapatılınca erişim kesilir', async () => {
    const settings = (await a.t.get('/pos/terminal/settings').expect(200)).body.settings;
    expect(settings.marketplaceWatch).toBe(false);
    expect(await inbox()).toBeUndefined();
    await watch(a.t, 'GETIR', 403);
    await enable(a.terminal.id, true);
    const summary = await inbox();
    expect(summary.channels.slice().sort()).toEqual(['GETIR', 'MIGROS', 'TRENDYOL']);
    expect(summary).toMatchObject({ pending: 0, cancelled: 0 });
    expect(JSON.stringify(summary)).not.toContain('mock-watch-secret');
    expect(await inbox(other)).toBeUndefined();
    await watch(other, 'GETIR', 403);
    await enable(a.terminal.id, false);
    await watch(a.t, 'GETIR', 403);
    expect(await inbox()).toBeUndefined();
    expect(reads).toEqual([]);
  });

  it('yerel siparişi saymaz, bekleyen ve uzaktan iptal edilen siparişleri ayırır, kapatılanı sayaçtan kaldırır', async () => {
    const channel = 'TRENDYOL';
    await enable(a.terminal.id, true);
    await a.post('/orders', a.order());
    expect(await inbox()).toMatchObject({ pending: 0, cancelled: 0 });
    expect((await watch(a.t, channel)).body.imported).toBe(1);
    expect(await inbox()).toMatchObject({ pending: 1, cancelled: 0 });
    stopped.add(channel);
    // Operatörün elle yenilemesi ile otomatik kontrolün bekleme süresi ayrıdır.
    expect((await a.post('/sync/' + channel, {})).body.cancellations).toBe(1);
    expect(await inbox()).toMatchObject({ pending: 0, cancelled: 1 });
    const pending = (await a.get()).body.orders.find((r: { channel: string }) => r.channel === channel);
    await a.act(pending.id, 'reject', { reason: 'Müşteri vazgeçti' });
    expect(await inbox()).toMatchObject({ pending: 0, cancelled: 0 });
  });

  it('iki kasanın eşzamanlı ve hemen yinelenen sorgularını şube ile kanal başına tek okumaya indirir', async () => {
    await enable(a.terminal.id, true);
    await enable(otherId, true);
    const replies = await Promise.all([watch(a.t, 'GETIR'), watch(other, 'GETIR'), watch(a.t, 'GETIR')]);
    expect(replies.filter(r => r.body.imported === 1)).toHaveLength(1);
    expect(replies.filter(r => r.body.skipped).map(r => r.body)).toEqual([skipped, skipped]);
    expect((await watch(other, 'GETIR')).body).toEqual(skipped);
    expect(reads.filter(p => p === 'GETIR')).toHaveLength(1);
    expect((await watch(other, 'MIGROS')).body.imported).toBe(1);
    expect(reads.filter(p => p === 'MIGROS')).toHaveLength(1);
    expect(await inbox()).toMatchObject({ pending: 2, cancelled: 0 });
    expect(await inbox(other)).toEqual(await inbox());
  });

  it('başarısız sorgu diğer kasayı bekletmez, yeni iptalden hemen sonra ikinci sorguya izin verir', async () => {
    const channel = 'YEMEKSEPETI';
    await a.platform({ platform: channel, remoteBranch: 'A1', key: 'mock-watch-secret', mappings: [{ code: 'PIDE', itemId: a.item }] });
    await enable(a.terminal.id, true);
    await enable(otherId, true);
    stopped.add(channel);
    transport.mockRejectedValueOnce(new Error('Sentetik kesinti'));
    await watch(a.t, channel, 502);
    expect((await watch(other, channel)).body).toMatchObject({ cancellations: 1, imported: 0 });
    expect((await watch(a.t, channel)).body).toEqual({ imported: 0, duplicates: 0 });
    expect((await watch(other, channel)).body).toEqual(skipped);
    expect(reads.filter(p => p === channel)).toHaveLength(2);
  });
});
