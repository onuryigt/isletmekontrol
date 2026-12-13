/**
 * Yapay zekâ kredi defteri işlemleri (56. aşama). Saf hesaplar credits.ts'te.
 *
 * Aylık ücretsiz kredi tembel verilir: hesabın krediye ilk dokunduğu anda o
 * ay için kayıt yoksa önce geçmiş ayların kullanılmayan ücretsiz kredisi
 * düşülür (EXPIRY), sonra bu ayın kredisi yazılır (MONTHLY_GRANT). Benzersiz
 * anahtarlar (`grant:2027-01`, `expire:2026-12`) aynı anda gelen iki isteğin
 * iki kez yazmasını önler.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { balanceView, BalanceView, creditPeriod, expiringFree, PeriodTotals } from './credits';

export type AiFeatureKey = 'ASSISTANT' | 'DOCUMENT' | 'SHIFT_EXPLAIN' | 'INVOICE_READ';

export const FEATURE_LABEL: Record<AiFeatureKey, string> = {
  ASSISTANT: 'Asistan',
  DOCUMENT: 'Belge okuma',
  SHIFT_EXPLAIN: 'Vardiya önerisi açıklaması',
  INVOICE_READ: 'Fatura okuma',
};

export const KIND_LABEL: Record<'MONTHLY_GRANT' | 'USAGE' | 'ADJUSTMENT' | 'EXPIRY', string> = {
  MONTHLY_GRANT: 'Aylık ücretsiz kredi',
  USAGE: 'Kullanım',
  ADJUSTMENT: 'Düzeltme',
  EXPIRY: 'Süresi dolan',
};

async function periodTotals(tx: Tx, period: string): Promise<PeriodTotals> {
  const rows = await tx.aiCreditEntry.groupBy({ by: ['kind'], where: { period }, _sum: { amount: true } });
  const of = (k: string) => rows.find((r) => r.kind === k)?._sum.amount ?? 0;
  return { granted: of('MONTHLY_GRANT'), used: -of('USAGE'), adjusted: of('ADJUSTMENT') };
}

/** Bu ayın ücretsiz kredisini (gerekirse) yazar; geçmiş ayların artanını düşer. */
export async function ensureMonthlyGrant(tx: Tx, accountId: string, monthlyCredits: number, now: Date): Promise<void> {
  const period = creditPeriod(now);
  const has = await tx.aiCreditEntry.findFirst({ where: { uniqueKey: `grant:${period}` }, select: { id: true } });
  if (has) return;
  const older = await tx.aiCreditEntry.findMany({ where: { kind: 'MONTHLY_GRANT', period: { lt: period } }, select: { period: true } });
  const expired = new Set(
    (await tx.aiCreditEntry.findMany({ where: { kind: 'EXPIRY' }, select: { uniqueKey: true } })).map((e) => e.uniqueKey),
  );
  const data: Prisma.AiCreditEntryCreateManyInput[] = [];
  for (const p of [...new Set(older.map((o) => o.period))].sort()) {
    if (expired.has(`expire:${p}`)) continue;
    const amount = expiringFree(await periodTotals(tx, p));
    data.push({ accountId, kind: 'EXPIRY', amount: -amount, period: p, uniqueKey: `expire:${p}`, createdAt: new Date(now.getTime() - 1), note: `${p} ayının kullanılmayan ücretsiz kredisi` });
  }
  if (monthlyCredits > 0) data.push({ accountId, kind: 'MONTHLY_GRANT', amount: monthlyCredits, period, uniqueKey: `grant:${period}`, createdAt: now, note: `${period} ayının ücretsiz kredisi` });
  if (data.length) await tx.aiCreditEntry.createMany({ data, skipDuplicates: true });
}

export async function balanceOf(tx: Tx, now: Date, warnPercent: number): Promise<BalanceView & { period: string }> {
  const period = creditPeriod(now);
  const [all, totals] = await Promise.all([tx.aiCreditEntry.aggregate({ _sum: { amount: true } }), periodTotals(tx, period)]);
  return { period, ...balanceView(all._sum.amount ?? 0, totals, warnPercent) };
}

/** Kişinin bu ayki kullanımı (kredi, pozitif). */
export async function memberUsage(tx: Tx, membershipId: string, now: Date): Promise<number> {
  const r = await tx.aiCreditEntry.aggregate({ where: { kind: 'USAGE', membershipId, period: creditPeriod(now) }, _sum: { amount: true } });
  return -(r._sum.amount ?? 0);
}

/** Kullanım yazar; bakiyeden fazlası düşülmez. Düşülen krediyi döner. */
export async function chargeCredits(
  tx: Tx,
  o: { accountId: string; membershipId: string; credits: number; feature: AiFeatureKey; conversationId?: string | null; model?: string | null; now: Date; balance: number; note?: string },
): Promise<number> {
  const amount = Math.max(0, Math.min(o.credits, o.balance));
  if (amount <= 0) return 0;
  await tx.aiCreditEntry.create({
    data: {
      accountId: o.accountId,
      kind: 'USAGE',
      amount: -amount,
      period: creditPeriod(o.now),
      feature: o.feature,
      membershipId: o.membershipId,
      conversationId: o.conversationId ?? null,
      model: o.model ?? null,
      note: o.note ?? null,
      createdAt: o.now,
    },
  });
  return amount;
}
