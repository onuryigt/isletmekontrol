/**
 * POS hesap sınırı: B hesabının sahibi (bütün izinler ACCOUNT kapsamında)
 * ve B'nin terminali, A hesabının kimlikleriyle (işletme, şube, ürün,
 * masa, adisyon, profil, terminal, …) bütün POS uçlarını dener.
 *
 * Beklenen: her istek 403 ya da 404 döner (500 değil), B'nin kendi
 * kaydına A'nın kimliği bağlanamaz (400/403/404) ve A'nın verisi hiç
 * değişmez.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { createTestApp, signup, SignedUp } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

type Probe = [name: string, run: () => request.Test | Promise<request.Response>];

describe('POS hesap sınırı: başka hesabın kimlikleriyle istekler', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  const a: Record<string, any> = {};
  const b: Record<string, any> = {};
  const kitA = posKit(() => app, () => A);
  const kitB = posKit(() => app, () => B);
  const apiA = () => kitA.api(A, A);
  const apiB = () => kitB.api(B, B);

  /** A'nın panelden görünen POS verisinin özeti (önce/sonra karşılaştırılır). */
  async function snapshotA() {
    const q = { businessId: A.businessId };
    const get = async (url: string, query: object = q) => (await apiA().get(url).query(query).expect(200)).body;
    const tA = kitA.terminal(a.term.deviceToken, a.term.session);
    return {
      settings: await get('/pos/settings'),
      menu: await get('/pos/menu'),
      groups: await get('/pos/option-groups'),
      slots: await get('/pos/set-slots'),
      notes: await get('/pos/note-presets'),
      methods: await get('/pos/payment-methods'),
      ops: await get('/pos/ops'),
      promotions: await get('/pos/ops/promotions'),
      floor: await get('/pos/floor-plan', { branchId: A.branchId }),
      terminals: await get('/pos/terminals', { branchId: A.branchId }),
      staff: await get('/pos/staff', { branchId: A.branchId }),
      history: await get(`/pos/menu/items/${a.cay}/price-history`, {}),
      ticket: (await tA.get(`/pos/tickets/${a.ticket.id}`).expect(200)).body,
      stockOuts: (await tA.get('/pos/stock-outs').expect(200)).body,
    };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Sınır Kafe A');
    B = await signup(app, 'Sınır Kafe B');
    await apiA().put('/modules/POS').send({ enabled: true }).expect(200);
    await apiB().put('/modules/POS').send({ enabled: true }).expect(200);

    // ---- A'nın verisi ----
    a.area = (await apiA().post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    const tables = (await apiA().post(`/pos/areas/${a.area.id}/tables`).send({ count: 2 }).expect(201)).body;
    a.tables = (Array.isArray(tables) ? tables : tables.tables).map((t: any) => t.id);
    a.cat = (await apiA().post('/pos/menu/categories').send({ businessId: A.businessId, name: 'İçecek' }).expect(201)).body.id;
    a.cay = (await apiA().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000, menuCategoryId: a.cat, barcode: 'CAYA1' }).expect(201)).body.id;
    a.group = (await apiA().post('/pos/option-groups').send({ businessId: A.businessId, name: 'Şeker', minSelect: 0, maxSelect: 1, options: [{ name: 'Şekerli' }] }).expect(201)).body;
    a.groupId = a.group.id ?? a.group.group?.id;
    a.slot = (await apiA().post('/pos/set-slots').send({ businessId: A.businessId, name: 'Ana', items: [{ menuItemId: a.cay, isDefault: true }] }).expect(201)).body.id;
    a.note = (await apiA().post('/pos/note-presets').send({ businessId: A.businessId, text: 'Az şekerli' }).expect(201)).body;
    a.noteId = a.note.id;
    a.profile = (await apiA().post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Bar', role: 'CASHIER' }).expect(201)).body.id;
    const methods = (await apiA().get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods;
    a.cash = methods.find((m: any) => m.kind === 'CASH').id;
    a.reason = (await apiA().post('/pos/ops/reasons').send({ businessId: A.businessId, kind: 'VOID', name: 'Yanlış sipariş' }).expect(201)).body.id;
    a.discount = (await apiA().post('/pos/ops/discounts').send({ businessId: A.businessId, name: 'Öğrenci', type: 'PERCENT', value: 1000, scope: 'TICKET' }).expect(201)).body.id;
    a.promo = (await apiA().post('/pos/ops/promotions').send({ businessId: A.businessId, name: 'Çay günü', itemIds: [a.cay], effectType: 'PERCENT', effectValue: 1000 }).expect(201)).body.id;
    const later = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const sched = (await apiA().post(`/pos/menu/items/${a.cay}/scheduled-prices`).send({ price: 2_500, effectiveFrom: later }).expect(201)).body;
    a.sched = sched.id ?? sched.scheduled?.id;
    a.cashier = (await kitA.invite('Personel', [{ branchId: A.branchId }], 'Ayşe A')) as Person;
    await apiA().put(`/pos/staff/${a.cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    const termA = await kitA.pairedTerminal(A, A.branchId, 'Kasa A');
    a.term = { ...termA, session: await kitA.login(termA.deviceToken, a.cashier.membershipId, '2580') };
    a.term2 = (await apiA().post('/pos/terminals').send({ branchId: A.branchId, name: 'Yedek A' }).expect(201)).body.terminal.id;
    const tA = kitA.terminal(a.term.deviceToken, a.term.session);
    a.ticket = (await tA.post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: a.tables[0] }).expect(200)).body.ticket;
    a.ticket = (await kitA.cmd(tA, a.ticket, { type: 'ADD_ITEM', menuItemId: a.cay, quantity: 1 })).ticket;
    a.line = a.ticket.lines[0].id;
    a.roleId = (await apiA().get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;
    // Upsert'li tablolarda A'nın satırı zaten olsun: B'nin yazması ON CONFLICT
    // yoluna (RLS 42501 → eskiden 500) düşer.
    await apiA().put('/pos/settings').send({ businessId: A.businessId, settings: { autoLockSec: 120 } }).expect(200);
    await apiA().put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [5], onlyDefinedDiscounts: false }).expect(200);
    // Personelin işlem onayı yetkisi yok. Kuralı açmadan önce hesap sahibini onaycı yap.
    await apiA().put('/pos/me/pin').send({ pin: '8351' }).expect(200);
    await apiA().put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'TREAT', enabled: true, threshold: 5_000 }] }).expect(200);
    await apiA().put('/pos/ops/limits').send({ businessId: A.businessId, limits: [{ roleId: a.roleId, maxDiscountPercent: 10 }] }).expect(200);
    await apiA().put(`/pos/menu/items/${a.cay}/branches/${A.branchId}`).send({ price: 2_200 }).expect(200);

    // ---- B'nin kendi verisi (A'nın kimliklerini bağlamayı dener) ----
    b.area = (await apiB().post('/pos/areas').send({ branchId: B.branchId, name: 'Bahçe' }).expect(201)).body.id;
    b.cat = (await apiB().post('/pos/menu/categories').send({ businessId: B.businessId, name: 'Sıcak' }).expect(201)).body.id;
    b.item = (await apiB().post('/pos/menu/items').send({ businessId: B.businessId, name: 'Kahve', price: 5_000, taxRateBp: 1000 }).expect(201)).body.id;
    const g = (await apiB().post('/pos/option-groups').send({ businessId: B.businessId, name: 'Boy', minSelect: 0, maxSelect: 1, options: [{ name: 'Büyük' }] }).expect(201)).body;
    b.group = g.id ?? g.group?.id;
    b.slot = (await apiB().post('/pos/set-slots').send({ businessId: B.businessId, name: 'Yan', items: [{ menuItemId: b.item }] }).expect(201)).body.id;
    b.cashier = (await kitB.invite('Personel', [{ branchId: B.branchId }], 'Ali B', B)) as Person;
    await apiB().put(`/pos/staff/${b.cashier.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    const termB = await kitB.pairedTerminal(B, B.branchId, 'Kasa B');
    b.term = { ...termB, session: await kitB.login(termB.deviceToken, b.cashier.membershipId, '1357') };
    const tB = kitB.terminal(b.term.deviceToken, b.term.session);
    b.ticket = (await tB.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  });

  afterAll(async () => {
    await app?.close();
  });

  async function runAll(probes: Probe[], allowed: number[]) {
    const bad: string[] = [];
    for (const [name, run] of probes) {
      const res = await run();
      if (!allowed.includes(res.status)) bad.push(`${name} → ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
    }
    return bad;
  }

  it('panel uçları: A’nın işletme/şube/kayıt kimlikleriyle her istek 403/404; A’nın verisi değişmez', async () => {
    const before = await snapshotA();
    const biz = { businessId: A.businessId };
    const B_ = apiB;
    const probes: Probe[] = [
      // salon
      ['GET floor-plan', () => B_().get('/pos/floor-plan').query({ branchId: A.branchId })],
      ['POST areas', () => B_().post('/pos/areas').send({ branchId: A.branchId, name: 'Sızma' })],
      ['PUT areas/order', () => B_().put('/pos/areas/order').send({ branchId: A.branchId, ids: [a.area.id] })],
      ['PATCH areas/:id', () => B_().patch(`/pos/areas/${a.area.id}`).send({ name: 'Sızma' })],
      ['PUT areas/:id/layout', () => B_().put(`/pos/areas/${a.area.id}/layout`).send({ layoutVersion: a.area.layoutVersion ?? 1, tables: [], fixtures: [] })],
      ['POST areas/:id/tables', () => B_().post(`/pos/areas/${a.area.id}/tables`).send({ count: 1 })],
      // ayarlar, profiller
      ['GET settings', () => B_().get('/pos/settings').query(biz)],
      ['PUT settings', () => B_().put('/pos/settings').send({ ...biz, settings: { autoLockSec: 60 } })],
      ['POST terminal-profiles', () => B_().post('/pos/terminal-profiles').send({ ...biz, name: 'Sızma', role: 'CASHIER' })],
      ['PATCH terminal-profiles/:id', () => B_().patch(`/pos/terminal-profiles/${a.profile}`).send({ name: 'Sızma' })],
      // seçim grupları, set, notlar
      ['GET option-groups', () => B_().get('/pos/option-groups').query(biz)],
      ['GET option-groups/stock-options', () => B_().get('/pos/option-groups/stock-options').query(biz)],
      ['POST option-groups', () => B_().post('/pos/option-groups').send({ ...biz, name: 'Sızma', minSelect: 0, maxSelect: 1, options: [{ name: 'x' }] })],
      ['POST option-groups/from-stock', () => B_().post('/pos/option-groups/from-stock').send({ ...biz, stockProductId: randomUUID(), quantity: 1, unitId: randomUUID(), priceDelta: 0, itemIds: [a.cay] })],
      ['PUT option-groups/order', () => B_().put('/pos/option-groups/order').send({ ...biz, ids: [a.groupId] })],
      ['PATCH option-groups/:id', () => B_().patch(`/pos/option-groups/${a.groupId}`).send({ name: 'Sızma' })],
      ['POST option-groups/:id/copy', () => B_().post(`/pos/option-groups/${a.groupId}/copy`).send({})],
      ['PUT menu/items/:id/option-groups', () => B_().put(`/pos/menu/items/${a.cay}/option-groups`).send({ groupIds: [] })],
      ['GET set-slots', () => B_().get('/pos/set-slots').query(biz)],
      ['POST set-slots', () => B_().post('/pos/set-slots').send({ ...biz, name: 'Sızma', items: [] })],
      ['PUT set-slots/order', () => B_().put('/pos/set-slots/order').send({ ...biz, ids: [a.slot] })],
      ['PATCH set-slots/:id', () => B_().patch(`/pos/set-slots/${a.slot}`).send({ name: 'Sızma' })],
      ['POST set-slots/:id/copy', () => B_().post(`/pos/set-slots/${a.slot}/copy`).send({})],
      ['PUT menu/items/:id/set-slots', () => B_().put(`/pos/menu/items/${a.cay}/set-slots`).send({ slots: [] })],
      ['GET note-presets', () => B_().get('/pos/note-presets').query(biz)],
      ['POST note-presets', () => B_().post('/pos/note-presets').send({ ...biz, text: 'Sızma' })],
      ['PUT note-presets/order', () => B_().put('/pos/note-presets/order').send({ ...biz, ids: [a.noteId] })],
      ['PATCH note-presets/:id', () => B_().patch(`/pos/note-presets/${a.noteId}`).send({ text: 'Sızma' })],
      // terminaller, personel
      ['GET terminals', () => B_().get('/pos/terminals').query({ branchId: A.branchId })],
      ['POST terminals', () => B_().post('/pos/terminals').send({ branchId: A.branchId, name: 'Sızma' })],
      ['POST terminals/pair-here', () => B_().post('/pos/terminals/pair-here').send({ branchId: A.branchId, name: 'Sızma' })],
      ['PATCH terminals/:id', () => B_().patch(`/pos/terminals/${a.term.id}`).send({ name: 'Sızma' })],
      ['POST terminals/:id/pairing-code', () => B_().post(`/pos/terminals/${a.term2}/pairing-code`).send({})],
      ['DELETE terminals/:id', () => B_().delete(`/pos/terminals/${a.term.id}`)],
      ['GET staff', () => B_().get('/pos/staff').query({ branchId: A.branchId })],
      ['PUT staff/:id/pin', () => B_().put(`/pos/staff/${a.cashier.membershipId}/pin`).send({ pin: '9999' })],
      ['DELETE staff/:id/pin', () => B_().delete(`/pos/staff/${a.cashier.membershipId}/pin`)],
      // katalog
      ['GET menu', () => B_().get('/pos/menu').query(biz)],
      ['GET menu/link-options', () => B_().get('/pos/menu/link-options').query(biz)],
      ['POST menu/categories', () => B_().post('/pos/menu/categories').send({ ...biz, name: 'Sızma' })],
      ['PUT menu/categories/order', () => B_().put('/pos/menu/categories/order').send({ ...biz, ids: [a.cat] })],
      ['PATCH menu/categories/:id', () => B_().patch(`/pos/menu/categories/${a.cat}`).send({ name: 'Sızma' })],
      ['POST menu/items', () => B_().post('/pos/menu/items').send({ ...biz, name: 'Sızma', price: 1, taxRateBp: 1000 })],
      ['POST menu/import', () => B_().post('/pos/menu/import').send({ ...biz, items: [] })],
      ['PUT menu/items/order', () => B_().put('/pos/menu/items/order').send({ ...biz, ids: [a.cay] })],
      ['PATCH menu/items/:id', () => B_().patch(`/pos/menu/items/${a.cay}`).send({ name: 'Sızma' })],
      ['PUT menu/items/:id/branches/:branchId', () => B_().put(`/pos/menu/items/${a.cay}/branches/${A.branchId}`).send({ price: 1 })],
      ['PUT menu/items/:id/branches/(B şubesi)', () => B_().put(`/pos/menu/items/${a.cay}/branches/${B.branchId}`).send({ price: 1 })],
      ['PUT menu/items/bulk', () => B_().put('/pos/menu/items/bulk').send({ ...biz, items: [{ id: a.cay, price: 1 }] })],
      ['POST menu/items/:id/scheduled-prices', () => B_().post(`/pos/menu/items/${a.cay}/scheduled-prices`).send({ price: 1, effectiveFrom: new Date(Date.now() + 86_400_000).toISOString() })],
      ['DELETE menu/scheduled-prices/:id', () => B_().delete(`/pos/menu/scheduled-prices/${a.sched}`)],
      ['GET menu/items/:id/price-history', () => B_().get(`/pos/menu/items/${a.cay}/price-history`)],
      ['POST menu/barcodes/generate', () => B_().post('/pos/menu/barcodes/generate').query(biz)],
      ['GET menu/price-list', () => B_().get('/pos/menu/price-list').query(biz)],
      ['POST menu/price-import', () => B_().post('/pos/menu/price-import').send({ ...biz, dryRun: false, rows: [{ row: 1, id: a.cay, price: '1' }] })],
      ['POST menu/items/:id/image', () => B_().post(`/pos/menu/items/${a.cay}/image`).attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { filename: 'x.png', contentType: 'image/png' })],
      ['DELETE menu/items/:id/image', () => B_().delete(`/pos/menu/items/${a.cay}/image`)],
      // ödeme yöntemleri
      ['GET payment-methods', () => B_().get('/pos/payment-methods').query(biz)],
      ['POST payment-methods', () => B_().post('/pos/payment-methods').send({ ...biz, kind: 'CARD', name: 'Sızma' })],
      ['PATCH payment-methods/:id', () => B_().patch(`/pos/payment-methods/${a.cash}`).send({ name: 'Sızma' })],
      // işlem kuralları, promosyonlar
      ['GET ops', () => B_().get('/pos/ops').query(biz)],
      ['PUT ops/policy', () => B_().put('/pos/ops/policy').send({ ...biz, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: [], allowedDiscountRates: [], onlyDefinedDiscounts: false })],
      ['PUT ops/rules', () => B_().put('/pos/ops/rules').send({ ...biz, rules: [{ action: 'TREAT', enabled: true, threshold: 1 }] })],
      ['PUT ops/limits', () => B_().put('/pos/ops/limits').send({ ...biz, limits: [] })],
      ['PUT ops/limits (A rolü)', () => B_().put('/pos/ops/limits').send({ ...biz, limits: [{ roleId: a.roleId, maxDiscountPercent: 90 }] })],
      ['POST ops/reasons', () => B_().post('/pos/ops/reasons').send({ ...biz, kind: 'VOID', name: 'Sızma' })],
      ['GET ops/reasons/suggestions', () => B_().get('/pos/ops/reasons/suggestions').query(biz)],
      ['GET payment-methods/usage', () => B_().get('/pos/payment-methods/usage').query(biz)],
      ['POST ops/reasons/defaults/:kind', () => B_().post('/pos/ops/reasons/defaults/VOID').query(biz).send({})],
      ['PATCH ops/reasons/:id', () => B_().patch(`/pos/ops/reasons/${a.reason}`).send({ name: 'Sızma' })],
      ['POST ops/discounts', () => B_().post('/pos/ops/discounts').send({ ...biz, name: 'Sızma', type: 'PERCENT', value: 1 })],
      ['PATCH ops/discounts/:id', () => B_().patch(`/pos/ops/discounts/${a.discount}`).send({ name: 'Sızma' })],
      ['GET ops/promotions', () => B_().get('/pos/ops/promotions').query(biz)],
      ['POST ops/promotions', () => B_().post('/pos/ops/promotions').send({ ...biz, name: 'Sızma', effectType: 'PERCENT', effectValue: 1 })],
      ['PUT ops/promotions/:id', () => B_().put(`/pos/ops/promotions/${a.promo}`).send({ name: 'Sızma', effectType: 'PERCENT', effectValue: 1 })],
      ['GET ops/log', () => B_().get('/pos/ops/log').query(biz)],
    ];
    const bad = await runAll(probes, [403, 404]);
    expect(bad).toEqual([]);
    expect(await snapshotA()).toEqual(before);
  });

  it('B’nin kendi kayıtlarına A’nın kimlikleri bağlanamaz (400/403/404, 2xx ya da 500 değil)', async () => {
    const before = await snapshotA();
    const bz = { businessId: B.businessId };
    const B_ = apiB;
    const probes: Probe[] = [
      ['B kategorisi, A rapor kategorisi/üst', () => B_().post('/pos/menu/categories').send({ ...bz, name: 'X', parentId: a.cat })],
      ['B kategorisi PATCH parentId=A', () => B_().patch(`/pos/menu/categories/${b.cat}`).send({ parentId: a.cat })],
      ['B ürünü menuCategoryId=A', () => B_().post('/pos/menu/items').send({ ...bz, name: 'X', price: 1, taxRateBp: 1000, menuCategoryId: a.cat })],
      ['B ürünü PATCH menuCategoryId=A', () => B_().patch(`/pos/menu/items/${b.item}`).send({ menuCategoryId: a.cat })],
      ['B kategori sırası A kimliğiyle', () => B_().put('/pos/menu/categories/order').send({ ...bz, ids: [a.cat, b.cat] })],
      ['B ürün sırası A kimliğiyle', () => B_().put('/pos/menu/items/order').send({ ...bz, ids: [a.cay, b.item] })],
      ['B toplu fiyat A ürünü', () => B_().put('/pos/menu/items/bulk').send({ ...bz, items: [{ id: a.cay, price: 1 }] })],
      ['B seçim grubu itemIds=A', () => B_().patch(`/pos/option-groups/${b.group}`).send({ itemIds: [a.cay] })],
      ['B seçim grubu sırası A', () => B_().put('/pos/option-groups/order').send({ ...bz, ids: [a.groupId, b.group] })],
      ['B ürününe A seçim grubu', () => B_().put(`/pos/menu/items/${b.item}/option-groups`).send({ groupIds: [a.groupId] })],
      ['B set yuvası A ürünü', () => B_().post('/pos/set-slots').send({ ...bz, name: 'X', items: [{ menuItemId: a.cay }] })],
      ['B set yuvası PATCH A ürünü', () => B_().patch(`/pos/set-slots/${b.slot}`).send({ items: [{ menuItemId: a.cay }] })],
      ['B ürününe A set yuvası', () => B_().put(`/pos/menu/items/${b.item}/set-slots`).send({ slots: [{ slotId: a.slot }] })],
      ['B set sırası A', () => B_().put('/pos/set-slots/order').send({ ...bz, ids: [a.slot, b.slot] })],
      ['B not sırası A', () => B_().put('/pos/note-presets/order').send({ ...bz, ids: [a.noteId] })],
      ['B terminali profileId=A', () => B_().patch(`/pos/terminals/${b.term.id}`).send({ profileId: a.profile })],
      ['B terminali bridgeTerminalId=A', () => B_().patch(`/pos/terminals/${b.term.id}`).send({ bridgeTerminalId: a.term.id })],
      ['B bölüm sırası A', () => B_().put('/pos/areas/order').send({ branchId: B.branchId, ids: [a.area.id, b.area] })],
      ['B promosyonu A ürün/kategori/şube', () => B_().post('/pos/ops/promotions').send({ ...bz, name: 'X', effectType: 'PERCENT', effectValue: 1, itemIds: [a.cay] })],
      ['B promosyonu A kategorisi', () => B_().post('/pos/ops/promotions').send({ ...bz, name: 'X', effectType: 'PERCENT', effectValue: 1, categoryIds: [a.cat] })],
      ['B promosyonu A şubesi', () => B_().post('/pos/ops/promotions').send({ ...bz, name: 'X', effectType: 'PERCENT', effectValue: 1, branchIds: [A.branchId] })],
      ['B promosyonu A tetik ürünü', () => B_().post('/pos/ops/promotions').send({ ...bz, name: 'X', effectType: 'PERCENT', effectValue: 1, triggerItemIds: [a.cay] })],
      ['B limitleri A rolü', () => B_().put('/pos/ops/limits').send({ ...bz, limits: [{ roleId: a.roleId, maxDiscountPercent: 10 }] })],
      ['B ops log A şubesi', () => B_().get('/pos/ops/log').query({ ...bz, branchId: A.branchId })],
      ['B personel PIN A üyesine (B şubesi)', () => B_().put(`/pos/staff/${a.cashier.membershipId}/pin`).send({ pin: '4444' })],
      ['B ödeme yöntemi closingLineId rastgele', () => B_().post('/pos/payment-methods').send({ ...bz, kind: 'CARD', name: 'X', closingLineId: randomUUID() })],
    ];
    const bad = await runAll(probes, [400, 403, 404]);
    expect(bad).toEqual([]);
    // Fiyat içe aktarma satır satır sonuç verir: A'nın ürünü "bulunamadı" sayılır, hiçbir şey değişmez.
    const imp = await B_().post('/pos/menu/price-import').send({ ...bz, dryRun: false, rows: [{ row: 1, id: a.cay, price: '1' }] }).expect(200);
    expect(imp.body.summary).toMatchObject({ changes: 0, notFound: 1 });
    expect(await snapshotA()).toEqual(before);
  });

  it('B terminali A’nın adisyon, masa, ürün ve ödeme yöntemi kimlikleriyle: 403/404 (komutlarda 400/404), A’nın adisyonu değişmez', async () => {
    const before = await snapshotA();
    const tB = kitB.terminal(b.term.deviceToken, b.term.session);
    const c = (body: Record<string, unknown>, id = b.ticket.id, version = b.ticket.version) => tB.post(`/pos/tickets/${id}/commands`).send({ clientOpId: randomUUID(), version, ...body });
    const own: Probe[] = [
      ['GET tickets/:id (A)', () => tB.get(`/pos/tickets/${a.ticket.id}`)],
      ['POST tickets/:id/commands (A adisyonu)', () => c({ type: 'ADD_ITEM', menuItemId: b.item, quantity: 1 }, a.ticket.id, a.ticket.version)],
      ['POST tickets/:id/commands PAY (A adisyonu)', () => c({ type: 'PAY', paymentMethodId: a.cash, tendered: 2_000 }, a.ticket.id, a.ticket.version)],
      ['POST tickets/:id/lock (A)', () => tB.post(`/pos/tickets/${a.ticket.id}/lock`).send({ takeover: true })],
      ['POST tickets/:id/refund-preview (A)', () => tB.post(`/pos/tickets/${a.ticket.id}/refund-preview`).send({})],
      ['POST tickets/:id/unlock (A)', () => tB.post(`/pos/tickets/${a.ticket.id}/unlock`).send({})],
      ['POST tables/:id/clean (A)', () => tB.post(`/pos/tables/${a.tables[1]}/clean`).send({})],
      ['PUT stock-outs A ürünü', () => tB.put('/pos/stock-outs').send({ menuItemId: a.cay, out: true })],
    ];
    const cmdProbes: Probe[] = [
      ['POST tickets tableId=A', () => tB.post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: a.tables[1] })],
      ['ADD_ITEM A ürünü', () => c({ type: 'ADD_ITEM', menuItemId: a.cay, quantity: 1 })],
      ['ADD_ITEM A barkodu', () => c({ type: 'ADD_ITEM', barcode: 'CAYA1' })],
      ['PAY A ödeme yöntemi', () => c({ type: 'PAY', paymentMethodId: a.cash, tendered: 1 })],
      ['MOVE_TABLE A masası', () => c({ type: 'MOVE_TABLE', tableId: a.tables[1] })],
      ['MERGE A adisyonu', () => c({ type: 'MERGE', targetTicketId: a.ticket.id })],
      ['REMOVE_LINE A satırı', () => c({ type: 'REMOVE_LINE', lineId: a.line })],
      ['SET_WAITER A üyesi', () => c({ type: 'SET_WAITER', membershipId: a.cashier.membershipId })],
      ['DISCOUNT A indirimi', () => c({ type: 'DISCOUNT', discountId: a.discount })],
    ];
    const bad = [
      ...(await runAll(own, [403, 404])),
      ...(await runAll(cmdProbes, [400, 403, 404])),
      // PIN girişi: başka hesabın kişisi bu terminalde oturum açamaz.
      ...(await runAll([['POST session A üyesi', () => kitB.terminal(b.term.deviceToken).post('/pos/session').send({ membershipId: a.cashier.membershipId, pin: '2580' })]], [401, 403, 404])),
    ];
    expect(bad).toEqual([]);
    expect(await snapshotA()).toEqual(before);
  });
});
