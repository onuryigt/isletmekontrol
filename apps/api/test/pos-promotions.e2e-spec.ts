/**
 * POS-4b: promosyon uçtan uca — elle kampanya seçimi ve kupon (APPLY_PROMOTION /
 * REMOVE_PROMOTION, POS_COUPON_INVALID nedenleri), ürün eklerken kampanya
 * seçenekleri (campaignChoices), terminal kampanya listesi, kampanya koşulları
 * (n birincil → m ikincil), gün başına saat programı ve aynı gün başlayıp
 * biten aralık, aç/kapa ve arşiv, kullanım sayacı ve ciro etkisi (bitiş özeti),
 * örnek sepet simülatörü (yazmaz), öncelik sırası, elle indirim ile happy hour
 * çakışması, şube ve sipariş türü kapsamı. Gerçek PostgreSQL ve kısıtlı rolle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';
import { deliveryKit } from './pos-delivery-kit';
import { forgetAccountLanguage } from '../src/i18n/language';
import { applyPromotions, type PromotionDef } from '../src/pos/promotions';

jest.setTimeout(120_000);

describe('POS-4b promosyonlar', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let manager: Person;
  let device: string;
  let deviceK: string;
  let sW: string;
  let sM: string;
  let sK: string;
  let kadikoyId: string;
  let burgerId: string;
  let kolaId: string;
  let kebapId: string;
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(device, sW);
  const M = () => terminal(device, sM);
  const K = () => terminal(deviceK, sK);
  const P = '/pos/ops/promotions';
  const create = async (body: Record<string, unknown>, status = 201) => (await api(A).post(P).send({ businessId: A.businessId, effectType: 'PERCENT', effectValue: 1000, ...body }).expect(status)).body;
  const list = async (includeArchived = false) => (await api(A).get(P).query({ businessId: A.businessId, ...(includeArchived ? { includeArchived: 'true' } : {}) }).expect(200)).body;
  const open = async (t: ReturnType<typeof terminal>) => (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  async function ticketWith(t: ReturnType<typeof terminal>, items: [string, number][]) {
    let tk = await open(t);
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return tk;
  }
  const pay = async (t: ReturnType<typeof terminal>, tk: { id: string; version: number; total: number }) => (await cmd(t, tk, { type: 'PAY', paymentMethodId: cash.id, amount: tk.total })).ticket;
  const err = async (t: ReturnType<typeof terminal>, tk: { id: string; version: number }, body: Record<string, unknown>) => (await t.post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: tk.version, ...body }).expect(400)).body;
  const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kampanyalı Büfe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }, { branchId: kadikoyId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${waiter.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    burgerId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Burger', price: 20_000, taxRateBp: 1000 }).expect(201)).body.id;
    kolaId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kola', price: 4_000, taxRateBp: 1000 }).expect(201)).body.id;
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    device = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    deviceK = (await pairedTerminal(A, kadikoyId, 'Kadıköy Kasa')).deviceToken;
    sW = await login(device, waiter.membershipId, '1357');
    sM = await login(device, manager.membershipId, '8642');
    sK = await login(deviceK, manager.membershipId, '8642');
  });
  // Her test kendi promosyonlarıyla: öncekiler arşive.
  beforeEach(async () => {
    for (const p of (await list()).promotions) await api(A).patch(`${P}/${p.id}`).send({ archived: true }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kullanım sayacı ve ciro etkisi: ödenmiş adisyonlardan; son 30 gün ve tüm zamanlar; günlere göre özet; bitince otomatik özet', async () => {
    const p = await create({ name: 'Burger %10', itemIds: [burgerId] });
    // Promosyonlu iki adisyon (2 burger + 1 burger), promosyonsuz bir adisyon (kola), ödenmemiş bir adisyon.
    const t1 = await pay(M(), await ticketWith(M(), [[burgerId, 2], [kolaId, 1]]));
    expect(t1.promoTotal).toBe(4_000);
    const t2 = await pay(M(), await ticketWith(M(), [[burgerId, 1]]));
    const t3 = await pay(M(), await ticketWith(M(), [[kolaId, 2]]));
    await ticketWith(M(), [[burgerId, 5]]);
    expect([t1.total, t2.total, t3.total]).toEqual([40_000, 18_000, 8_000]);
    const row = (await list()).promotions.find((x: any) => x.id === p.id);
    const expected = { tickets: 2, items: 3, discount: 6_000, revenue: 58_000, avgTicket: 29_000, avgBasketDiff: 29_000 - 8_000 };
    expect(row.stats.last30).toEqual(expected);
    expect(row.stats.allTime).toEqual(expected);
    expect(row).toMatchObject({ status: 'ACTIVE', usage: { used: 2, limit: null }, endSummary: null });
    const sum = (await api(A).get(`${P}/${p.id}/summary`).expect(200)).body;
    // İş günü iki ödeme arasında değişebilir.
    for (const key of ['tickets', 'items', 'discount', 'revenue'] as const) {
      expect(sum.days.reduce((n: number, day: Record<string, number>) => n + day[key], 0)).toBe(expected[key]);
    }
    expect(sum.promotion.stats.allTime).toEqual(expected);
    // Bitiş: bitiş tarihi geçmişe alınınca listede ve detayda özet.
    const full = (await api(A).get(`${P}/${p.id}`).expect(200)).body.promotion;
    await api(A).put(`${P}/${p.id}`).send({ name: full.name, effectType: 'PERCENT', effectValue: 1000, itemIds: [burgerId], startsAt: minutesFromNow(-60), endsAt: minutesFromNow(-1) }).expect(200);
    const ended = (await list()).promotions.find((x: any) => x.id === p.id);
    expect(ended).toMatchObject({ status: 'ENDED', statusLabel: 'Bitti', endSummary: { tickets: 2, items: 3, discount: 6_000, revenue: 58_000 } });
    expect((await api(A).get(`${P}/${p.id}`).expect(200)).body.promotion.endSummary).toEqual(ended.endSummary);
  });

  it('bağlantı kopunca kullanılacak otomatik kampanyalar: kasa aynı tutarı bulur; kupon, elle seçilen, kapalı, biten ve başka şubeninki verilmez', async () => {
    const basket = await create({ name: 'Sepet %10', minSubtotal: 50_000 });
    const branch = await create({ name: 'Merkez kola', itemIds: [kolaId], effectValue: 5000, branchIds: [A.branchId], stackable: true });
    const later = await create({ name: 'Yarın başlar', startsAt: minutesFromNow(24 * 60) });
    const limited = await create({ name: 'Bir kez', itemIds: [burgerId], usageLimit: 1, priority: 5 });
    await create({ name: 'Elle', applyMode: 'MANUAL' });
    await create({ name: 'Kuponlu', applyMode: 'COUPON', couponCode: 'GIZLI77' });
    await create({ name: 'Kapalı', active: false });
    // Bitişten sonraki 12 saatte kuyruktaki satışlar için hâlâ verilir (docs/pos-cevrimdisi.md §25).
    await create({ name: 'Biten', startsAt: minutesFromNow(-24 * 60), endsAt: minutesFromNow(-12 * 60 - 5) });
    await create({ name: 'Kadıköy', branchIds: [kadikoyId] });
    const used = await ticketWith(M(), [[burgerId, 1]]);
    expect((await pay(M(), used)).promoTotal).toBe(2_000);

    const ops = (await W().get('/pos/terminal/ops').expect(200)).body;
    const given = ops.autoPromotions;
    expect(given.timezone).toBe('Europe/Istanbul');
    expect(given.items.map((p: { id: string }) => p.id)).toEqual([limited.id, branch.id, basket.id, later.id]);
    expect(given.items.map((p: { used: number | null }) => p.used)).toEqual([1, null, null, null]);
    expect(JSON.stringify(ops)).not.toContain('GIZLI77');

    // Kasanın elindeki alanlarla aynı motor, sunucunun yazdığı tutarı vermeli.
    const menu = (await W().get('/pos/menu/terminal').expect(200)).body;
    const category = new Map<string, string | null>((menu.items as { id: string; categoryId: string | null }[]).map((i) => [i.id, i.categoryId]));
    const defs = given.items.map((p: PromotionDef & { startsAt: string | null; endsAt: string | null }) => ({
      ...p, startsAt: p.startsAt && new Date(p.startsAt), endsAt: p.endsAt && new Date(p.endsAt),
    })) as PromotionDef[];
    for (const items of [[[burgerId, 2]], [[burgerId, 2], [kolaId, 3]], [[kolaId, 1]]] as [string, number][][]) {
      const t = await ticketWith(W(), items);
      const local = applyPromotions(defs, t.lines.map((l: any) => ({
        id: l.id, menuItemId: l.menuItemId, categoryId: category.get(l.menuItemId) ?? null, quantity: l.quantity,
        unitGross: l.displayUnitPrice, gross: l.displayTotal, at: new Date(l.createdAt), excluded: !!l.treat || !!l.discount,
      })), { now: new Date(), timezone: given.timezone, orderType: t.orderType, branchId: A.branchId, hasCustomer: false,
        usage: new Map(given.items.filter((p: any) => p.used != null).map((p: any) => [p.id, p.used])) });
      expect(local.ticket.amount + [...local.lines.values()].reduce((a, l) => a + l.amount, 0)).toBe(t.promoTotal);
    }
    // Başka şubenin kasası yalnız kendininkini alır.
    expect((await K().get('/pos/terminal/ops').expect(200)).body.autoPromotions.items.map((p: { name: string }) => p.name)).toEqual(['Bir kez', 'Kadıköy', 'Sepet %10', 'Yarın başlar']);
  });

  it('elle kampanya: seçilmeden uygulanmaz; ürün eklerken kampanya seçenekleri; terminal listesi uygunluk ve nedeni; seçili kalır, koşul tutunca uygulanır; kaldırılır; onay istemez', async () => {
    const manual = await create({ name: 'Öğrenci %20', applyMode: 'MANUAL', itemIds: [burgerId], minSubtotal: 30_000, effectValue: 2000 });
    const auto = await create({ name: 'Kebap otomatik', itemIds: [kebapId] });
    let t = await open(W());
    const added = await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: burgerId });
    t = added.ticket;
    expect(t.promoTotal).toBe(0);
    // Ürün eklerken: burgeri kapsayan elle kampanya seçeneği (koşulu henüz tutmuyor, nedeniyle).
    expect(added.campaignChoices).toEqual([expect.objectContaining({ id: manual.id, name: 'Öğrenci %20', eligible: false })]);
    expect(added.campaignChoices[0].reason).toContain('Sepet 300,00 ₺');
    const kola = await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: kolaId });
    expect(kola.campaignChoices).toEqual([]);
    t = kola.ticket;
    const termList = (await W().get('/pos/terminal/promotions').query({ ticketId: t.id }).expect(200)).body.promotions;
    expect(termList).toEqual([expect.objectContaining({ id: manual.id, selected: false, eligible: false })]);
    // Otomatik promosyon elle seçilmez.
    expect((await err(W(), t, { type: 'APPLY_PROMOTION', promotionId: auto.id })).code).toBe('POS_PROMO_NOT_MANUAL');
    // Garson (yalnız satış yetkisi) seçer: onay istemez; koşul tutmuyor ama seçili kalır, nedeni görünür.
    t = (await cmd(W(), t, { type: 'APPLY_PROMOTION', promotionId: manual.id })).ticket;
    expect(t.selectedPromotionIds).toEqual([manual.id]);
    expect(t.promotions.find((n: any) => n.promotionId === manual.id)).toMatchObject({ applied: false, selected: true, mode: 'MANUAL' });
    expect((await err(W(), t, { type: 'APPLY_PROMOTION', promotionId: manual.id })).code).toBe('POS_PROMO_ALREADY_SELECTED');
    // Sepet 300 ₺'yi geçince uygulanır.
    t = (await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: kolaId, quantity: 2 })).ticket;
    expect(t.promotions.find((n: any) => n.promotionId === manual.id)).toMatchObject({ applied: true, amount: 4_000 });
    expect(t.promoTotal).toBe(4_000);
    expect((await W().get('/pos/terminal/promotions').query({ ticketId: t.id }).expect(200)).body.promotions[0]).toMatchObject({ selected: true, eligible: true, amount: 4_000 });
    const ev = (await db.query(`SELECT payload, actor_name, approval_id FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'APPLY_PROMOTION'`, [t.id])).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actor_name: 'Ali Garson', approval_id: null, payload: { promotionId: manual.id, name: 'Öğrenci %20', applyMode: 'MANUAL' } });
    t = (await cmd(W(), t, { type: 'REMOVE_PROMOTION', promotionId: manual.id })).ticket;
    expect(t).toMatchObject({ selectedPromotionIds: [], promoTotal: 0 });
    expect((await err(W(), t, { type: 'REMOVE_PROMOTION', promotionId: manual.id })).code).toBe('POS_PROMO_NOT_SELECTED');
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'REMOVE_PROMOTION'`, [t.id])).rows[0].n).toBe(1);
    // Kampanyasız ekle: seçenek gösterilir ama seçmeden eklemek indirimsiz kalır.
    const plain = await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: burgerId });
    expect(plain.campaignChoices[0]).toMatchObject({ id: manual.id, eligible: true });
    expect(plain.ticket.promoTotal).toBe(0);
  });

  it('kupon: işletmede büyük/küçük harf duyarsız tekil; hatalı, bitmiş, kapalı, sınırı dolmuş kupon 400 POS_COUPON_INVALID ve nedeni', async () => {
    const c = await create({ name: 'Hoş geldin', applyMode: 'COUPON', couponCode: 'HOSGELDIN10', usageLimit: 1 });
    expect((await create({ name: 'Kopya', applyMode: 'COUPON', couponCode: 'hosgeldin10' }, 400)).code).toBe('POS_COUPON_TAKEN');
    expect((await create({ name: 'Kodsuz', applyMode: 'COUPON' }, 400)).code).toBe('POS_PROMO_INVALID');
    expect((await create({ name: 'Kodlu otomatik', couponCode: 'X1' }, 400)).code).toBe('POS_PROMO_INVALID');
    await create({ name: 'Eski', applyMode: 'COUPON', couponCode: 'ESKI', startsAt: minutesFromNow(-120), endsAt: minutesFromNow(-60) });
    await create({ name: 'Kapalı', applyMode: 'COUPON', couponCode: 'KAPALI', active: false });
    const future = await create({ name: 'Gelecek', applyMode: 'COUPON', couponCode: 'GELECEK', startsAt: minutesFromNow(60) });
    const upcoming = (await list()).promotions.find((p: any) => p.id === future.id);
    expect(upcoming.status).toBe('SCHEDULED');
    expect(upcoming.startsInMinutes).toBeGreaterThan(0);
    let t = await ticketWith(W(), [[burgerId, 1]]);
    const reason = async (body: Record<string, unknown>) => {
      const e = await err(W(), t, { type: 'APPLY_PROMOTION', ...body });
      expect(e.code).toBe('POS_COUPON_INVALID');
      return [e.reason, e.message];
    };
    expect(await reason({ couponCode: 'YOK' })).toEqual(['NOT_FOUND', 'Kupon kodu bulunamadı.']);
    expect((await reason({ promotionId: c.id }))[0]).toBe('CODE_REQUIRED');
    expect((await reason({ couponCode: 'eski' }))[0]).toBe('EXPIRED');
    expect((await reason({ couponCode: 'Kapali' }))[0]).toBe('INACTIVE');
    expect((await reason({ couponCode: 'gelecek' }))[0]).toBe('NOT_STARTED');
    t = (await cmd(W(), t, { type: 'APPLY_PROMOTION', couponCode: 'hosGELDIN10' })).ticket;
    expect(t.selectedPromotionIds).toEqual([c.id]);
    expect(t.promoTotal).toBe(2_000);
    const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'APPLY_PROMOTION'`, [t.id])).rows[0].payload;
    expect(ev).toMatchObject({ promotionId: c.id, couponCode: 'HOSGELDIN10' });
    // Ödenmemiş adisyon sınırı doldurmaz; ödenince dolar.
    let t2 = await ticketWith(W(), [[burgerId, 1]]);
    t2 = (await cmd(W(), t2, { type: 'APPLY_PROMOTION', couponCode: 'HOSGELDIN10' })).ticket;
    await pay(W(), (await W().get(`/pos/tickets/${t.id}`).expect(200)).body);
    const t3 = await ticketWith(W(), [[burgerId, 1]]);
    const full = await err(W(), t3, { type: 'APPLY_PROMOTION', couponCode: 'HOSGELDIN10' });
    expect(full).toMatchObject({ code: 'POS_COUPON_INVALID', reason: 'LIMIT_REACHED', message: 'Kupon kullanım sınırı doldu (1/1).' });
    // Önceden seçili adisyonda da sınır dolunca uygulanmaz ve nedeni görünür.
    t2 = (await cmd(W(), t2, { type: 'SET_NOTE', lineId: t2.lines[0].id, note: 'acılı' })).ticket;
    expect(t2.promotions.find((n: any) => n.promotionId === c.id)).toMatchObject({ applied: false, text: 'Kullanım sınırı doldu (1/1).' });
    const row = (await list()).promotions.find((x: any) => x.id === c.id);
    expect(row).toMatchObject({ applyMode: 'COUPON', couponCode: 'HOSGELDIN10', usage: { used: 1, limit: 1 } });
    // Elle kampanya listesinde kuponlu promosyon yok.
    expect((await W().get('/pos/terminal/promotions').expect(200)).body.promotions).toEqual([]);
  });

  it('kampanya koşulları: 2 burger alana 1 kola %50 (tekrarlı); CONDITIONS koşulsuz olamaz', async () => {
    expect((await create({ name: 'Boş', effectType: 'CONDITIONS', effectValue: 0 }, 400)).code).toBe('POS_PROMO_INVALID');
    expect((await create({ name: 'Yarım', effectType: 'CONDITIONS', conditions: [{ title: 'x', primary: { qty: 1, itemIds: [] }, secondary: { qty: 1, itemIds: [kolaId] }, effectType: 'PERCENT', effectValue: 5000 }] }, 400)).code).toBe('POS_PROMO_INVALID');
    const p = await create({
      name: 'Burger menü',
      effectType: 'CONDITIONS',
      effectValue: 0,
      conditions: [{ title: '2 burger → 1 kola', primary: { qty: 2, itemIds: [burgerId] }, secondary: { qty: 1, itemIds: [kolaId] }, effectType: 'PERCENT', effectValue: 5000 }],
    });
    let t = await ticketWith(M(), [[burgerId, 1], [kolaId, 2]]);
    expect(t.promoTotal).toBe(0);
    expect(t.promotions.find((n: any) => n.promotionId === p.id).text).toContain('2 burger → 1 kola');
    t = (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: burgerId, quantity: 3 })).ticket;
    // 4 burger → 2 kola %50.
    expect(t.lines.find((l: any) => l.menuItemId === kolaId).promo).toEqual({ name: 'Burger menü', amount: 4_000 });
    const row = (await api(A).get(`${P}/${p.id}`).expect(200)).body.promotion;
    expect(row.conditions).toHaveLength(1);
  });

  it('gün başına saat programı; aynı gün başlayıp biten aralık kabul; liste ve detay aynı biçim', async () => {
    // Simülasyon pazartesi, ikinci program salı.
    const all = await create({ name: 'Her gün', schedule: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '00:00', end: '00:00' })) });
    const notToday = await create({ name: 'Yarın', schedule: [{ weekday: 2, start: '00:00', end: '00:00' }], stackable: true });
    expect((await create({ name: 'Bozuk', schedule: [{ weekday: 8, start: '10:00', end: '11:00' }] }, 400)).statusCode).toBe(400);
    const t = (await api(A).post(`${P}/simulate`).send({ businessId: A.businessId, at: '2026-12-14T12:00:00+03:00', lines: [{ itemId: kolaId, quantity: 1 }] }).expect(200)).body;
    expect(t.lines[0]).toMatchObject({ promotionName: 'Her gün', promo: 400 });
    expect(t.promotions.find((n: any) => n.promotionId === notToday.id)).toMatchObject({ applied: false });
    // Aynı gün başlayıp biten (yalnız tarih): o günün 00:00–23:59'u, İstanbul saatiyle.
    const same = await create({ name: 'Tek gün', startsAt: '2030-06-14', endsAt: '2030-06-14', dailyStart: '17:00', dailyEnd: '19:00' });
    const rows = (await list()).promotions;
    const row = rows.find((x: any) => x.id === same.id);
    expect(row.startsAt).toBe('2030-06-13T21:00:00.000Z');
    expect(row.endsAt).toBe('2030-06-14T20:59:59.999Z');
    expect(row.display).toEqual({ period: '14 Haz 2030 00:00 → 14 Haz 2030 23:59', hours: '17:00–19:00', days: 'Her gün' });
    expect((await api(A).get(`${P}/${same.id}`).expect(200)).body.promotion.display).toEqual(row.display);
    // Saatli aynı gün aralığı da geçerli; başı sonundan sonra olamaz.
    await create({ name: 'Öğlen', startsAt: '2030-06-14T12:00:00+03:00', endsAt: '2030-06-14T14:00:00+03:00' });
    expect((await create({ name: 'Ters', startsAt: '2030-06-14T14:00:00+03:00', endsAt: '2030-06-14T12:00:00+03:00' }, 400)).code).toBe('POS_PROMO_INVALID');
    expect(rows.find((x: any) => x.id === all.id).display.hours).toContain('Pzt tüm gün');
  });

  it('aktif/pasif tek dokunuş; arşiv ve arşivden çıkarma; liste durumları; arşivden dönen kupon kod çakışması', async () => {
    const p = await create({ name: 'Kola %10', itemIds: [kolaId] });
    const later = await create({ name: 'Sonra', startsAt: new Date(Date.now() + 90 * 60_000).toISOString() });
    await api(A).patch(`${P}/${p.id}`).send({ active: false }).expect(200);
    let rows = (await list()).promotions;
    expect(rows.find((x: any) => x.id === p.id)).toMatchObject({ active: false, status: 'INACTIVE', statusLabel: 'Pasif', activeNow: false });
    expect(rows.find((x: any) => x.id === later.id)).toMatchObject({ status: 'SCHEDULED', statusLabel: 'Zamanı gelmedi' });
    expect(rows.find((x: any) => x.id === later.id).startsInMinutes).toBeGreaterThanOrEqual(89);
    let t = await ticketWith(M(), [[kolaId, 1]]);
    expect(t.promoTotal).toBe(0);
    await api(A).patch(`${P}/${p.id}`).send({ active: true }).expect(200);
    t = (await cmd(M(), t, { type: 'SET_NOTE', lineId: t.lines[0].id, note: 'buzlu' })).ticket;
    expect(t.promoTotal).toBe(400);
    await api(A).patch(`${P}/${p.id}`).send({ archived: true }).expect(200);
    expect((await list()).promotions.map((x: any) => x.id)).not.toContain(p.id);
    const arch = (await list(true)).promotions.find((x: any) => x.id === p.id);
    expect(arch).toMatchObject({ archived: true, status: 'ARCHIVED', statusLabel: 'Arşivde' });
    await api(A).patch(`${P}/${p.id}`).send({ archived: false }).expect(200);
    expect((await list()).promotions.find((x: any) => x.id === p.id).status).toBe('ACTIVE');
    // Arşivdeki kuponun kodu yenisine verilebilir; eskisi arşivden dönerken çakışır.
    const c1 = await create({ name: 'Yaz', applyMode: 'COUPON', couponCode: 'YAZ' });
    await api(A).patch(`${P}/${c1.id}`).send({ archived: true }).expect(200);
    await create({ name: 'Yaz 2', applyMode: 'COUPON', couponCode: 'yaz' });
    expect((await api(A).patch(`${P}/${c1.id}`).send({ archived: false }).expect(400)).body.code).toBe('POS_COUPON_TAKEN');
    expect((await api(A).patch(`${P}/${randomUUID()}`).send({ active: true }).expect(404)).body.statusCode).toBe(404);
  });

  it('örnek sepet simülatörü: taslak + kayıtlı promosyonlar, kalem kalem indirim, toplamlar, nedenler; veritabanına yazmaz', async () => {
    await create({ name: 'Kayıtlı kebap %10', itemIds: [kebapId] });
    await create({ name: 'Paket %5', orderTypes: ['TAKEAWAY'], effectValue: 500, stackable: true });
    const c = await create({ name: 'Kupon %10', applyMode: 'COUPON', couponCode: 'SIM10', stackable: true, itemIds: [kolaId] });
    const before = (await db.query(`SELECT (SELECT count(*) FROM pos_promotions) AS p, (SELECT count(*) FROM pos_tickets) AS t, (SELECT count(*) FROM pos_ticket_events) AS e`)).rows[0];
    const body = {
      businessId: A.businessId,
      at: '2026-12-14T18:00:00+03:00',
      orderType: 'DINE_IN',
      hasCustomer: false,
      includeExisting: true,
      couponCodes: ['sim10', 'YOK'],
      promotion: { name: 'Taslak happy hour', effectType: 'PERCENT', effectValue: 2000, itemIds: [burgerId], dailyStart: '17:00', dailyEnd: '19:00', priority: 50 },
      lines: [{ itemId: burgerId, quantity: 2 }, { itemId: kolaId, quantity: 1, unitPrice: 5_000 }, { itemId: kebapId, quantity: 1, excluded: true }],
    };
    const r = (await api(A).post(`${P}/simulate`).send(body).expect(200)).body;
    expect(r.lines.map((l: any) => [l.name, l.gross, l.promo, l.net])).toEqual([
      ['Burger', 40_000, 8_000, 32_000],
      ['Kola', 5_000, 500, 4_500],
      ['Kebap', 30_000, 0, 30_000],
    ]);
    expect(r.totals).toMatchObject({ subtotal: 75_000, promoTotal: 8_500, total: 66_500 });
    const note = (name: string) => r.promotions.find((n: any) => n.name === name);
    expect(note('Taslak happy hour')).toMatchObject({ applied: true, amount: 8_000, draft: true });
    expect(note('Kupon %10')).toMatchObject({ applied: true, amount: 500, mode: 'COUPON', selected: true });
    expect(note('Kayıtlı kebap %10').text).toContain('elle indirim');
    expect(note('Paket %5').text).toContain('sipariş türünde');
    expect(r.coupons).toEqual([
      { code: 'sim10', valid: true, promotionId: c.id, name: 'Kupon %10' },
      { code: 'YOK', valid: false, reason: 'NOT_FOUND', message: 'Kupon kodu bulunamadı.' },
    ]);
    // Saat dışı: taslak uygulanmaz ve nedeni.
    const off = (await api(A).post(`${P}/simulate`).send({ ...body, at: '2026-12-14T20:00:00+03:00', includeExisting: false, couponCodes: [] }).expect(200)).body;
    expect(off.totals.promoTotal).toBe(0);
    expect(off.promotions).toEqual([expect.objectContaining({ name: 'Taslak happy hour', applied: false, text: expect.stringContaining('saat') })]);
    expect((await api(A).post(`${P}/simulate`).send({ ...body, promotion: { name: 'Bozuk', effectType: 'BUY_X_PAY_Y', buyQty: 2, payQty: 2 } }).expect(400)).body.code).toBe('POS_PROMO_INVALID');
    expect((await api(A).post(`${P}/simulate`).send({ ...body, lines: [{ itemId: randomUUID(), quantity: 1 }] }).expect(400)).body.code).toBe('POS_SIMULATE_INVALID');
    const after = (await db.query(`SELECT (SELECT count(*) FROM pos_promotions) AS p, (SELECT count(*) FROM pos_tickets) AS t, (SELECT count(*) FROM pos_ticket_events) AS e`)).rows[0];
    expect(after).toEqual(before);
  });

  it('kampanya notu istek dilinde döner, adisyona Türkçe kaydedilir', async () => {
    const manual = await create({ name: 'Büyük sepet', applyMode: 'MANUAL', minSubtotal: 130_000, effectValue: 1000, usageLimit: 1 });
    let t = await ticketWith(W(), [[kolaId, 1]]);
    t = (await W().post(`/pos/tickets/${t.id}/commands`).set('Accept-Language', 'en').send({ clientOpId: randomUUID(), version: t.version, type: 'APPLY_PROMOTION', promotionId: manual.id }).expect(200)).body.ticket;
    const mine = (x: any) => x.promotions.find((n: any) => n.promotionId === manual.id)?.text;
    const tr = 'Sepet 1.300,00 ₺ ve üstünde geçerli (şu an 40,00 ₺).';
    const en = 'Valid for a basket of 1.300,00 ₺ or more (now 40,00 ₺).';
    expect(mine(t)).toBe(en);
    // Başka dilde yazılan komut kaydı değiştirmez; başlıksız (eski) cihaz Türkçe görür.
    const stored = (await db.query('SELECT promo_notes FROM pos_tickets WHERE id = $1', [t.id])).rows[0].promo_notes;
    expect(stored.find((n: any) => n.promotionId === manual.id).text).toBe(tr);
    expect(mine((await W().get(`/pos/tickets/${t.id}`).expect(200)).body)).toBe(tr);
    expect(mine((await W().get('/pos/tickets').set('Accept-Language', 'en').expect(200)).body.find((x: any) => x.id === t.id))).toBe(en);
    const other = await ticketWith(W(), [[kolaId, 1]]);
    const choice = (await W().get('/pos/terminal/promotions').set('Accept-Language', 'ru').query({ ticketId: other.id }).expect(200)).body.promotions.find((x: any) => x.id === manual.id);
    expect(choice.reason).toBe('Действует при сумме от 1.300,00 ₺ (сейчас 40,00 ₺).');
    // Kapalı kampanyanın ve deneme sepetinin iletileri.
    await api(A).patch(`${P}/${manual.id}`).send({ active: false }).expect(200);
    const off = await W().post(`/pos/tickets/${other.id}/commands`).set('Accept-Language', 'de').send({ clientOpId: randomUUID(), version: other.version, type: 'APPLY_PROMOTION', promotionId: manual.id }).expect(400);
    expect(off.body).toMatchObject({ code: 'POS_PROMO_UNAVAILABLE', reason: 'INACTIVE', message: 'Büyük sepet ist derzeit ausgeschaltet.' });
    const sim = (await api(A).post(`${P}/simulate`).set('Accept-Language', 'fr').send({ businessId: A.businessId, lines: [{ itemId: kolaId, quantity: 1 }], includeExisting: false, couponCodes: ['YOKBU'],
      promotion: { name: 'Sepet', effectType: 'PERCENT', effectValue: 1000, minSubtotal: 50_000 } }).expect(200)).body;
    expect(sim.promotions[0].text).toBe('Valable à partir d’un panier de 500,00 ₺ (actuellement 40,00 ₺).');
    expect(sim.coupons[0]).toMatchObject({ reason: 'NOT_FOUND', message: 'Code coupon introuvable.' });
    // Başlık yoksa panelde hesabın dili.
    await db.query(`UPDATE accounts SET default_language = 'en', languages = ARRAY['tr','en'] WHERE id = $1`, [A.accountId]);
    forgetAccountLanguage(A.accountId);
    try {
      const plain = (await api(A).post(`${P}/simulate`).send({ businessId: A.businessId, lines: [{ itemId: kolaId, quantity: 1 }], includeExisting: false, couponCodes: ['YOKBU'] }).expect(200)).body;
      expect(plain.coupons[0].message).toBe('Coupon code not found.');
    } finally {
      await db.query(`UPDATE accounts SET default_language = 'tr' WHERE id = $1`, [A.accountId]);
      forgetAccountLanguage(A.accountId);
    }
  });

  it('simülatör düzenlenen kuponu iki kez uygulamaz, kullanımını korur ve yanlış şubeyi bildirir', async () => {
    const promotion = { name: 'Deneme', applyMode: 'COUPON', couponCode: 'INDIR', effectType: 'PERCENT', effectValue: 1000, stackable: true, usageLimit: 1 };
    const id = (await create(promotion)).id;
    const body = { businessId: A.businessId, lines: [{ itemId: kolaId, quantity: 1 }], couponCodes: ['indir'], branchId: A.branchId };
    const simulate = async (patch: object) => (await api(A).post(`${P}/simulate`).send({ ...body, ...patch }).expect(200)).body;
    expect((await simulate({ includeExisting: false })).coupons[0]).toMatchObject({ valid: false, reason: 'NOT_FOUND' });
    const draft = { excludePromotionIds: [id], promotion: { ...promotion, effectValue: 2500 } };
    const test = await simulate(draft);
    expect(test.totals.promoTotal).toBe(1000);
    expect(test.promotions).toEqual([expect.objectContaining({ draft: true, applied: true })]);
    expect((await simulate({ ...draft, promotion: { ...promotion, branchIds: [kadikoyId] } })).coupons[0]).toMatchObject({ valid: false, reason: 'WRONG_BRANCH' });
    const tk = await ticketWith(M(), [[kolaId, 1]]);
    await pay(M(), (await cmd(M(), tk, { type: 'APPLY_PROMOTION', couponCode: 'INDIR' })).ticket);
    const full = await simulate(draft);
    expect(full.totals.promoTotal).toBe(0);
    expect(full.coupons[0]).toMatchObject({ valid: false, reason: 'LIMIT_REACHED' });
    expect((await simulate({ couponCodes: [], selectedPromotionIds: [id] })).promotions).toEqual([]);
  });

  it('öncelik sırası (sürükle-bırak): ilk = en yüksek; eksik ya da yabancı kimlik 400', async () => {
    const a = await create({ name: 'A', priority: 5 });
    const b = await create({ name: 'B', priority: 1 });
    const c = await create({ name: 'C', priority: 9 });
    await api(A).put(`${P}/order`).send({ businessId: A.businessId, ids: [b.id, a.id, c.id] }).expect(200);
    const rows = (await list()).promotions;
    expect(rows.map((x: any) => x.name)).toEqual(['B', 'A', 'C']);
    expect(rows[0].priority).toBeGreaterThan(rows[1].priority);
    expect(rows[1].priority).toBeGreaterThan(rows[2].priority);
    // B en öncelikli ve birleştirilemez: kolada B uygulanır.
    const t = await ticketWith(M(), [[kolaId, 1]]);
    expect(t.lines[0].promo.name).toBe('B');
    expect((await api(A).put(`${P}/order`).send({ businessId: A.businessId, ids: [b.id, a.id] }).expect(400)).body.code).toBe('POS_PROMO_ORDER_INVALID');
    expect((await api(A).put(`${P}/order`).send({ businessId: A.businessId, ids: [b.id, a.id, c.id, randomUUID()] }).expect(400)).body.code).toBe('POS_PROMO_ORDER_INVALID');
    expect((await api(A).put(`${P}/order`).send({ businessId: A.businessId, ids: [b.id, a.id, a.id] }).expect(400)).body.code).toBe('POS_PROMO_ORDER_INVALID');
  });

  it('happy hour ile elle indirim çakışması: elle indirimli kaleme promosyon uygulanmaz ve nedeni görünür', async () => {
    const hh = await create({ name: 'Happy hour', itemIds: [kebapId], effectValue: 2000, schedule: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '00:00', end: '00:00' })) });
    let t = await ticketWith(M(), [[kebapId, 1]]);
    expect(t.lines[0].promo).toEqual({ name: 'Happy hour', amount: 6_000 });
    t = (await cmd(M(), t, { type: 'DISCOUNT', lineId: t.lines[0].id, discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' })).ticket;
    expect(t.lines[0].promo).toBeNull();
    expect(t.lines[0].discount).toMatchObject({ amount: 3_000 });
    expect(t.promotions.find((n: any) => n.promotionId === hh.id)).toMatchObject({ applied: false, text: 'Kalemlerde elle indirim ya da ikram var.' });
    expect(t.total).toBe(27_000);
  });

  it('şube ve sipariş türü kapsamı: şube dışı ve sipariş türü dışı uygulanmaz', async () => {
    const k = await create({ name: 'Kadıköy %10', branchIds: [kadikoyId], itemIds: [burgerId] });
    const dine = await create({ name: 'Masada %10', orderTypes: ['DINE_IN'], itemIds: [kolaId] });
    await create({ name: 'Gel-al %10', orderTypes: ['TAKEAWAY'], itemIds: [kebapId] });
    const here = await ticketWith(M(), [[burgerId, 1], [kolaId, 1], [kebapId, 1]]);
    expect(here.lines.map((l: any) => l.promo?.name ?? null)).toEqual([null, null, 'Gel-al %10']);
    expect(here.promotions.map((n: any) => n.promotionId)).not.toContain(k.id);
    expect(here.promotions.map((n: any) => n.promotionId)).not.toContain(dine.id);
    const there = await ticketWith(K(), [[burgerId, 1]]);
    expect(there.lines[0].promo).toEqual({ name: 'Kadıköy %10', amount: 2_000 });
    // Elle seçilen promosyon şube dışındaysa terminal listesinde yok.
    await create({ name: 'Kadıköy elle', applyMode: 'MANUAL', branchIds: [kadikoyId] });
    expect((await M().get('/pos/terminal/promotions').query({ ticketId: here.id }).expect(200)).body.promotions).toEqual([]);
    expect((await K().get('/pos/terminal/promotions').query({ ticketId: there.id }).expect(200)).body.promotions).toHaveLength(1);
  });

  it.each(['CAMPAIGN', 'HAPPY_HOUR', 'TIMED'])('D·P3/19 D·P5/22 D·P6/20 %s silinince geçmiş satışın bağı ve tutarı korunur', async kind => {
    const other = await signup(app, 'Deneme ' + kind);
    await api(other, other).put('/modules/POS').send({ enabled: true }).expect(200);
    const { id } = await create({ name: 'Deneme indirimi', kind, itemIds: [burgerId] });
    const path = P + '/' + id;
    await api(other, other).delete(path).expect(404);
    expect((await api(A).get(path).expect(200)).body.promotion.kind).toBe(kind);
    const ticket = await ticketWith(M(), [[burgerId, 1]]);
    await api(A).delete(path).expect(409);
    await pay(M(), ticket);
    const sale = async () => (await db.query(
      `SELECT t.total, t.promo_notes, l.promo_id, l.promo_name, l.promo_discount
       FROM pos_tickets t JOIN pos_ticket_lines l ON l.ticket_id = t.id AND l.account_id = t.account_id
       WHERE t.account_id = $1 AND t.id = $2 AND t.status = 'PAID'`, [A.accountId, ticket.id])).rows;
    const before = await sale();
    expect(before[0]).toMatchObject({ total: 18000, promo_id: id, promo_name: 'Deneme indirimi', promo_discount: 2000 });
    await api(A).delete(path).expect(200);
    await api(A).get(path).expect(404);
    expect((await list(true)).promotions.some((p: { id: string }) => p.id === id)).toBe(false);
    expect(await sale()).toEqual(before);
  });

  // ---- Kampanya sınırı ----

  const post = (t: ReturnType<typeof terminal>, tk: { id: string; version: number }, body: Record<string, unknown>) =>
    t.post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: tk.version, ...body });
  const payBody = (tk: { total: number }) => ({ type: 'PAY', paymentMethodId: cash.id, amount: tk.total });
  const usage = async (id: string) => (await list(true)).promotions.find((x: any) => x.id === id).usage;
  const noteOf = (tk: any, id: string) => tk.promotions.find((n: any) => n.promotionId === id);

  it('sınırı 1 olan kampanya iki kasada aynı anda ödenince yalnız biri indirim alır; öteki ödeme alınmadan yeni tutarı ve nedeni görür', async () => {
    for (let i = 0; i < 4; i++) {
      const p = await create({ name: `İlk müşteri ${i}`, itemIds: [burgerId], usageLimit: 1 });
      const [a, b] = [await ticketWith(M(), [[burgerId, 1]]), await ticketWith(K(), [[burgerId, 1]])];
      expect([a.total, b.total]).toEqual([18_000, 18_000]);
      const res = await Promise.all([post(M(), a, payBody(a)), post(K(), b, payBody(b))]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
      const lost = res.find((r) => r.status === 409)!;
      expect(lost.body).toMatchObject({ code: 'POS_PROMO_CHANGED', total: 20_000, ticket: { status: 'OPEN', total: 20_000, paidTotal: 0, promoTotal: 0, payments: [] } });
      expect(lost.body.message).toContain('200,00');
      expect(noteOf(lost.body.ticket, p.id)).toMatchObject({ applied: false, text: 'Kullanım sınırı doldu (1/1).' });
      expect(await usage(p.id)).toEqual({ used: 1, limit: 1, left: 0 });
      // Yeni tutarla ödeme geçer.
      const t = res[0].status === 409 ? M() : K();
      expect((await pay(t, lost.body.ticket)).status).toBe('PAID');
      expect(await usage(p.id)).toEqual({ used: 1, limit: 1, left: 0 });
      // Fişin geçmişinde tür adı değil, okunur yazı durur.
      const detail = (await api(A).get(`/pos-admin/tickets/${lost.body.ticket.id}`).expect(200)).body;
      expect(JSON.stringify(detail)).toContain('"label":"Kampanya hakkı bitti"');
      await api(A).patch(`${P}/${p.id}`).send({ archived: true }).expect(200);
    }
  });

  it('kısmi ödeme hakkı tutar; tekrar gönderilen istek ikinci hak yakmaz; ödeme silinince hak döner', async () => {
    const p = await create({ name: 'İki hak', itemIds: [burgerId], usageLimit: 2 });
    let a = await ticketWith(M(), [[burgerId, 1]]);
    const body = { clientOpId: randomUUID(), version: a.version, type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 5_000 };
    const [r1, r2] = await Promise.all([M().post(`/pos/tickets/${a.id}/commands`).send(body), M().post(`/pos/tickets/${a.id}/commands`).send(body)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    await M().post(`/pos/tickets/${a.id}/commands`).send(body).expect(200);
    expect(await usage(p.id)).toEqual({ used: 1, limit: 2, left: 1 });
    a = (await M().get(`/pos/tickets/${a.id}`).expect(200)).body;
    // Hakkı tutan adisyon kalanı öderken hakkını yitirmez.
    const other = await pay(M(), await ticketWith(M(), [[burgerId, 1]]));
    expect(other.promoTotal).toBe(2_000);
    expect(await usage(p.id)).toMatchObject({ used: 2, left: 0 });
    expect((await ticketWith(M(), [[burgerId, 1]])).promoTotal).toBe(0);
    a = (await cmd(M(), a, { type: 'PAYMENT_VOID', paymentId: a.payments[0].id, reason: 'Yanlış tutar' })).ticket;
    expect(await usage(p.id)).toMatchObject({ used: 1, left: 1 });
    expect(a.promoTotal).toBe(2_000);
    expect((await pay(M(), a)).status).toBe('PAID');
    expect(await usage(p.id)).toMatchObject({ used: 2, left: 0 });
  });

  it('iptal, yeniden açma ve tam iade hakkı geri verir; kısmi iade vermez; yeniden açılanın hakkı bittiyse kapanmadan yeni tutar görünür', async () => {
    const p = await create({ name: 'Tek hak', itemIds: [burgerId], usageLimit: 1 });
    // Tam iade: hak döner. Kısmi iade: dönmez.
    let t = await pay(M(), await ticketWith(M(), [[burgerId, 1], [kolaId, 1]]));
    t = (await cmd(M(), t, { type: 'REFUND', lines: [{ lineId: t.lines.find((l: any) => l.menuItemId === kolaId).id, quantity: 1 }], reason: 'Müşteri iade etti' })).ticket;
    expect(await usage(p.id)).toMatchObject({ used: 1, left: 0 });
    t = (await cmd(M(), t, { type: 'REFUND', lines: [{ lineId: t.lines.find((l: any) => l.menuItemId === burgerId).id, quantity: 1 }], reason: 'Müşteri iade etti' })).ticket;
    expect(t.refundedTotal).toBe(t.total);
    expect(await usage(p.id)).toMatchObject({ used: 0, left: 1 });
    // Yeniden açma: hak döner; başkası alırsa kapatma reddedilir ve yeni tutar görünür.
    let a = await pay(M(), await ticketWith(M(), [[burgerId, 1]]));
    expect(a.total).toBe(18_000);
    a = (await cmd(M(), a, { type: 'REOPEN', reason: 'Yanlış kapatıldı' })).ticket;
    expect(await usage(p.id)).toMatchObject({ used: 0, left: 1 });
    const b = await pay(M(), await ticketWith(M(), [[burgerId, 1]]));
    expect(b.total).toBe(18_000);
    const lost = await cmd(M(), a, { type: 'CLOSE' }, 409);
    expect(lost).toMatchObject({ code: 'POS_PROMO_CHANGED', ticket: { status: 'OPEN', total: 20_000, paidTotal: 18_000, remaining: 2_000 } });
    // İptal: ödemesi silinip iptal edilen adisyon hak tutmaz.
    let c = (await cmd(M(), b, { type: 'REOPEN', reason: 'Yanlış kapatıldı' })).ticket;
    c = (await cmd(M(), c, { type: 'PAYMENT_VOID', paymentId: c.payments[0].id, reason: 'Yanlış tutar' })).ticket;
    c = (await cmd(M(), c, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).ticket;
    expect(c.status).toBe('CANCELLED');
    expect(await usage(p.id)).toEqual({ used: 0, limit: 1, left: 1 });
  });

  it('müşteri başına sınır: tek sefer ya da N günde M kez; müşterisi belli olmayan adisyonda uygulanmaz ve nedeni yazar', async () => {
    expect((await create({ name: 'Günsüz', customerLimitDays: 7 }, 400)).code).toBe('POS_PROMO_INVALID');
    expect((await create({ name: 'Üç kez', customerLimit: 3 }, 400)).code).toBe('POS_PROMO_INVALID');
    const once = await create({ name: 'Hoş geldin', itemIds: [burgerId], customerLimit: 1 });
    const weekly = await create({ name: 'Haftada iki', itemIds: [kolaId], customerLimit: 2, customerLimitDays: 7 });
    let t = await ticketWith(M(), [[burgerId, 1], [kolaId, 1]]);
    expect(t.promoTotal).toBe(0);
    expect(noteOf(t, once.id)).toMatchObject({ applied: false, text: 'Müşteri başına sınırlı: adisyona müşteri ekleyin.' });
    const who = async (tk: any, phone: string) => (await cmd(M(), tk, { type: 'SET_CUSTOMER', customer: phone })).ticket;
    t = await who(t, '05321110001');
    expect(t.promoTotal).toBe(2_400);
    await pay(M(), t);
    // Aynı müşteri: tek seferlik bitti, haftalık bir hak kaldı.
    t = await who(await ticketWith(M(), [[burgerId, 1], [kolaId, 1]]), '05321110001');
    expect(t.promoTotal).toBe(400);
    expect(noteOf(t, once.id)).toMatchObject({ applied: false, text: 'Bu müşteri hakkını kullandı (1/1).' });
    await pay(M(), t);
    t = await who(await ticketWith(M(), [[kolaId, 1]]), '05321110001');
    expect(noteOf(t, weekly.id)).toMatchObject({ applied: false, text: 'Bu müşteri son 7 günde hakkını kullandı (2/2).' });
    // Başka müşterinin hakkı ayrıdır.
    expect((await who(await ticketWith(M(), [[burgerId, 1]]), '05321110002')).promoTotal).toBe(2_000);
    // Süre geçince haftalık hak yenilenir, tek seferlik yenilenmez.
    await db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '8 days' WHERE account_id = $1 AND status = 'PAID' AND customer_ref IS NOT NULL`, [A.accountId]);
    t = await who(await ticketWith(M(), [[burgerId, 1], [kolaId, 1]]), '05321110001');
    expect([noteOf(t, once.id).applied, noteOf(t, weekly.id).applied]).toEqual([false, true]);
    // Yarış: aynı müşteri iki kasada aynı anda.
    const [x, y] = [await who(await ticketWith(M(), [[burgerId, 1]]), '05321110003'), await who(await ticketWith(M(), [[burgerId, 1]]), '05321110003')];
    expect([x.total, y.total]).toEqual([18_000, 18_000]);
    const res = await Promise.all([post(M(), x, payBody(x)), post(M(), y, payBody(y))]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(res.find((r) => r.status === 409)!.body).toMatchObject({ code: 'POS_PROMO_CHANGED', ticket: { total: 20_000 } });
    // Hak ödemeyle yazıldıktan sonra müşteri değiştirilerek devredilemez.
    let z = await who(await ticketWith(M(), [[burgerId, 1]]), '05321110004');
    z = (await cmd(M(), z, { type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 1_000 })).ticket;
    expect((await cmd(M(), z, { type: 'SET_CUSTOMER', customer: '05321110005' }, 409)).code).toBe('POS_PROMO_CUSTOMER_FIXED');
  });

  it('müşteri başına sınır, aynı üyeyi telefonla ve kart koduyla tek kişi sayar', async () => {
    const p = await create({ name: 'Üyeye bir kez', itemIds: [burgerId], customerLimit: 1 });
    const phone = '05321119999';
    let t = (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), { type: 'SET_CUSTOMER', customer: phone })).ticket;
    await pay(M(), t);
    const ref = (await db.query(`SELECT customer_ref FROM pos_tickets WHERE id = $1`, [t.id])).rows[0].customer_ref as string;
    await db.query(`INSERT INTO loyalty_members (id, account_id, business_id, name, phone_hash, code, consent_at, created_by_name, created_at, updated_at) VALUES ($1, $2, $3, 'Üye Kişi', $4, 'UYEKOD01', now(), 'Deneme', now(), now())`, [randomUUID(), A.accountId, A.businessId, ref.slice(2)]);
    t = (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), { type: 'SET_CUSTOMER', customer: 'UYEKOD01' })).ticket;
    expect(noteOf(t, p.id)).toMatchObject({ applied: false, text: 'Bu müşteri hakkını kullandı (1/1).' });
  });

  it('kesintide yapılan işlemde sınırlı otomatik kampanya uygulanmaz ve nedeni yazar; kasanın indirimsiz aldığı nakit adisyonla tutar', async () => {
    const p = await create({ name: 'Sınırlı', itemIds: [burgerId], usageLimit: 5 });
    const auto = (await M().get('/pos/terminal/ops').expect(200)).body.autoPromotions.items.find((x: any) => x.id === p.id);
    expect(auto).toMatchObject({ usageLimit: 5, used: 0 });
    // Bağlantı varken indirim aldı, sonra kesildi: kasa indirimsiz tutarı gösterip nakit alır.
    const a = await ticketWith(M(), [[burgerId, 1]]);
    expect(a.total).toBe(18_000);
    const off = { offline: true, clientAt: new Date().toISOString() };
    const paid = (await cmd(M(), a, { type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 20_000, expectedRemaining: 20_000, ...off })).ticket;
    expect(paid).toMatchObject({ status: 'PAID', total: 20_000, promoTotal: 0 });
    expect(await usage(p.id)).toMatchObject({ used: 0, left: 5 });
    let b = await open(M());
    b = (await cmd(M(), b, { type: 'ADD_ITEM', menuItemId: burgerId, ...off })).ticket;
    expect(noteOf(b, p.id)).toMatchObject({ applied: false, offline: true, text: 'Bağlantı yokken uygulanmaz: kullanım hakkı doğrulanamıyor.' });
    // Bağlantı gelince ilk işlemde yeniden değerlendirilir.
    b = (await cmd(M(), b, { type: 'SET_NOTE', lineId: b.lines[0].id, note: 'acılı' })).ticket;
    expect(b.promoTotal).toBe(2_000);
  });

  it('paket siparişi hakkı kayıtta alır: aynı anda üç siparişten yalnız biri indirimli; iptal hakkı geri verir', async () => {
    const k = await deliveryKit(app, 'Paket şubesi');
    const p = (await k.api.post(P).send({ businessId: k.businessId, name: 'Paket sınırlı', itemIds: [k.item], effectType: 'PERCENT', effectValue: 1000, usageLimit: 1 }).expect(201)).body;
    const used = async () => (await k.api.get(P).query({ businessId: k.businessId }).expect(200)).body.promotions.find((x: any) => x.id === p.id).usage;
    const res = await Promise.all([1, 2, 3].map(() => k.t.post(`${k.root}/orders`).send(k.order())));
    expect(res.map((r) => r.status)).toEqual([201, 201, 201]);
    const rows = res.map((r) => r.body as { id: string; total: number });
    expect(rows.map((r) => r.total).sort((a, b) => a - b)).toEqual([9_000, 10_000, 10_000]);
    expect(await used()).toEqual({ used: 1, limit: 1, left: 0 });
    const id = rows.find((r) => r.total === 9_000)!.id;
    await k.act(id, 'approve');
    expect(await used()).toEqual({ used: 1, limit: 1, left: 0 });
    await k.act(id, 'cancel', { reason: 'Ürün tükendi' });
    expect(await used()).toEqual({ used: 0, limit: 1, left: 1 });
  });
});
