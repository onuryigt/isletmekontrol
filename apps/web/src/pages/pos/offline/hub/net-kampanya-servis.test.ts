import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Ticket, TicketCommand } from '../../../../lib/pos';
import type { OpsPolicy } from '../../../../lib/posTicketOps';
import { trackPriceLifetime, type PriceRules } from '../../automaticPricing';
import { applyOptimistic } from '../../ticketModel';
import { amountsOf } from '../../payment/paymentModel';
import { OfflineRuntime } from '../runtime';
import { autoPromo, autoService, NO_SERVICE } from './fiyatOrnekleri';
import { payStale } from './server';
import { amounts, groups, items, type Op, pending, type Row, rulesOf, seen, serverPrice, serverTicket, type Terms, tills } from './sunucuModeli';

/**
 * Kesintide otomatik kampanya ve otomatik servis bedeli, tek kasada ve ana kasa +
 * ikinci kasada. Her örnekte hem elle hesaplanan tutar yazılıdır hem de sunucunun
 * kendi dosyalarından gelen sonuçla karşılaştırılır.
 */
const NOW = '2026-12-21T15:30:00.000Z'; // Pazartesi, İstanbul 18:30
beforeEach(() => void vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const op = (cmd: TicketCommand, at = NOW): Op => ({ cmd, at });
const add = (menuItemId: string, quantity = 1, at = NOW) => op({ type: 'ADD_ITEM', menuItemId, quantity }, at);
const remove = (lineId: string) => op({ type: 'REMOVE_LINE', lineId });
const setQty = (lineId: string, quantity: number) => op({ type: 'SET_QUANTITY', lineId, quantity });
const guests = (guestCount: number) => op({ type: 'SET_INFO', guestCount });
const row = (id: string, item: string, qty = 1, over: Partial<Row> = {}): Row => ({ id, item, unit: items.get(item)!.price, qty, tax: items.get(item)!.taxRateBp, at: NOW, sent: true, ...over });
const tost = row('T', 'tost'); // 100,00
const cay = row('C', 'cay'); // 20,00

/** Bütün kasalar aynı kesin tutarı görür; ana kasa yalnız o tutarı kabul eder. */
function expectNet(base: Ticket, ops: Op[], rules: PriceRules | null, total: number, want?: object) {
  const t = tills(base, ops, rules);
  const remaining = total - (base.paidTotal ?? 0);
  expect(t.hub.ticket).toMatchObject({ net: total, total, remaining });
  expect(t.hub.ticket).not.toHaveProperty('priceIncomplete');
  for (const [name, view] of Object.entries({ own: t.own, second: t.second, secondOwn: t.secondOwn })) {
    expect(view.localPriceIssue, name).toBeUndefined();
    expect(amountsOf(view).remaining, name).toBe(remaining);
    expect(seen(view), name).toMatchObject({ total, ...want });
  }
  expect(payStale({ amount: remaining, expectedRemaining: remaining }, t.hub)).toBeNull();
  expect(payStale({ amount: 1, expectedRemaining: remaining + 1 }, t.hub)).toMatch(/Hesap değişmiş/);
  return t;
}
/** Net doğrulanmadı: hiçbir kasada ödeme açılmaz. */
function expectStopped(base: Ticket, ops: Op[], rules: PriceRules | null) {
  const t = tills(base, ops, rules);
  expect(t.hub.ticket.priceIncomplete).toBe(true);
  expect(t.hub.ticket).not.toHaveProperty('net');
  expect(t.hub.ticket).not.toHaveProperty('remaining');
  expect(payStale({ amount: 1 }, t.hub)).toMatch(/Para almayın/);
  expect([t.own, t.second, t.secondOwn].map((v) => v.localPriceIssue)).toEqual(['INCOMPLETE', 'INCOMPLETE', 'INCOMPLETE']);
}
/** Sunucunun hesabı elle yazılan tutarla aynı ve bütün kasalar ikisini de tutturur. */
function expectServer(rows: Row[], terms: Terms, defs: ReturnType<typeof autoPromo>[], ops: Op[], total: number, timezone?: string) {
  const want = amounts(serverPrice(rows, terms, defs, ops, timezone));
  expect(want.total).toBe(total);
  return expectNet(serverTicket(rows, terms, defs), ops, rulesOf(defs, NO_SERVICE, timezone), total, want);
}

describe('kesintide açılan masada otomatik servis bedeli', () => {
  async function opened(rules: PriceRules | null, spec: { tableId?: string; guestCount?: number }) {
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(async () => { throw new TypeError('Failed to fetch'); }), getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
    try {
      await rt.outbox.ready;
      rt.setStaff({ membershipId: 'm-ayse', name: 'Ayşe' });
      rt.notePricing(rules);
      return await rt.openLocal(spec);
    } finally {
      rt.stop();
    }
  }
  const table = { tableId: 'm1' };

  it.each<[string, OpsPolicy, { tableId?: string; guestCount?: number }, Op[], number, number]>([
    ['sabit: 100,00 + 7,50', autoService('FIXED', 750), table, [add('tost')], 750, 10_750],
    ['yüzde: 120,00 + %10', autoService('PERCENT', 1000), table, [add('tost'), add('cay')], 1_200, 13_200],
    ['yüzde yukarı yuvarlanır: 3,33 × %12,5 = 0,41625 → 0,42', autoService('PERCENT', 1250), table, [add('simit')], 42, 375],
    ['yüzde aşağı yuvarlanır: 3,33 × %10 = 0,333 → 0,33', autoService('PERCENT', 1000), table, [add('simit')], 33, 366],
    ['3,33 × 3 × %5 = 0,4995 → 0,50', autoService('PERCENT', 500), table, [add('simit', 3)], 50, 1_049],
    ['kişi başı: 100,00 + 3 × 5,00', autoService('PER_GUEST', 500), { ...table, guestCount: 3 }, [add('tost')], 1_500, 11_500],
    ['kişi başı, sayı sonradan girildi: 100,00 + 4 × 5,00', autoService('PER_GUEST', 500), table, [add('tost'), guests(4)], 2_000, 12_000],
    ['kişi sayısı değişti: 100,00 + 2 × 5,00', autoService('PER_GUEST', 500), { ...table, guestCount: 5 }, [add('tost'), guests(2)], 1_000, 11_000],
    ['paket ve gel-al muaf: hızlı satışta eklenmez', autoService('PERCENT', 1000, ['DINE_IN']), {}, [add('tost')], 0, 10_000],
    ['yalnız gel-al: hızlı satışta eklenir', autoService('PERCENT', 1000, ['TAKEAWAY']), {}, [add('tost')], 1_000, 11_000],
    ['yalnız gel-al: masa muaf', autoService('PERCENT', 1000, ['TAKEAWAY', 'DELIVERY']), table, [add('tost')], 0, 10_000],
    ['otomatik değilse eklenmez', { ...autoService('PERCENT', 1000), serviceChargeAuto: false }, table, [add('tost')], 0, 10_000],
    ['değeri sıfırsa eklenmez', autoService('PERCENT', 0), table, [add('tost')], 0, 10_000],
    ['türü yoksa eklenmez', { ...autoService('NONE', 1000) }, table, [add('tost')], 0, 10_000],
  ])('%s', async (_, policy, spec, ops, serviceChargeTotal, total) => {
    const rules = rulesOf([], policy);
    const base = await opened(rules, spec);
    expect(base.orderType).toBe(spec.tableId ? 'DINE_IN' : 'TAKEAWAY');
    if (!serviceChargeTotal) expect(base.serviceCharge).toBeUndefined();
    const service = serviceChargeTotal ? { type: policy.serviceChargeType as 'FIXED', value: policy.serviceChargeValue } : null;
    const want = amounts(serverPrice([], { orderType: base.orderType, guests: spec.guestCount, service }, [], ops));
    expect(want).toMatchObject({ serviceChargeTotal, total });
    expectNet(base, ops, rules, total, want);
  });

  it('kişi başı bedelde kişi sayısı yoksa ödeme açılmaz', async () => {
    const rules = rulesOf([], autoService('PER_GUEST', 500));
    const base = await opened(rules, table);
    expect(base.needsGuestCount).toBe(true);
    const t = tills(base, [add('tost')], rules);
    expect([t.own.needsGuestCount, t.second.needsGuestCount, t.secondOwn.needsGuestCount]).toEqual([true, true, true]);
    expect(t.hub.ticket).not.toHaveProperty('net');
    expect(payStale({ amount: 10_000, expectedRemaining: 10_000 }, t.hub)).toMatch(/Para almayın/);
  });

  it('kampanya servis bedelinden önce düşer: 120,00 − %10 = 108,00 + %10', async () => {
    const defs = [autoPromo({ scope: 'TICKET', minSubtotal: 12_000 })];
    const rules = rulesOf(defs, autoService('PERCENT', 1000));
    const base = await opened(rules, table);
    const ops = [add('tost'), add('cay')];
    expectNet(base, ops, rules, 11_880, amounts(serverPrice([], { service: { type: 'PERCENT', value: 1000 } }, defs, ops)));
  });

  it.each([['kurallar hiç gelmedi', null], ['eski sunucu: kampanya alanı yok', { policy: autoService('FIXED', 750) }]] as const)('%s: masa açılır, ürün eklenir, ödeme açılmaz', async (_, rules) => {
    expectStopped(await opened(rules, table), [add('tost')], rules);
  });
});

describe('kampanya eşiği', () => {
  const from = (minSubtotal: number, over = {}) => [autoPromo({ scope: 'TICKET', minSubtotal, ...over })];
  it.each<[string, number, Row[], Op[], number]>([
    ['bir kuruş altında: 120,00 < 120,01', 12_001, [tost], [add('cay')], 12_000],
    ['tam eşikte: 120,00 − %10', 12_000, [tost], [add('cay')], 10_800],
    ['bir kuruş üstünde: 120,00 > 119,99', 11_999, [tost], [add('cay')], 10_800],
    ['kesintide eşik geçildi: 220,00 − %10', 12_001, [tost, cay], [add('tost')], 19_800],
    ['adet artınca geçildi: 140,00 − %10', 12_001, [tost, cay], [setQty('C', 2)], 12_600],
    ['ürün silinince eşiğin altına dönüldü: indirim kalkar', 12_000, [tost, cay], [remove('C')], 10_000],
    ['adet azalınca eşiğin altına dönüldü', 12_000, [tost, row('C', 'cay', 2)], [setQty('T', 0)], 4_000],
    ['geçildi, silinince geri dönüldü, yeniden geçildi', 12_000, [tost, cay], [remove('C'), add('tost')], 18_000],
  ])('%s', (_, min, rows, ops, total) => void expectServer(rows, {}, from(min), ops, total));

  it('eşik kalem indiriminden önceki tutara bakar: 100,00 − 15,00 + 20,00 iken brüt 120,00', () => {
    const rows = [{ ...tost, discount: { type: 'AMOUNT' as const, value: 1_500, maxAmount: null } }];
    // Elle indirimli kalem kampanya almaz: yalnız çaydan %10.
    expectServer(rows, {}, from(12_000), [add('cay')], 10_300);
  });

  it('kalem kampanyasında eşik geçilip silinince kalemlerin neti de geri döner', () => {
    const defs = from(12_000, { scope: 'LINE', itemIds: ['tost'] });
    const base = serverTicket([tost, cay], {}, defs);
    expect(base.lines.map((l) => l.netTotal)).toEqual([9_000, 2_000]);
    const t = expectServer([tost, cay], {}, defs, [remove('C')], 10_000);
    expect(t.hub.ticket.lines.map((l) => [l.net, l.promo ?? 0])).toEqual([[10_000, 0]]);
    expect(t.own.lines.map((l) => [l.netTotal, l.promo])).toEqual([[10_000, null]]);
  });
});

describe('kampanya sınırları', () => {
  it('indirim tutarı ürünün fiyatını aşmaz: çayda 50,00 indirim yalnız 20,00 düşer', () => {
    expectServer([tost], {}, [autoPromo({ effectType: 'AMOUNT', effectValue: 5_000, itemIds: ['cay'] })], [add('cay')], 10_000);
  });
  it('elle indirimin tavanı kampanyadan sonra uygulanır: 120,00 − %10 = 108,00; %50 = 54,00, tavan 20,00', () => {
    expectServer([tost], { discount: { type: 'PERCENT', value: 5000, maxAmount: 2_000 } }, [autoPromo({ scope: 'TICKET' })], [add('cay')], 8_800);
  });
  it('elle indirimin tavanı aşılmıyorsa yüzde aynen uygulanır: 108,00 − %50', () => {
    expectServer([tost], { discount: { type: 'PERCENT', value: 5000, maxAmount: 5_400 } }, [autoPromo({ scope: 'TICKET' })], [add('cay')], 5_400);
  });

  it.each([
    ['dolmuş', 5, 12_000],
    ['aşılmış', 6, 12_000],
    ['bir hak kalmış', 4, 10_800],
  ] as const)('kullanım sınırı %s (sınır 5, kullanım %i)', (_, used, total) => {
    expectServer([tost], {}, [autoPromo({ scope: 'TICKET', usageLimit: 5, used })], [add('cay')], total);
  });
  it.each([null, undefined, -1, 1.5])('sınırlı kampanyada kullanım bilgisi bozuksa (%s) ödeme açılmaz', (used) => {
    const defs = [autoPromo({ scope: 'TICKET', usageLimit: 5, used: used as null })];
    expectStopped(serverTicket([tost]), [add('cay')], rulesOf(defs));
  });

  it('müşteri isteyen kampanya yalnız müşterili adisyonda; müşteriyi bilmeyen ikinci kasa ana kasanın henüz görmediği eklemesinde durur', () => {
    const defs = [autoPromo({ scope: 'TICKET', requireCustomer: true })];
    for (const [customer, total] of [['Ali V.', 10_800], [undefined, 12_000]] as const) {
      const ops = [add('cay')];
      expect(serverPrice([tost], { customer }, defs, ops).price.total).toBe(total);
      const t = tills(serverTicket([tost], { customer }, defs), ops, rulesOf(defs));
      expect([t.own.total, t.hub.ticket.net, t.second.total, t.secondOwn.total]).toEqual([total, total, total, total]);
      expect([t.own.localPriceIssue, t.second.localPriceIssue, t.secondOwn.localPriceIssue]).toEqual([undefined, undefined, undefined]);
      expect(applyOptimistic(t.second, pending([add('cay')]), items, groups, rulesOf(defs))?.localPriceIssue).toBe('INCOMPLETE');
    }
  });

  it('sipariş türü kampanyayı ayırır; masa kampanyası hızlı satışa uygulanmaz', () => {
    const defs = [autoPromo({ scope: 'TICKET', orderTypes: ['DINE_IN'] })];
    expectServer([tost], { orderType: 'DINE_IN' }, defs, [add('cay')], 10_800);
    expectServer([tost], { orderType: 'TAKEAWAY' }, defs, [add('cay')], 12_000);
  });
});

describe('kampanyanın saati şubenin saat dilimindedir', () => {
  /** İkinci kasanın kendi kuyruğu dışarıda: yayında kalemin saati yoktur (aşağıdaki son teste bakın). */
  function expectTimed(rows: Row[], defs: ReturnType<typeof autoPromo>[], ops: Op[], total: number, timezone = 'Europe/Istanbul') {
    const want = amounts(serverPrice(rows, {}, defs, ops, timezone));
    expect(want.total).toBe(total);
    const t = tills(serverTicket(rows, {}, defs), ops, rulesOf(defs, NO_SERVICE, timezone));
    expect(t.hub.ticket.net).toBe(total);
    expect(t.own.localPriceIssue).toBeUndefined();
    expect(t.second.localPriceIssue).toBeUndefined();
    expect(seen(t.own)).toEqual(want);
    expect(seen(t.second)).toEqual(want);
  }
  const happy = [autoPromo({ effectValue: 5000, itemIds: ['cay'], dailyStart: '17:00', dailyEnd: '18:00' })];

  it.each([
    ['17:00 (başlangıç dahil)', '2026-12-21T14:00:00.000Z', 11_000],
    ['17:59', '2026-12-21T14:59:59.000Z', 11_000],
    ['18:00 (bitiş hariç)', '2026-12-21T15:00:00.000Z', 12_000],
    ['16:59', '2026-12-21T13:59:59.000Z', 12_000],
    // UTC saati 17:30 olsa da İstanbul'da 20:30.
    ['20:30', '2026-12-21T17:30:00.000Z', 12_000],
  ])('İstanbul saatiyle %s eklenen çay', (_, at, total) => expectTimed([tost], happy, [add('cay', 1, at)], total));

  it('aynı an başka saat diliminde farklı sonuç verir: Berlin 17:30, İstanbul 19:30', () => {
    const ops = [add('cay', 1, '2026-12-21T16:30:00.000Z')];
    expectTimed([tost], happy, ops, 11_000, 'Europe/Berlin');
    expectTimed([tost], happy, ops, 12_000, 'Europe/Istanbul');
  });

  it('gün de yereldir: UTC pazar 21:30, İstanbul pazartesi 00:30', () => {
    expectTimed([tost], [autoPromo({ effectValue: 5000, itemIds: ['cay'], weekdays: [1] })], [add('cay', 1, '2026-12-20T21:30:00.000Z')], 11_000);
    expectTimed([tost], [autoPromo({ effectValue: 5000, itemIds: ['cay'], weekdays: [7] })], [add('cay', 1, '2026-12-20T21:30:00.000Z')], 12_000);
  });

  it('adisyon kampanyası ekran saatini değil son işlem anını kullanır', () => {
    const at = '2026-12-21T14:30:00.000Z'; // 17:30; şimdi 18:30
    expectTimed([tost], [autoPromo({ scope: 'TICKET', dailyStart: '17:00', dailyEnd: '18:00' })], [add('cay', 1, at)], 10_800);
    expectTimed([tost], [autoPromo({ scope: 'TICKET', dailyStart: '18:00', dailyEnd: '19:00' })], [add('cay', 1, at)], 12_000);
  });

  it('tarih aralığı ve haftalık program', () => {
    const dated = (startsAt: string | null, endsAt: string | null) => [autoPromo({ scope: 'TICKET', startsAt, endsAt })];
    expectTimed([tost], dated('2026-12-21T15:30:00.000Z', null), [add('cay')], 10_800);
    expectTimed([tost], dated('2026-12-21T15:30:00.001Z', null), [add('cay')], 12_000);
    expectTimed([tost], dated(null, '2026-12-21T15:29:59.999Z'), [add('cay')], 12_000);
    expectTimed([tost], [autoPromo({ scope: 'TICKET', schedule: [{ weekday: 1, start: '18:00', end: '19:00' }] })], [add('cay')], 10_800);
    expectTimed([tost], [autoPromo({ scope: 'TICKET', schedule: [{ weekday: 2, start: '18:00', end: '19:00' }] })], [add('cay')], 12_000);
  });

  it('saat dilimi gelmediyse ya da tarih bozuksa ödeme açılmaz', () => {
    const base = serverTicket([tost]);
    expectStopped(base, [add('cay')], rulesOf(happy, NO_SERVICE, ''));
    expectStopped(base, [add('cay')], rulesOf([autoPromo({ startsAt: 'yarın' })]));
  });

  it('kalemin saatini bilmeyen kasa tahmin etmez: kendi eklediği ürün varken ikinci kasa durur', () => {
    const base = serverTicket([tost]);
    delete base.lines[0].createdAt;
    delete base.lines[0].orderedAt;
    const t = tills(base, [add('cay', 1, '2026-12-21T14:30:00.000Z')], rulesOf(happy));
    expect(t.secondOwn.localPriceIssue).toBe('INCOMPLETE');
  });
});

describe('kampanya, elle indirim ve servis bedelinin sırası', () => {
  it('kalem kampanyası → adisyon kampanyası → elle indirim → servis', () => {
    // Tost 200,00 − %10 = 180,00; çay 20,00. Kalan 200,00 → adisyon kampanyası çaydan %50 = 10,00 → 190,00.
    // Elle %10 = 19,00 → 171,00. Servis %10 = 17,10.
    const defs = [
      autoPromo({ id: 'k1', name: 'Tost', itemIds: ['tost'], priority: 2 }),
      autoPromo({ id: 'k2', name: 'Adisyon', scope: 'TICKET', effectValue: 5000 }),
    ];
    const t = expectServer([tost, cay], { discount: { type: 'PERCENT', value: 1000, maxAmount: null }, service: { type: 'PERCENT', value: 1000 } }, defs, [add('tost')], 18_810);
    // Eklenen tost ayrı kalemdir (ilki mutfağa gitti).
    expect(seen(t.own)).toMatchObject({ subtotal: 22_000, promoTotal: 3_000, discountTotal: 1_900, serviceChargeTotal: 1_710 });
  });

  it('elle indirimli ve ikram kalem kampanya almaz: 100,00 − 15,00 + 0 + 20,00 − %10', () => {
    const rows = [{ ...tost, discount: { type: 'AMOUNT' as const, value: 1_500, maxAmount: null } }, { ...cay, treat: true }];
    expectServer(rows, {}, [autoPromo()], [add('cay')], 10_300);
  });

  it('birleşen iki kampanya aynı kuruşu iki kez düşmez; birleşmeyende öncelikli olan kalır', () => {
    const two = (stackable: boolean) => [autoPromo({ id: 'a', name: 'A', priority: 2, stackable }), autoPromo({ id: 'b', name: 'B', priority: 1, stackable, effectValue: 5000 })];
    expectServer([tost], {}, two(true), [add('cay')], 5_400); // 120,00 × 0,9 × 0,5
    expectServer([tost], {}, two(false), [add('cay')], 10_800);
  });

  it('3 al 2 öde en ucuzu düşer', () => {
    expectServer([tost, row('S', 'simit')], {}, [autoPromo({ effectType: 'BUY_X_PAY_Y', effectValue: 0, buyQty: 3, payQty: 2 })], [add('cay')], 12_000);
  });
});

describe('kurallar bilinmiyorsa', () => {
  const old = { policy: NO_SERVICE } as PriceRules;
  const promo = [autoPromo({ scope: 'TICKET' })];
  const unknown: [string, PriceRules | null][] = [['kurallar yok (null)', null], ['eski sunucu (alan yok)', old], ['alan boş geldi', { ...old, autoPromotions: null as never }]];

  it.each(unknown)('%s: fiyatı değiştiren her işlemde ödeme durur', (_, rules) => {
    for (const cmd of [add('cay'), remove('C'), setQty('C', 3), guests(4)]) expectStopped(serverTicket([tost, cay]), [cmd], rules);
  });

  it.each(unknown)('%s: işlem yoksa ya da fiyat değişmiyorsa sunucunun son neti geçerlidir', (_, rules) => {
    for (const [terms, defs, total] of [[{}, [], 12_000], [{}, promo, 10_800], [{ paid: 2_000 }, [], 12_000]] as const) {
      const base = serverTicket([tost, cay], terms, [...defs]);
      for (const ops of [[], [op({ type: 'SET_NOTE', lineId: 'T', note: 'az pişmiş' })], [op({ type: 'SEND', holdCourses: false })], [op({ type: 'SET_INFO', customerName: 'Ali' })]]) {
        expectNet(base, ops, rules, total, seen(base));
      }
    }
  });

  it('boş liste kampanya yok demektir: net kesindir', () => {
    const base = serverTicket([tost, cay]);
    expectNet(base, [add('tost'), remove('C')], rulesOf([]), 20_000);
    expectNet(base, [setQty('C', 3)], rulesOf([]), 16_000);
  });

  it('boş liste gelmiş ama adisyonda kampanya indirimi duruyorsa tahmin edilmez', () => {
    expectStopped(serverTicket([tost, cay], {}, promo), [add('cay')], rulesOf([]));
  });

  it('kupon ya da elle seçilen kampanya varken yalnız otomatik kurallarla hesaplanmaz', () => {
    const base = serverTicket([tost, cay]);
    expectStopped({ ...base, selectedPromotionIds: ['k9'] }, [add('cay')], rulesOf([]));
    expectStopped({ ...base, promotions: [{ promotionId: 'k9', name: 'Kupon', applied: true, amount: 0, text: '', mode: 'COUPON' }] } as Ticket, [add('cay')], rulesOf([]));
  });

  it('sunucuda bir kısmı ödenmiş adisyonda kampanya donmuştur: yeni eklenen ürüne kampanya gelmez, eski indirim tutarı korunur', () => {
    const base = serverTicket([tost], { paid: 2_000 });
    expectNet(base, [add('cay')], rulesOf([autoPromo({ scope: 'TICKET', minSubtotal: 12_000 })]), 12_000);
    expectNet({ ...serverTicket([tost], {}, promo), paidTotal: 2_000 }, [add('cay')], rulesOf(promo), 11_000, { promoTotal: 1_000 });
  });

  it('kategorisi bilinmeyen ürün, kategori kampanyası varken kesin hesaplanmaz', () => {
    const base = serverTicket([{ ...row('X', 'tost'), item: 'katalogda-yok' }]);
    expectStopped(base, [add('cay')], rulesOf([autoPromo({ categoryIds: ['yemek'] })]));
  });

  it('menüde olmayan ürünün seçimi değişirse eski fiyatla devam edilmez', () => {
    const base = serverTicket([{ ...row('X', 'tost'), item: 'katalogda-yok' }]);
    const t = tills(base, [op({ type: 'UPDATE_LINE', lineId: 'X', options: [{ optionId: 'kasar' }] })], rulesOf([]));
    expect(t.hub.ticket).not.toHaveProperty('net');
    expect([t.own, t.second, t.secondOwn].map((v) => v.localPriceIssue)).toEqual(['INCOMPLETE', 'INCOMPLETE', 'INCOMPLETE']);
  });
});

it('iki indirim varsa kesintide yalnız ilkini uygulayarak fazla tahsilat yapmaz', () => {
  const base = serverTicket([tost], { discount: { type: 'PERCENT', value: 1000, maxAmount: null } });
  // Sunucuda 100 TL üzerinden önce %10, kalan 90 TL üzerinden %10 daha düşüldü.
  const stacked = {
    ...base, total: 8100, discountTotal: 1900, remaining: 8100,
    discount: { ...base.discount!, amount: 1900 },
    discounts: [{ ...base.discount!, amount: 1000 }, { ...base.discount!, amount: 900 }],
  };
  expectStopped(stacked, [add('cay')], rulesOf([]));
});

describe('kesintide kampanya saati doğrulanamıyorsa tahsilat durur', () => {
  const timed = [autoPromo({ dailyStart: '18:00', dailyEnd: '19:00', effectValue: 5000 })];
  const offline = { ...rulesOf(timed), offline: true };
  const iso = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
  const ticket = { ...serverTicket([], {}, timed), openedAt: iso(-800) };

  it.each([
    ['12 saatten eski', iso(-721), ticket],
    ['5 dakikadan ileri', iso(6), ticket],
    ['açılıştan 5 dakikadan daha erken', iso(-6), { ...ticket, openedAt: NOW }],
    ['saatsiz', '', ticket],
  ] as const)('%s işlem, ardından geçerli bir işlem gelse de iki kasada durur', (_, at, base) => {
    expectStopped(base, [add('tost', 1, at), add('cay')], offline);
  });
  it('saatli adisyon kuralında saatsiz müşteri değişikliğiyle eski indirime güvenmez', () => {
    const defs = [autoPromo({ scope: 'TICKET', dailyStart: '18:00', dailyEnd: '19:00' })];
    expectStopped(serverTicket([tost], {}, defs), [op({ type: 'SET_CUSTOMER', customer: 'Deneme' }, '')],
      { ...rulesOf(defs), offline: true });
  });
  it.each([-10, 10])('kasa saati sunucu örneğinden %i dakika farklıysa saatli ödeme durur', delta => {
    const near = rulesOf([autoPromo({ dailyStart: '18:25', dailyEnd: '18:35', effectValue: 5000 })]);
    const pricing = { ...near, offline: true, fetchedAt: Date.now(), autoPromotions: { ...near.autoPromotions!, serverNow: iso(delta) } };
    expectStopped(ticket, [add('tost')], pricing);
    expectNet(ticket, [add('tost')], { ...pricing, offline: false }, 5000);
  });
  it.each([-40, 40])('fiyat geldikten sonra cihaz saati %i dakika kayarsa iki kasa da tahsilatı durdurur', delta => {
    const pricing = { ...offline, fetchedAt: Date.now(), expiresAt: Date.parse(iso(90)),
      autoPromotions: { ...offline.autoPromotions!, serverNow: NOW } };
    trackPriceLifetime(pricing);
    expectNet(ticket, [add('tost')], pricing, 5000);
    vi.setSystemTime(new Date(iso(delta)));
    expectStopped(ticket, [add('tost', 1, iso(delta))], pricing);
  });
  it('eski sunucuda da sayfa açıkken cihaz saatindeki sıçramayı fark eder', () => {
    const pricing = { ...offline, fetchedAt: Date.now(), expiresAt: Date.parse(iso(90)) };
    trackPriceLifetime(pricing);
    expectNet(ticket, [add('tost')], pricing, 5000);
    vi.setSystemTime(new Date(iso(40)));
    expectStopped(ticket, [add('tost', 1, iso(40))], pricing);
  });
  it('gerçekten 40 dakika geçince yeni fiyat hesaplanabilir', () => {
    const pricing = { ...offline, fetchedAt: Date.now(), expiresAt: Date.parse(iso(90)),
      autoPromotions: { ...offline.autoPromotions!, serverNow: NOW } };
    const tick = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      trackPriceLifetime(pricing);
      vi.setSystemTime(new Date(iso(40)));
      tick.mockReturnValue(40 * 60_000);
      expectNet(ticket, [add('tost', 1, iso(40))], pricing, 10000);
    } finally { tick.mockRestore(); }
  });
  it('sunucu saatini bugüne değil fiyatın alındığı ana göre karşılaştırır', () => {
    const pricing = { ...offline, fetchedAt: Date.parse(iso(-30)), autoPromotions: { ...offline.autoPromotions!, serverNow: iso(-30) } };
    expectNet(ticket, [add('tost')], pricing, 5000);
  });
  it('12 saat ve 5 dakika sınırında kabul edilen saati, saatsiz sabit indirimi ve eski sunucu satırını korur', () => {
    expectNet(ticket, [add('tost', 1, iso(-720))], offline, 10000);
    expectNet(ticket, [add('tost', 1, iso(5))], offline, 5000);
    const fixed = [autoPromo({ effectValue: 5000 })];
    expectNet(serverTicket([], {}, fixed), [add('tost', 1, iso(-721))], { ...rulesOf(fixed), offline: true }, 5000);
    expectNet(serverTicket([{ ...tost, at: iso(-721) }], {}, timed), [add('cay')], offline, 11000);
  });
});
describe('saat kayması tutarı değiştirmiyorsa satış sürer', () => {
  const iso = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
  const kur = (over: Parameters<typeof autoPromo>[0], delta: number) => {
    const defs = [autoPromo({ createdAt: '2026-01-01T00:00:00.000Z', effectValue: 5000, ...over })];
    const o = rulesOf(defs);
    return { base: { ...serverTicket([], {}, defs), openedAt: iso(-30) }, pricing: { ...o, offline: true, fetchedAt: Date.now(), autoPromotions: { ...o.autoPromotions!, serverNow: iso(delta) } } };
  };
  it.each([-10, 6, 10])('her zaman geçerli kampanya, %i dk', d => { const k = kur({}, d); expectNet(k.base, [add('tost')], k.pricing, 5000); });
  it.each([-10, 10])('başka ürünün kampanyası, %i dk', d => { const k = kur({ itemIds: ['cay'] }, d); expectNet(k.base, [add('tost')], k.pricing, 10000); });
  it.each([-10, 10])('sınırdan uzak saatli kampanya, %i dk', d => { const k = kur({ dailyStart: '14:00', dailyEnd: '22:00' }, d); expectNet(k.base, [add('tost')], k.pricing, 5000); });
  it.each([-10, 30])('uyku veya sonradan %i dakika kaymada aynı fiyat geçerlidir', delta => {
    const k = kur({ dailyStart: '14:00', dailyEnd: '22:00' }, 0);
    const pricing = { ...k.pricing, expiresAt: Date.parse(iso(90)) };
    const tick = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      trackPriceLifetime(pricing);
      vi.setSystemTime(new Date(iso(delta)));
      expectNet(k.base, [add('tost', 1, iso(delta))], pricing, 5000);
    } finally { tick.mockRestore(); }
  });
  it('adisyon açılmadan önce tanımlı sürekli kampanyada eski işlem saati ödeme engeli değildir', () => {
    const k = kur({}, 0);
    expectNet(k.base, [add('tost', 1, iso(-721))], k.pricing, 5000);
  });
  it('adisyon açıldıktan sonra tanımlanan kampanyanın başlangıcı kaymada aşılırsa durur', () => {
    const k = kur({ createdAt: iso(-5) }, -10);
    expectStopped(k.base, [add('tost')], k.pricing);
  });
  it('tek kalemde saat kayması olduğunda iki kasa da saat uyarısı taşır', () => {
    const k = kur({ dailyStart: '18:25', dailyEnd: '19:00' }, -10);
    const t = tills(k.base, [add('tost')], k.pricing);
    expect([t.own, t.second, t.secondOwn].map(v => v.localClockIssue)).toEqual([true, true, true]);
  });
});
