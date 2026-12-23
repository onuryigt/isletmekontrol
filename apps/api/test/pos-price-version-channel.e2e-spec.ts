/**
 * Fiyat versiyonunda kanal (paket servis) fiyatı: kanal kalemi şube ister;
 * ayar açıkken kanal fiyatları sayfası taslağa yazar; hemen yayın kanal
 * fiyatını yazar; ileri tarihli yayın zamanı gelince uygulanır; zamanlamayı
 * kaldırma ve taslağı atma kanal kaleminde de çalışır; etki paket servis
 * satışından hesaplanır; ayar kapalıyken eski davranış (hemen geçer).
 */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, testEnv } from './helpers';
import { deliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

const DAY = 86_400_000;

describe('fiyat versiyonu: kanal fiyatı kalemi', () => {
  let app: INestApplication;
  let db: Client;
  let a: Awaited<ReturnType<typeof deliveryKit>>;
  const channelPrice = async (channel = 'DELIVERY') => (await a.t.get(`/pos/menu/terminal?channel=${channel}`).expect(200)).body.items.find((i: any) => i.id === a.item).price;
  const basePrice = async () => (await a.t.get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === a.item).price;
  const setting = (enabled: boolean) => a.api.put('/pos/price-versions/setting').send({ businessId: a.businessId, enabled }).expect(200);
  const list = async (status?: string) => (await a.api.get('/pos/price-versions').query({ businessId: a.businessId, ...(status ? { status } : {}) }).expect(200)).body;
  const detail = async (id: string) => (await a.api.get(`/pos/price-versions/${id}`).expect(200)).body;
  const price = (value: number | null, channel = 'DELIVERY') => a.save('/prices', { target: 'item:' + a.item, channel, price: value });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('ayar kapalıyken kanal fiyatı hemen geçer (eski davranış)', async () => {
    const res = (await price(11_000)).body;
    expect(res.draft).toBeUndefined();
    expect(await channelPrice()).toBe(11_000);
    expect((await list()).versions).toEqual([]);
  });

  it('ayar açıkken kanal fiyatı taslağa yazılır; etki paket servis satışından; hemen yayın kanal fiyatını yazar', async () => {
    // Paket servis satışı (kanal "Paket") etki analizi için; teslim akışı bu testin konusu
    // olmadığından satış kaydı tamamlanmış sayılır.
    const { ticketId } = (await a.post('/orders', a.order({ ...(await a.address()), orderType: 'DELIVERY' }))).body;
    const sale = await db.query(`UPDATE sales SET status = 'COMPLETED' WHERE account_id = $1 AND external_id = $2 RETURNING channel`, [a.accountId, ticketId]);
    expect(sale.rows).toEqual([{ channel: 'Paket' }]);
    await setting(true);
    const res = (await price(12_500)).body;
    expect(res.draft).toEqual({ versionId: expect.any(String), number: 1 });
    expect(await channelPrice()).toBe(11_000);
    const d = await detail(res.draft.versionId);
    expect(d.items).toEqual([expect.objectContaining({ itemId: a.item, branchId: a.branchId, channel: 'DELIVERY', currentPrice: 11_000, newPrice: 12_500 })]);
    const audit = await db.query(`SELECT 1 FROM audit_logs WHERE account_id = $1 AND action = 'pos.channel_price_drafted'`, [a.accountId]);
    expect(audit.rows).toHaveLength(1);

    // Kanal kalemi şubesiz girilmez; aynı ürünün merkez kalemi ayrı satırdır.
    const id = res.draft.versionId;
    expect((await a.api.put(`/pos/price-versions/${id}/items`).send({ itemId: a.item, branchId: null, channel: 'DELIVERY', price: 13_000 }).expect(400)).body.code).toBe('POS_VERSION_CHANNEL_BRANCH');
    await a.api.put(`/pos/price-versions/${id}/items`).send({ itemId: a.item, branchId: null, price: 10_500 }).expect(200);
    expect((await detail(id)).items).toHaveLength(2);

    const impact = (await a.api.get(`/pos/price-versions/${id}/impact`).query({ days: 30 }).expect(200)).body;
    const ch = impact.lines.find((l: any) => l.id === d.items[0].id);
    expect(ch).toMatchObject({ currentPrice: 11_000, unitDelta: 1_500, quantity: 1, impact: 1_500, computed: true });

    const pub = (await a.api.post(`/pos/price-versions/${id}/publish`).send({}).expect(200)).body;
    expect(pub).toMatchObject({ changed: 2, version: { status: 'PUBLISHED' } });
    expect(await channelPrice()).toBe(12_500);
    expect(await basePrice()).toBe(10_500);
  });

  it('kanal fiyatını kaldırmak ayar açıkken de hemen geçer; aynı ürün-şubede kanal ve şube kalemleri birlikte durur', async () => {
    expect((await price(13_000, 'GETIR')).body.draft).toMatchObject({ number: 2 });
    expect(await channelPrice('GETIR')).toBe(10_500);
    expect((await price(null, 'GETIR')).body.draft).toBeUndefined();
    const draft = (await list('DRAFT')).versions[0];
    expect((await detail(draft.id)).items).toEqual([expect.objectContaining({ channel: 'GETIR', newPrice: 13_000 })]);
    // Aynı ürün ve şube için başka kanal ve şube fiyatı aynı taslakta ayrı kalemler olarak birlikte durur.
    expect((await a.save('/prices', { target: 'item:' + a.item, channel: 'DELIVERY', price: 13_500 })).body.draft).toMatchObject({ versionId: draft.id });
    await a.api.put(`/pos/price-versions/${draft.id}/items`).send({ itemId: a.item, branchId: a.branchId, price: 9_900 }).expect(200);
    const lines = (await detail(draft.id)).items;
    expect(lines).toHaveLength(3);
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: 'GETIR', newPrice: 13_000 }),
      expect.objectContaining({ channel: 'DELIVERY', newPrice: 13_500 }),
      expect.objectContaining({ channel: null, newPrice: 9_900 }),
    ]));
    await a.api.delete(`/pos/price-versions/${draft.id}`).expect(200);
  });

  it('ileri tarihli yayın kanal zamanlaması kurar; kaldırılır, yeniden kurulur, zamanı gelince uygulanır', async () => {
    const id = (await price(14_000)).body.draft.versionId;
    const later = new Date(Date.now() + 2 * DAY).toISOString();
    await a.api.post(`/pos/price-versions/${id}/publish`).send({ at: later }).expect(200);
    const pending = await db.query(`SELECT channel, branch_id, price FROM pos_menu_price_schedules WHERE account_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL`, [a.accountId]);
    expect(pending.rows).toEqual([{ channel: 'DELIVERY', branch_id: a.branchId, price: 14_000 }]);
    expect(await channelPrice()).toBe(12_500);

    expect((await a.api.post(`/pos/price-versions/${id}/unschedule`).expect(200)).body).toMatchObject({ status: 'DRAFT' });
    const after = await db.query(`SELECT count(*)::int AS n FROM pos_menu_price_schedules WHERE account_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL`, [a.accountId]);
    expect(after.rows[0].n).toBe(0);

    await a.api.post(`/pos/price-versions/${id}/publish`).send({ at: later }).expect(200);
    const past = new Date(Date.now() - 60_000);
    await db.query(`UPDATE pos_menu_price_schedules SET effective_from = $1 WHERE account_id = $2 AND applied_at IS NULL AND cancelled_at IS NULL`, [past, a.accountId]);
    await db.query(`UPDATE pos_price_versions SET effective_at = $1 WHERE id = $2`, [past, id]);
    expect((await list('PUBLISHED')).versions.map((v: any) => v.id)).toContain(id);
    expect(await channelPrice()).toBe(14_000);
    // Merkez ve şube fiyatı değişmedi.
    expect(await basePrice()).toBe(10_500);
  });

  it('aynı ürünün şube fiyatı ve iki kanal fiyatı birlikte ileri tarihe yayınlanır, birlikte geçer', async () => {
    const id = (await price(14_500)).body.draft.versionId;
    await price(14_700, 'GETIR');
    await a.api.put(`/pos/price-versions/${id}/items`).send({ itemId: a.item, branchId: a.branchId, price: 9_900 }).expect(200);
    await a.api.post(`/pos/price-versions/${id}/publish`).send({ at: new Date(Date.now() + 2 * DAY).toISOString() }).expect(200);
    await db.query(`UPDATE pos_menu_price_schedules SET effective_from = $1 WHERE account_id = $2 AND applied_at IS NULL AND cancelled_at IS NULL`, [new Date(Date.now() - 60_000), a.accountId]);
    expect([await basePrice(), await channelPrice(), await channelPrice('GETIR')]).toEqual([9_900, 14_500, 14_700]);
    // Sonraki testler önceki fiyatlarla sürer.
    await setting(false);
    await price(14_000);
    await price(null, 'GETIR');
    await a.api.put(`/pos/menu/items/${a.item}/branches/${a.branchId}`).send({ price: null }).expect(200);
    await setting(true);
  });

  it('taslağı atmak kanal kalemini uygulamaz', async () => {
    const id = (await price(15_000)).body.draft.versionId;
    expect((await a.api.delete(`/pos/price-versions/${id}`).expect(200)).body).toMatchObject({ status: 'DISCARDED' });
    expect(await channelPrice()).toBe(14_000);
  });

  it('ürün formundaki paket fiyatı ayar açıkken taslağa gider', async () => {
    const res = await a.api.patch(`/pos/menu/items/${a.item}`).send({ deliveryPrices: [{ branchId: a.branchId, price: 16_000 }] }).expect(200);
    expect(res.body).toBeTruthy();
    expect(await channelPrice()).toBe(14_000);
    const draft = (await list('DRAFT')).versions[0];
    expect((await detail(draft.id)).items).toEqual([expect.objectContaining({ channel: 'DELIVERY', newPrice: 16_000 })]);
    await a.api.delete(`/pos/price-versions/${draft.id}`).expect(200);
  });

  it('ayar kapanınca kanal fiyatı yine hemen geçer', async () => {
    await setting(false);
    expect((await price(9_000)).body.draft).toBeUndefined();
    expect(await channelPrice()).toBe(9_000);
  });
});
