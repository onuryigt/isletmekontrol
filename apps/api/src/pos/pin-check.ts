/**
 * POS-4: yerinde onayda yöneticinin PIN'i. Girişteki kural (`staff.service`
 * `login`) aynen geçerlidir: 5 hatalı denemede PIN 15 dakika kilitlenir.
 * Hatalar 403'tür (401 personel oturumunun düştüğü anlamına gelir).
 * Hatalı deneme ayrı bir işlemde kaydedilir (komut reddedilse de sayılır)
 * ve "PIN hatalı" onay kaydı olarak şüpheli işlem raporunda görünür.
 */
import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';

import type { PrismaService } from '../db/prisma.service';
import { MemberAccess, membersWithAccess } from './members';
import { isQrOnly, qrOnlyRefused } from './pin';
import { lockPin, pinLockedUntil, tryPin } from './pin-guard';
import type { StaffCtx } from './pos-auth.service';
import { tmsg } from '../i18n/msg';

/** Bu kişinin PIN'i bu şubede onay sayılır mı. `verifyPin` ile onaylayan listesi aynı kuralı kullanır. */
export const canApproveHere = (m: MemberAccess, ctx: Pick<StaffCtx, 'branchId' | 'businessId'>) => m.access.coversBranch('POS_APPROVE', { id: ctx.branchId, businessId: ctx.businessId });

export async function verifyPin(db: PrismaService, ctx: StaffCtx, membershipId: string, pin: string, action: string, ticket: { id: string; number: number } | null, now = Date.now()): Promise<MemberAccess> {
  const r = await db.run({ accountId: ctx.accountId }, async (tx) => {
    const p = await lockPin(tx, membershipId);
    const [m] = p ? await membersWithAccess(tx, ctx.accountId, { ids: [membershipId] }) : [];
    if (!p || !m || !canApproveHere(m, ctx)) {
      return { error: new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_INVALID', message: 'Bu kişi bu şubede onay veremez.' }) };
    }
    if (isQrOnly(p)) return { error: qrOnlyRefused() };
    const until = pinLockedUntil(p, now);
    if (until) {
      return { error: new HttpException({ statusCode: 423, code: 'POS_PIN_LOCKED', lockedUntil: until, message: tmsg('{fullName} için PIN kilitli: çok fazla hatalı deneme.', { fullName: m.fullName }) }, HttpStatus.LOCKED) };
    }
    const tried = await tryPin(tx, p, pin, now, { terminalId: ctx.terminalId, approval: true });
    if (!tried.ok) {
      const { lockedUntil, attemptsLeft } = tried;
      await tx.posApproval.create({
        data: {
          accountId: ctx.accountId,
          businessId: ctx.businessId,
          branchId: ctx.branchId,
          ticketId: ticket?.id ?? null,
          ticketNumber: ticket?.number ?? null,
          action,
          reasons: [],
          method: 'PIN',
          status: 'PIN_FAILED',
          decidedVia: 'POS_PIN',
          requestedByMembershipId: ctx.membershipId,
          requestedByName: ctx.staffName,
          approverMembershipId: m.membershipId,
          approverName: m.fullName,
          terminalId: ctx.terminalId,
          terminalName: ctx.terminalName,
          summary: lockedUntil ? 'Onay PIN\'i hatalı; PIN kilitlendi.' : 'Onay PIN\'i hatalı.',
        },
      });
      if (lockedUntil) {
        return { error: new HttpException({ statusCode: 423, code: 'POS_PIN_LOCKED', lockedUntil, message: tmsg('Çok fazla hatalı deneme: {fullName} için PIN 15 dakika kilitlendi.', { fullName: m.fullName }) }, HttpStatus.LOCKED) };
      }
      return { error: new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_PIN_INVALID', attemptsLeft, message: tmsg("Onay PIN'i hatalı. {PIN_MAX_FAILS} deneme hakkı kaldı.", { PIN_MAX_FAILS: attemptsLeft }) }) };
    }
    return { member: m };
  });
  if ('error' in r) throw r.error;
  return r.member;
}
