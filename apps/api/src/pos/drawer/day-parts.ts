/**
 * İş gününün bölümleri (docs/pos-8.md "Günü yeniden açmak"). Gün sonu erken
 * alındıysa yönetici aynı gün içinde günü yeniden açar; sonraki gün sonu ikinci
 * bölümü yazar. Alınmış Z hiç değişmez.
 */
import type { PosDrawerDay } from '@prisma/client';
import { assertPeriodOpen } from '../../accounting/period-lock';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { dayOf } from '../../finance/finance';
import { tmsg } from '../../i18n/msg';
import type { StaffCtx } from '../pos-auth.service';
import { isDayClosed } from './days';
import { json } from './finance';
import type { FiscalZ } from './fiscal';
import { conflict, sum } from './rules';

/** Günün daha önce alınmış gün sonları: yeni bölüm, bütün günün tutarından bunlar düşülerek bulunur. */
export interface Earlier {
  part: number;
  days: PosDrawerDay[];
  /** Son bölümün kapandığı an; ilk bölümde boş. */
  from: Date | null;
  total: number;
  receipts: number;
  cash: number;
  card: number;
  plans: FiscalZ[];
}

/**
 * Yeni bölüm saat aralığından değil farktan bulunur: cihazda beklemiş bir satış
 * kendi saatiyle ilk bölümün aralığına düşebilir, ama o bölümün Z'sinde yoktur.
 */
export async function earlierParts(tx: Tx, accountId: string, branchId: string, day: string): Promise<Earlier> {
  const days = await tx.posDrawerDay.findMany({ where: { accountId, branchId, businessDate: new Date(day) }, orderBy: { part: 'asc' } });
  const ids = days.flatMap(d => d.dayCloseId ? [d.dayCloseId] : []);
  const closes = ids.length ? await tx.posDayClose.findMany({ where: { accountId, branchId, id: { in: ids } } }) : [];
  return { part: (days.at(-1)?.part ?? 0) + 1, days, from: days.at(-1)?.closedAt ?? null, total: sum(closes, c => c.total), receipts: sum(closes, c => c.receiptCount ?? 0),
    cash: sum(closes, c => c.cashTotal ?? 0), card: sum(closes, c => c.cardTotal ?? 0), plans: closes.flatMap(c => c.fiscalZ ? [c.fiscalZ as unknown as FiscalZ] : []) };
}

/** Alınamamış cihaz Z'si sonradan istenince ikinci bölümün fişlerini içine almasın: aralığı o bölümle biter. */
async function sealPlan(tx: Tx, day: PosDrawerDay) {
  if (!day.dayCloseId) return;
  const { accountId, branchId, businessDate, dayCloseId } = day;
  const close = await tx.posDayClose.findFirst({ where: { accountId, branchId, id: dayCloseId } });
  const plan = close?.fiscalZ as unknown as FiscalZ | null;
  if (!close || !plan || plan.status === 'OK') return;
  const fiscalZ = { ...plan, to: day.closedAt.toISOString() };
  await tx.posDayClose.update({ where: { id: close.id }, data: { fiscalZ: json(fiscalZ) } });
  const sessions = await tx.posDrawerSession.findMany({ where: { accountId, branchId, businessDate, snapshot: { path: ['dayCloseId'], equals: dayCloseId } } });
  for (const s of sessions) await tx.posDrawerSession.update({ where: { id: s.id }, data: { snapshot: json({ ...(s.snapshot as object), fiscalZ }) } });
}

/** Kasa kilidi altında çağrılır. `by`: PIN'iyle onaylayan yönetici ya da isteyenin kendisi. */
export async function reopenDay(tx: Tx, ctx: StaffCtx, day: string, reason: string, by: { membershipId: string; name: string }, now: Date, expected?: { day: string; part: number }) {
  const { accountId, businessId, branchId } = ctx;
  const businessDate = new Date(day);
  const last = await tx.posDrawerDay.findFirst({ where: { accountId, branchId, businessDate }, orderBy: { part: 'desc' } });
  if (expected && (expected.day !== day || (last && expected.part !== last.part))) conflict('DAY_CHANGED', tmsg('Gün sonu siz bakarken değişti. Ekranı yenileyip yeniden deneyin.'));
  if (!last || last.reopenedAt || !await isDayClosed(tx, accountId, branchId, day)) conflict('DAY_NOT_CLOSED', tmsg('Bu iş günü zaten açık.'));
  const later = await tx.posDrawerSession.findFirst({ where: { accountId, branchId, businessDate: { gt: businessDate } }, select: { businessDate: true } });
  if (later) conflict('NEXT_DAY_STARTED', tmsg('Sonraki iş gününün kasası açılmış. Bu gün artık yeniden açılamaz.'), { businessDate: dayOf(later.businessDate) });
  await assertPeriodOpen(tx, businessId, day);
  const closing = await tx.cashClosing.findFirst({ where: { accountId, branchId, businessDate }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
  if (closing?.status === 'APPROVED') conflict('CLOSING_APPROVED', tmsg('Finans kapanışı onaylandı. Önce panelde kapanışı yeniden açın.'));

  await tx.posDrawerDay.update({ where: { id: last.id }, data: { reopenedAt: now, reopenedBy: by.name, reopenedById: by.membershipId, reopenReason: reason } });
  await sealPlan(tx, last);
  if (closing) await tx.cashClosing.update({ where: { id: closing.id }, data: { status: 'REOPENED', reopenedAt: now, reopenedByName: by.name, reopenReason: reason } });
  // İkinci gün sonu kapanışı yeniden hesaplar; panelde elle düzeltilen tutarlar yalnız bu kayıtta kalır.
  await audit(tx, { accountId, userId: ctx.userId }, { action: 'pos.day_reopened', entityType: 'BRANCH', entityId: branchId,
    meta: { date: day, part: last.part, reason, requestedBy: ctx.staffName, reopenedBy: by.name, dayCloseId: last.dayCloseId,
      ...(closing ? { closing: { countedCash: closing.countedCash, carryOver: closing.carryOver, openingFloat: closing.openingFloat, lines: closing.lines.map(l => ({ name: l.name, declared: l.declaredAmount })) } } : {}) } });
  return { day, part: last.part + 1, reopenedAt: now };
}

/** Bu gün sonları yeniden açılmış ve henüz kapanmamış bir güne mi ait. */
export async function dayReopened(tx: Tx, branchId: string, businessDate: Date, closeIds: string[]): Promise<boolean> {
  const last = await tx.posDrawerDay.findFirst({ where: { branchId, businessDate }, orderBy: { part: 'desc' }, select: { reopenedAt: true, dayCloseId: true } });
  return !!last?.reopenedAt && !!last.dayCloseId && closeIds.includes(last.dayCloseId);
}
