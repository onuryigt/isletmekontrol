/**
 * Yapay zekâ kredi defteri işlemleri (56. aşama). Saf hesaplar credits.ts'te.
 *
 * Aylık ücretsiz kredi tembel verilir: hesabın krediye ilk dokunduğu anda o
 * ay için kayıt yoksa önce geçmiş ayların kullanılmayan ücretsiz kredisi
 * düşülür (EXPIRY), sonra bu ayın kredisi yazılır (MONTHLY_GRANT). Benzersiz
 * anahtarlar (`grant:2027-01`, `expire:2026-12`) aynı anda gelen iki isteğin
 * iki kez yazmasını önler.
 */
import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { balanceView, BalanceView, creditPeriod, expiringFree, PeriodTotals } from './credits';

/** Kredi yetmeyince verilen iletiler; toplu okuma bildirimi kaydedilen hatadan nedeni tanır. */
export const CREDITS_OUT = 'Yeterli yapay zekâ kredisi yok.';
export const MONTHLY_CREDITS_OUT = 'Bu ayın yapay zekâ kredisi bitti. Hazır sorular kredi harcamadan çalışmaya devam eder; kredi ay başında yenilenir.';

export type AiFeatureKey = 'ASSISTANT' | 'DOCUMENT' | 'SHIFT_EXPLAIN' | 'INVOICE_READ';

export const FEATURE_LABEL: Record<AiFeatureKey, string> = {
  ASSISTANT: 'Asistan',
  DOCUMENT: 'Belge okuma',
  SHIFT_EXPLAIN: 'Vardiya önerisi açıklaması',
  INVOICE_READ: 'Fatura okuma',
};

export const KIND_LABEL: Record<'MONTHLY_GRANT' | 'USAGE' | 'ADJUSTMENT' | 'EXPIRY' | 'PURCHASE', string> = {
  MONTHLY_GRANT: 'Aylık ücretsiz kredi',
  USAGE: 'Kullanım',
  ADJUSTMENT: 'Düzeltme',
  EXPIRY: 'Süresi dolan',
  PURCHASE: 'Satın alınan paket',
};

async function periodTotals(tx: Tx, period: string): Promise<PeriodTotals> {
  const rows = await tx.aiCreditEntry.groupBy({ by: ['kind'], where: { period }, _sum: { amount: true } });
  const of = (k: string) => rows.find((r) => r.kind === k)?._sum.amount ?? 0;
  return { granted: of('MONTHLY_GRANT'), used: -of('USAGE'), adjusted: of('ADJUSTMENT') };
}

/** All debit paths and top-ups serialize per tenant, only within DB transactions. */
export async function walletLock(tx: Tx, accountId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'ai-wallet:' + accountId.toLowerCase()},0))`;
}

export function insufficientCredits(): never {
  throw new HttpException({ statusCode: 402, code: 'AI_CREDITS_EXHAUSTED', message: CREDITS_OUT }, 402);
}

export function memberLimit(): never {
  throw new HttpException({ statusCode: 429, code: 'AI_USER_LIMIT', message: 'Kişi başı aylık yapay zekâ kredisi sınırına ulaşıldı.' }, 429);
}

/** Onaylanan en yüksek tutar karşılanmıyorsa nedeni ve kişiye gösterilen metin; `left`: kişi sınırından kalan. */
export function shortOf(credits: number, balance: number, left: number | null): { reason: 'CREDITS' | 'USER_LIMIT'; message: string } | null {
  if (credits > balance) return { reason: 'CREDITS', message: tmsg('Bu soru en çok {azami} kredi harcayabilir; kullanılabilir krediniz {kalan}.', { azami: credits, kalan: balance }) };
  if (left !== null && credits > left) return { reason: 'USER_LIMIT', message: tmsg('Bu soru en çok {azami} kredi harcayabilir; bu ayki kişisel sınırınızdan {kalan} kredi kaldı.', { azami: credits, kalan: Math.max(0, left) }) };
  return null;
}

async function heldByPeriod(tx: Tx, now: Date, membershipId?: string) {
  const rows = await tx.$queryRaw<{ period: string; amount: bigint }[]>`
    SELECT period, sum(credits) AS amount FROM (
      SELECT period, credits, membership_id FROM ai_setup_holds
      WHERE account_id = app_current_account_id() AND state = 'reserved' AND expires_at > ${now}
      UNION ALL
      SELECT period, credits, membership_id FROM ai_call_holds
      WHERE account_id = app_current_account_id() AND state = 'reserved' AND expires_at > ${now}
    ) h
    WHERE (${membershipId ?? null}::uuid IS NULL OR membership_id = ${membershipId ?? null}::uuid)
    GROUP BY period`;
  return new Map(rows.map(r => [r.period, Number(r.amount)]));
}

/** Bu ayın ücretsiz kredisini (gerekirse) yazar; geçmiş ayların artanını düşer. */
export async function ensureMonthlyGrant(tx: Tx, accountId: string, monthlyCredits: number, now: Date): Promise<void> {
  await walletLock(tx, accountId);
  const period = creditPeriod(now);
  const has = await tx.aiCreditEntry.findFirst({ where: { uniqueKey: `grant:${period}` }, select: { id: true } });
  const older = await tx.aiCreditEntry.findMany({ where: { kind: 'MONTHLY_GRANT', period: { lt: period } }, select: { period: true } });
  const expired = new Set(
    (await tx.aiCreditEntry.findMany({ where: { kind: 'EXPIRY' }, select: { uniqueKey: true } })).map((e) => e.uniqueKey),
  );
  const data: Prisma.AiCreditEntryCreateManyInput[] = [];
  // A provider may return just after midnight. Until all prior holds close,
  // balanceOf excludes both their reserved credits and any unused old quota.
  const held = older.length > expired.size ? await heldByPeriod(tx, now) : new Map<string, number>();
  for (const p of [...new Set(older.map((o) => o.period))].sort()) {
    if (expired.has(`expire:${p}`) || held.has(p)) continue;
    const amount = expiringFree(await periodTotals(tx, p));
    data.push({ accountId, kind: 'EXPIRY', amount: -amount, period: p, uniqueKey: `expire:${p}`, createdAt: new Date(now.getTime() - 1), note: `${p} ayının kullanılmayan ücretsiz kredisi` });
  }
  if (!has && monthlyCredits > 0) data.push({ accountId, kind: 'MONTHLY_GRANT', amount: monthlyCredits, period, uniqueKey: `grant:${period}`, createdAt: now, note: `${period} ayının ücretsiz kredisi` });
  if (data.length) await tx.aiCreditEntry.createMany({ data, skipDuplicates: true });
}

// Spending checks and the UI include pending holds. Notifications must not
// announce exhausted credit while a concurrent request can still release it.
export async function balanceOf(tx: Tx, now: Date, warnPercent: number, mode: 'available' | 'settled' = 'available'): Promise<BalanceView & { period: string; reserved: number }> {
  const period = creditPeriod(now);
  const [all, totals, held, stale] = await Promise.all([
    tx.aiCreditEntry.aggregate({ _sum: { amount: true } }), periodTotals(tx, period),
    mode === 'settled' ? new Map<string, number>() : heldByPeriod(tx, now),
    tx.$queryRaw<{ period: string; free: bigint }[]>`
      SELECT period, sum(amount) AS free FROM ai_credit_entries
      WHERE account_id = app_current_account_id() AND period < ${period} AND kind IN ('MONTHLY_GRANT','USAGE','EXPIRY')
      GROUP BY period HAVING sum(amount) > 0`,
  ]);
  const reserved = [...held.values()].reduce((sum, amount) => sum + amount, 0);
  // Prior-month free credits cannot fund a new request. The portion already
  // reserved must be excluded only once, even if settlement is delayed.
  const deferred = stale.reduce((sum, row) => sum + Math.max(0, Number(row.free) - (held.get(row.period) ?? 0)), 0);
  const view = balanceView((all._sum.amount ?? 0) - reserved - deferred, totals, warnPercent);
  const remaining = Math.max(0, totals.granted - totals.used - (held.get(period) ?? 0));
  view.monthly.remaining = Math.min(view.balance, remaining);
  view.extra = view.balance - view.monthly.remaining;
  return { period, reserved, ...view };
}

/** Includes live holds so a parallel request cannot bypass the member limit. */
export async function memberUsage(tx: Tx, membershipId: string, now: Date): Promise<number> {
  const period = creditPeriod(now);
  const r = await tx.aiCreditEntry.aggregate({ where: { kind: 'USAGE', membershipId, period }, _sum: { amount: true } });
  return -(r._sum.amount ?? 0) + ((await heldByPeriod(tx, now, membershipId)).get(period) ?? 0);
}

/** Kullanım yazar; bakiyeden fazlası düşülmez. Düşülen krediyi döner. */
export async function chargeCredits(
  tx: Tx,
  o: { accountId: string; membershipId: string; credits: number; feature: AiFeatureKey; conversationId?: string | null; model?: string | null; now: Date; balance: number; note?: string },
): Promise<number> {
  if (o.credits <= 0) return 0;
  await walletLock(tx, o.accountId);
  const { balance } = await balanceOf(tx, o.now, 0);
  const limits = await tx.aiSettings.findUnique({ where: { accountId: o.accountId }, select: { perUserMonthlyLimit: true } });
  let amount = Math.max(0, Math.min(o.credits, o.balance, balance));
  if (!amount) insufficientCredits();
  if (limits?.perUserMonthlyLimit != null) {
    const remaining = limits.perUserMonthlyLimit - await memberUsage(tx, o.membershipId, o.now);
    if (remaining <= 0) memberLimit();
    amount = Math.min(remaining, amount);
  }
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

// ---------------------------------------------------------------------------
// u-ai: platform sağlayıcısı çağrısı için kredi ayırma
// ---------------------------------------------------------------------------

/**
 * Sağlayıcıya gitmeden önce tahmini krediyi ayırır (hesap kilidi altında).
 * Ayrılan tutar bakiyeden ve kişi sınırından düşülmüş görünür; böylece aynı
 * anda gelen istekler bakiyeyi aşamaz. Bakiye tahminden azsa kalan kadarı
 * ayrılır (eski davranış: düşüm bakiyeyle sınırlı). `full`: kişinin onayladığı
 * tutar ya bütünüyle ayrılır ya da hiç. Döner: ayırma kimliği.
 */
export async function reserveCall(
  tx: Tx,
  o: { accountId: string; membershipId: string; credits: number; feature: AiFeatureKey; model: string; now: Date; perUserMonthlyLimit: number | null; full?: boolean },
): Promise<{ holdId: string; credits: number }> {
  await walletLock(tx, o.accountId);
  const { balance, period } = await balanceOf(tx, o.now, 0);
  let amount = Math.min(Math.max(1, Math.ceil(o.credits)), balance);
  if (amount <= 0) insufficientCredits();
  if (o.perUserMonthlyLimit !== null) {
    const remaining = o.perUserMonthlyLimit - (await memberUsage(tx, o.membershipId, o.now));
    if (remaining <= 0) memberLimit();
    if (o.full) assertCovered(o.credits, balance, remaining);
    amount = Math.min(amount, remaining);
  } else if (o.full) assertCovered(o.credits, balance, null);
  const expires = new Date(o.now.getTime() + 10 * 60_000);
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO ai_call_holds (account_id, membership_id, feature, model, credits, period, created_at, expires_at)
    VALUES (${o.accountId}::uuid, ${o.membershipId}::uuid, ${o.feature}, ${o.model.slice(0, 128)}, ${amount}, ${period}, ${o.now}, ${expires})
    RETURNING id`;
  return { holdId: row!.id, credits: amount };
}

function assertCovered(credits: number, balance: number, left: number | null) {
  const short = shortOf(credits, balance, left);
  if (!short) return;
  const status = short.reason === 'CREDITS' ? 402 : 429;
  throw new HttpException({ statusCode: status, code: short.reason === 'CREDITS' ? 'AI_CREDITS_EXHAUSTED' : 'AI_USER_LIMIT', message: short.message }, status);
}

/** Hata ya da zaman aşımı: ayırma geri bırakılır, kredi düşülmez. Kapalı ayırmaya dokunmaz. */
export async function releaseCall(tx: Tx, accountId: string, holdId: string, now: Date): Promise<boolean> {
  await walletLock(tx, accountId);
  const n = await tx.$executeRaw`
    UPDATE ai_call_holds SET state = 'released', finished_at = ${now}
    WHERE id = ${holdId}::uuid AND account_id = ${accountId}::uuid AND state = 'reserved'`;
  return n > 0;
}

/**
 * Başarı: ayırma kapanır ve gerçek kullanım (sağlayıcının saydığı birimlerden
 * hesaplanan kredi) yazılır. Gerçek kullanım ayrılandan fazlaysa kalan
 * bakiye ve kişi sınırı kadarı düşülür; hiçbir durumda hata atmaz (yanıt
 * kullanıcıya zaten ulaştı). `capped`: ayrılan tutar kişinin onayladığı en
 * yüksek tutardır; düşüm onu aşmaz. Düşülen krediyi döner.
 */
export async function settleCall(
  tx: Tx,
  o: { accountId: string; membershipId: string; holdId: string; credits: number; feature: AiFeatureKey; model: string; conversationId?: string | null; now: Date; capped?: boolean },
): Promise<number> {
  await walletLock(tx, o.accountId);
  const [hold] = await tx.$queryRaw<{ state: string; credits: number; period: string }[]>`
    SELECT state, credits, period FROM ai_call_holds WHERE id = ${o.holdId}::uuid AND account_id = ${o.accountId}::uuid FOR UPDATE`;
  if (!hold || hold.state !== 'reserved') return 0;
  // Önce ayırmayı kapat; sonra (ayırma artık sayılmazken) bakiyeyi oku.
  await tx.$executeRaw`UPDATE ai_call_holds SET state = 'charged', finished_at = ${o.now} WHERE id = ${o.holdId}::uuid`;
  let amount: number;
  if (o.capped) {
    // Tutar bütünüyle ayrılmıştı: bakiye yeniden okunmaz, ay dönümünde de doğru düşer.
    amount = Math.min(Math.ceil(o.credits), hold.credits);
  } else {
    const { balance } = await balanceOf(tx, o.now, 0);
    amount = Math.max(0, Math.min(Math.ceil(o.credits), balance));
    const limits = await tx.aiSettings.findUnique({ where: { accountId: o.accountId }, select: { perUserMonthlyLimit: true } });
    if (limits?.perUserMonthlyLimit != null) {
      amount = Math.min(amount, Math.max(hold.credits, limits.perUserMonthlyLimit - (await memberUsage(tx, o.membershipId, o.now))));
    }
  }
  await tx.$executeRaw`UPDATE ai_call_holds SET charged = ${amount} WHERE id = ${o.holdId}::uuid`;
  if (amount > 0) {
    await tx.aiCreditEntry.create({
      data: {
        accountId: o.accountId,
        kind: 'USAGE',
        amount: -amount,
        // Ay ayırmanın ayıdır: gece yarısı dönen yanıt yeni ayın kredisinden düşmez.
        period: hold.period,
        feature: o.feature,
        membershipId: o.membershipId,
        conversationId: o.conversationId ?? null,
        model: o.model,
        uniqueKey: `call:${o.holdId}`,
        createdAt: o.now,
      },
    });
  }
  if (hold.period !== creditPeriod(o.now)) await ensureMonthlyGrant(tx, o.accountId, 0, o.now);
  return amount;
}

/** Ayırma için tahmini kredi: metin uzunluğundan girdi (≈4 karakter/birim) + en çok çıktı. */
export function estimateUnits(chars: number, maxOutput: number): { input: number; output: number } {
  return { input: Math.ceil(Math.max(0, chars) / 4), output: Math.max(0, maxOutput) };
}
