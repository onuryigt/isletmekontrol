import { modelCode, type AiProvider } from '../platform/ai-model';
import type { NotificationsService } from '../notifications/notifications.service';
import { warnIfLow } from './credit-alert';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Tx } from '../db/prisma.service';
import { balanceOf, ensureMonthlyGrant, insufficientCredits, memberLimit, memberUsage, walletLock } from './ai-ledger';
import { creditPeriod } from './credits';

type Member = { accountId: string; membershipId: string };
type SetupRequest = {
  requestId: string; branchId: string; credits: number; model: string;
  origin?: { provider: AiProvider | 'practice'; name: string; revision?: number };
  feature: 'guide' | 'extract' | 'style';
};

const labels = {
  guide: 'Kurulum rehberi', extract: 'Menü okuma', style: 'Ürün görseli',
} as const;

function validate(requestId: string, credits: number) {
  if (!isUUID(requestId) || !Number.isSafeInteger(credits) || credits <= 0 || credits > 2147483647) {
    throw new BadRequestException('İşlem kimliği veya kredi tutarı geçersiz.');
  }
}

// Read the clock after contention, using the same time source for all API nodes.
async function lockedNow(tx: Tx, accountId: string, clock?: Date) {
  await walletLock(tx, accountId);
  return clock ?? (await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`)[0].now;
}

export async function setupBalance(tx: Tx, access: { accountId: string; membershipId?: string }, monthlyCredits: number, clock?: Date) {
  const { accountId, membershipId } = access;
  const now = await lockedNow(tx, accountId, clock);
  await ensureMonthlyGrant(tx, accountId, monthlyCredits, now);
  const limits = await tx.aiSettings.findUnique({ where: { accountId }, select: { warnPercent: true, perUserMonthlyLimit: true } });
  const { balance, low, period, reserved } = await balanceOf(tx, now, limits?.warnPercent ?? 20);
  const memberRemaining = membershipId && limits?.perUserMonthlyLimit != null
    ? Math.max(0, limits.perUserMonthlyLimit - await memberUsage(tx, membershipId, now)) : null;
  return { balance, low, period, memberRemaining, reserved };
}

/** Caller checks the current offer, module, POS role and branch permissions in
 * the same transaction. Provider calls must happen AFTER this transaction. */
export async function reserveSetup(tx: Tx, access: Member, monthlyCredits: number, request: SetupRequest, clock?: Date) {
  const { accountId, membershipId } = access;
  const { branchId, requestId, credits, model, feature } = request;
  validate(requestId, credits);
  if (!isUUID(branchId) || model.length > 120 || !modelCode.test(model) || !Object.hasOwn(labels, feature)) {
    throw new BadRequestException('Kurulum işlemi geçersiz.');
  }
  const now = await lockedNow(tx, accountId, clock);
  const [duplicate] = await tx.$queryRaw<{ present: boolean }[]>`
    SELECT true AS present FROM ai_setup_holds WHERE account_id=${accountId}::uuid AND request_id=${requestId}::uuid`;
  if (duplicate) throw new ConflictException('Bu istek daha önce işlendi. Yeni işlem için yeni bir kimlik kullanın.');
  const branch = await tx.branch.findFirst({ where: { id: branchId, accountId, archivedAt: null, business: { archivedAt: null } }, select: { id: true, name: true } });
  const member = await tx.membership.findFirst({ where: { id: membershipId, accountId, status: 'ACTIVE' }, select: { id: true } });
  if (!branch || !member) throw new NotFoundException('Şube veya üyelik bulunamadı.');
  const wallet = await setupBalance(tx, access, monthlyCredits, now);
  if (credits > wallet.balance) insufficientCredits();
  if (wallet.memberRemaining !== null && credits > wallet.memberRemaining) memberLimit();
  const expires = new Date(now.getTime() + 10 * 60_000);
  await tx.$executeRaw`
    INSERT INTO ai_setup_holds (account_id, request_id, membership_id, branch_id, model, feature, credits, period, created_at, expires_at,
      branch_name, provider, provider_name, provider_revision)
    VALUES (${accountId}::uuid, ${requestId}::uuid, ${membershipId}::uuid, ${branchId}::uuid, ${model}, ${feature},
            ${credits}, ${wallet.period}, ${now}, ${expires}, ${branch.name}, ${request.origin?.provider ?? null},
            ${request.origin?.name ?? null}, ${request.origin?.revision ?? null})`;
}

export async function finishSetup(tx: Tx, access: Member, requestId: string, success: boolean, notifications: NotificationsService, clock?: Date) {
  const { accountId, membershipId } = access;
  if (!isUUID(requestId)) throw new BadRequestException('İşlem kimliği geçersiz.');
  const now = await lockedNow(tx, accountId, clock);
  const [hold] = await tx.$queryRaw<{
    state: string; credits: number; feature: SetupRequest['feature']; model: string; period: string; expires_at: Date;
  }[]>`
    SELECT state,credits,feature,model,period,expires_at FROM ai_setup_holds
    WHERE account_id=${accountId}::uuid AND request_id=${requestId}::uuid AND membership_id=${membershipId}::uuid FOR UPDATE`;
  if (!hold) throw new NotFoundException('Kredi işlemi bulunamadı.');
  const state = success ? 'charged' : 'released';
  if (hold.state === state) return;
  if (hold.state !== 'reserved' || (success && now >= hold.expires_at)) {
    throw new ConflictException('İşlem kapandı veya ayrılan kredinin süresi doldu.');
  }
  await tx.$executeRaw`UPDATE ai_setup_holds SET state=${state}, finished_at=${now}
    WHERE account_id=${accountId}::uuid AND request_id=${requestId}::uuid`;
  if (success) {
    // The hold already owns this amount. Charge the original period, never the
    // next month's grant. Request metadata retains branch and feature attribution.
    await tx.aiCreditEntry.create({ data: {
      accountId, membershipId, kind: 'USAGE', amount: -hold.credits, period: hold.period, model: hold.model,
      feature: hold.feature === 'guide' ? 'ASSISTANT' : 'DOCUMENT', note: labels[hold.feature],
      uniqueKey: 'setup:' + requestId.toLowerCase(), createdAt: now,
    } });
  }
  if (hold.period !== creditPeriod(now)) await ensureMonthlyGrant(tx, accountId, 0, now);
  else if (success) await warnIfLow(tx, accountId, now, notifications);
}

export async function grantExtra(tx: Tx, accountId: string, amount: number, requestId: string) {
  validate(requestId, amount);
  const now = await lockedNow(tx, accountId);
  const uniqueKey = 'extra:' + requestId.toLowerCase();
  const existing = await tx.aiCreditEntry.findFirst({ where: { accountId, uniqueKey }, select: { amount: true } });
  if (existing && existing.amount !== amount) throw new ConflictException('İşlem kimliği farklı tutarla kullanılmış.');
  if (!existing) await tx.aiCreditEntry.create({ data: {
    accountId, kind: 'ADJUSTMENT', amount, period: creditPeriod(now), uniqueKey, note: 'Ek yapay zekâ kredisi', createdAt: now,
  } });
  return { ok: true, applied: !existing };
}
