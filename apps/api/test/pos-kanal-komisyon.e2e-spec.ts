/** isletme-48: girilmemiş komisyon oranı yüzde 0 görünmez; oran başlangıç tarihiyle işler. */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/db/prisma.service';
import { orderRate } from '../src/pos/delivery/commission';
import { as, createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('Pazaryeri komisyon oranı', () => {
  const env = process.env;
  let app: INestApplication, k: DeliveryKit, other: DeliveryKit;
  const day = (offset = 0) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  const today = day();
  const sell = async (platform: string, externalId: string, back = 0) => {
    const id = (await k.post('/pull', k.order({ platform, externalId, paymentChannel: 'ONLINE', courier: 'PLATFORM', orderType: 'DELIVERY' }))).body.id as string;
    await k.act(id, 'approve', { minutes: 15 });
    for (const action of ['prepared', 'handover', 'deliver']) await k.act(id, action);
    if (back) await db(tx => tx.posDelivery.update({ where: { id }, data: { createdAt: new Date(Date.now() - back * 86_400_000) } }));
    return id;
  };
  const db = <T>(fn: (tx: Parameters<Parameters<PrismaService['run']>[1]>[0]) => Promise<T>) => app.get(PrismaService).run(k.owner, fn);
  const rate = async (id: string) => orderRate(await db(tx => tx.posDelivery.findFirstOrThrow({ where: { id } })));
  const board = async () => (await k.api.get(k.panel + '/orders').query({ from: day(-10), to: today }).expect(200)).body.channels as Record<string, unknown>[];
  const channel = async (name: string) => (await board()).find(c => c.channel === name);
  const report = async () => (await k.api.get('/sales-reports/channels').query({ from: today, to: today }).expect(200)).body;
  const commission = (data: object, status = 200) => k.api.post(k.panel + '/commission').send(data).expect(status);
  const platformView = async (name: string) => (await k.api.get(k.panel).expect(200)).body.platforms.find((p: { platform: string }) => p.platform === name);

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'fake' };
    app = await createTestApp();
    k = await deliveryKit(app, 'Örnek komisyon işletmesi');
    other = await deliveryKit(app, 'İkinci komisyon işletmesi');
    await k.platform({ platform: 'GETIR', commissionBp: 0 });
    await k.platform({ platform: 'MIGROS', commissionBp: 1000 });
  });
  afterAll(async () => {
    try { await app?.close(); }
    finally { process.env = env; }
  });

  let first: string, past: string;

  it('oran girilmemişse panel eksik siparişi sayar, dışa aktarım tutar yazmaz; oran girilmiş kanal etkilenmez', async () => {
    first = await sell('GETIR', 'G1');
    await sell('MIGROS', 'M1');
    expect(await rate(first)).toBeNull();
    // Tutarlar sayı kalır: `commissionMissing`i tanımayan bugünkü ekran boş neti 0, boş kârı "maliyet eksik" gösterirdi.
    expect(await channel('GETIR')).toMatchObject({ gross: 10000, commission: 0, net: 10000, commissionMissing: 1 });
    expect(await channel('MIGROS')).toMatchObject({ gross: 10000, commission: 1000, net: 9000, commissionMissing: 0 });
    expect(await platformView('GETIR')).toMatchObject({ commissionBp: 0, commission: { rateBp: null, history: [] } });
    expect(await platformView('MIGROS')).toMatchObject({ commissionBp: 1000, commission: { rateBp: 1000 } });
    const csv = (await k.api.get(k.panel + '/orders/export').query({ from: today, to: today }).buffer(true).expect(200)).text;
    expect(csv.split('\n').find(l => l.includes('Getir'))).toContain('10000;Oran girilmedi;Oran girilmedi;');
  });

  it('telefon siparişi gerçekten komisyonsuzdur', async () => {
    const id = (await k.post('/orders', k.order())).body.id as string;
    expect(await rate(id)).toBe(0);
  });

  it('satış raporu eksik oranı bildirir, komisyon sonrası tutarı şişirmez; dışa aktarımda da yazar', async () => {
    const r = await report();
    const market = r.rows.find((x: { label: string }) => x.label === 'Paket · pazaryeri');
    expect(market).toMatchObject({ net: 20000, commission: null, after: null, commissionMissing: 1 });
    expect(r.totals).toMatchObject({ commission: null, after: null });
    expect(r.cards.find((c: { key: string }) => c.key === 'market').hint).toBe('Komisyon oranı girilmedi');
    expect(r.notes.join(' ')).toContain('1 pazaryeri fişinde komisyon oranı girilmemiş');
    const section = (label: string) => r.sections[0].rows.find((x: { label: string }) => x.label === label);
    expect(section('GETIR')).toMatchObject({ net: 10000, commission: null, after: null, commissionMissing: 1 });
    expect(section('MIGROS')).toMatchObject({ commission: 1000, after: 9000 });
    const csv = (await k.api.get('/sales-reports/channels/export').query({ from: today, to: today, format: 'csv' }).buffer(true).expect(200)).text;
    expect(csv).toContain('Oran girilmedi');
  });

  it('hakediş karşılaştırması oranın girilmediğini ayrıca söyler', async () => {
    const row = { externalId: 'G1', gross: 10000, refund: 0, commission: 0, deductions: 0, net: 10000 };
    const { body } = await k.api.post(k.panel + '/settlement/GETIR').send({ remoteBranch: 'örnek', rows: [row] }).expect(200);
    expect(body.rows[0]).toMatchObject({ estimatedCommission: null, commissionMissing: true, issues: ['COMMISSION'] });
  });

  it('oran geçmiş günden girilince yalnız o günden sonraki boş siparişler tamamlanır', async () => {
    past = await sell('GETIR', 'G0', 5);
    const { body } = await commission({ platform: 'GETIR', from: day(-2), rateBp: 2000 });
    expect(body).toMatchObject({ platform: 'GETIR', rateBp: 2000, filled: 1, history: [{ from: day(-2), rateBp: 2000 }] });
    expect(await rate(first)).toBe(2000);
    expect(await rate(past)).toBeNull();
    expect(await channel('GETIR')).toMatchObject({ gross: 20000, commission: 2000, net: 18000, commissionMissing: 1 });
    // Daha eski gün ayrı oranla girilir; sonraki oranın günlerine taşmaz.
    expect((await commission({ platform: 'GETIR', from: day(-8), rateBp: 1000 })).body.filled).toBe(1);
    expect(await rate(past)).toBe(1000);
    expect(await rate(first)).toBe(2000);
    expect(await channel('GETIR')).toMatchObject({ gross: 20000, commission: 3000, net: 17000, commissionMissing: 0 });
  });

  it('oran değişince eski satış kendi oranını korur; ileri tarihli oran bugünü etkilemez', async () => {
    await commission({ platform: 'GETIR', from: day(5), rateBp: 3000 });
    expect(await rate(await sell('GETIR', 'G2'))).toBe(2000);
    await commission({ platform: 'GETIR', rateBp: 2500 });
    expect(await rate(await sell('GETIR', 'G3'))).toBe(2500);
    expect(await rate(first)).toBe(2000);
    expect((await platformView('GETIR')).commission.history).toHaveLength(4);
  });

  it('bugünkü ekran kaydı oranı bozmaz; yeni oran bugünden başlar, eski tek oran geçmişte kalır', async () => {
    const shown = await platformView('GETIR');
    await k.platform({ platform: 'GETIR', commissionBp: shown.commissionBp });
    expect((await platformView('GETIR')).commission).toEqual(shown.commission);
    // Oran geçmişi olmayan eski hesap: yalnız kanal ayarındaki sayı var.
    await db(tx => tx.posChannelCommission.deleteMany({ where: { platform: 'MIGROS' } }));
    await k.platform({ platform: 'MIGROS', commissionBp: 1500 });
    expect((await platformView('MIGROS')).commission).toMatchObject({ rateBp: 1500, history: [{ from: today, rateBp: 1500 }, { from: null, rateBp: 1000 }] });
    expect(await rate(await sell('MIGROS', 'M2'))).toBe(1500);
    expect(await channel('MIGROS')).toMatchObject({ gross: 20000, commission: 2500, net: 17500 });
  });

  it('gerçek yüzde 0 yazılabilir ve "girilmedi" sayılmaz', async () => {
    await k.platform({ platform: 'YEMEKSEPETI', commissionBp: 0 });
    await commission({ platform: 'YEMEKSEPETI', rateBp: 0 });
    await sell('YEMEKSEPETI', 'Y1');
    expect(await channel('YEMEKSEPETI')).toMatchObject({ commission: 0, net: 10000, commissionMissing: 0 });
  });

  it('eski sürümün yazdığı ve okuyacağı satır bozulmaz: oran sütunu boşalmaz, işaretsiz 0 girilmedi sayılır', async () => {
    await k.platform({ platform: 'FUUDY', commissionBp: 0 });
    const id = await sell('FUUDY', 'F1');
    // Eski sürüm sütunu boş olamaz diye okur; geçişte ve geri dönüşte panel açık kalmalı.
    expect(await db(tx => tx.$queryRaw`SELECT commission_bp AS bp, commission_zero AS zero FROM pos_deliveries WHERE id=${id}::uuid`)).toEqual([{ bp: 0, zero: false }]);
    expect(await db(tx => tx.$queryRaw`SELECT is_nullable AS n FROM information_schema.columns WHERE table_name='pos_deliveries' AND column_name='commission_bp'`)).toEqual([{ n: 'NO' }]);
    expect(await channel('FUUDY')).toMatchObject({ commission: 0, net: 10000, commissionMissing: 1 });
    // Sonradan gerçek %0 girilince boş sipariş de "komisyonsuz" olur.
    expect((await commission({ platform: 'FUUDY', from: day(-1), rateBp: 0 })).body).toMatchObject({ rateBp: 0, filled: 1 });
    expect(await channel('FUUDY')).toMatchObject({ commission: 0, net: 10000, commissionMissing: 0 });
  });

  it('oran alanı unutulan istek kayıtlı oranı silmez', async () => {
    const before = (await platformView('MIGROS')).commission;
    await commission({ platform: 'MIGROS' }, 400);
    expect((await platformView('MIGROS')).commission).toEqual(before);
  });

  it('aynı anda gelen iki oran kaydı tek satır bırakır', async () => {
    const send = (rateBp: number) => k.api.post(k.panel + '/commission').send({ platform: 'TRENDYOL', from: day(-1), rateBp });
    const res = await Promise.all([send(1100), send(1100), send(1300)]);
    expect(res.map(r => r.status)).toEqual([200, 200, 200]);
    expect((await platformView('TRENDYOL')).commission.history).toHaveLength(1);
  });

  it('dış kasadan gelen pazaryeri satışı da şubenin günlük oranını kullanır; oran yoksa boş kalır', async () => {
    const api = as(app, other.owner.token, other.owner.accountId);
    const source = await api.post('/sales-sources').send({ businessId: other.businessId, name: 'Deneme kasa', kind: 'API' }).expect(201);
    const key = await api.post(`/sales-sources/${source.body.id}/keys`).send({ branchId: other.branchId, name: 'Kasa' }).expect(201);
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', 'Bearer ' + key.body.key)
      .send({ sales: [{ externalId: 'dis', soldAt: new Date().toISOString(), orderType: 'DELIVERY', channel: 'Getir', total: 100, items: [{ name: 'Paket', unitPrice: 100, quantity: 1 }] }] }).expect(200);
    const row = async () => (await api.get('/sales-reports/channels').query({ from: today, to: today }).expect(200)).body.sections[0].rows[0];
    expect(await row()).toMatchObject({ net: 10000, commission: null, after: null, commissionMissing: 1 });
    // Oran geçmişi henüz yokken kanal ayarındaki eski oran geçerlidir.
    await other.platform({ platform: 'GETIR', commissionBp: 1500 });
    await app.get(PrismaService).run(other.owner, tx => tx.posChannelCommission.deleteMany({ where: { platform: 'GETIR' } }));
    expect(await row()).toMatchObject({ commission: 1500, after: 8500 });
    await other.api.post(other.panel + '/commission').send({ platform: 'GETIR', from: day(-1), rateBp: 1200 }).expect(200);
    expect(await row()).toMatchObject({ commission: 1200, after: 8800 });
  });

  it('geçersiz tarih, oran, kanal ve başka işletmenin şubesi reddedilir', async () => {
    for (const bad of [{ rateBp: 10001 }, { rateBp: -1 }, { rateBp: 100, from: '2026-02-30' }, { rateBp: 100, from: 'dün' }, { rateBp: 100, from: day(800) }]) await commission({ platform: 'GETIR', ...bad }, 400);
    await commission({ platform: 'MOBILE', rateBp: 100 }, 400);
    await other.api.post(k.panel + '/commission').send({ platform: 'GETIR', rateBp: 1 }).expect(404);
  });
});
