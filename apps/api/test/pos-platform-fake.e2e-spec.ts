import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { defaults } from '../src/pos/delivery/settings';
import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(120000);
describe('POS-7 · platform gelen kutusu', () => {
  let app: INestApplication, a: DeliveryKit;
  beforeAll(async () => { app = await createTestApp(); a = await deliveryKit(app); await a.platform(); });
  afterAll(async () => app?.close());
  const sample = (extra: object = {}) => a.order({ platform: 'GETIR', courier: 'PLATFORM', orderType: 'DELIVERY', externalId: randomUUID(), ...extra });
  it('aynı dış sipariş eşzamanlı iki kez çekilince tek sipariş, kurye tipi doğru', async () => {
    await a.save('/settings', { ...defaults.branch, requireMinutes: true });
    const dto = sample({ externalId: 'tek' });
    const [one, two] = await Promise.all([a.post('/pull', dto), a.post('/pull', { ...dto, clientOpId: randomUUID() })]);
    expect(one.body.id).toBe(two.body.id);
    expect(one.body.duplicate).not.toBe(two.body.duplicate);
    const changed = await a.post('/pull', { ...dto, paymentChannel: 'ONLINE' }, 409);
    expect(changed.body).toMatchObject({ code: 'DELIVERY_ORDER_CONFLICT', deliveryId: one.body.id });
    expect(JSON.stringify((await a.get()).body)).not.toContain('orderIntentHash');
    const panel = await a.api.get(a.panel).expect(200);
    expect(JSON.stringify(panel.body)).not.toContain('deneme-anahtarı');
    expect((await a.get()).body.orders[0].courier).toBe('PLATFORM');
    await a.act(one.body.id, 'approve', {}, 400);
    await a.act(one.body.id, 'approve', { minutes: 15 });
    await a.act(one.body.id, 'reject', { reason: 'Ürün tükendi' }, 409);
    await a.act(one.body.id, 'cancel', { reason: 'Bilinmeyen' }, 400);
    await a.act(one.body.id, 'cancel', { reason: 'Ürün tükendi' });
    const other = await a.post('/pull', sample());
    await a.act(other.body.id, 'reject', { reason: 'Ürün tükendi' });
    const report = (await a.api.get(a.panel + '/orders').expect(200)).body;
    expect(report.channels[0]).toMatchObject({ rejected: 1, cancelled: 1, reasons: { 'REJECTED · Ürün tükendi': 1, 'CANCELLED · Ürün tükendi': 1 } });
  });
  it('kapalı bağlantı, otomatik kabul, mobil iptal yasağı ve online teslim', async () => {
    await a.post('/switch', { platform: 'GETIR', enabled: false });
    await a.post('/pull', sample(), 409);
    await a.platform({ platform: 'MOBILE', autoAccept: true });
    const { id } = (await a.post('/pull', sample({ platform: 'MOBILE', paymentChannel: 'ONLINE' }))).body;
    expect(a.drivers.kitchenJobs.has(id)).toBe(true);
    await a.act(id, 'cancel', { reason: 'Ürün tükendi' }, 409);
    await a.act(id, 'prepared'); await a.act(id, 'handover');
    const fiscal = jest.spyOn(a.drivers.fiscal, 'issue').mockResolvedValueOnce(false);
    try {
      expect((await a.act(id, 'deliver', {}, 409)).body.code).toBe('POS_DELIVERY_RECEIPT');
      expect(a.drivers.receipts.has(id)).toBe(false);
      await a.act(id, 'deliver');
    } finally { fiscal.mockRestore(); }
    expect(a.drivers.receipts.get(id)?.[0].taxRateBp).toBe(1000);
    expect((await a.api.get(a.panel + '/orders').expect(200)).body.closing.payments[0]).toEqual({ paymentChannel: 'ONLINE', total: 10000 });
  });
  it('sayaçlar sayfadan bağımsız', async () => {
    await a.platform();
    const before = (await a.get()).body.counts.PENDING;
    for (let n = 0; n < 26; n++)await a.post('/pull', sample());
    const first = (await a.get('?filter=PENDING&page=0')).body;
    const second = (await a.get('?filter=PENDING&page=1')).body;
    expect(first.counts.PENDING).toBe(before + 26);
    expect(first.orders).toHaveLength(25);
    expect(second.counts).toEqual(first.counts);
    expect(second.orders.length).toBeGreaterThan(0);
  });
});
