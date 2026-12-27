import { UnprocessableEntityException } from '@nestjs/common';
import type { PosTicket, PosTicketLine, PosTicketPayment, Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { earnFor, type ProgramType } from '../loyalty/loyalty';
import { scopeAt, scopedReturn, scopedRows, scopeTest, ticketStart, type ScopedRow, type ScopedRules } from '../loyalty/loyalty-scope';
import { bump, programAt } from '../loyalty/loyalty-pool';
import { type EarnRule, withRule } from '../loyalty/loyalty-tiers';
import { pointlessPayments } from './corporate/corporate-db';
import type { Pricing } from './pricing';
import { lineShare } from './split';

export type ProductRule = { itemId: string; points: number };
export type ProductRules = { productMode: boolean; earn: ProductRule[]; rewards: ProductRule[] };
export type EarnRow = { lineId: string; quantity: number; points: number; rewardQuantity?: number };
export type LoyaltySnapshot = { mode: string; memberId: string; rows: EarnRow[]; points: number; total: number; /** SCOPED: seçilen ürünlerin kapanıştaki payı ve kuralı. */ scoped?: ScopedRow[]; rules?: ScopedRules };

export async function productRules(tx: Tx, businessId: string) {
  const policy = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { loyaltyRules: true } });
  const rules = policy?.loyaltyRules as ProductRules | null;
  return rules?.productMode ? rules : null;
}

/** Kademe, harcamayla düşmez. İade sonrası net kazanımı esas alır. */
export function tierOf(earned: number, stamp = false) {
  const labels = ['Bronz', 'Gümüş', 'Altın', 'Platin', 'Elmas'];
  const limits = stamp ? [0, 10, 25, 50, 100] : [0, 1000, 2500, 5000, 10000];
  const index = limits.filter((n) => n <= Math.max(0, earned)).length - 1;
  return { name: labels[index], next: labels[index + 1] ?? null, left: limits[index + 1] ? limits[index + 1] - earned : 0 };
}

/** Ara iadeyi her seferinde ayrı yuvarlamak son kuruşu kaybettirir. */
export function refundDelta(points: number, total: number, prior: number, amount: number) {
  if (total <= 0 || points <= 0) return 0;
  const part = (n: number) => Math.round(points * (Math.min(n, total) / total));
  return part(prior + amount) - part(prior);
}

type Line = Pick<PosTicketLine, 'id' | 'parentLineId' | 'menuItemId' | 'quantity' | 'name' | 'paidAmount' | 'paidQuantity'>;

export function rewardsOf(rules: ProductRules, lines: Line[], pricing: Pricing, remaining: number) {
  const prices = new Map(rules.rewards.map((r) => [r.itemId, r.points]));
  return lines.flatMap((l) => {
    const cost = l.menuItemId && prices.get(l.menuItemId);
    const qty = Number(l.quantity) - Number(l.paidQuantity);
    if (!cost || l.parentLineId || qty < 1) return [];
    const amount = lineShare((pricing.tops.get(l.id)?.net ?? 0) - l.paidAmount, qty, 1);
    return amount > 0 && amount <= remaining ? [{ lineId: l.id, name: l.name, cost, amount }] : [];
  });
}

export function productEarn(rules: ProductRules, lines: Line[], pricing: Pricing, payments: Pick<PosTicketPayment, 'kind' | 'status' | 'allocation'>[]) {
  const prices = new Map(rules.earn.map((r) => [r.itemId, r.points]));
  const free = new Map<string, number>();
  const gifts = new Map<string, number>();
  for (const p of payments) {
    if (p.status !== 'SUCCESS' || !['STAFF_POINTS', 'LOYALTY', 'UNPAID'].includes(p.kind)) continue;
    for (const row of (p.allocation ?? []) as { lineId: string; quantity?: number }[]) {
      if (p.kind === 'LOYALTY' && row.quantity) gifts.set(row.lineId, (gifts.get(row.lineId) ?? 0) + row.quantity);
      free.set(row.lineId, (free.get(row.lineId) ?? 0) + (row.quantity ?? Infinity));
    }
  }
  const rows: EarnRow[] = [];
  for (const l of lines) {
    const rate = l.menuItemId && prices.get(l.menuItemId);
    if (l.parentLineId || !rate || !pricing.tops.get(l.id)?.net) continue;
    const quantity = Math.max(0, Number(l.quantity) - (free.get(l.id) ?? 0));
    const points = Math.floor(rate * Math.round(quantity * 1000) / 1000);
    if (points > 0) rows.push({ lineId: l.id, quantity, points, rewardQuantity: gifts.get(l.id) });
  }
  return rows;
}

/** Kazanımı tutar oranıyla değil kalem kalem izlenen adisyonlar. */
export const LINE_MODES = ['PRODUCT', 'SCOPED'];

/** Satış kancası uygun alışverişte tek kazanım yazar. Aynı işlem içinde
 * yüzdeyi ürün puanına çeviririz. Sonraki iade kapanış kuralını kullanır. */
export async function settleProductEarn(tx: Tx, ticket: PosTicket, saleId: string, lines: Line[], pricing: Pricing, taken: PosTicketPayment[]) {
  if (ticket.status !== 'PAID' || !ticket.customerRef) return;
  const where = { businessId: ticket.businessId, accountId: ticket.accountId };
  const earn = await tx.loyaltyTransaction.findFirst({ where: { ...where, saleId, kind: 'EARN', reversedAt: null } });
  const memberId = earn?.memberId ?? taken.find((p) => p.status === 'SUCCESS' && p.loyaltyMemberId)?.loyaltyMemberId;
  if (!memberId) return;
  let snapshot = ticket.loyaltySnapshot as LoyaltySnapshot | null;
  if (!snapshot) {
    // Kazanım hangi programa yazıldıysa kuralı da odur.
    const program = await programAt(tx, ticket.businessId, earn ? earn.programBranchId : ticket.branchId);
    if (!program) return;
    // Puan kapalı anlaşmalı şirketin payı, Ödenmez yazılan pay gibi kazandırmaz.
    const silent = await pointlessPayments(tx, ticket.accountId, taken);
    const payments = taken.map((p) => (silent.has(p.id) ? { ...p, kind: 'UNPAID' as const } : p));
    const rules = program.type === 'POINTS' ? await productRules(tx, ticket.businessId) : null;
    const rows = rules && earn ? productEarn(rules, lines, pricing, payments) : [];
    // Ürün seçimi varsa kazanım yalnız seçilen kalemlerin ödenen tutarından (adisyonun açıldığı andaki seçimle).
    const side = !rules && program.type !== 'DISCOUNT' ? (await scopeAt(tx, ticket.businessId, ticketStart(ticket))).earn : null;
    const scoped = side || (silent.size && !rules && program.type !== 'DISCOUNT') ? scopedRows(lines, (id) => pricing.tops.get(id)?.net ?? 0, payments, await scopeTest(tx, ticket.businessId, side, lines.map((l) => l.menuItemId))) : undefined;
    // Oran, kazanımın yazıldığı andaki kademeninkidir.
    const applied = earn?.earnRule && program.type === 'POINTS' ? withRule(program, earn.earnRule as EarnRule) : program;
    const programRules = { ...applied, type: applied.type as ProgramType };
    const points = rules ? rows.reduce((n, row) => n + row.points, 0)
      : scoped ? (earn ? earnFor(programRules, Math.min(earn.amount ?? 0, scoped.reduce((a, r) => a + r.amount, 0))) : 0)
        : earn?.points ?? 0;
    if (points > 2_147_483_647) throw new UnprocessableEntityException('Kazanım sınırı aşıldı.');
    snapshot = {
      mode: rules ? 'PRODUCT' : scoped ? 'SCOPED' : program.type, rows, points, memberId, total: ticket.total,
      ...(scoped ? { scoped, rules: { type: programRules.type, earnRateBp: applied.earnRateBp, minSpend: applied.minSpend } } : {}),
    };
    await tx.posTicket.update({ where: { id: ticket.id }, data: { loyaltySnapshot: snapshot as Prisma.InputJsonValue } });
  }
  if (earn && LINE_MODES.includes(snapshot.mode) && earn.memberId === snapshot.memberId && earn.points !== snapshot.points) {
    const increment = snapshot.points - earn.points;
    await tx.loyaltyTransaction.update({ where: { id: earn.id }, data: { points: snapshot.points, ...(snapshot.mode === 'PRODUCT' ? { note: 'Ürün puanı' } : {}) } });
    await bump(tx, earn, { balance: increment, earnedTotal: increment });
  }
}

export function returnedPoints(snapshot: LoyaltySnapshot, prior: number, amount: number, quantities: Map<string, number>) {
  if (!LINE_MODES.includes(snapshot.mode)) return refundDelta(snapshot.points, snapshot.total, prior, amount);
  if (prior + amount >= snapshot.total) return snapshot.points;
  if (snapshot.scoped && snapshot.rules) return scopedReturn(snapshot.rules, snapshot.scoped, snapshot.points, quantities);
  return snapshot.rows.reduce((n, row) => n + refundDelta(row.points, row.quantity, 0, Math.max(0, (quantities.get(row.lineId) ?? 0) - (row.rewardQuantity ?? 0))), 0);
}

/** Dağıtıcı sondan başlar. Önce iade edilen ödülün puanı, sonra normal
 * ödemeler döner. Aynı satırda hem ödül hem satış varsa ilk adet ödüldür. */
export function rewardRefundOrder(
  payments: Pick<PosTicketPayment, 'id' | 'kind' | 'allocation' | 'amount' | 'refundedAmount'>[],
  lines: { lineId: string; amount: number }[],
  /** Kalemin önceki iadelerde dönen tutarı. */
  before: ReadonlyMap<string, number> = new Map(),
) {
  const past = new Map(before);
  const amounts = new Map(lines.map((l) => [l.lineId, l.amount]));
  type Part = { id: string; available: number };
  const ordinary: Part[] = [];
  const gifts: Part[] = [];
  const rest: Part[] = [];
  for (const p of payments) {
    const available = p.amount - p.refundedAmount;
    const rows = p.kind === 'LOYALTY' && Array.isArray(p.allocation) ? p.allocation as { lineId: string; amount: number; points?: number; reward?: boolean }[] : [];
    if (!rows[0]?.points && !rows[0]?.reward) {
      ordinary.push({ id: p.id, available });
      continue;
    }
    // Seçili ürünlere verilen ödül birden çok kaleme dağılmış olabilir; her pay kendi kaleminin iadesinde döner.
    let take = 0;
    for (const row of rows[0].points ? rows.slice(0, 1) : rows) {
      const left = amounts.get(row.lineId) ?? 0;
      // Bu payın önceki iadede dönen bölümü tekrar verilmez; yoksa başka kalemin ödülü yanlış iadede döner.
      const done = Math.min(row.amount, past.get(row.lineId) ?? 0);
      past.set(row.lineId, (past.get(row.lineId) ?? 0) - done);
      const part = Math.min(left, available - take, rows[0].points ? Infinity : row.amount - done);
      take += part;
      amounts.set(row.lineId, left - part);
    }
    if (take) gifts.push({ id: p.id, available: take });
    if (available > take) rest.push({ id: p.id, available: available - take });
  }
  return [...rest, ...ordinary, ...gifts];
}
