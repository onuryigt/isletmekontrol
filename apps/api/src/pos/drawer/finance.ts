import { randomUUID } from 'node:crypto';
import type { PosDrawerSession, Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { paymentLines } from '../../finance/finance-common';
import type { StaffCtx } from '../pos-auth.service';
import { ensurePosSource } from '../sales-bridge';
import { conflict, declaration, expected, money, sum } from './rules';
import { FiscalZ, zNumber } from './fiscal';
import type { MoneyRows } from './sessions';
import type { report } from './report';
import { tmsg } from '../../i18n/msg';

export const json = (data: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(data));
type Stats = Awaited<ReturnType<typeof report>>['stats'];

export type SessionCount = Omit<ReturnType<typeof declaration>, 'note'> & { note?: string | null };
/** Gün sonunda finans kapanışına yazılacak tutarlar. Tek sayımda o sayımın kendisidir. */
export interface DayTotals {
  opening: number;
  carryOver: number;
  system: ReturnType<typeof expected>;
  count: SessionCount;
  /** Kasaya girmediği için sayılmayan kart ve mobil; beyanı sistem tutarına eşittir, `count` içinde vardır. */
  noTillCard: number;
}

/**
 * Birden çok sayımın gün toplamı. Bir sayımda bırakılıp sonraki açılışta yeniden
 * sayılan para iki kez toplanmaz. `outside` kasaya girmeyen paradır; `loan` kasası
 * bilinmeyen gider, günün nakit farkında görünür.
 */
export function dayTotals(sessions: { opening: number; carryOver: number; system: DayTotals['system']; count: SessionCount }[],
  outside: DayTotals['system'], loan: number): DayTotals {
  const total = (of: (s: typeof sessions[number]) => number) => sum(sessions, of);
  const openings = total(s => s.opening);
  const last = sessions.at(-1)!;
  // Finans kapanışında avans eksiye düşemez: bırakılan para açılışa hiç yazılmadıysa kalanı düşülmez.
  const inner = Math.min(total(s => s === last ? 0 : s.carryOver), openings);
  const system = { cash: money(total(s => s.system.cash) - inner - loan), card: money(total(s => s.system.card) + outside.card), mobile: money(total(s => s.system.mobile) + outside.mobile),
    cashPayout: total(s => s.system.cashPayout), expenses: money(total(s => s.system.expenses) + loan), flow: total(s => s.system.flow),
    collections: money(total(s => s.system.collections) + outside.collections), courier: total(s => s.system.courier), refund: money(total(s => s.system.refund) + outside.refund) };
  const banks = new Map<string, { name: string; amount: number }>();
  for (const b of sessions.flatMap(s => s.count.banks)) {
    const key = b.name.toLocaleLowerCase('tr');
    banks.set(key, { name: banks.get(key)?.name ?? b.name, amount: money((banks.get(key)?.amount ?? 0) + b.amount) });
  }
  const cash = money(total(s => s.count.cash) - inner), card = money(total(s => s.count.card) + outside.card), mobile = money(total(s => s.count.mobile) + outside.mobile);
  const diff = { cash: money(cash - system.cash), card: money(card - system.card), mobile: money(mobile - system.mobile) };
  const notes = [...new Set(sessions.flatMap(s => s.count.note ? [s.count.note] : []))];
  return { opening: money(openings - inner), carryOver: last.carryOver, system, noTillCard: outside.card,
    count: { cash, banks: [...banks.values()], card, mobile, denominations: sessions.length > 1 ? [] : last.count.denominations, diff,
      note: notes.join(' · ') || undefined, totalDiff: money(diff.cash + diff.card + diff.mobile) } };
}

interface Saving {
  businessDate: Date;
  /** Günün sayılmış açılışları; tek sayımlı günde açık olan tek açılış. */
  sessions: PosDrawerSession[];
  stats: Pick<Stats, 'receiptTotal' | 'receipts' | 'from' | 'to' | 'currencies' | 'currencyTotals'>;
  money: MoneyRows;
  totals: DayTotals;
  fiscalZ: FiscalZ;
  /** Tek sayımlı günün açılışı bu kayıtla birlikte kapanır. */
  closes: boolean;
  /** Günün kasa ayrıntısı: gün satırına, kasa ayrıca sayıldıysa finans kapanışına da yazılır. */
  detail: object;
}

/** Gün sonu: Z kaydı, finans kapanışı ve kapanan günün satırı birlikte yazılır. */
export async function saveClosing(tx: Tx, ctx: StaffCtx, { businessDate, sessions, stats, money: rows, totals, fiscalZ, closes, detail }: Saving, now: Date) {
  const { accountId, businessId, branchId, membershipId, staffName } = ctx;
  const { system, count } = totals;
  const scope = { accountId, businessId, branchId, businessDate };
  const existing = await tx.cashClosing.findFirst({ where: scope });
  if (existing) conflict('CLOSING_EXISTS', tmsg('Panelde aynı gün için kapanış var. Yetkili kişi önce bu kaydı incelemeli.'));
  const sourceId = await ensurePosSource(tx, accountId, businessId, branchId);
  const salesTotal = (kind: string) => money(sum(rows.payments, t => t.kind === kind ? t.amount : 0)
    - sum(rows.refunds, r => r.kind === kind && r.status === 'SUCCESS' ? r.amount : 0));
  const zNo = zNumber(fiscalZ);
  const z = await tx.posDayClose.create({ data: { ...scope, sourceId, zNo, fiscalZ: json(fiscalZ), origin: 'PUSH', total: stats.receiptTotal, receiptCount: stats.receipts,
    cashTotal: salesTotal('CASH'), cardTotal: salesTotal('CARD'), enteredById: membershipId, enteredByName: staffName,
    note: 'Satış ekranı · ' + (count.note ?? 'Gün sonu') } });

  // Finans formunda nakit beyanı sayım − avans + gider olarak hesaplanır.
  // Avans dışı hareketleri ve satış dışı tahsilatı cirodan ayrı tut.
  const lines = await paymentLines(tx, accountId, businessId);
  const actual = new Map<string, number>();
  const declared = new Map<string, number>();
  const line = (kind: string, name = '') => lines.find(l => l.kind === kind && l.labelMatch.some(v => v.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr')))
    ?? lines.find(l => l.kind === kind && !l.labelMatch.length) ?? lines.find(l => l.kind === kind);
  const add = (map: Map<string, number>, kind: string, amount: number, name?: string) => {
    const l = line(kind, name);
    if (!l && amount) conflict('CLOSING_LINE_REQUIRED', tmsg('Finans ayarlarından eksik ödeme kalemini ekleyin.'));
    if (l) map.set(l.id, money((map.get(l.id) ?? 0) + amount));
  };
  for (const t of rows.payments) {
    if (['UNPAID','STAFF_POINTS','LOYALTY'].includes(t.kind)) continue;
    const kind = t.kind === 'MOBILE' ? 'ONLINE' : ['OTHER','ACCOUNT'].includes(t.kind) ? 'TRANSFER' : t.kind;
    add(actual, kind, t.amount, t.bankName ?? t.name);
    if (!['CASH','CARD','MOBILE'].includes(t.kind)) add(declared, kind, t.amount, t.name);
  }
  for (const r of rows.refunds.filter(r => r.status === 'SUCCESS')) {
    const kind = r.kind === 'MOBILE' ? 'ONLINE' : ['OTHER','ACCOUNT'].includes(r.kind) ? 'TRANSFER' : r.kind;
    add(actual, kind, -r.amount);
    if (!['CASH','CARD','MOBILE'].includes(r.kind)) add(declared, kind, -r.amount);
  }
  for (const b of count.banks) add(declared, 'CARD', b.amount, b.name);
  const adjust = (kind: string) => sum(rows.collections, c => c.method === kind ? c.amount : 0) + sum(rows.payments, t => t.kind === kind ? t.tip : 0);
  add(declared, 'CARD', totals.noTillCard - adjust('CARD'));
  add(declared, 'ONLINE', count.mobile - adjust('MOBILE'));
  const cashAdjustment = system.flow - system.cashPayout + sum(rows.collections, c => c.method === 'CASH' ? c.amount : 0);
  const snapshot = { source: 'TILL', total: stats.receiptTotal, receipts: stats.receipts, pos: true, byLine: Object.fromEntries(actual),
    cashAdjustment, dayCloseId: z.id, zNo, fiscalZ, system, ...count };
  const closing = await tx.cashClosing.create({ data: { ...scope, status: 'SUBMITTED', openingFloat: totals.opening,
    countedCash: count.cash, denominations: json(count.denominations), carryOver: totals.carryOver, cashExpenses: system.expenses,
    note: count.note, createdById: membershipId, createdByName: staffName, submittedAt: now, submittedById: membershipId,
    submittedByName: staffName, systemSnapshot: json(closes ? snapshot : { ...snapshot, ...detail }) } });
  await tx.cashClosingLine.createMany({ data: lines.map(l => ({ accountId, closingId: closing.id, lineId: l.id, kind: l.kind,
    name: l.name, labelMatch: l.labelMatch, sortOrder: l.sortOrder, declaredAmount: declared.get(l.id) ?? 0 })) });
  if (closes) {
    const [only] = sessions;
    await tx.posDrawerSession.update({ where: { id: only.id }, data: { closedAt: now, closedBy: staffName,
      counted: count.cash, carryOver: totals.carryOver, snapshot: json(snapshot) } });
  } else {
    for (const s of sessions) await tx.posDrawerSession.update({ where: { id: s.id },
      data: { snapshot: json({ ...(s.snapshot as object | null), dayCloseId: z.id, zNo, fiscalZ }) } });
  }
  await tx.posDrawerDay.create({ data: { id: randomUUID(), accountId, branchId, businessDate, closedAt: now, closedBy: staffName, closedById: membershipId,
    dayCloseId: z.id, cashClosingId: closing.id, snapshot: json({ from: stats.from, to: stats.to, receiptTotal: stats.receiptTotal, receipts: stats.receipts,
      currencies: stats.currencies, currencyTotals: stats.currencyTotals, ...detail }) } });
  return { z, zNo, fiscalZ, closingId: closing.id };
}
