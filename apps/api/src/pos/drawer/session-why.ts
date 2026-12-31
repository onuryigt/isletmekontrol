/**
 * Kapanan kasanın farkı nereden geliyor (docs/sozlesme/kasa-farki-nedeni.md).
 *
 * Beklenen tutar kapanışta saklanan kayıttır, burada yeniden hesaplanmaz; yalnız
 * parçalarına ayrılır. Ardından farkı açıklayabilecek kayıtlar aranır. Hiçbir
 * tutarı değiştirmez, kesin neden iddia etmez.
 */
import { NotFoundException } from '@nestjs/common';

import type { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { coveredBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { TAKEN_STATUSES } from '../payments';
import { sum, type expected } from './rules';
import type { CountDetail } from './spot-counts';
import { sessionMoney } from './sessions';
import { inTill, tillScope } from './tills';

type Snapshot = { system: ReturnType<typeof expected>; diff: { cash: number; card: number; mobile: number }; note?: string };
export type TillPart = 'OPENING' | 'SALES' | 'COLLECTIONS' | 'REFUNDS' | 'IN' | 'OUT' | 'DROP' | 'EXPENSES' | 'TIPS' | 'OTHER';
const LIST = 5;

interface Paid { kind: string; amount: number; tip: number; tendered: number | null; change: number }
/** Ödemenin sayıma giren tutarı; `kindTotal` ile aynı kural. */
export const counted = (p: Paid) => (p.kind === 'CASH' ? (p.tendered ?? p.amount + p.tip) - p.change - p.tip : p.amount + p.tip);

export type Swap = { recorded: 'CASH' | 'CARD' | 'MOBILE'; actual: 'CASH' | 'CARD' | 'MOBILE'; amount: number };
/** Bir türde eksik, ötekinde aynı tutarda fazla: ödeme yanlış türle yazılmış olabilir. Eksik olan, yazılan türdür. */
export function swapOf(diff: Snapshot['diff']): Swap | null {
  const kinds = [['CASH', diff.cash], ['CARD', diff.card], ['MOBILE', diff.mobile]] as const;
  for (const [recorded, short] of kinds) for (const [actual, over] of kinds)
    if (short < 0 && over === -short) return { recorded, actual, amount: over };
  return null;
}

/** Farkın çıktığı aralık: farksız son ara sayım ile farklı ilk sayım arası. Sayım yoksa ya da fark düzelip yeniden çıktıysa son geçiş alınır. */
export function gapWindow(counts: { at: Date; diff: number }[], close: { at: Date; diff: number }) {
  if (!counts.length || !close.diff) return null;
  const all = [...counts, close];
  const clean = all.map((c) => c.diff === 0).lastIndexOf(true);
  return { from: clean < 0 ? null : all[clean].at, to: all[clean + 1].at, diff: all[clean + 1].diff };
}

/**
 * Açılış yanlış yazıldıysa beklenen tutar da o kadar kayar: fazla yazılan açılış eksik, az yazılan fazla
 * çıkarır. Yönü tutmayan fark açılışla açıklanamaz. `explains`: farkın buradan gelebilecek kısmı.
 */
export function openingHint(left: number | null, opening: number, gap: number) {
  const diff = left === null ? 0 : opening - left;
  return left !== null && diff * gap < 0 ? { left, opening, diff, explains: Math.min(Math.abs(diff), Math.abs(gap)) } : null;
}

export async function sessionWhy(tx: Tx, access: Access, branchId: string, sessionId: string) {
  await coveredBranch(tx, access, branchId, ['POS_REPORTS_VIEW']);
  const session = await tx.posDrawerSession.findFirst({ where: { id: sessionId, accountId: access.accountId, branchId } });
  const snapshot = session?.snapshot as Snapshot | null | undefined;
  if (!session?.closedAt || !snapshot?.system || !snapshot.diff) throw new NotFoundException({ statusCode: 404, code: 'TILL_COUNT_NOT_FOUND', message: tmsg('Bu kasanın sayımı bulunamadı.') });
  const { system, diff } = snapshot;
  const { openedAt, closedAt } = session;

  const [rows, moves] = [await sessionMoney(tx, branchId, [session.id]), await tx.posCashMovement.findMany({ where: { branchId, sessionId: session.id }, orderBy: { createdAt: 'asc' } })];
  const cash = rows.payments.filter((p) => p.kind === 'CASH');
  const collected = rows.collections.filter((c) => c.method === 'CASH');
  const refunded = rows.refunds.filter((r) => r.kind === 'CASH' && r.status === 'SUCCESS');
  const flow = (kind: string) => moves.filter((m) => m.kind === kind);
  const parts: { key: TillPart; amount: number; records: number }[] = [
    { key: 'OPENING', amount: session.opening, records: 0 },
    { key: 'SALES', amount: sum(cash, counted), records: cash.length },
    { key: 'COLLECTIONS', amount: sum(collected, (c) => c.amount), records: collected.length },
    { key: 'IN', amount: sum(flow('IN'), (m) => m.amount), records: flow('IN').length },
    { key: 'REFUNDS', amount: -sum(refunded, (r) => r.amount), records: refunded.length },
    { key: 'OUT', amount: -sum(flow('OUT'), (m) => m.amount), records: flow('OUT').length },
    { key: 'DROP', amount: -sum(flow('DROP'), (m) => m.amount), records: flow('DROP').length },
    { key: 'EXPENSES', amount: -system.expenses, records: 0 },
    { key: 'TIPS', amount: -system.cashPayout, records: 0 },
  ];
  // Kapanıştan sonra değişen kayıt varsa toplam kapanıştakiyle tutmaz; aradaki tutar gizlenmez.
  parts.push({ key: 'OTHER', amount: system.cash - sum(parts, (p) => p.amount), records: 0 });

  // Sayımdan sonra bu günün kasasına yazılan gider: para sayımdan önce çıkmış olabilir.
  const lateAll = await tx.expense.findMany({
    where: { branchId, businessDate: session.businessDate, paymentMethod: 'CASH_REGISTER', deletedAt: null, createdAt: { gt: closedAt }, OR: [{ drawerSessionId: null }, { drawerSessionId: session.id }] },
    orderBy: { createdAt: 'asc' }, select: { id: true, amount: true, description: true, createdByName: true, createdAt: true, drawerSessionId: true },
  });
  // Kasası yazılmamış gider yalnız günün tek kasasında kesindir; başka kasa da varsa hangisinden çıktığı bilinmez, farktan düşülmez.
  const alone = !lateAll.some((e) => !e.drawerSessionId) || !await tx.posDrawerSession.count({ where: { accountId: access.accountId, branchId, businessDate: session.businessDate, id: { not: session.id } } });
  const lateOf = (mine: boolean) => lateAll.filter((e) => (alone || !!e.drawerSessionId) === mine).map(({ drawerSessionId: _s, ...e }) => e);
  const lateExpenses = lateOf(true);
  const unassigned = lateOf(false);
  const unexplained = diff.cash + sum(lateExpenses, (e) => e.amount);

  const spots = flow('COUNT').map((m) => ({ at: m.createdAt, diff: (m.detail as unknown as CountDetail).diff }));
  const window = gapWindow(spots, { at: closedAt, diff: diff.cash });
  const swap = swapOf(diff);

  // Aranan ödeme: yanlış türle yazılmış olabilecek ya da eksik nakde tam eşit olan.
  const target = swap ? { kind: swap.recorded, amount: swap.amount } : diff.cash < 0 ? { kind: 'CASH' as const, amount: -diff.cash } : null;
  const during = window?.from && (swap ? 'CASH' === swap.recorded || 'CASH' === swap.actual : true) ? { gt: window.from, lte: window.to } : undefined;
  const taken = target ? await tx.posTicketPayment.findMany({
    where: { drawerSessionId: session.id, kind: target.kind, status: { in: [...TAKEN_STATUSES] as string[] }, ...(during ? { createdAt: during } : {}) },
    orderBy: { createdAt: 'asc' },
    select: { id: true, kind: true, name: true, amount: true, tip: true, tendered: true, change: true, takenByName: true, createdAt: true, ticketId: true, ticket: { select: { number: true } } },
  }) : [];
  const same = taken.filter((p) => counted(p) === target!.amount);
  // Tür karışmadıysa sık görülen bir tutara (ör. tek kahve) eşitlik anlamsızdır: yalnız bir iki kayıt varsa gösterilir.
  const payments = swap ? same.slice(0, LIST) : same.length <= 2 ? same : [];

  // Fazla çıkan nakit: yazılmış ama kasadan çıkmamış para. Eksikte: yazılmış ama kasaya girmemiş para.
  const wanted = diff.cash > 0 ? ['OUT', 'DROP'] : ['IN'];
  const equalMoves = diff.cash && !swap ? moves.filter((m) => wanted.includes(m.kind) && m.amount === Math.abs(diff.cash)) : [];

  const till = await tillScope(tx, session);
  const devices = till ? (await tx.posTerminal.findMany({ where: { branchId, ...inTill(till) }, select: { id: true } })).map((t) => t.id) : null;
  const kept = diff.cash > 0 ? await tx.posCashDiff.findMany({
    where: { branchId, resolution: 'KEPT', createdAt: { gte: openedAt, lte: closedAt }, ...(devices ? { terminalId: { in: devices } } : {}) },
    orderBy: { createdAt: 'asc' }, select: { id: true, amount: true, ticketNumber: true, staffName: true, createdAt: true },
  }) : [];

  const before = await tx.posDrawerSession.findMany({
    where: { accountId: access.accountId, branchId, drawerId: session.drawerId, closedAt: { not: null }, openedAt: { lt: openedAt } },
    orderBy: { openedAt: 'desc' }, take: LIST, select: { id: true, closedAt: true, cashier: true, carryOver: true, snapshot: true },
  });
  const left = before[0]?.carryOver ?? null;

  return {
    sessionId: session.id, cashier: session.cashier, openedAt, closedAt, note: snapshot.note ?? null,
    expected: system.cash, counted: session.counted, diff,
    /** Toplamı `expected`'dır. */
    parts: parts.filter((p) => p.key === 'OPENING' || p.amount || p.records),
    late: { amount: sum(lateExpenses, (e) => e.amount), items: lateExpenses.slice(0, LIST) },
    /** O gün başka kasa da vardı ve giderin kasası yazılmamış: gösterilir, farktan düşülmez. */
    unassigned: { amount: sum(unassigned, (e) => e.amount), items: unassigned.slice(0, LIST) },
    /** Bu kasaya ait olduğu kesin giderler de düşülünce kalan nakit farkı. */
    unexplained,
    hints: {
      swap,
      payments: payments.map(({ ticket, tip: _t, tendered: _d, change: _c, ...p }) => ({ ...p, amount: target!.amount, ticketNumber: ticket.number })),
      moves: equalMoves.slice(0, LIST).map(({ id, kind, amount, reason, actor, createdAt }) => ({ id, kind, amount, reason, actor, createdAt })),
      window,
      opening: openingHint(left, session.opening, unexplained),
      kept: { amount: sum(kept, (k) => k.amount), items: kept.slice(0, LIST) },
    },
    history: before.flatMap((b) => { const d = (b.snapshot as Snapshot | null)?.diff; return d ? [{ sessionId: b.id, closedAt: b.closedAt!, cashier: b.cashier, diff: d.cash }] : []; }),
  };
}
