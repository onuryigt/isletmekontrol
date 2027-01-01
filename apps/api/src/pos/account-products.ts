/**
 * Carinin aldığı ürünler (docs/pos-5.md "Carinin aldığı ürünler"): cariye yazılan
 * ödemelerin kalem payları, iadeleri düşülmüş. Toplam, dönemin cari hareketlerindeki
 * satışlara (iadeleri düşülmüş harcama) her zaman eşittir; ürünü bilinmeyen eski
 * harcama ayrı satırda durur.
 */

import type { Prisma } from '@prisma/client';

import { absentChance, CHANCE } from '../common/chance';
import type { Tx } from '../db/prisma.service';
import { allocate } from './money';
import type { AllocationRow } from './payment-kinds';
import { OPEN_RETURN } from './payments';
import { priceOf } from './pricing';
import { pointsBack, serviceOf, type RefundLine } from './refund-quote';
import { SERVICE_ROW } from './split';

export type ProductKind = 'PRODUCT' | 'SERVICE' | 'UNLISTED';
export interface AccountProduct { kind: ProductKind; menuItemId: string | null; name: string | null; quantity: number | null; amount: number; lastPurchase: string }

export interface ProductCharge {
  day: string;
  branchId?: string | null;
  /** İadeleri düşülmüş harcama. */
  net: number;
  rows: { lineId: string; name: string; menuItemId: string | null; amount: number; quantity: number | null }[];
  /** Bu ödemeye düşen iadeler: tutarı ve iade edilen kalemlerin ağırlığı. */
  refunds: { amount: number; lines: { lineId: string; amount: number }[] }[];
}

const total = (rows: { amount: number }[]) => rows.reduce((a, r) => a + r.amount, 0);

/** Harcamanın ürünleri: iade önce kendi kaleminden, artanı öteki kalemlerden düşer; toplam `net`tir. */
export function chargeRows(c: ProductCharge) {
  const left = c.rows.map((r) => r.amount);
  for (const f of c.refunds) {
    if (!total(f.lines)) continue;
    allocate(f.amount, f.lines.map((l) => l.amount)).forEach((x, n) => {
      let give = x;
      c.rows.forEach((r, i) => {
        if (r.lineId !== f.lines[n].lineId) return;
        const take = Math.min(give, left[i]);
        left[i] -= take; give -= take;
      });
    });
  }
  const over = left.reduce((a, x) => a + x, 0) - c.net;
  if (over > 0) allocate(over, left).forEach((x, i) => { left[i] -= x; });
  const rows = c.rows.map((r, i) => ({ ...r, amount: left[i], quantity: r.quantity === null || !r.amount ? r.quantity : (r.quantity * left[i]) / r.amount }));
  return { rows: rows.filter((r) => r.amount > 0), unlisted: over < 0 ? -over : 0 };
}

export function productTotals(charges: ProductCharge[]): AccountProduct[] {
  const out = new Map<string, AccountProduct>();
  const add = (key: string, kind: ProductKind, day: string, amount: number, quantity: number | null, name: string | null, menuItemId: string | null) => {
    const row = out.get(key) ?? { kind, menuItemId, name, quantity: kind === 'PRODUCT' ? 0 : null, amount: 0, lastPurchase: day };
    row.amount += amount;
    if (row.quantity !== null) row.quantity += quantity ?? 0;
    if (day >= row.lastPurchase) { row.lastPurchase = day; row.name = name; }
    out.set(key, row);
  };
  for (const c of charges) {
    const { rows, unlisted } = chargeRows(c);
    for (const r of rows) {
      const service = r.lineId === SERVICE_ROW;
      add(service ? SERVICE_ROW : r.menuItemId ?? 'ad:' + r.name, service ? 'SERVICE' : 'PRODUCT', c.day, r.amount, r.quantity, service ? null : r.name, r.menuItemId);
    }
    if (unlisted) add('UNLISTED', 'UNLISTED', c.day, unlisted, null, null, null);
  }
  return [...out.values()].map((r) => ({ ...r, quantity: r.quantity === null ? null : Math.round(r.quantity * 1000) / 1000 })).sort((a, b) => b.amount - a.amount || (a.name ?? '').localeCompare(b.name ?? '', 'tr'));
}

/**
 * İadenin ağırlıkları: kalemlerin para olarak dönen payı ve ayrı duran servis payı.
 * Puan olarak dönen pay cariye yazılmamıştır, hiçbir kaleme yüklenmez.
 */
export function refundShares(r: { lines: RefundLine[]; payments: { kind?: string; amount?: number }[] }): { lineId: string; amount: number }[] {
  const points = pointsBack(r);
  return [...r.lines.map((l, i) => ({ lineId: l.lineId, amount: Math.max(0, l.amount - points.lines[i]) })),
    { lineId: SERVICE_ROW, amount: Math.max(0, serviceOf(r.lines) - points.service) }];
}

/** Dönem verilmezse carinin bütün geçmişi okunur: adisyonlar parça parça, yalnız fiyatın istediği alanlarla gelir. */
const BATCH = 1000;
const DISCOUNT = { discountType: true, discountValue: true, discountMaxAmount: true, promoDiscount: true } as const;
const TICKET_FIELDS = {
  id: true, ...DISCOUNT, extraDiscounts: true, serviceChargeType: true, serviceChargeValue: true, guestCount: true,
  lines: { select: { id: true, kind: true, parentLineId: true, unitPrice: true, quantity: true, taxRateBp: true, treat: true, removedAt: true, ...DISCOUNT } },
  refunds: { where: { kind: { not: OPEN_RETURN }, saleId: { not: null } }, orderBy: { seq: 'asc' }, select: { payments: true, lines: true } },
} satisfies Prisma.PosTicketSelect;

/** Almayı bırakmış sayılmak için ürün en az bu kadar ayrı günde alınmış olmalı. */
const MIN_DAYS = 4;
/** Alışveriş başına harcama da en az ürünün payının bu kadarı düşmüş olmalı; yoksa yerine başka ürün alıyordur. */
const SPEND_DROP = 0.5;
const MONTH = 30, TOP = 10;
export interface DroppedProduct { menuItemId: string; name: string; days: number; of: number; lastPurchase: string; since: number; monthly: number; /** Ürünü aldığı şubeler. */ branchIds: string[] }

/**
 * Carinin düzenli alırken bıraktığı ürünler. Ürün, ilk ve son alınışı arasındaki `of` alışveriş gününün `days` tanesinde
 * alınmıştır; cari ondan sonra `since` ayrı gün daha alışveriş yapıp ürünü hiç almamış ve harcaması da düşmüştür.
 * Rastlantı payı ilk alıştan sonraki bütün alışverişlerle ölçülür: yalnız iki alış arasına bakmak payı hep yüksek gösterir.
 * Cari hiç gelmiyorsa ürün bırakılmış sayılmaz. `monthly`: alındığı dönemdeki 30 günlük tutar.
 */
export function droppedProducts(charges: ProductCharge[]): DroppedProduct[] {
  const spent = new Map<string, number>(), found = new Map<string, { name: string; days: Set<string>; amount: number; branches: Set<string> }>();
  for (const c of charges) {
    for (const r of chargeRows(c).rows) {
      spent.set(c.day, (spent.get(c.day) ?? 0) + r.amount);
      if (!r.menuItemId) continue;
      const p = found.get(r.menuItemId) ?? { name: r.name, days: new Set<string>(), amount: 0, branches: new Set<string>() };
      if (c.branchId) p.branches.add(c.branchId);
      p.days.add(c.day); p.amount += r.amount; p.name = r.name;
      found.set(r.menuItemId, p);
    }
  }
  const all = [...spent.keys()], perVisit = (days: string[]) => days.reduce((a, d) => a + spent.get(d)!, 0) / days.length;
  const tried = [...found].filter(([, p]) => p.days.size >= MIN_DAYS);
  return tried.flatMap(([menuItemId, p]) => {
    const own = [...p.days].sort(), first = own[0], lastPurchase = own.at(-1)!;
    const during = all.filter((d) => d >= first && d <= lastPurchase), after = all.filter((d) => d > lastPurchase), of = during.length, since = after.length;
    if (!since || absentChance(of + since - 1, p.days.size - 1, since) > CHANCE / tried.length) return [];
    if (perVisit(during) - perVisit(after) < (SPEND_DROP * p.amount) / of) return [];
    const span = (Date.parse(lastPurchase) - Date.parse(first)) / 86_400_000 + 1;
    return [{ menuItemId, name: p.name, days: p.days.size, of, lastPurchase, since, monthly: Math.round((p.amount * MONTH) / Math.max(MONTH, span)), branchIds: [...p.branches] }];
  }).sort((a, b) => b.monthly - a.monthly);
}

/** Dönem iş gününe göredir; iade, satışın yapıldığı güne yazılır. Şubesi belli olmayan hareket ekstredeki gibi herkese görünür. */
async function productCharges(tx: Tx, partyId: string, range: { from: string | null; to: string | null }, branchIds: string[]): Promise<ProductCharge[]> {
  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
  const charges = await tx.posAccountEntry.findMany({
    where: { partyId, kind: 'CHARGE', reversedAt: null, OR: [{ branchId: { in: branchIds } }, { branchId: null }],
      ...(range.from || range.to ? { businessDate: { ...(range.from ? { gte: day(range.from) } : {}), ...(range.to ? { lte: day(range.to) } : {}) } } : {}) },
    select: { amount: true, paymentId: true, ticketId: true, branchId: true, businessDate: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  const backOf = new Map<string, number>();
  const payments = new Map<string, AllocationRow[] | null>();
  // Kalemin birim payı: tutarla ödenen adisyonda adet, ödenen payın kalem netine oranıdır.
  const lineOf = new Map<string, { quantity: number; net: number }>();
  const refundsOf = new Map<string, { payments: unknown; lines: unknown }[]>();
  for (let at = 0; at < charges.length; at += BATCH) {
    const part = charges.slice(at, at + BATCH);
    const paymentIds = part.flatMap((c) => (c.paymentId ? [c.paymentId] : []));
    const ticketIds = [...new Set(part.flatMap((c) => (c.ticketId ? [c.ticketId] : [])))];
    const back = await tx.posAccountEntry.groupBy({ by: ['paymentId'], where: { partyId, kind: 'ADJUST', reversedAt: null, paymentId: { in: paymentIds } }, _sum: { amount: true } });
    for (const b of back) backOf.set(b.paymentId!, b._sum.amount ?? 0);
    for (const p of await tx.posTicketPayment.findMany({ where: { id: { in: paymentIds } }, select: { id: true, allocation: true } })) payments.set(p.id, p.allocation as unknown as AllocationRow[] | null);
    for (const t of await tx.posTicket.findMany({ where: { id: { in: ticketIds } }, select: TICKET_FIELDS })) {
      const { tops } = priceOf(t);
      for (const l of t.lines) lineOf.set(l.id, { quantity: Number(l.quantity), net: tops.get(l.id)?.net ?? 0 });
      refundsOf.set(t.id, t.refunds);
    }
  }
  return charges.map((c) => ({
    day: (c.businessDate ?? c.createdAt).toISOString().slice(0, 10), branchId: c.branchId,
    net: -c.amount - (backOf.get(c.paymentId ?? '') ?? 0),
    rows: ((c.paymentId && payments.get(c.paymentId)) || []).map(({ lineId, name, menuItemId, amount, quantity }) => {
      const l = lineOf.get(lineId);
      return { lineId, name, menuItemId: menuItemId ?? null, amount, quantity: quantity ?? (l?.net ? (l.quantity * amount) / l.net : null) };
    }),
    refunds: (refundsOf.get(c.ticketId ?? '') ?? []).flatMap((r) => (r.payments as unknown as { paymentId: string; kind: string; amount: number }[])
      .filter((p) => p.paymentId === c.paymentId).map((p, _, all) => ({ amount: p.amount, lines: refundShares({ lines: r.lines as unknown as RefundLine[], payments: all }) }))),
  }));
}

export async function accountProducts(tx: Tx, partyId: string, range: { from: string | null; to: string | null }, branchIds: string[]) {
  const items = productTotals(await productCharges(tx, partyId, range, branchIds));
  return { items, total: total(items) };
}

/** Son 180 günün alışverişinden; satıştan kalkmış ya da carinin aldığı şubelerde satışa kapatılmış ürün yazılmaz. */
export const DROPPED_DAYS = 180;
export async function accountDropped(tx: Tx, partyId: string, from: string, branchIds: string[]) {
  const rows = droppedProducts(await productCharges(tx, partyId, { from, to: null }, branchIds));
  const sold = new Set((await tx.posMenuItem.findMany({ where: { id: { in: rows.map((r) => r.menuItemId) }, active: true, archivedAt: null }, select: { id: true } })).map((i) => i.id));
  const closed = new Set((await tx.posMenuItemPrice.findMany({ where: { itemId: { in: [...sold] }, available: false }, select: { itemId: true, branchId: true } })).map((p) => p.itemId + p.branchId));
  return rows.filter((r) => sold.has(r.menuItemId) && !(r.branchIds.length && r.branchIds.every((b) => closed.has(r.menuItemId + b)))).slice(0, TOP).map(({ branchIds: _, ...r }) => r);
}
