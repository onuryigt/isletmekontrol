import type { PosDrawerSession, Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import type { CarriedCollections } from '../../finance/carried-collections';
import { paymentLines } from '../../finance/finance-common';
import type { StaffCtx } from '../pos-auth.service';
import { ensurePosSource } from '../sales-bridge';
import { conflict, declaration, expected, money, sum } from './rules';
import { FiscalZ, zNumber } from './fiscal';
import { freeLines } from './closing-lines';
import type { report } from './report';
import { tmsg } from '../../i18n/msg';

export const json = (data: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(data));
type Stats = Awaited<ReturnType<typeof report>>['stats'];

export async function saveClosing(tx: Tx, ctx: StaffCtx, session: PosDrawerSession, stats: Stats,
  system: ReturnType<typeof expected>, count: ReturnType<typeof declaration>, carryOver: number, fiscalZ: FiscalZ, now: Date, coversUntil: Date | null, carried: CarriedCollections | null = null) {
  const { accountId, businessId, branchId, membershipId, staffName } = ctx;
  const businessDate = session.businessDate;
  const scope = { accountId, businessId, branchId, businessDate };
  const existing = await tx.cashClosing.findFirst({ where: scope });
  if (existing) conflict('CLOSING_EXISTS', tmsg('Panelde aynı gün için kapanış var. Yetkili kişi önce bu kaydı incelemeli.'));
  const sourceId = await ensurePosSource(tx, accountId, businessId, branchId);
  const salesTotal = (kind: string) => money(sum(stats.payments, t => t.kind === kind ? t.amount : 0)
    - sum(stats.refunds, r => r.kind === kind && r.status === 'SUCCESS' ? r.amount : 0));
  const zNo = zNumber(fiscalZ);
  const z = await tx.posDayClose.create({ data: { ...scope, sourceId, zNo, fiscalZ: json(fiscalZ), origin: 'PUSH', total: stats.receiptTotal, receiptCount: stats.receipts,
    cashTotal: salesTotal('CASH'), cardTotal: salesTotal('CARD'), enteredById: membershipId, enteredByName: staffName,
    note: 'Satış ekranı · ' + (count.note ?? 'Gün sonu') } });

  // Finans formunda nakit beyanı sayım − avans + gider olarak hesaplanır.
  // Avans dışı hareketleri ve satış dışı tahsilatı cirodan ayrı tut.
  const lines = await paymentLines(tx, accountId, businessId);
  const actual = new Map<string, number>();
  const declared = new Map<string, number>();
  // Kasada kimsenin saymadığı ödemeler: beyanları sistem tutarıyla doldurulur, kalemde ayrıca işaretlenir.
  const filled = new Map<string, number>();
  const free = await freeLines(tx, accountId, businessId, lines, [...stats.payments, ...stats.refunds]);
  const line = (kind: string, name = '') => free(kind, name) ?? lines.find(l => l.kind === kind && l.labelMatch.some(v => v.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr')))
    ?? lines.find(l => l.kind === kind && !l.labelMatch.length) ?? lines.find(l => l.kind === kind);
  const add = (map: Map<string, number>, kind: string, amount: number, name?: string) => {
    const l = line(kind, name);
    if (!l && amount) conflict('CLOSING_LINE_REQUIRED', tmsg('Finans ayarlarından eksik ödeme kalemini ekleyin.'));
    if (l) map.set(l.id, money((map.get(l.id) ?? 0) + amount));
  };
  for (const t of stats.payments) {
    if (['UNPAID','STAFF_POINTS','LOYALTY'].includes(t.kind)) continue;
    const kind = t.kind === 'MOBILE' ? 'ONLINE' : t.kind;
    const counted = ['CASH','CARD','MOBILE'].includes(t.kind);
    add(actual, kind, t.amount, counted ? t.bankName ?? t.name : t.name);
    if (!counted) for (const map of [declared, filled]) add(map, kind, t.amount, t.name);
  }
  const refunds = stats.refunds.filter(r => r.status === 'SUCCESS');
  // Ödeme bankasının kalemine yazıldıysa iadesi de o bankadan düşer; iade kaydında banka adı yoktur.
  const carded = refunds.flatMap(r => ['CARD','MOBILE'].includes(r.kind) && r.paymentId ? [r.paymentId] : []);
  const banks = new Map((carded.length ? await tx.posTicketPayment.findMany({ where: { id: { in: carded }, ticket: { branchId } },
    select: { id: true, bankName: true } }) : []).map(p => [p.id, p.bankName]));
  for (const r of refunds) {
    const kind = r.kind === 'MOBILE' ? 'ONLINE' : r.kind;
    // İade, ödemesinin yazıldığı kalemden düşer.
    add(actual, kind, -r.amount, banks.get(r.paymentId ?? '') ?? r.name);
    if (!['CASH','CARD','MOBILE'].includes(r.kind)) for (const map of [declared, filled]) add(map, kind, -r.amount, r.name);
  }
  for (const b of count.banks) add(declared, 'CARD', b.amount, b.name);
  const adjust = (kind: string) => sum(stats.collections, c => c.method === kind ? c.amount : 0) + sum(stats.payments, t => t.kind === kind ? t.tip : 0);
  add(declared, 'CARD', -adjust('CARD'));
  add(declared, 'ONLINE', count.mobile - adjust('MOBILE'));
  const cashAdjustment = system.flow - system.cashPayout + sum(stats.collections, c => c.method === 'CASH' ? c.amount : 0);
  const undeclared = Object.fromEntries([...filled].filter(([, amount]) => amount).map(([id, amount]) => [id, { amount, declared: declared.get(id) ?? 0 }]));
  const snapshot = { source: 'TILL', total: stats.receiptTotal, receipts: stats.receipts, pos: true, byLine: Object.fromEntries(actual), undeclared,
    cashAdjustment, dayCloseId: z.id, zNo, fiscalZ, system, ...count,
    ...(carried ? { carriedCollections: carried } : {}) };
  const closing = await tx.cashClosing.create({ data: { ...scope, status: 'SUBMITTED', openingFloat: session.opening,
    countedCash: count.cash, denominations: json(count.denominations), carryOver, cashExpenses: system.expenses,
    note: count.note, createdById: membershipId, createdByName: staffName, submittedAt: now, submittedById: membershipId,
    submittedByName: staffName, systemSnapshot: json(snapshot) } });
  await tx.cashClosingLine.createMany({ data: lines.map(l => ({ accountId, closingId: closing.id, lineId: l.id, kind: l.kind,
    name: l.name, labelMatch: l.labelMatch, sortOrder: l.sortOrder, declaredAmount: declared.get(l.id) ?? 0 })) });
  await tx.posDrawerSession.update({ where: { id: session.id }, data: { closedAt: now, coversUntil, closedBy: staffName,
    counted: count.cash, carryOver, snapshot: json({ ...snapshot, paymentBreakdown: stats.paymentBreakdown }) } });
  return { z, zNo, fiscalZ, closingId: closing.id };
}
