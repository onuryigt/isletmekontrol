import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Beklenen tutar ekrandaki kopyadan değil, sunucunun kendi dosyalarından hesaplanır.
import { lineTotal } from '../../../../../../api/src/pos/money';
import { priceTicket, type PriceLine } from '../../../../../../api/src/pos/pricing';
import type { SaleItem, Ticket, TicketCommand } from '../../../../lib/pos';
import { applyOptimistic } from '../../ticketModel';
import type { OutboxEntry } from '../outbox';
import { fromHubTicket, hubView } from './adapt';
import { autoPromotions, NO_SERVICE } from './fiyatOrnekleri';
import type { HubTicket } from './protocol';
import { payStale } from './server';

/**
 * Kesintide iki kasanın tutarı sunucunun hesabıyla kuruşu kuruşuna aynı mı.
 * Her örnekte elle hesaplanmış tutar da yazılıdır: iki taraf birlikte yanılırsa
 * karşılaştırma bunu göstermez, elle yazılan tutar gösterir.
 */

type Discount = { type: 'PERCENT' | 'AMOUNT'; value: number; maxAmount?: number | null };
interface Row { id: string; item: string; unit: number; qty: number; tax?: number; discount?: Discount; treat?: boolean; promo?: number; options?: { unit: number; qty: number }[] }
interface Terms { discount?: Discount; service?: { type: 'FIXED' | 'PERCENT' | 'PER_GUEST'; value: number }; guests?: number; promo?: number; paid?: number; coupons?: string[] }

const rule = (d?: Discount) => ({ discountType: d?.type, discountValue: d?.value, discountMaxAmount: d?.maxAmount });

/** Sunucunun kayıtlı satırlarından fiyat (`priceOf` ile aynı girdi). */
function price(rows: Row[], t: Terms) {
  const lines: PriceLine[] = rows.flatMap((r) => [
    { id: r.id, parentLineId: null, unitPrice: r.unit, quantity: r.qty, taxRateBp: r.tax ?? 1000, treat: r.treat, promoAmount: r.promo, ...rule(r.discount) },
    ...(r.options ?? []).map((o, k) => ({ id: `${r.id}-${k}`, parentLineId: r.id, unitPrice: o.unit, quantity: o.qty * r.qty, taxRateBp: r.tax ?? 1000 })),
  ]);
  return priceTicket(lines, { ...rule(t.discount), promoAmount: t.promo, guestCount: t.guests, serviceChargeType: t.service?.type, serviceChargeValue: t.service?.value });
}

/** Sunucunun yolladığı adisyon (`ticketView` alanları). */
function serverTicket(rows: Row[], t: Terms = {}): Ticket {
  const p = price(rows, t);
  const view = (d: Discount | undefined, amount: number) => (d ? { ...d, name: 'İndirim', reason: 'Gerekçe', byName: 'Görevli', amount } : null);
  return {
    id: 'a', number: 7, version: 3, status: 'OPEN', orderType: 'DINE_IN', tableId: 'm1', tableName: 'Masa 1', payments: [],
    total: p.total, taxTotal: p.taxTotal, subtotal: p.subtotal, discountTotal: p.discountTotal, treatTotal: p.treatTotal, promoTotal: p.promoTotal,
    serviceChargeTotal: p.serviceCharge, selectedPromotionIds: t.coupons ?? [], guestCount: t.guests ?? null,
    discount: view(t.discount, p.ticketDiscount),
    serviceCharge: t.service ? { ...t.service, amount: p.serviceCharge, guestCountMissing: p.guestCountMissing } : null,
    paidTotal: t.paid ?? 0, pendingTotal: 0, remaining: p.total - (t.paid ?? 0),
    lines: rows.map((r) => {
      const top = p.tops.get(r.id)!;
      return {
        id: r.id, menuItemId: r.item, kind: 'ITEM', name: r.item, code: null, categoryName: null, unitPrice: r.unit, quantity: r.qty, total: lineTotal(r.unit, r.qty),
        displayUnitPrice: Math.round(top.gross / r.qty), displayTotal: top.gross, taxRateBp: r.tax ?? 1000, addedByName: 'Görevli', note: null, configKey: null,
        netTotal: r.treat ? 0 : top.gross - top.lineDiscount - Math.min(r.promo ?? 0, top.gross - top.lineDiscount),
        promo: r.promo ? { name: 'Kampanya', amount: r.promo } : null,
        treat: r.treat ? { reason: 'Gerekçe', note: null, byName: 'Görevli' } : null,
        discount: view(r.discount, top.lineDiscount),
        children: (r.options ?? []).map((o, k) => ({ id: `${r.id}-${k}`, kind: 'OPTION', name: 'Ek', groupName: null, slotName: null, optionId: `o${k}`, menuItemId: null, unitPrice: o.unit, priceDelta: o.unit, quantity: o.qty * r.qty, unitQuantity: o.qty, total: lineTotal(o.unit, o.qty * r.qty), children: [] })),
      };
    }),
  } as unknown as Ticket;
}

const MENU: Record<string, number> = { tost: 10_000, cay: 2_000, simit: 333, pogaca: 1_001 };
const items = new Map(Object.entries(MENU).map(([id, unit]) => [id, { id, categoryId: null, name: id, code: null, barcode: null, price: unit, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] } as SaleItem]));
/** Güncel sunucu: kampanya listesi geldi ve boş. */
const pricing = { policy: NO_SERVICE, autoPromotions: autoPromotions() };
const menu = { items, groups: new Map(), pricing };

/** Bekleyen komutun sunucudaki etkisi (ekleme ayrı satır; adet değişince seçenekler de çarpılır). */
function applyToRows(rows: Row[], cmds: TicketCommand[]): Row[] {
  return cmds.reduce<Row[]>((out, c, k) => {
    if (c.type === 'ADD_ITEM') return [...out, { id: `yeni-${k}`, item: c.menuItemId!, unit: MENU[c.menuItemId!], qty: c.quantity ?? 1 }];
    if (c.type === 'REMOVE_LINE') return out.filter((r) => r.id !== c.lineId);
    if (c.type === 'SET_QUANTITY') return c.quantity <= 0 ? out.filter((r) => r.id !== c.lineId) : out.map((r) => (r.id === c.lineId ? { ...r, qty: c.quantity } : r));
    return out;
  }, rows);
}

const opId = (k: number) => `00000000-0000-4000-8000-${String(k + 1).padStart(12, '0')}`;
const queue = (cmds: TicketCommand[]) => cmds.map((cmd, k) => ({ opId: opId(k), kind: 'COMMAND', cmd }) as unknown as OutboxEntry);
/** Yerel ağdan geçen gövde: tanımsız alan kaybolur, null kalır. */
const wire = (h: HubTicket) => JSON.parse(JSON.stringify(h)) as HubTicket;
const seenBy2 = (base: Ticket, cmds: TicketCommand[]) => fromHubTicket(wire(hubView(base, queue(cmds), () => undefined, menu).ticket));

/** Ana kasa, ikinci kasa ve işlemi kendisi yapan ikinci kasa aynı tutarı görür; yalnız o tutar alınır. */
function expectPayable(base: Ticket, cmds: TicketCommand[], total: number, remaining: number) {
  const view = hubView(base, queue(cmds), () => undefined, menu);
  expect(view.ticket).toMatchObject({ net: total, total, remaining });
  expect(view.ticket.priceIncomplete).toBeUndefined();
  const second = seenBy2(base, cmds);
  expect(second.localPriceIssue).toBeUndefined();
  expect(second).toMatchObject({ total, remaining });
  // İşlemler ikinci kasanın kendi kuyruğundaysa: yayından ayıklanır, ekranda bir kez uygulanır.
  const own = new Set(cmds.map((_, k) => opId(k)));
  const mine = applyOptimistic(fromHubTicket(wire(view.ticket), own), cmds.map((cmd, k) => ({ opId: opId(k), cmd, queued: true, outbox: true })), items, undefined, pricing)!;
  expect(mine.localPriceIssue).toBeUndefined();
  expect(mine).toMatchObject({ total, remaining });
  expect(payStale({ type: 'PAY', amount: remaining, expectedRemaining: remaining }, view)).toBeNull();
  expect(payStale({ type: 'PAY', amount: remaining + 1 }, view)).toMatch(/kalandan fazla/);
  expect(payStale({ type: 'PAY', amount: 1, expectedRemaining: remaining + 1 }, view)).toMatch(/Hesap değişmiş/);
  expect(payStale({ type: 'PAY', amount: 1, expectedRemaining: remaining - 1 }, view)).toMatch(/Hesap değişmiş/);
}

function expectStopped(base: Ticket, cmds: TicketCommand[]) {
  const view = hubView(base, queue(cmds), () => undefined, menu);
  expect(view.ticket.net).toBeUndefined();
  expect(view.ticket.remaining).toBeUndefined();
  expect(view.ticket.priceIncomplete).toBe(true);
  expect(payStale({ type: 'PAY', amount: 1 }, view)).toMatch(/doğrulayamadı/);
  expect(fromHubTicket(wire(view.ticket)).localPriceIssue).toBe('INCOMPLETE');
}

const tost: Row = { id: 'T', item: 'tost', unit: 10_000, qty: 1 };
const cay: Row = { id: 'C', item: 'cay', unit: 2_000, qty: 2 };
const rows = [tost, cay]; // 100,00 + 2 × 20,00 = 140,00
const pct = (value: number, maxAmount?: number | null): Discount => ({ type: 'PERCENT', value, maxAmount });
const amount = (value: number): Discount => ({ type: 'AMOUNT', value, maxAmount: null });
const add = (menuItemId: string, quantity = 1): TicketCommand => ({ type: 'ADD_ITEM', menuItemId, quantity });
const setQty = (lineId: string, quantity: number): TicketCommand => ({ type: 'SET_QUANTITY', lineId, quantity });
const remove = (lineId: string): TicketCommand => ({ type: 'REMOVE_LINE', lineId });

/** Ad, satırlar, koşullar, elle hesaplanan toplam. */
const plain: [string, Row[], Terms, number][] = [
  ['tavansız yüzde: 140,00 − %10', rows, { discount: pct(1000, null) }, 12_600],
  ['tavanlı yüzde: %20 = 28,00, tavan 20,00', rows, { discount: pct(2000, 2_000) }, 12_000],
  ['sabit tutar: 140,00 − 15,00', rows, { discount: amount(1_500) }, 12_500],
  ['kalem ve adisyon indirimi: tostta %50 tavan 30,00, kalan 110,00 − %10', [{ ...tost, discount: pct(5000, 3_000) }, cay], { discount: pct(1000, null) }, 9_900],
  ['kalemde sabit tutar: 100,00 − 12,50 + 40,00', [{ ...tost, discount: amount(1_250) }, cay], {}, 12_750],
  ['ikram: çaylar 0', [tost, { ...cay, treat: true }], {}, 10_000],
  ['ikram ve %10: yalnız tosttan düşer', [tost, { ...cay, treat: true }], { discount: pct(1000, null) }, 9_000],
  ['servis yüzdesi net üzerinden: 126,00 + 12,60', rows, { discount: pct(1000, null), service: { type: 'PERCENT', value: 1000 } }, 13_860],
  ['sabit servis: 140,00 + 7,50', rows, { service: { type: 'FIXED', value: 750 } }, 14_750],
  ['kişi başı servis: 140,00 + 3 × 5,00', rows, { service: { type: 'PER_GUEST', value: 500 }, guests: 3 }, 15_500],
  ['kampanya: kalemde 10,00, adisyonda 5,00, kalan 125,00 − %10', [{ ...tost, promo: 1_000 }, cay], { promo: 500, discount: pct(1000, null) }, 11_250],
  ['yarım porsiyon: 0,5 × 99,99 = 50,00 (yukarı), − %10', [{ id: 'P', item: 'tost', unit: 9_999, qty: 0.5 }], { discount: pct(1000, null) }, 4_500],
  ['üç adet 3,33 ve %15: 9,99 − 1,50', [{ id: 'S', item: 'simit', unit: 333, qty: 3 }], { discount: pct(1500, null) }, 849],
  ['seçenekli kalem: 2 × (100,00 + 2 × 5,00) − %10', [{ ...tost, qty: 2, options: [{ unit: 500, qty: 2 }] }], { discount: pct(1000, null) }, 19_800],
];

describe('sunucu hesabıyla karşılaştırma · kuyrukta fiyat değişikliği yok', () => {
  it.each(['money.ts', 'pricing.ts', 'promotions.ts'])('ekrandaki %s kopyası sunucudaki kaynakla birebir aynı', (name) => {
    const copy = readFileSync(join(__dirname, '../../../../lib/posPricing', name), 'utf8').split('\n').slice(1).join('\n');
    expect(copy, 'node apps/web/scripts/sync-pricing.mjs').toBe(readFileSync(join(__dirname, '../../../../../../api/src/pos', name), 'utf8'));
  });

  it.each(plain)('%s', (_, r, t, total) => {
    expect(price(r, t).total).toBe(total);
    expectPayable(serverTicket(r, t), [], total, total);
    // Bir kısmı ödenmiş: kalan, net tutardan düşer.
    expectPayable(serverTicket(r, { ...t, paid: 400 }), [], total, total - 400);
  });

  it('kalem netleri ve dökümler yayında ve ikinci kasada sunucudakiyle aynıdır; gerekçe ve personel adı yayına girmez', () => {
    for (const [, r, t] of plain) {
      const base = serverTicket(r, t);
      const h = wire(hubView(base, [], () => undefined).ticket);
      const same = { subtotal: base.subtotal, discountTotal: base.discountTotal, treatTotal: base.treatTotal, promoTotal: base.promoTotal, taxTotal: base.taxTotal };
      expect(h).toMatchObject(same);
      expect(h.lines.map((l) => l.net)).toEqual(base.lines.map((l) => l.netTotal));
      expect(h.serviceCharge?.amount ?? 0).toBe(base.serviceChargeTotal);
      expect(fromHubTicket(h)).toMatchObject({ ...same, serviceChargeTotal: base.serviceChargeTotal });
      expect(JSON.stringify(h)).not.toMatch(/Gerekçe|Görevli/);
    }
  });
});

const changed: [string, Row[], Terms, TicketCommand[], number][] = [
  ['indirimsiz: ekleme, çıkarma ve adet, satırların toplamı', rows, {}, [add('tost'), remove('T'), setQty('C', 3)], 16_000],
  ['tavansız %10: tost eklendi, 240,00 − 24,00', rows, { discount: pct(1000, null) }, [add('tost')], 21_600],
  ['tavan aşılıyor: %20 tavan 20,00, tost eklendi, 240,00 − 20,00', rows, { discount: pct(2000, 2_000) }, [add('tost')], 22_000],
  ['tavanın altına iniyor: yalnız çaylar kaldı, 40,00 − %20', rows, { discount: pct(2000, 2_000) }, [remove('T')], 3_200],
  ['sabit tutar değişmez: 180,00 − 15,00', rows, { discount: amount(1_500) }, [setQty('C', 4)], 16_500],
  ['sabit tutar adisyondan büyük olamaz: 20,00 − 30,00', rows, { discount: amount(3_000) }, [remove('T'), setQty('C', 1), add('simit')], 0],
  ['kalem ve adisyon indirimi: 2 tost − 30,00 + 40,00, kalan 210,00 − %10', [{ ...tost, discount: pct(5000, 3_000) }, cay], { discount: pct(1000, null) }, [setQty('T', 2)], 18_900],
  ['ikram kalemin adedi artsa da 0', [tost, { ...cay, treat: true }], {}, [setQty('C', 5)], 10_000],
  ['servis yüzdesi yeni net üzerinden: 160,00 − %10 = 144,00 + 14,40', rows, { discount: pct(1000, null), service: { type: 'PERCENT', value: 1000 } }, [setQty('C', 3)], 15_840],
  ['kişi başı servis ürünle değişmez: 240,00 + 15,00', rows, { service: { type: 'PER_GUEST', value: 500 }, guests: 3 }, [add('tost')], 25_500],
  ['kuruş: 2 × 3,33 = 6,66, %15 = 0,999 → 1,00', [{ id: 'S', item: 'simit', unit: 333, qty: 3 }], { discount: pct(1500, null) }, [setQty('S', 2)], 566],
  ['kuruş: 3 × 3,33 + 10,01 = 20,00, %33,33 = 6,67 (6,666)', [{ id: 'S', item: 'simit', unit: 333, qty: 3 }], { discount: pct(3333, null) }, [add('pogaca')], 1_333],
  ['kuruş: yarım adet 0,5 × 10,01 = 5,01, %10 = 0,50', [{ id: 'P', item: 'pogaca', unit: 1_001, qty: 1 }], { discount: pct(1000, null) }, [setQty('P', 0.5)], 451],
  ['seçenekli kalem: 3 × 110,00 − %10', [{ ...tost, options: [{ unit: 500, qty: 2 }] }], { discount: pct(1000, null) }, [setQty('T', 3)], 29_700],
];

describe('sunucu hesabıyla karşılaştırma · kuyrukta ekleme, çıkarma, adet', () => {
  it.each(changed)('%s', (_, r, t, cmds, total) => {
    expect(price(applyToRows(r, cmds), t).total).toBe(total);
    if (total === 0) {
      const view = hubView(serverTicket(r, t), queue(cmds), () => undefined, menu);
      expect(view.ticket).toMatchObject({ net: 0, remaining: 0 });
      expect(payStale({ type: 'PAY', amount: 1 }, view)).toMatch(/ödenmiş/);
      return;
    }
    expectPayable(serverTicket(r, t), cmds, total, total);
    expectPayable(serverTicket(r, { ...t, paid: 400 }), cmds, total, total - 400);
  });

  it('koşulların bütün birleşimlerinde tutar, döküm ve KDV sunucuyla aynıdır', () => {
    const ticketDiscounts = [undefined, pct(1500, null), pct(3333, 700), amount(1_234)];
    const lineDiscounts = [undefined, pct(1250, null), pct(5000, 111), amount(77)];
    const services: Terms['service'][] = [undefined, { type: 'PERCENT', value: 1250 }, { type: 'FIXED', value: 333 }, { type: 'PER_GUEST', value: 199 }];
    const queues = [[], [add('pogaca', 3)], [remove('B')], [setQty('A', 7), add('simit'), setQty('B', 1)]];
    let n = 0;
    for (const discount of ticketDiscounts) for (const lineDiscount of lineDiscounts) for (const service of services) for (const treat of [false, true]) for (const cmds of queues) {
      const r: Row[] = [
        { id: 'A', item: 'simit', unit: 333, qty: 3, discount: lineDiscount },
        { id: 'B', item: 'pogaca', unit: 1_001, qty: 2, tax: 2000, treat },
        { id: 'D', item: 'cay', unit: 1_999, qty: 1, tax: 100 },
      ];
      const t: Terms = { discount, service, guests: 3, paid: 100 };
      const want = price(applyToRows(r, cmds), t);
      const got = { total: want.total, remaining: want.total - 100, subtotal: want.subtotal, discountTotal: want.discountTotal, treatTotal: want.treatTotal, taxTotal: want.taxTotal };
      const name = JSON.stringify({ discount, lineDiscount, service, treat, cmds });
      const published = hubView(serverTicket(r, t), queue(cmds), () => undefined, menu).ticket;
      expect(published, name).toMatchObject({ net: want.total, ...got });
      // Kalemin kendi neti: kalem indirimi ve ikram sonrası, adisyon indirimi öncesi.
      expect(published.lines.map((l) => l.net), name).toEqual([...want.tops.values()].map((l) => (l.treat ? 0 : l.gross - l.lineDiscount)));
      expect(seenBy2(serverTicket(r, t), cmds), name).toMatchObject({ ...got, serviceChargeTotal: want.serviceCharge });
      n++;
    }
    expect(n).toBe(512);
  });
});

describe('fiyat kesin bilinmiyorsa', () => {
  it('kampanya ya da kupon varken ürün değişirse ödeme durur; değişmezse sunucunun tutarı geçerlidir', () => {
    const promo = serverTicket([{ ...tost, promo: 1_000 }, cay], {});
    expectPayable(promo, [], 13_000, 13_000);
    expectStopped(promo, [add('cay')]);
    const ticketPromo = serverTicket(rows, { promo: 500 });
    expectPayable(ticketPromo, [], 13_500, 13_500);
    expectStopped(ticketPromo, [remove('C')]);
    const coupon = serverTicket(rows, { coupons: ['k1'] });
    expectPayable(coupon, [], 14_000, 14_000);
    expectStopped(coupon, [setQty('C', 1)]);
  });

  it('ana kasanın menüsünde olmayan ürün: indirimsiz adisyonda karar eskisi gibi buluta kalır', () => {
    const view = hubView(serverTicket(rows), queue([add('bilinmeyen')]), () => undefined, menu);
    expect(view.ticket.net).toBeUndefined();
    expect(view.ticket.priceIncomplete).toBeUndefined();
    expect(payStale({ type: 'PAY', amount: 5_000, expectedRemaining: 19_000 }, view)).toBeNull();
    // Fiyatını bilmeyen ikinci kasa tahminle para almaz.
    expect(fromHubTicket(wire(view.ticket)).localPriceIssue).toBe('INCOMPLETE');
  });

  it.each<[string, Row[], Terms]>([
    ['adisyon indirimi', rows, { discount: pct(1000, null) }],
    ['kalem indirimi', [{ ...tost, discount: pct(1000, null) }, cay], {}],
    ['ikram', [tost, { ...cay, treat: true }], {}],
    ['servis ücreti', rows, { service: { type: 'PERCENT', value: 1000 } }],
    ['kampanya', [{ ...tost, promo: 500 }, cay], {}],
    ['kupon', rows, { coupons: ['k1'] }],
  ])('ana kasanın menüsünde olmayan ürün ve %s: ödeme durur', (_, r, t) => {
    expectStopped(serverTicket(r, t), [add('bilinmeyen')]);
  });
});

describe('yüzde indiriminin tavanı (maxAmount)', () => {
  const at = (where: 'adisyon' | 'kalem', d: Discount) => (where === 'adisyon' ? serverTicket(rows, { discount: d }) : serverTicket([{ ...tost, discount: d }, cay]));

  it.each(['adisyon', 'kalem'] as const)('%s: tavan bilinmiyorsa (eski sunucu) yalnız fiyat değişince durur', (where) => {
    const base = at(where, pct(1000));
    const last = where === 'adisyon' ? 12_600 : 13_000;
    expectPayable(base, [], last, last);
    expectPayable(base, [{ type: 'SET_NOTE', lineId: 'T', note: 'az pişmiş' }], last, last);
    for (const cmd of [add('cay'), remove('C'), setQty('C', 1)]) {
      expectStopped(base, [cmd]);
      // Adisyonu sunucudan bilen kasanın kendi ekranı da ödemeyi durdurur.
      expect(applyOptimistic(base, [{ opId: opId(0), cmd, queued: true }], items, undefined, pricing)?.localPriceIssue).toBe('INCOMPLETE');
    }
  });

  it.each<['adisyon' | 'kalem', Discount, number]>([
    // Tost 3 adet: 300,00 + 40,00 = 340,00
    ['adisyon', pct(1000, null), 30_600],
    ['adisyon', pct(1000, 1_500), 32_500],
    ['adisyon', pct(1000, 0), 34_000],
    ['kalem', pct(1000, null), 31_000],
    ['kalem', pct(1000, 1_500), 32_500],
    ['kalem', pct(1000, 0), 34_000],
    // Tutar indiriminde tavan yoktur; alan gelmese de hesap kesindir.
    ['adisyon', { type: 'AMOUNT', value: 1_500 }, 32_500],
  ])('%s, %o: tavan yok (null) ya da bilinen sayı ise kesin hesaplanır', (where, d, total) => {
    expectPayable(at(where, d), [setQty('T', 3)], total, total);
  });
});

describe('fiyatı değiştirmeyen işlem', () => {
  /** Sunucunun son tutarı esastır: buradaki toplam bilerek yerel hesaptan farklıdır. */
  const base = { ...serverTicket(rows, { discount: pct(1000) }), total: 12_345, taxTotal: 1_111, subtotal: 14_001, discountTotal: 1_656, remaining: 12_345 } as Ticket;
  it.each<[string, TicketCommand]>([
    ['kalem notu', { type: 'SET_NOTE', lineId: 'T', note: 'az pişmiş' }],
    ['kalem düzenlemede yalnız not', { type: 'UPDATE_LINE', lineId: 'T', note: 'az pişmiş' }],
    ['adisyon notu', { type: 'SET_TICKET_NOTE', ticketNote: 'doğum günü' }],
    ['hesap isteği', { type: 'SET_STAGE', stage: 'BILL' }],
    ['mutfağa gönderim', { type: 'SEND', holdCourses: false }],
  ])('%s: sunucunun onayladığı tutarlar aynen kalır', (_, cmd) => {
    const same = { total: 12_345, taxTotal: 1_111, subtotal: 14_001, discountTotal: 1_656, remaining: 12_345 };
    expect(hubView(base, queue([cmd]), () => undefined, menu).ticket).toMatchObject({ net: 12_345, ...same });
    expect(seenBy2(base, [cmd])).toMatchObject(same);
    const own = applyOptimistic(base, [{ opId: opId(0), cmd, queued: true }], items, undefined, pricing)!;
    expect(own).toMatchObject(same);
    expect(own.localPriceIssue).toBeUndefined();
    expect(own.lines.map((l) => l.netTotal)).toEqual(base.lines.map((l) => l.netTotal));
    expectPayable(base, [cmd], 12_345, 12_345);
  });
});

it.each(['kahve', null, undefined])('kesintide ikinci kasaya indirim kimliği (%s) ulaşır, personel bilgisi ulaşmaz', id => {
  const ticket = serverTicket([{ ...tost, discount: pct(5000, 3000) }, { ...cay, discount: pct(5000, 1200) }], { discount: pct(1000) });
  const identity = { discountId: id, name: 'Aynı ad', reason: 'Gerekçe', byName: 'Görevli' };
  Object.assign(ticket.discount!, identity);
  Object.assign(ticket.lines[0].discount!, identity);
  Object.assign(ticket.lines[1].discount!, { ...identity, discountId: 'ikinci' });
  const payload = wire(hubView(ticket, [], () => undefined).ticket);
  const received = fromHubTicket(payload);
  expect(received.discount?.discountId).toBe(id);
  expect(received.lines.map(line => line.discount?.discountId)).toEqual([id, 'ikinci']);
  expect(received.total).toBe(ticket.total);
  expect(JSON.stringify(payload)).not.toMatch(/Görevli|Gerekçe/);
});
