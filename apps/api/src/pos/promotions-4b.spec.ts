import { isLimited, activeAt, applyPromotions, formatPromoWindow, localDateRange, nextStart, PromoLine, PromotionDef, promoStatus } from './promotions';

const TZ = 'Europe/Istanbul';
/** İstanbul saatiyle (UTC+3); 14 Aralık 2026 Pazartesi. */
const at = (hhmm: string, day = 14) => new Date(`2026-12-${String(day).padStart(2, '0')}T${hhmm}:00+03:00`);

const promo = (p: Partial<PromotionDef>): PromotionDef => ({
  id: p.name ?? 'p',
  name: 'p',
  active: true,
  priority: 0,
  stackable: false,
  itemIds: [],
  categoryIds: [],
  triggerItemIds: [],
  triggerCategoryIds: [],
  triggerQty: 1,
  minSubtotal: null,
  orderTypes: [],
  branchIds: [],
  requireCustomer: false,
  startsAt: null,
  endsAt: null,
  weekdays: [],
  dailyStart: null,
  dailyEnd: null,
  effectType: 'PERCENT',
  effectValue: 1000,
  buyQty: null,
  payQty: null,
  scope: 'LINE',
  ...p,
});
const line = (id: string, unit: number, quantity = 1, extra: Partial<PromoLine> = {}): PromoLine => ({ id, menuItemId: id, categoryId: 'icecek', quantity, unitGross: unit, gross: unit * quantity, at: at('18:00'), excluded: false, ...extra });
const ctx = { now: at('18:00'), timezone: TZ, orderType: 'DINE_IN', branchId: 'b1', hasCustomer: false };

describe('POS-4b promosyon motoru: elle seçim, kupon, kullanım sınırı', () => {
  it('müşteri türüne bağlı kampanya yalnız o türde uygulanır; tür bilinmiyorsa ve kesintide uygulanmaz', () => {
    const p = promo({ name: 'Vip', customerTypeIds: ['vip'] });
    const run = (c: object) => applyPromotions([p], [line('a', 10_000)], { ...ctx, ...c });
    expect(run({ hasCustomer: true, customerTypeId: 'vip' }).lines.get('a')?.amount).toBe(1000);
    for (const customerTypeId of ['baska', null, undefined]) {
      expect(run({ hasCustomer: true, customerTypeId }).notes).toMatchObject([{ applied: false, text: 'Bu müşteri türünde geçerli değil.' }]);
    }
    expect(run({ customerTypeId: 'vip' }).notes).toMatchObject([{ applied: false, text: 'Müşteri (sadakat) tanımlı adisyonda geçerli.' }]);
    expect(run({ hasCustomer: true, customerTypeId: 'vip', offline: true }).notes).toMatchObject([{ applied: false, offline: true }]);
    expect(isLimited(p)).toBe(true);
  });

  it('kişiye özel kampanya yalnız o üyede uygulanır; üye bilinmiyorsa ve kesintide uygulanmaz', () => {
    const p = promo({ name: 'Ayşe', memberIds: ['uye'] });
    const run = (c: object) => applyPromotions([p], [line('a', 10_000)], { ...ctx, ...c });
    expect(run({ hasCustomer: true, memberId: 'uye' }).lines.get('a')?.amount).toBe(1000);
    for (const memberId of ['baska', null, undefined]) {
      // Adı başkasının adisyonunda görünmez; seçilince ya da denemede neden yazar.
      expect(run({ hasCustomer: true, memberId }).notes).toEqual([]);
      expect(run({ hasCustomer: true, memberId, offline: true }).notes).toEqual([]);
      for (const c of [{ selectedIds: [p.id] }, { explainAll: true }]) expect(run({ hasCustomer: true, memberId, ...c }).notes).toMatchObject([{ applied: false, text: 'Bu müşteriye tanımlı değil.' }]);
    }
    expect(run({ hasCustomer: true, memberId: 'uye', offline: true }).notes).toMatchObject([{ applied: false, offline: true }]);
    expect(isLimited(p)).toBe(true);
  });

  it('MANUAL/COUPON promosyon seçilmedikçe değerlendirilmez; seçilince uygulanır', () => {
    const m = promo({ name: 'Öğrenci', applyMode: 'MANUAL', effectValue: 2000 });
    expect(applyPromotions([m], [line('a', 10_000)], ctx).lines.size).toBe(0);
    expect(applyPromotions([m], [line('a', 10_000)], ctx).notes).toEqual([]);
    const r = applyPromotions([m], [line('a', 10_000)], { ...ctx, selectedIds: ['Öğrenci'] });
    expect(r.lines.get('a')!.amount).toBe(2_000);
    expect(r.notes[0]).toMatchObject({ applied: true, selected: true, mode: 'MANUAL', quantity: 1 });
  });

  it('seçili promosyon koşulu tutmuyorsa uygulanmaz ama nedeni görünür (şube, sipariş türü, kapsam, pasif)', () => {
    const base = { applyMode: 'MANUAL', effectValue: 1000 } as const;
    const sel = (p: PromotionDef, c = {}) => applyPromotions([p], [line('a', 10_000)], { ...ctx, selectedIds: [p.id], ...c }).notes[0];
    expect(sel(promo({ ...base, name: 'Ş', branchIds: ['b2'] }))).toMatchObject({ applied: false, text: 'Bu şubede geçerli değil.' });
    expect(sel(promo({ ...base, name: 'T', orderTypes: ['TAKEAWAY'] })).text).toContain('sipariş türünde geçerli değil');
    expect(sel(promo({ ...base, name: 'K', itemIds: ['yok'] })).text).toContain('kapsamdaki ürün yok');
    expect(sel(promo({ ...base, name: 'P', active: false })).text).toContain('kapalı');
    expect(sel(promo({ ...base, name: 'H', dailyStart: '20:00', dailyEnd: '22:00' })).text).toContain('saat');
  });

  it('ücretsiz ürün: kapsamdaki en ucuz tek adet bedava; kodunu yitiren kupon uygulanmaz', () => {
    const p = promo({ name: 'Bedava', applyMode: 'COUPON', effectType: 'FREE_ITEM', effectValue: 0, itemIds: ['a', 'b'] });
    const c = { ...ctx, selectedIds: ['Bedava'] };
    const r = applyPromotions([p], [line('a', 10_000), line('b', 4_000, 3), line('c', 1_000)], c);
    expect([...r.lines].map(([id, l]) => [id, l.amount])).toEqual([['b', 4_000]]);
    expect(r.notes[0]).toMatchObject({ applied: true, amount: 4_000, quantity: 1, free: true });
    expect(applyPromotions([p], [line('c', 1_000)], c).notes[0]).toMatchObject({ applied: false });
    // Birleşen kampanya satırın kimliğini alamaz: ikram raporu bedava ürünü bu kimlikten tanır.
    const both = applyPromotions([{ ...p, stackable: true, priority: 1 }, promo({ name: 'Yüzde', stackable: true, itemIds: ['b'] })], [line('b', 4_000, 2)], c);
    expect(both.lines.get('b')).toMatchObject({ amount: 4_400, promotionId: 'Bedava', name: 'Bedava + Yüzde' });
    const lost = applyPromotions([p], [line('a', 10_000)], { ...c, lostCoupons: ['Bedava'] });
    expect(lost.lines.size).toBe(0);
    expect(lost.notes[0].text).toContain('Kupon kodunun süresi doldu');
  });

  it('kullanım sınırı dolunca uygulanmaz ve nedeni yazılır', () => {
    const p = promo({ name: 'İlk 2', usageLimit: 2 });
    expect(applyPromotions([p], [line('a', 10_000)], { ...ctx, usage: new Map([['İlk 2', 1]]) }).lines.size).toBe(1);
    const r = applyPromotions([p], [line('a', 10_000)], { ...ctx, usage: new Map([['İlk 2', 2]]) });
    expect(r.lines.size).toBe(0);
    expect(r.notes[0]).toMatchObject({ applied: false, text: 'Kullanım sınırı doldu (2/2).' });
  });

  it('adisyon ve kalem kampanyaları aynı kuruşu ikinci kez sayaçta göstermez', () => {
    const first = promo({ scope: 'TICKET', name: 'Adisyon', priority: 2, effectValue: 8000, stackable: true });
    const second = promo({ effectType: 'BUY_X_PAY_Y', buyQty: 2, payQty: 1, name: 'İki al', stackable: true });
    const result = applyPromotions([first, second], [line('a', 1000, 2)], ctx);
    expect(result.ticket.amount).toBe(1600);
    expect(result.lines.get('a')?.amount).toBe(400);
    expect(result.notes.map((n) => n.amount)).toEqual([1600, 400]);
    expect(applyPromotions([{ ...first, stackable: false }, second], [line('a', 1000, 2)], ctx).lines.size).toBe(0);
    const two = applyPromotions([first, { ...first, name: 'İkinci', id: 'iki', priority: 1 }], [line('a', 1000)], ctx);
    expect(two.ticket.amount).toBe(960);
  });

  it('otomatik promosyonda şube/kanal dışı sessizdir; explainAll (simülatör) nedenini yazar', () => {
    const p = promo({ name: 'Masa', orderTypes: ['DINE_IN'] });
    expect(applyPromotions([p], [line('a', 10_000)], { ...ctx, orderType: 'TAKEAWAY' }).notes).toEqual([]);
    expect(applyPromotions([p], [line('a', 10_000)], { ...ctx, orderType: 'TAKEAWAY', explainAll: true }).notes[0].text).toContain('sipariş türünde');
  });
});

describe('POS-4b kampanya koşulları (n birincil → m ikincil)', () => {
  const cond = (o: object = {}) => ({ title: '2 burger → 1 kola', primary: { qty: 2, itemIds: ['burger'], categoryIds: [] }, secondary: { qty: 1, itemIds: ['kola'], categoryIds: [] }, effectType: 'PERCENT', effectValue: 5000, ...o });
  const camp = (conditions: object[], o: Partial<PromotionDef> = {}) => promo({ name: 'Kamp', effectType: 'CONDITIONS', effectValue: 0, conditions, ...o });

  it('hedef ürün yoksa saat uyarısı vermez', () => {
    const result = applyPromotions([camp([cond()])], [line('burger', 20000, 2)], ctx);
    expect(result.notes[0].text).toContain('İndirim uygulanacak ürün');
  });

  it('2 burger alana 1 kola %50; tekrar eder (4 burger → 2 kola); yetmezse nedeni', () => {
    const lines = (b: number, k: number) => [line('burger', 20_000, b), line('kola', 4_000, k)];
    expect(applyPromotions([camp([cond()])], lines(2, 1), ctx).lines.get('kola')!.amount).toBe(2_000);
    expect(applyPromotions([camp([cond()])], lines(4, 3), ctx).lines.get('kola')!.amount).toBe(4_000);
    const r = applyPromotions([camp([cond()])], lines(1, 1), ctx);
    expect(r.lines.size).toBe(0);
    expect(r.notes[0].text).toContain('2 burger → 1 kola');
  });

  it('aynı kategoride birincil ve ikincil: aynı adet iki kez sayılmaz (2 bira al 1 bira %50 için 3 bira gerekir)', () => {
    const c = cond({ title: '2+1 bira', primary: { qty: 2, itemIds: [], categoryIds: ['bira'] }, secondary: { qty: 1, itemIds: [], categoryIds: ['bira'] } });
    const b = (q: number) => [line('icecek-a', 10_000, q, { categoryId: 'bira' })];
    expect(applyPromotions([camp([c])], b(2), ctx).lines.size).toBe(0);
    expect(applyPromotions([camp([c])], b(3), ctx).lines.get('icecek-a')!.amount).toBe(5_000);
    expect(applyPromotions([camp([c])], b(6), ctx).lines.get('icecek-a')!.amount).toBe(10_000);
  });

  it('kampanya başına birden çok koşul; tutar ve sabit fiyat etkisi; en ucuz ikincil indirim alır', () => {
    const c1 = cond({ title: 'Burger → kola', effectType: 'AMOUNT', effectValue: 1_000, primary: { qty: 1, itemIds: ['burger'], categoryIds: [] } });
    const c2 = cond({ title: 'Pizza → tatlı 50 ₺', primary: { qty: 1, itemIds: ['pizza'], categoryIds: [] }, secondary: { qty: 1, itemIds: [], categoryIds: ['tatli'] }, effectType: 'FIXED_PRICE', effectValue: 5_000 });
    const r = applyPromotions(
      [camp([c1, c2])],
      [line('burger', 20_000), line('kola', 4_000), line('pizza', 30_000), line('sufle', 12_000, 1, { categoryId: 'tatli' }), line('baklava', 9_000, 1, { categoryId: 'tatli' })],
      ctx,
    );
    expect(r.lines.get('kola')!.amount).toBe(1_000);
    expect(r.lines.get('baklava')!.amount).toBe(4_000);
    expect(r.lines.has('sufle')).toBe(false);
    expect(r.notes[0]).toMatchObject({ applied: true, amount: 5_000, quantity: 2 });
  });

  it('elle indirimli ikincil kalem kampanya almaz; eski tek koşullu kayıtlar aynen çalışır', () => {
    expect(applyPromotions([camp([cond()])], [line('burger', 20_000, 2), line('kola', 4_000, 1, { excluded: true })], ctx).lines.size).toBe(0);
    const old = promo({ name: 'Eski', itemIds: ['kola'], triggerItemIds: ['burger'], effectValue: 5000 });
    expect(applyPromotions([old], [line('kola', 4_000), line('burger', 20_000)], ctx).lines.get('kola')!.amount).toBe(2_000);
  });
});

describe('POS-4b gün başına saat programı ve tarih aralığı', () => {
  it('schedule doluysa weekdays/dailyStart/dailyEnd yerine geçer; gün başına ayrı saat', () => {
    // Pazartesi 17–19, Cuma 22–02 (gece yarısını aşar: Cumartesi 01:30 Cuma programıdır).
    const p = { startsAt: null, endsAt: null, weekdays: [3], dailyStart: '09:00', dailyEnd: '10:00', schedule: [{ weekday: 1, start: '17:00', end: '19:00' }, { weekday: 5, start: '22:00', end: '02:00' }] };
    expect(activeAt(p, at('18:00', 14), TZ)).toBe(true);
    expect(activeAt(p, at('09:30', 16), TZ)).toBe(false); // Çarşamba: eski alanlar yok sayılır
    expect(activeAt(p, at('23:00', 18), TZ)).toBe(true);
    expect(activeAt(p, at('01:30', 19), TZ)).toBe(true);
    expect(activeAt(p, at('01:30', 15), TZ)).toBe(false);
    // Başı ve sonu aynı: o gün tüm gün.
    expect(activeAt({ ...p, schedule: [{ weekday: 2, start: '00:00', end: '00:00' }] }, at('03:00', 15), TZ)).toBe(true);
  });

  it('aynı gün başlayıp biten tarih aralığı: yalnız tarih verilirse şubenin saat diliminde günün başı ve sonu', () => {
    const r = localDateRange('2026-12-14', '2026-12-14', TZ);
    expect(r.startsAt!.toISOString()).toBe('2026-12-13T21:00:00.000Z');
    expect(r.endsAt!.toISOString()).toBe('2026-12-14T20:59:59.999Z');
    const p = { startsAt: r.startsAt, endsAt: r.endsAt, weekdays: [], dailyStart: '17:00', dailyEnd: '19:00' };
    expect(activeAt(p, at('18:00', 14), TZ)).toBe(true);
    expect(activeAt(p, at('18:00', 15), TZ)).toBe(false);
    // Saatli değer olduğu gibi kalır.
    expect(localDateRange('2026-12-14T10:00:00+03:00', null, TZ).startsAt!.toISOString()).toBe('2026-12-14T07:00:00.000Z');
  });

  it('liste ve detay aynı biçimleyici: Europe/Istanbul (UTC+3) yerel saat, saat yoksa "Tüm gün"', () => {
    const p = { startsAt: new Date('2026-12-13T21:30:00Z'), endsAt: new Date('2026-12-14T20:59:00Z'), weekdays: [1, 5], dailyStart: null, dailyEnd: null, schedule: null };
    const w = formatPromoWindow(p, TZ);
    expect(w.period).toBe('14 Ara 2026 00:30 → 14 Ara 2026 23:59');
    expect(w.hours).toBe('Tüm gün');
    expect(w.days).toBe('Pzt, Cum');
    expect(formatPromoWindow({ ...p, dailyStart: '22:00', dailyEnd: '02:00' }, TZ).hours).toBe('22:00–02:00');
    expect(formatPromoWindow({ ...p, schedule: [{ weekday: 5, start: '22:00', end: '02:00' }, { weekday: 1, start: '17:00', end: '19:00' }] }, TZ).hours).toBe('Pzt 17:00–19:00 · Cum 22:00–02:00');
    expect(formatPromoWindow({ ...p, startsAt: null, endsAt: null }, TZ).period).toBe('Süresiz');
  });
});

describe('POS-4b liste durumu', () => {
  const now = at('12:00', 14);
  const base = { active: true, archivedAt: null, startsAt: null, endsAt: null, weekdays: [] as number[], dailyStart: null, dailyEnd: null, schedule: null };
  it('etkin şimdi / zamanı gelmedi (başlamasına kalan dakika) / bitti / pasif / arşivde', () => {
    expect(promoStatus(base, now, TZ)).toEqual({ status: 'ACTIVE', startsInMinutes: null });
    expect(promoStatus({ ...base, startsAt: at('14:30', 14) }, now, TZ)).toEqual({ status: 'SCHEDULED', startsInMinutes: 150 });
    expect(promoStatus({ ...base, dailyStart: '17:00', dailyEnd: '19:00' }, now, TZ)).toEqual({ status: 'SCHEDULED', startsInMinutes: 300 });
    // Bugün Pazartesi; yalnız Çarşamba 10:00–11:00: 46 saat sonra.
    expect(promoStatus({ ...base, schedule: [{ weekday: 3, start: '10:00', end: '11:00' }] }, now, TZ)).toEqual({ status: 'SCHEDULED', startsInMinutes: 46 * 60 });
    expect(promoStatus({ ...base, endsAt: at('11:00', 14) }, now, TZ).status).toBe('ENDED');
    expect(promoStatus({ ...base, active: false }, now, TZ).status).toBe('INACTIVE');
    expect(promoStatus({ ...base, archivedAt: now }, now, TZ).status).toBe('ARCHIVED');
    expect(nextStart({ ...base, dailyStart: '22:00', dailyEnd: '02:00' }, at('01:00', 14), TZ)!.getTime()).toBe(at('01:00', 14).getTime());
  });
});
