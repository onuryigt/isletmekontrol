/**
 * POS-4: yerinde onayda yöneticinin PIN'i. Girişteki kural (`staff.service`
 * `login`) aynen geçerlidir: 5 hatalı denemede PIN 15 dakika kilitlenir.
 * Hatalar 403'tür (401 personel oturumunun düştüğü anlamına gelir).
 * Hatalı deneme ayrı bir işlemde kaydedilir (komut reddedilse de sayılır)
 * ve "PIN hatalı" onay kaydı olarak şüpheli işlem raporunda görünür.
 */
import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';

import { audit } from '../audit/audit';
import { verifyPassword } from '../auth/password';
import type { PrismaService } from '../db/prisma.service';
import { MemberAccess, membersWithAccess } from './members';
import { PIN_LOCK_MS, PIN_MAX_FAILS } from './pin';
import type { StaffCtx } from './pos-auth.service';
import { tmsg } from '../i18n/msg';

export async function verifyPin(db: PrismaService, ctx: StaffCtx, membershipId: string, pin: string, action: string, ticket: { id: string; number: number } | null, now = Date.now()): Promise<MemberAccess> {
  const r = await db.run({ accountId: ctx.accountId }, async (tx) => {
    const p = await tx.posStaffPin.findUnique({ where: { membershipId } });
    const [m] = p ? await membersWithAccess(tx, ctx.accountId, { ids: [membershipId] }) : [];
    if (!p || !m || !m.access.coversBranch('POS_APPROVE', { id: ctx.branchId, businessId: ctx.businessId })) {
      return { error: new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_INVALID', message: 'Bu kişi bu şubede onay veremez.' }) };
    }
    if (p.lockedUntil && p.lockedUntil.getTime() > now) {
      return { error: new HttpException({ statusCode: 423, code: 'POS_PIN_LOCKED', lockedUntil: p.lockedUntil, message: tmsg('{fullName} için PIN kilitli: çok fazla hatalı deneme.', { fullName: m.fullName }) }, HttpStatus.LOCKED) };
    }
    if (!(await verifyPassword(pin, p.pinHash))) {
      const fails = p.failedAttempts + 1;
      const lockedUntil = fails >= PIN_MAX_FAILS ? new Date(now + PIN_LOCK_MS) : null;
      await tx.posStaffPin.update({ where: { id: p.id }, data: { failedAttempts: lockedUntil ? 0 : fails, lockedUntil } });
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
        await audit(tx, { accountId: ctx.accountId }, { action: 'pos.pin_locked', entityType: 'Membership', entityId: membershipId, meta: { terminalId: ctx.terminalId, approval: true } });
        return { error: new HttpException({ statusCode: 423, code: 'POS_PIN_LOCKED', lockedUntil, message: tmsg('Çok fazla hatalı deneme: {fullName} için PIN 15 dakika kilitlendi.', { fullName: m.fullName }) }, HttpStatus.LOCKED) };
      }
      return { error: new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_PIN_INVALID', attemptsLeft: PIN_MAX_FAILS - fails, message: tmsg("Onay PIN'i hatalı. {PIN_MAX_FAILS} deneme hakkı kaldı.", { PIN_MAX_FAILS: PIN_MAX_FAILS - fails }) }) };
    }
    await tx.posStaffPin.update({ where: { id: p.id }, data: { failedAttempts: 0, lockedUntil: null, lastUsedAt: new Date(now) } });
    return { member: m };
  });
  if ('error' in r) throw r.error;
  return r.member;
}
