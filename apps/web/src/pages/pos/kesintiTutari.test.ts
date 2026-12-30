import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Beklenen tutar ekrandaki kopyadan değil, sunucunun kendi dosyalarından hesaplanır.
import { lineTotal } from '../../../../api/src/pos/money';
import { type PriceLine, priceOf, type Pricing } from '../../../../api/src/pos/pricing';
import { applyPromotions, type PromoLine, type PromotionDef, type PromoResult } from '../../../../api/src/pos/promotions';
import type { SaleItem, SaleOptionGroup, Ticket, TicketCommand } from '../../lib/pos';
import { openingService, type PriceRules } from './automaticPricing';
import { applyOptimistic, type PendingOp } from './ticketModel';

type Rule = { type: 'PERCENT' | 'AMOUNT'; value: number; maxAmount?: number | null };
type Service = { type: 'FIXED' | 'PERCENT' | 'PER_GUEST'; value: number };
interface Row { id: string; item: string; unit: number; qty: number; at: string; options?: number[]; discount?: Rule; treat?: boolean; promo?: number }
interface Terms { discount?: Rule; service?: Service; guests?: number; paid?: number; orderType?: string }

const T0 = '2026-12-21T15:00:00.000Z'; // Pazartesi 18:00 (İstanbul)
const MENU: Record<string, { price: number; category: string }> = { tost: { price: 10_000, category: 'c1' }, cay: { price: 1_500, category: 'c2' }, simit: { price: 333, category: 'c2' }, peynir: { price: 1_001, category: 'c1' } };
const EXTRA = [250, 333];
const groups = new Map<string, SaleOptionGroup>([['g1', { id: 'g1', name: 'Ek', prompt: null, kind: 'OPTION', minSelect: 0, maxSelect: 9, allowRepeat: true, options: EXTRA.map((priceDelta, k) => ({ id: `o${k}`, name: `Ek ${k}`, priceDelta, isDefault: false })) } as SaleOptionGroup]]);
const items = new Map(Object.entries(MENU).map(([id, m]) => [id, { id, categoryId: m.category, name: id, code: null, barcode: null, price: m.price, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', saleUnit: id === 'peynir' ? 'KG' : 'PIECE', groupIds: id === 'tost' || id === 'peynir' ? ['g1'] : [], slots: [] } as unknown as SaleItem]));

const NO_SERVICE: PriceRules['policy'] = { serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: [] };
type Promo = NonNullable<PriceRules['autoPromotions']>['items'][number];
const promo = (o: Partial<Promo>): Promo => ({
  id: 'p1', name: 'Kampanya', active: true, priority: 0, stackable: false, itemIds: [], categoryIds: [], triggerItemIds: [], triggerCategoryIds: [], triggerQty: 1,
  minSubtotal: null, orderTypes: [], branchIds: [], requireCustomer: false, createdAt: '2026-01-01T00:00:00.000Z', startsAt: null, endsAt: null, weekdays: [], dailyStart: null, dailyEnd: null,
  effectType: 'PERCENT', effectValue: 1000, buyQty: null, payQty: null, scope: 'LINE', applyMode: 'AUTO', usageLimit: null, conditions: null, schedule: null, used: null, ...o,
});
const rulesOf = (promos: Promo[] = [], policy = NO_SERVICE): PriceRules => ({ offline: false, policy, autoPromotions: { timezone: 'Europe/Istanbul', items: promos } });

const priceLines = (rows: Row[]) => rows.flatMap((r): (PriceLine & { removedAt: null; promoDiscount: number })[] => [
  { id: r.id, parentLineId: null, unitPrice: r.unit, quantity: r.qty, taxRateBp: 1000, treat: r.treat, discountType: r.discount?.type, discountValue: r.discount?.value, discountMaxAmount: r.discount?.maxAmount, removedAt: null, promoDiscount: r.promo ?? 0 },
  ...(r.options ?? []).map((unitPrice, k) => ({ id: `${r.id}-${k}`, parentLineId: r.id, unitPrice, quantity: r.qty, taxRateBp: 1000, removedAt: null, promoDiscount: 0 })),
]);
const gross = (r: Row) => lineTotal(r.unit, r.qty) + (r.options ?? []).reduce((a, u) => a + lineTotal(u, r.qty), 0);

/** Sunucunun komut sonundaki hesabı: kampanyalar (`evaluatePromotions`), sonra `priceOf`. */
function server(rows: Row[], t: Terms, promos: Promo[], now: string, frozenPromo?: number): { rows: Row[]; pricing: Pricing; promo: PromoResult | null } {
  let res: PromoResult | null = null;
  if (frozenPromo === undefined) {
    const lines: PromoLine[] = rows.map((r) => ({ id: r.id, menuItemId: r.item, categoryId: MENU[r.item].category, quantity: r.qty, gross: gross(r), unitGross: Math.round(gross(r) / r.qty), at: new Date(r.at), excluded: !!(r.treat || r.discount) }));
    const date = (v: string | null) => (v ? new Date(v) : null);
    res = applyPromotions(promos.map((p) => ({ ...p, startsAt: date(p.startsAt), endsAt: date(p.endsAt) }) as PromotionDef), lines, { now: new Date(now), timezone: 'Europe/Istanbul', orderType: t.orderType ?? 'DINE_IN', branchId: 'b1', hasCustomer: false });
    rows = rows.map((r) => ({ ...r, promo: res!.lines.get(r.id)?.amount ?? 0 }));
  }
  const pricing = priceOf({
    discountType: t.discount?.type, discountValue: t.discount?.value, discountMaxAmount: t.discount?.maxAmount, serviceChargeType: t.service?.type, serviceChargeValue: t.service?.value,
    guestCount: t.guests, extraDiscounts: [], promoDiscount: frozenPromo ?? res!.ticket.amount, lines: priceLines(rows),
  });
  return { rows, pricing, promo: res };
}

/** Sunucunun yolladığı adisyon (`ticketView` alanları). */
function ticketOf(rows0: Row[], t: Terms = {}, promos: Promo[] = []): Ticket {
  const { rows, pricing: p, promo: res } = server(rows0, t, promos, T0);
  const rule = (d: Rule | undefined, amount: number) => (d ? { maxAmount: null, ...d, name: 'İndirim', reason: null, byName: null, amount } : null);
  return {
    id: 'a', number: 7, version: 3, status: 'OPEN', orderType: t.orderType ?? 'DINE_IN', tableId: 'm1', payments: [], customerLabel: null,
    total: p.total, taxTotal: p.taxTotal, subtotal: p.subtotal, discountTotal: p.discountTotal, treatTotal: p.treatTotal, promoTotal: p.promoTotal, serviceChargeTotal: p.serviceCharge,
    promotions: res?.notes ?? [], promotionsAt: T0, selectedPromotionIds: [], guestCount: t.guests ?? null, discount: rule(t.discount, p.ticketDiscount),
    serviceCharge: t.service ? { ...t.service, amount: p.serviceCharge, guestCountMissing: p.guestCountMissing } : null,
    paidTotal: t.paid ?? 0, pendingTotal: 0, remaining: p.total - (t.paid ?? 0),
    lines: rows.map((r) => {
      const top = p.tops.get(r.id)!;
      return {
        id: r.id, menuItemId: r.item, kind: 'ITEM', name: r.item, code: null, categoryName: null, unitPrice: r.unit, quantity: r.qty, total: lineTotal(r.unit, r.qty), displayUnitPrice: Math.round(top.gross / r.qty), displayTotal: top.gross,
        taxRateBp: 1000, addedByName: 'Garson', note: null, configKey: null, orderedAt: r.at, sent: true, netTotal: r.treat ? 0 : top.gross - top.lineDiscount - (r.promo ?? 0),
        promo: r.promo ? { name: 'Kampanya', amount: r.promo } : null, treat: r.treat ? { reason: 'İkram', note: null, byName: null } : null, discount: rule(r.discount, top.lineDiscount),
        children: (r.options ?? []).map((unitPrice, k) => ({ id: `${r.id}-${k}`, kind: 'OPTION', name: 'Ek', groupName: null, slotName: null, optionId: `o${k}`, menuItemId: null, unitPrice, priceDelta: unitPrice, quantity: r.qty, unitQuantity: 1, total: lineTotal(unitPrice, r.qty), children: [], taxRateBp: 1000 })),
      };
    }),
  } as unknown as Ticket;
}

const op = (cmd: TicketCommand, k: number, createdAt = T0): PendingOp => ({ opId: `op${k}`, cmd, createdAt, queued: true, outbox: true, ...(cmd.type === 'PAY' ? { closes: false } : {}) });
const add = (item: string, quantity = 1, options?: number[]): TicketCommand => ({ type: 'ADD_ITEM', menuItemId: item, quantity, ...(options ? { options: options.map((k) => ({ optionId: `o${k}`, quantity: 1 })) } : {}) }) as TicketCommand;

/** Komutların sunucudaki satırlara etkisi (kayda geçmiş kaleme ekleme birleşmez). */
function apply(rows: Row[], ops: PendingOp[]): Row[] {
  return ops.reduce<Row[]>((out, { cmd: c, createdAt }, k) => {
    if (c.type === 'ADD_ITEM') return [...out, { id: `tmp-op${k}`, item: c.menuItemId!, unit: MENU[c.menuItemId!].price, qty: c.quantity ?? 1, at: createdAt!, options: (c.options ?? []).map((o) => EXTRA[Number(o.optionId.slice(1))]) }];
    if (c.type === 'REMOVE_LINE') return out.filter((r) => r.id !== c.lineId);
    if (c.type === 'SET_QUANTITY') return c.quantity ? out.map((r) => (r.id === c.lineId ? { ...r, qty: c.quantity } : r)) : out.filter((r) => r.id !== c.lineId);
    return out;
  }, rows);
}

/** Cihazın gösterdiği = sunucunun bulduğu. */
function same(rows: Row[], t: Terms, cmds: TicketCommand[], promos: Promo[] = [], at = T0) {
  const ops = cmds.map((c, k) => op(c, k, at));
  const seen = applyOptimistic(ticketOf(rows, t, promos), ops, items, groups, rulesOf(promos))!;
  const { pricing: p } = server(apply(rows, ops), t, promos, at);
  expect({ total: seen.total, tax: seen.taxTotal, service: seen.serviceChargeTotal, discount: seen.discountTotal, promo: seen.promoTotal, treat: seen.treatTotal, left: seen.remaining, issue: seen.localPriceIssue })
    .toEqual({ total: p.total, tax: p.taxTotal, service: p.serviceCharge, discount: p.discountTotal, promo: p.promoTotal, treat: p.treatTotal, left: Math.max(0, p.total - (t.paid ?? 0)), issue: undefined });
  return seen;
}

const tost: Row = { id: 'l1', item: 'tost', unit: 10_000, qty: 2, at: T0 };
const cay: Row = { id: 'l2', item: 'cay', unit: 1_500, qty: 3, at: T0 };

describe('kesintide masaya ürün eklenince tutar', () => {
  it('yüzde servis ve yüzde indirim yeni ürünle büyür', () => {
    // Bir kampanyasız, elle hesaplanmış örnek: (200 + 100) ₺, %10 indirim, %10 servis = 297 ₺.
    expect(same([tost], { service: { type: 'PERCENT', value: 1000 }, discount: { type: 'PERCENT', value: 1000 } }, [add('tost')]).total).toBe(29_700);
  });

  it('sabit ve kişi başı servis', () => {
    expect(same([tost], { service: { type: 'FIXED', value: 2_500 } }, [add('cay')]).total).toBe(24_000);
    expect(same([tost], { service: { type: 'PER_GUEST', value: 1_000 }, guests: 3 }, [add('cay')]).total).toBe(24_500);
    expect(same([tost], { service: { type: 'PER_GUEST', value: 1_000 } }, [add('cay')]).needsGuestCount).toBe(true);
    const seen = applyOptimistic(ticketOf([tost], { service: { type: 'PER_GUEST', value: 1_000 } }), [op({ type: 'SET_INFO', guestCount: 4 } as TicketCommand, 0)], items, groups, rulesOf())!;
    expect(seen).toMatchObject({ total: 24_000, serviceChargeTotal: 4_000, needsGuestCount: false });
  });

  it('servis yalnız ayarlı satış türünde başlar', () => {
    const policy: PriceRules['policy'] = { serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: true, serviceChargeOrderTypes: ['DINE_IN'] };
    expect(openingService(policy, 'DINE_IN')).toMatchObject({ type: 'PERCENT', value: 1000 });
    expect(openingService(policy, 'TAKEAWAY')).toBeNull();
    expect(openingService({ ...policy, serviceChargeAuto: false }, 'DINE_IN')).toBeNull();
    expect(openingService(undefined, 'DINE_IN')).toBeNull();
  });

  it('sabit indirim, tavanlı yüzde indirim, kalem indirimi ve ikram', () => {
    same([tost, cay], { discount: { type: 'AMOUNT', value: 3_000 } }, [add('simit', 2)]);
    same([tost], { discount: { type: 'PERCENT', value: 2_000, maxAmount: 4_200 }, service: { type: 'PERCENT', value: 750 } }, [add('tost', 3)]);
    same([{ ...tost, discount: { type: 'PERCENT', value: 1_500 } }, { ...cay, treat: true }], { service: { type: 'PERCENT', value: 1_000 } }, [{ type: 'SET_QUANTITY', lineId: 'l1', quantity: 5 } as TicketCommand, add('cay')]);
    // Tamamı ikram olan hesapta sabit servis alınmaz; ürün eklenince alınır.
    same([{ ...tost, treat: true }], { service: { type: 'FIXED', value: 2_000 } }, [add('simit')]);
  });

  it('kampanya: kapsamdaki ürün, adisyon geneli, sepet tutarı ve X al Y öde', () => {
    const service: Service = { type: 'PERCENT', value: 1_000 };
    same([tost, cay], { service }, [add('cay', 2), add('tost')], [promo({ categoryIds: ['c2'], effectValue: 2_500 })]);
    same([tost], { service, discount: { type: 'PERCENT', value: 500 } }, [add('simit', 7)], [promo({ scope: 'TICKET', effectValue: 1_333 })]);
    same([tost], { service }, [add('tost', 2)], [promo({ scope: 'TICKET', effectType: 'AMOUNT', effectValue: 5_000, minSubtotal: 35_000 })]);
    same([cay], {}, [add('cay', 2), add('simit')], [promo({ itemIds: ['cay', 'simit'], effectType: 'BUY_X_PAY_Y', buyQty: 3, payQty: 2 })]);
    same([{ ...tost, discount: { type: 'PERCENT', value: 1_000 } }, { ...cay, treat: true }], { service }, [add('cay')], [promo({}), promo({ id: 'p2', name: 'Öteki', scope: 'TICKET', priority: 1 })]);
  });

  it('kampanya saati ürünün verildiği an ile sınanır', () => {
    // 17:00–19:00 arası; ilk tost 18:00, eklenen 19:30.
    const p = [promo({ dailyStart: '17:00', dailyEnd: '19:00', effectValue: 5_000 })];
    expect(same([tost], {}, [add('tost')], p, '2026-12-21T16:30:00.000Z').total).toBe(20_000);
    expect(same([tost], {}, [add('tost')], p, '2026-12-21T15:59:00.000Z').total).toBe(15_000);
  });

  it('kısmi ödemede kampanya sabit kalır, servis ve indirim yeniden hesaplanır', () => {
    const p = [promo({ scope: 'TICKET', effectValue: 1_000 })];
    const t: Terms = { service: { type: 'PERCENT', value: 1_000 }, discount: { type: 'PERCENT', value: 1_000 }, paid: 5_000 };
    const base = ticketOf([tost], t, p);
    const ops = [op(add('tost'), 0)];
    const want = server(apply([tost], ops), t, p, T0, 2_000).pricing;
    expect(applyOptimistic(base, ops, items, groups, rulesOf(p))).toMatchObject({ total: want.total, promoTotal: 2_000, remaining: want.total - 5_000 });
    // Kuyruktaki kısmi nakitten sonra eklenen ürün de kampanya almaz.
    const unpaid = ticketOf([tost], { ...t, paid: 0 }, p);
    const later = [op({ type: 'PAY', paymentMethodId: 'n', amount: 5_000, mode: 'AMOUNT' } as TicketCommand, 0), op(add('tost'), 1)];
    const seen = applyOptimistic(unpaid, later, items, groups, rulesOf(p))!;
    expect(seen).toMatchObject({ total: want.total, promoTotal: 2_000, remaining: want.total - 5_000, status: 'OPEN' });
  });

  it('seçenekli ve tartılı kalemde satırlar ayrı yuvarlanır', () => {
    const kg: Row = { id: 'l3', item: 'peynir', unit: 1_001, qty: 0.333, at: T0, options: [250] };
    expect(ticketOf([kg]).lines[0].displayTotal).toBe(416);
    same([kg], { service: { type: 'PERCENT', value: 1_000 } }, [{ type: 'SET_QUANTITY', lineId: 'l3', quantity: 0.777 } as TicketCommand, add('peynir', 0.111, [0, 1])]);
    same([{ ...tost, options: [250, 333] }], { discount: { type: 'PERCENT', value: 777 } }, [{ type: 'SET_QUANTITY', lineId: 'l1', quantity: 3 } as TicketCommand, add('tost', 2, [1])]);
  });

  it('rastgele hesaplarda kuruş farkı çıkmaz', () => {
    let seed = 42;
    const n = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max;
    const names = ['tost', 'cay', 'simit'];
    const rule = (): Rule => (n(2) ? { type: 'PERCENT', value: 1 + n(4_000), maxAmount: n(2) ? null : n(6_000) } : { type: 'AMOUNT', value: 1 + n(9_000) });
    for (let i = 0; i < 400; i++) {
      const rows = Array.from({ length: 1 + n(4) }, (_, k): Row => {
        const item = names[n(3)];
        return { id: `s${k}`, item, unit: MENU[item].price, qty: 1 + n(5), at: T0, ...(n(4) ? {} : { treat: true }), ...(n(3) ? {} : { discount: rule() }) };
      });
      const t: Terms = {
        ...(n(2) ? { discount: rule() } : {}),
        ...(n(3) ? { service: { type: (['FIXED', 'PERCENT', 'PER_GUEST'] as const)[n(3)], value: 1 + n(2_000) } } : {}),
        guests: n(4),
      };
      const promos = [promo({ categoryIds: ['c2'], effectValue: 1 + n(5_000), stackable: true }), promo({ id: 'p2', name: 'Sepet', scope: 'TICKET', effectType: n(2) ? 'PERCENT' : 'AMOUNT', effectValue: 1 + n(3_000), stackable: true, minSubtotal: n(20_000) })].slice(0, n(3));
      const cmds: TicketCommand[] = [add(names[0], 1 + n(3), n(2) ? [n(2)] : undefined), { type: 'SET_QUANTITY', lineId: 's0', quantity: n(6) } as TicketCommand];
      same(rows, t, cmds, promos);
    }
  });
});

// Kesintide indirim, ikram, iptal ve zayi: sunucudaki `ticket-ops.ts` ile aynı satır etkisi.
type Money = Extract<TicketCommand, { type: 'TREAT' | 'VOID_LINE' | 'WASTE_LINE' | 'DISCOUNT' }>;
const money = (c: Record<string, unknown>) => ({ offlineAmount: 1, reason: 'Sebep', ...c }) as unknown as Money;
function applyMoney(rows: Row[], t: Terms, ops: PendingOp[]): { rows: Row[]; t: Terms } {
  for (const [k, { cmd }] of ops.entries()) {
    const c = cmd as Money & { lineId?: string; quantity?: number; discountType?: Rule['type']; discountValue?: number };
    if (c.type === 'DISCOUNT') {
      const d: Rule = ops[k].discountRule ?? { type: c.discountType!, value: c.discountValue!, maxAmount: null };
      if (c.lineId) rows = rows.map((r) => (r.id === c.lineId ? { ...r, discount: d } : r));
      else t = { ...t, discount: d };
      continue;
    }
    rows = rows.flatMap((r) => {
      if (r.id !== c.lineId) return [r];
      const qty = Math.min(c.quantity ?? r.qty, r.qty);
      const rest = qty < r.qty ? [{ ...r, qty: Math.round((r.qty - qty) * 1000) / 1000 }] : [];
      if (c.type !== 'TREAT') return rest;
      return [...rest, { ...r, id: rest.length ? `tmp-op${k}` : r.id, qty, treat: true, discount: undefined }];
    });
  }
  return { rows, t };
}
function sameMoney(rows: Row[], t: Terms, cmds: Money[], promos: Promo[] = [], rules: (Rule | undefined)[] = []) {
  const ops = cmds.map((c, k) => ({ ...op(c, k), ...(rules[k] ? { discountRule: { name: 'Tanımlı', ...rules[k]! } } : {}) }));
  const seen = applyOptimistic(ticketOf(rows, t, promos), ops, items, groups, rulesOf(promos))!;
  const after = applyMoney(rows, t, ops);
  const { pricing: p } = server(after.rows, after.t, promos, T0);
  expect({ total: seen.total, tax: seen.taxTotal, service: seen.serviceChargeTotal, discount: seen.discountTotal, promo: seen.promoTotal, treat: seen.treatTotal, left: seen.remaining, issue: seen.localPriceIssue })
    .toEqual({ total: p.total, tax: p.taxTotal, service: p.serviceCharge, discount: p.discountTotal, promo: p.promoTotal, treat: p.treatTotal, left: p.total, issue: undefined });
  expect(seen.lines.map((l) => [l.id, l.quantity, !!l.treat])).toEqual(after.rows.map((r) => [r.id, r.qty, !!r.treat]));
  return seen;
}

describe('kesintide indirim, ikram, iptal ve zayi', () => {
  it('ikram: tamamı ve bir kısmı', () => {
    expect(sameMoney([tost, cay], {}, [money({ type: 'TREAT', lineId: 'l1', quantity: 2 })]).total).toBe(4_500);
    const part = sameMoney([tost, cay], { service: { type: 'PERCENT', value: 1_000 } }, [money({ type: 'TREAT', lineId: 'l1', quantity: 1 })]);
    expect(part.total).toBe(15_950);
    expect(part.lines.find((l) => l.id === 'tmp-op0')).toMatchObject({ quantity: 1, treat: { reason: 'Sebep' }, netTotal: 0, queued: true });
    // İkramda kalemin indirimi kalkar.
    expect(sameMoney([{ ...tost, discount: { type: 'PERCENT', value: 5_000 } }], {}, [money({ type: 'TREAT', lineId: 'l1', quantity: 2 })]).lines[0].discount).toBeNull();
  });

  it('iptal ve zayi: tamamı ve bir kısmı, seçimli kalemde de', () => {
    expect(sameMoney([tost, cay], {}, [money({ type: 'VOID_LINE', lineId: 'l1', quantity: 2 })]).total).toBe(4_500);
    expect(sameMoney([tost, cay], {}, [money({ type: 'WASTE_LINE', lineId: 'l2', quantity: 1 })]).total).toBe(23_000);
    sameMoney([{ ...tost, options: [250, 333] }, cay], { discount: { type: 'PERCENT', value: 777 }, service: { type: 'PERCENT', value: 750 } }, [money({ type: 'VOID_LINE', lineId: 'l1', quantity: 1 }), money({ type: 'TREAT', lineId: 'l2', quantity: 2 })]);
    sameMoney([{ id: 'l3', item: 'peynir', unit: 1_001, qty: 0.777, at: T0 }, cay], {}, [money({ type: 'WASTE_LINE', lineId: 'l3', quantity: 0.777 })]);
  });

  it('indirim: kalem ve adisyon, yüzde, tutar, tavanlı tanımlı', () => {
    expect(sameMoney([tost, cay], {}, [money({ type: 'DISCOUNT', lineId: 'l1', discountType: 'PERCENT', discountValue: 1_000 })]).total).toBe(22_500);
    expect(sameMoney([tost, cay], {}, [money({ type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 4_500 })]).total).toBe(20_000);
    const seen = sameMoney([tost, cay], { service: { type: 'PERCENT', value: 1_000 } }, [money({ type: 'DISCOUNT', discountId: 'd1' })], [], [{ type: 'PERCENT', value: 2_000, maxAmount: 1_000 }]);
    expect(seen.discount).toMatchObject({ discountId: 'd1', name: 'Tanımlı', amount: 1_000, maxAmount: 1_000 });
    // Eski indirimin yerine geçer.
    expect(sameMoney([tost], { discount: { type: 'PERCENT', value: 5_000 } }, [money({ type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1_000 })]).total).toBe(18_000);
  });

  it('kampanya yeni sepete göre yeniden bulunur', () => {
    const three = [promo({ itemIds: ['cay'], effectType: 'BUY_X_PAY_Y', buyQty: 3, payQty: 2 })];
    expect(sameMoney([tost, cay], {}, [money({ type: 'VOID_LINE', lineId: 'l1', quantity: 1 })], three).total).toBe(13_000);
    sameMoney([tost, cay], {}, [money({ type: 'TREAT', lineId: 'l1', quantity: 2 })], [promo({ scope: 'TICKET', effectType: 'AMOUNT', effectValue: 2_000, minSubtotal: 10_000 })]);
  });

  it('tanımı bilinmeyen indirimde ve bulunmayan kalemde tutar kesin sayılmaz', () => {
    const base = ticketOf([tost]);
    expect(applyOptimistic(base, [op(money({ type: 'DISCOUNT', discountId: 'd1' }), 0)], items, groups, rulesOf())!.localPriceIssue).toBe('INCOMPLETE');
    expect(applyOptimistic(base, [op(money({ type: 'VOID_LINE', lineId: 'yok', quantity: 1 }), 0)], items, groups, rulesOf())!.localPriceIssue).toBe('INCOMPLETE');
  });

  it('gönderilmekte olan çevrimiçi işlem hesabı önceden değiştirmez', () => {
    const base = ticketOf([tost]);
    const seen = applyOptimistic(base, [{ opId: 'x', createdAt: T0, cmd: { type: 'TREAT', lineId: 'l1', quantity: 1, reason: 'Sebep' } }], items, groups, rulesOf())!;
    expect(seen).toMatchObject({ total: 20_000, lines: [{ quantity: 2, treat: null }] });
  });

  it('rastgele işlemlerde kuruş farkı çıkmaz', () => {
    let seed = 7;
    const n = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max;
    const names = ['tost', 'cay', 'simit'];
    for (let i = 0; i < 400; i++) {
      const rows = Array.from({ length: 2 + n(3) }, (_, k): Row => ({ id: `s${k}`, item: names[n(3)], unit: 1 + n(9_999), qty: 1 + n(5), at: T0, ...(n(2) ? { options: [n(700), n(90)] } : {}) }));
      const pick = () => `s${n(2)}`;
      const cmds: Money[] = [money({ type: 'TREAT', lineId: 's0', quantity: 1 + n(rows[0].qty) }), money({ type: n(2) ? 'VOID_LINE' : 'WASTE_LINE', lineId: 's1', quantity: 1 + n(rows[1].qty) }),
        money({ type: 'DISCOUNT', discountType: n(2) ? 'PERCENT' : 'AMOUNT', discountValue: 1 + n(9_000) })];
      if (n(2)) cmds.unshift(money({ type: 'DISCOUNT', lineId: pick(), discountType: 'PERCENT', discountValue: 1 + n(9_000) }));
      const discounted = 'discountValue' in cmds[0] ? (cmds[0] as { lineId?: string }).lineId : null;
      // İndirimli kalem bölünmez: ekran yalnız tamamına izin verir.
      for (const c of cmds.slice(discounted ? 1 : 0)) if ('lineId' in c && c.lineId === discounted && 'quantity' in c) c.quantity = rows.find((r) => r.id === discounted)!.qty;
      sameMoney(rows, n(2) ? { service: { type: 'PERCENT', value: 1 + n(2_000) } } : {}, cmds);
    }
  });
});

// Aynı örnek veritabanlı sunucuda: apps/api/test/pos-offline-payment.e2e-spec.ts
it('sunucuya kuyruktan giden örnek: önce 311,85 ₺, kısmi ödeme ve yeni çaydan sonra 331,65 ₺', () => {
  const kebap: Row = { id: 'l1', item: 'kebap', unit: 30_000, qty: 1, at: T0 };
  const menu = new Map([...items, ['kebap', { ...items.get('cay')!, id: 'kebap', price: 30_000 }], ['cay', { ...items.get('cay')!, price: 2_000 }]]);
  MENU.kebap = { price: 30_000, category: 'c9' };
  const p = [promo({ itemIds: ['cay'], effectValue: 2_500 })];
  const base = ticketOf([kebap], { service: { type: 'PERCENT', value: 1_000 }, discount: { type: 'PERCENT', value: 1_000 }, orderType: 'TAKEAWAY' }, p);
  const pay = { type: 'PAY', paymentMethodId: 'n', amount: 10_000, mode: 'AMOUNT' } as TicketCommand;
  expect(applyOptimistic(base, [op(add('cay'), 0)], menu, groups, rulesOf(p))).toMatchObject({ total: 31_185, remaining: 31_185 });
  expect(applyOptimistic(base, [op(add('cay'), 0), op(pay, 1), op(add('cay'), 2)], menu, groups, rulesOf(p))).toMatchObject({ total: 33_165, remaining: 23_165, promoTotal: 500 });
});

describe('kural cihazda yoksa tutar doğrulanmış sayılmaz', () => {
  const after = (t: Ticket, rules: PriceRules | null, cmd: TicketCommand = add('cay')) => applyOptimistic(t, [op(cmd, 0)], items, groups, rules)!.localPriceIssue;
  it('işlem ayarı, kampanya listesi, indirim tavanı ya da servis kuralı eksik', () => {
    const base = ticketOf([tost]);
    expect(after(base, rulesOf())).toBeUndefined();
    expect(after(base, null)).toBe('INCOMPLETE');
    expect(after(base, { policy: NO_SERVICE })).toBe('INCOMPLETE');
    expect(after({ ...base, serviceChargeTotal: 500 }, rulesOf())).toBe('INCOMPLETE');
    const d = ticketOf([tost], { discount: { type: 'PERCENT', value: 1_000 } });
    expect(after({ ...d, discount: { ...d.discount!, maxAmount: undefined } }, rulesOf())).toBe('INCOMPLETE');
  });
  it('kupon, bilinmeyen kampanya, sınırlı kampanya ve menüde olmayan ürün', () => {
    const p = promo({});
    const base = ticketOf([tost], {}, [p]);
    expect(after(base, rulesOf([p]))).toBeUndefined();
    expect(after({ ...base, selectedPromotionIds: ['k1'] }, rulesOf([p]))).toBe('INCOMPLETE');
    expect(after(base, rulesOf([]))).toBe('INCOMPLETE');
    // Bağlantı varken kuyruk boşalana dek hak doğrulanamaz.
    expect(after(base, rulesOf([{ ...p, usageLimit: 10, used: 9 }]))).toBe('INCOMPLETE');
    expect(after(base, rulesOf([p]), { type: 'ADD_ITEM', menuItemId: 'yok', quantity: 1 } as TicketCommand)).toBe('INCOMPLETE');
  });
});

describe('kesintide sınırlı kampanya', () => {
  // İşlemleri, örnek adisyonun gününde eşitle. 12 saat aşımı ayrı sınanır.
  beforeEach(() => void vi.useFakeTimers({ now: new Date(T0), toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());
  const p = promo({ usageLimit: 10, used: 2 });
  const free = promo({ id: 'p2', name: 'Sınırsız', categoryIds: ['c2'], effectValue: 2_000 });
  const offline = (promos: Promo[]): PriceRules => ({ ...rulesOf(promos), offline: true });
  it('kendiliğinden uygulanmaz, tutar doğrulanmış kalır ve nedeni notta yazar; sınırsız kampanya sürer', () => {
    const t = applyOptimistic(ticketOf([tost]), [op(add('cay'), 0)], items, groups, offline([p, free]))!;
    expect(t).toMatchObject({ total: 20_000 + 1_200, promoTotal: 300 });
    expect(t.localPriceIssue).toBeUndefined();
    expect(t.promotions).toContainEqual(expect.objectContaining({ promotionId: 'p1', applied: false, offline: true }));
  });
  it('bağlantı varken uygulanmış indirim kesintide düşer; yeni ürün eklenmese de kalan indirimsizdir', () => {
    const base = ticketOf([tost], {}, [p]);
    expect(base.total).toBe(18_000);
    const t = applyOptimistic(base, [], items, groups, offline([p]))!;
    expect(t).toMatchObject({ total: 20_000, remaining: 20_000, promoTotal: 0 });
    expect(t.localPriceIssue).toBeUndefined();
    // Ödemesi alınmış adisyonun hakkı sunucuda tutulmuştur: dokunulmaz.
    expect(applyOptimistic({ ...base, paidTotal: 1_000, remaining: 17_000 }, [], items, groups, offline([p]))!.total).toBe(18_000);
    expect(applyOptimistic(base, [], items, groups, rulesOf([p]))!.total).toBe(18_000);
  });
  it('müşteri etiketi üyeliği doğrulamaz; genel kampanyanın adı ve sınırsız indirim korunur', () => {
    const personal = { ...p, id: 'özel', name: 'Örnek Üye Özel', requireCustomer: true };
    const t = applyOptimistic({ ...ticketOf([tost]), customerLabel: 'Başka üye' }, [op(add('cay'), 0)], items, groups, offline([personal, p, free]))!;
    expect(t).toMatchObject({ total: 21_200, promoTotal: 300 });
    expect(t.promotions).toContainEqual(expect.objectContaining({ promotionId: personal.id, name: '', offline: true }));
    expect(t.promotions).toContainEqual(expect.objectContaining({ promotionId: p.id, name: p.name, offline: true }));
    expect(personal.name).toBe('Örnek Üye Özel');
  });
  it('müşteri başına sınırlı kampanya da uygulanmaz', () => {
    const t = applyOptimistic({ ...ticketOf([tost]), customerLabel: 'A. K.' }, [op(add('cay'), 0)], items, groups, offline([{ ...p, usageLimit: null, customerLimit: 1 }]))!;
    expect([t.promoTotal, t.localPriceIssue]).toEqual([0, undefined]);
  });
});

it.each(['money.ts', 'pricing.ts', 'promotions.ts'])('%s sunucudakiyle aynı (değilse: node apps/web/scripts/sync-pricing.mjs)', (name) => {
  const read = (path: string) => readFileSync(join(__dirname, path, name), 'utf8');
  expect(read('../../lib/posPricing')).toBe(`// Kaynak apps/api/src/pos/${name}. Güncellemek için node apps/web/scripts/sync-pricing.mjs\n${read('../../../../api/src/pos')}`);
});

describe('kesinti sırasında adisyon kampanyası', () => {
  // İşlemleri, örnek adisyonun gününde eşitle. 12 saat aşımı ayrı sınanır.
  beforeEach(() => void vi.useFakeTimers({ now: new Date(late), toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());
  const p = promo({ scope: 'TICKET', endsAt: '2026-12-21T15:05:00.000Z' });
  const rules = { ...rulesOf([p]), offline: true };
  const late = '2026-12-21T15:10:00.000Z';
  it('son işlem anını kullanır, geç ödeme indirimi değiştirmez', () => {
    const t = applyOptimistic(ticketOf([tost]), [op(add('cay'), 0), op({ type: 'PAY', amount: 500 } as TicketCommand, 1, late)], items, groups, rules)!;
    expect(t.total).toBe(19350);
    expect(t.localPriceIssue).toBeUndefined();
  });
  it('geç gelen eski komut hesap anını geriye götürmez', () => {
    const t = applyOptimistic({ ...ticketOf([tost]), promotionsAt: late }, [op(add('cay'), 0)], items, groups, rules)!;
    expect(t.total).toBe(21500);
  });
  it('listede başka bir kural varken kayıp kampanya için de ödeme durur', () => {
    const t = applyOptimistic(ticketOf([tost], {}, [promo({})]), [op(add('cay'), 0)], items, groups,
      { ...rulesOf([promo({ id: 'baska', itemIds: ['peynir'] })]), offline: true })!;
    expect(t.localPriceIssue).toBe('INCOMPLETE');
  });
  it('kısmi ödemeden sonra indirimi dondurur, yeni çayı tam fiyatla ekler', () => {
    const defs = [promo({})];
    const t = applyOptimistic(ticketOf([tost], { paid: 5000 }, defs), [op(add('cay'), 0)], items, groups, { ...rulesOf(defs), offline: true })!;
    expect(t).toMatchObject({ total: 19500, remaining: 14500 });
    expect(t.localPriceIssue).toBeUndefined();
  });
});
