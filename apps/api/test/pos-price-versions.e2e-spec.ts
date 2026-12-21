/**
 * Fiyat versiyonları: ayar kapalıyken eski davranış (fiyat hemen geçer);
 * açıkken ürün formu, şube fiyatı ve toplu fiyat tek açık taslağa yazılır;
 * taslak → zamanla → zamanlamayı kaldır → zamanla → zamanı gelince uygula;
 * hemen yayın; taslağı atma; etki analizi ve uyarılar; hesap ayrımı.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const DAY = 86_400_000;

describe('Fiyat versiyonları', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let kadikoyId: string;
  let cashier: Person;
  let deviceToken: string;
  let session: string;
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);
  const menu = async () => (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
  const row = async (id: string) => (await menu()).items.find((i: any) => i.id === id);
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, ...body }).expect(201)).body;
  const list = async (status?: string) => (await api(A).get('/pos/price-versions').query({ businessId: A.businessId, ...(status ? { status } : {}) }).expect(200)).body;
  const detail = async (id: string) => (await api(A).get(`/pos/price-versions/${id}`).expect(200)).body;
  const setting = (enabled: boolean) => api(A).put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Versiyon Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Versiyon Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '2580');
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('ayar kapalıyken fiyat hemen geçer (eski davranış)', async () => {
    expect((await api(A).get('/pos/price-versions/setting').query({ businessId: A.businessId }).expect(200)).body).toEqual({ enabled: false });
    const tost = await item({ name: 'Kapalı tost', price: 10_000 });
    const res = (await api(A).patch(`/pos/menu/items/${tost.id}`).send({ price: 11_000 }).expect(200)).body;
    expect(res.priceDraft).toBeUndefined();
    expect((await row(tost.id)).price).toBe(11_000);
    const bulk = (await api(A).put('/pos/menu/items/bulk').send({ businessId: A.businessId, items: [{ id: tost.id, price: 12_000 }] }).expect(200)).body;
    expect(bulk).toEqual({ updated: 1, scheduled: 0, unchanged: 0, batchId: expect.any(String) });
    expect((await row(tost.id)).price).toBe(12_000);
    expect((await list()).versions).toEqual([]);
  });

  it('taslak → zamanla → zamanlamayı kaldır → zamanla → zamanı gelince uygulanır', async () => {
    const latte = await item({ name: 'Latte v', price: 10_000 });
    const cay = await item({ name: 'Çay v', price: 2_000 });
    // Satış: çaydan 3 adet (etki analizi için).
    let t = (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: cay.id, quantity: 3 })).ticket;
    await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: 6_000 });

    expect((await setting(true)).body).toMatchObject({ enabled: true, draftId: null });
    const res = (await api(A).patch(`/pos/menu/items/${latte.id}`).send({ price: 13_000, name: 'Latte v2' }).expect(200)).body;
    expect(res).toMatchObject({ priceDraft: true, price: 10_000, name: 'Latte v2' });
    const branch = (await api(A).put(`/pos/menu/items/${latte.id}/branches/${kadikoyId}`).send({ price: 9_000 }).expect(200)).body;
    expect(branch).toMatchObject({ priceDraft: true, effectivePrice: 10_000 });
    const bulk = (await api(A).put('/pos/menu/items/bulk').send({ businessId: A.businessId, items: [{ id: cay.id, price: 2_500 }] }).expect(200)).body;
    expect(bulk).toMatchObject({ priceDraft: true, drafted: 1, updated: 0, batchId: null });
    // Açıkken toplu fiyatta tarih seçilmez.
    const later = new Date(Date.now() + 2 * DAY).toISOString();
    expect((await api(A).put('/pos/menu/items/bulk').send({ businessId: A.businessId, items: [{ id: cay.id, price: 2_600 }], effectiveFrom: later }).expect(400)).body.code).toBe('POS_VERSION_DATE');
    // Hiçbir fiyat değişmedi.
    expect((await row(latte.id)).price).toBe(10_000);
    expect((await row(cay.id)).price).toBe(2_000);

    const l = await list();
    expect(l.versions).toHaveLength(1);
    expect(l.versions[0]).toMatchObject({ number: 1, status: 'DRAFT', itemCount: 3 });
    expect(l.draftId).toBe(l.versions[0].id);
    const id = l.draftId;
    // Aynı açık taslak döner.
    expect((await api(A).post('/pos/price-versions').send({ businessId: A.businessId }).expect(201)).body).toMatchObject({ id, created: false });

    let d = await detail(id);
    expect(d.items.map((x: any) => [x.name, x.branchName, x.oldPrice, x.newPrice])).toEqual([
      ['Latte v2', null, 10_000, 13_000],
      ['Latte v2', 'Kadıköy', 10_000, 9_000],
      ['Çay v', null, 2_000, 2_500],
    ]);
    // Kalem ekle, değiştir, eski fiyata çekilince kalkar, sil.
    await api(A).put(`/pos/price-versions/${id}/items`).send({ itemId: cay.id, branchId: kadikoyId, price: 2_400 }).expect(200);
    const same = (await api(A).put(`/pos/price-versions/${id}/items`).send({ itemId: cay.id, branchId: kadikoyId, price: 2_000 }).expect(200)).body;
    expect(same).toEqual({ line: null, removed: true });
    await api(A).put(`/pos/price-versions/${id}/items`).send({ itemId: cay.id, branchId: kadikoyId, price: 2_400 }).expect(200);
    d = await detail(id);
    const extra = d.items.find((x: any) => x.itemId === cay.id && x.branchId === kadikoyId);
    await api(A).delete(`/pos/price-versions/${id}/items/${extra.id}`).expect(200);
    await api(A).delete(`/pos/price-versions/${id}/items/${extra.id}`).expect(404);
    expect((await detail(id)).items).toHaveLength(3);

    // Etki analizi: çay 3 adet × 500 kuruş; latte satılmadı. Çay %25: büyük değişiklik.
    const impact = (await api(A).get(`/pos/price-versions/${id}/impact`).query({ days: 30 }).expect(200)).body;
    const cayLine = impact.lines.find((x: any) => x.id === d.items.find((y: any) => y.itemId === cay.id).id);
    expect(cayLine).toMatchObject({ quantity: 3, unitDelta: 500, impact: 1_500, big: true, affectedBranches: 2 });
    expect(impact.total.impact).toBe(1_500);
    expect(impact.warnings).toEqual(expect.arrayContaining([{ code: 'BIG_CHANGE', count: 2 }]));

    // Zamanlama sınırları.
    expect((await api(A).post(`/pos/price-versions/${id}/publish`).send({ at: new Date(Date.now() - 60_000).toISOString() }).expect(400)).body.code).toBe('POS_VERSION_DATE');
    expect((await api(A).post(`/pos/price-versions/${id}/publish`).send({ at: new Date(Date.now() + 91 * DAY).toISOString() }).expect(400)).body.code).toBe('POS_VERSION_DATE');
    const sch = (await api(A).post(`/pos/price-versions/${id}/publish`).send({ at: later }).expect(200)).body;
    expect(sch.version).toMatchObject({ status: 'SCHEDULED', effectiveAt: later });
    expect((await row(latte.id)).scheduledPrices.map((p: any) => [p.price, p.branchId]).sort()).toEqual([[13_000, null], [9_000, kadikoyId]].sort());
    // Zamanlanmışa kalem eklenmez, atılamaz.
    expect((await api(A).put(`/pos/price-versions/${id}/items`).send({ itemId: cay.id, price: 1 }).expect(400)).body.code).toBe('POS_VERSION_LOCKED');
    expect((await api(A).delete(`/pos/price-versions/${id}`).expect(400)).body.code).toBe('POS_VERSION_LOCKED');

    // Zamanlama varken yeni fiyat girişi yeni (ikinci) taslağa düşer; zamanlamayı kaldırma açık taslak varken olmaz.
    await api(A).patch(`/pos/menu/items/${cay.id}`).send({ price: 2_200 }).expect(200);
    const second = (await list('DRAFT')).versions[0];
    expect(second).toMatchObject({ number: 2, itemCount: 1 });
    expect((await api(A).post(`/pos/price-versions/${id}/unschedule`).expect(400)).body.code).toBe('POS_VERSION_DRAFT_OPEN');
    await api(A).delete(`/pos/price-versions/${second.id}`).expect(200);
    expect((await list('DISCARDED')).versions.map((v: any) => v.number)).toEqual([2]);

    const back = (await api(A).post(`/pos/price-versions/${id}/unschedule`).expect(200)).body;
    expect(back).toMatchObject({ status: 'DRAFT', effectiveAt: null });
    expect((await row(latte.id)).scheduledPrices).toEqual([]);
    await api(A).post(`/pos/price-versions/${id}/publish`).send({ at: later }).expect(200);

    // Zaman geldi: kayıtların zamanı geçmişe çekilir, okununca uygulanır.
    const past = new Date(Date.now() - 60_000);
    await db.query(`UPDATE pos_menu_price_schedules SET effective_from = $1 WHERE account_id = $2 AND applied_at IS NULL AND cancelled_at IS NULL`, [past, A.accountId]);
    await db.query(`UPDATE pos_price_versions SET effective_at = $1 WHERE id = $2`, [past, id]);
    const done = (await list('PUBLISHED')).versions;
    expect(done.map((v: any) => v.id)).toEqual([id]);
    const lt = await row(latte.id);
    expect(lt.price).toBe(13_000);
    expect(lt.branchPrices).toEqual([expect.objectContaining({ branchId: kadikoyId, price: 9_000 })]);
    expect((await row(cay.id)).price).toBe(2_500);
    const hist = (await api(A).get(`/pos/menu/items/${cay.id}/price-history`).expect(200)).body.changes;
    expect(hist.some((h: any) => h.newPrice === 2_500 && /Fiyat versiyonu #1/.test(h.reason ?? ''))).toBe(true);
    expect((await api(A).post(`/pos/price-versions/${id}/unschedule`).expect(400)).body.code).toBe('POS_VERSION_LOCKED');
  });

  it('hemen yayın tek adımda uygular; ayar kapanınca eski davranış döner; başka hesap göremez', async () => {
    const su = await item({ name: 'Su v', price: 1_000 });
    await api(A).patch(`/pos/menu/items/${su.id}`).send({ price: 1_500 }).expect(200);
    const draft = (await list('DRAFT')).versions[0];
    expect((await api(A).post(`/pos/price-versions/${draft.id}/publish`).send({}).expect(200)).body).toMatchObject({ changed: 1, version: { status: 'PUBLISHED' } });
    expect((await row(su.id)).price).toBe(1_500);
    expect((await api(A).post(`/pos/price-versions/${draft.id}/publish`).send({}).expect(400)).body.code).toBe('POS_VERSION_LOCKED');
    // Boş taslak yayınlanmaz.
    const empty = (await api(A).post('/pos/price-versions').send({ businessId: A.businessId, name: 'Boş' }).expect(201)).body;
    expect(empty).toMatchObject({ created: true, name: 'Boş', itemCount: 0 });
    expect((await api(A).post(`/pos/price-versions/${empty.id}/publish`).send({}).expect(400)).body.code).toBe('POS_VERSION_EMPTY');

    await api(B, B).get(`/pos/price-versions/${draft.id}`).expect(404);
    await api(B, B).get('/pos/price-versions').query({ businessId: A.businessId }).expect(404);
    await api(B, B).put(`/pos/price-versions/${empty.id}/items`).send({ itemId: su.id, price: 5 }).expect(404);

    await setting(false);
    await api(A).patch(`/pos/menu/items/${su.id}`).send({ price: 1_700 }).expect(200);
    expect((await row(su.id)).price).toBe(1_700);
    expect((await detail(empty.id)).items).toEqual([]);
  });
});
