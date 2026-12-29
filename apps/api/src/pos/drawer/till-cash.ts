/** Kasada olması gereken para ve kasa sınırı (docs/pos-8.md "Nakit sınırı"). */
import type { PosDrawerSession } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { dayOf } from '../../finance/finance';
import type { FinBranch } from '../../finance/finance-common';
import { cashLimits } from '../cash-limit';
import { courierOutside, period, type Period } from './report';
import { expected, money } from './rules';
import { dayMoney, openSessionMoney } from './sessions';
import { tillScope } from './tills';

type TenderRows = { payments: Parameters<typeof expected>[3]; refunds: Parameters<typeof expected>[4]; collections: Parameters<typeof expected>[5] };

/**
 * Kasada olması gereken para. Gün sonu, kasa kapanışı ve ara sayım aynı hesabı
 * kullanır. `day`: günün tek sayımıdır, günün bütün kasa giderleri bu kasadan düşer.
 * `open`: ara sayım, henüz kasası yazılmamış gideri de düşer. `counted`: giderler az önce
 * bağlandı; o arada panelden girilen gider bu sayıma değil gün sonuna kalır. Çok kasalı şubede ara
 * sayım da bunu kullanır: kasası bilinmeyen gider hiçbir kasadan düşmez.
 */
export async function systemTotals(tx: Tx, s: PosDrawerSession, { payments, refunds, collections }: TenderRows, spent: 'day' | 'open' | 'counted') {
  const of = { day: {}, open: { OR: [{ drawerSessionId: s.id }, { drawerSessionId: null }] }, counted: { drawerSessionId: s.id } }[spent];
  const expenses = await tx.expense.aggregate({ where: { branchId: s.branchId, businessDate: s.businessDate, paymentMethod: 'CASH_REGISTER', deletedAt: null,
    ...of }, _sum: { amount: true } });
  const moves = await tx.posCashMovement.findMany({ where: { branchId: s.branchId, sessionId: s.id } });
  return expected(s.opening, moves, expenses._sum.amount ?? 0, payments, refunds, collections);
}
/** Günün tek açılışı mı: öyleyse bugünkü gün hesabı değişmeden kullanılır. */
export async function onlySession(tx: Tx, s: PosDrawerSession) {
  const where = { accountId: s.accountId, branchId: s.branchId, businessDate: s.businessDate };
  return !await tx.posDrawerSession.count({ where: { ...where, id: { not: s.id } } }) && !await tx.posDrawerDay.count({ where });
}

/** Açık kasanın çekmecesinde şu anda olması gereken para; kuryede duran nakit çıkarılmıştır. */
export async function cashInTill(tx: Tx, p: Period, session: PosDrawerSession) {
  const scope = await tillScope(tx, session);
  const whole = !scope && await onlySession(tx, session);
  const rows = whole ? await dayMoney(tx, p) : await openSessionMoney(tx, p, session.id, scope);
  const system = await systemTotals(tx, session, rows, whole ? 'day' : scope ? 'counted' : 'open');
  const outside = await courierOutside(tx, p, scope ? session.id : undefined);
  return { cash: money(system.cash - outside), outside, rows };
}

export interface TillCash { limit: number; cash: number; over: boolean; excess: number }
/** Kasa sınırına göre durum; sınır yoksa hesap yapılmaz. `known`: az önce hesaplanmış kasa parası. Sınıra eşit para uyarı vermez. */
export async function tillCash(tx: Tx, site: FinBranch, session: PosDrawerSession, now: Date, known?: number): Promise<TillCash | null> {
  const { till: limit } = await cashLimits(tx, site.businessId, site.id);
  if (!limit) return null;
  const cash = known ?? (await cashInTill(tx, await period(tx, site, now, dayOf(session.businessDate)), session)).cash;
  return { limit, cash, over: cash > limit, excess: Math.max(0, cash - limit) };
}

/** Ekrana giden özet: tutarlar yalnız rapor yetkisi olana verilir, kasiyer yalnız uyarıyı görür. */
export const tillCashView = (t: TillCash | null, reports: boolean) =>
  t ? { cashLimit: reports ? t : { over: t.over } } : {};

/** Para çıkınca uyarı aynı işlemde kapanır; sınır yeniden aşılırsa yeni bildirim gider. */
export async function clearTillCash(tx: Tx, site: FinBranch, session: PosDrawerSession, now: Date) {
  if (!await tx.posTillCashAlert.count({ where: { sessionId: session.id, clearedAt: null } })) return false;
  if ((await tillCash(tx, site, session, now))?.over) return false;
  await tx.posTillCashAlert.updateMany({ where: { sessionId: session.id, clearedAt: null }, data: { clearedAt: now } });
  return true;
}
