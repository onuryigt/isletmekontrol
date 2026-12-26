/**
 * Personelin gözünden görme: yönetici, tamamını yönettiği kişinin panelini
 * kısa süre ve salt okunur açar. Salt okunurluk, indirme yasağı ve jeton
 * düzeni destek ekibinin görüntülemesiyle ortaktır (`AuthGuard.viewRequest`,
 * `PlatformTokens`); burada kim kimi görebilir ve ne kadarını, ona bakılır.
 *
 * Her istekte yeniden denetlenir: görüntüleme sürüyor, bakanın oturumu açık,
 * yetkisi duruyor, kişi etkin. Biri bozulursa görüntüleme o anda biter.
 */
import { ConflictException, ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';

import type { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import type { UsedSession } from '../account/member-session-gate';
import { sessionActive } from '../account/sessions.service';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { MemberViewClaims, PlatformTokens } from '../platform/platform-tokens';
import { managedPerson, type ManagedPerson } from './manage-person';
import { type OwnWork, viewedAccess } from './member-view';

export const MEMBER_VIEW_MINUTES = 15;

export interface MemberViewContext {
  sessionId: string;
  accountId: string;
  membershipId: string;
  userId: string;
  fullName: string;
  viewer: { membershipId: string; userId: string };
  expiresAt: Date;
}

const ended = () => new UnauthorizedException({ statusCode: 401, code: 'MEMBER_VIEW_ENDED', message: 'Görüntüleme süresi doldu ya da bitirildi.' });

@Injectable()
export class MemberViewService {
  /** Testler için saat. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly tokens: PlatformTokens,
    private readonly accessService: AccessService,
  ) {}

  async start(access: Access, session: UsedSession | undefined, membershipId: string) {
    const viewerSessionId = session?.id;
    if (!viewerSessionId) throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_VIEW_SIGN_IN', message: 'Bu işlem için yeniden giriş yapın.' });
    const now = this.now();
    const expiresAt = new Date(now.getTime() + MEMBER_VIEW_MINUTES * 60_000);
    const { row, person } = await this.db.run(access, async (tx) => {
      const person = await managedPerson(tx, access, membershipId, 'RIGHTS');
      if (person.status !== 'ACTIVE' || person.loginType === 'TILL') {
        throw new ConflictException({ statusCode: 409, code: 'MEMBER_VIEW_NO_PANEL', message: 'Bu kişi panele girmiyor; gösterilecek bir panel yok.' });
      }
      // Aynı anda tek görüntüleme: öncekini unutup yenisini açan yöneticide eskisi biter. Kilit, birlikte gelen başlatmaları sıraya koyar.
      await lockRow(tx, 'memberships', access.membershipId);
      const open = await tx.memberViewSession.findMany({ where: { viewerMembershipId: access.membershipId, endedAt: null, expiresAt: { gt: now } }, select: { id: true, viewedMembershipId: true } });
      for (const o of open) await this.close(tx, access, o.id, o.viewedMembershipId, now);
      const row = await tx.memberViewSession.create({
        data: { accountId: access.accountId, viewerMembershipId: access.membershipId, viewerSessionId, viewedMembershipId: membershipId, startedAt: now, expiresAt },
      });
      await audit(tx, access, { action: 'member.view_started', entityType: 'Membership', entityId: membershipId, meta: { sessionId: row.id, expiresAt: expiresAt.toISOString() } });
      return { row, person };
    });
    const viewToken = await this.tokens.signMemberView({ sub: row.id, acc: access.accountId }, expiresAt, now);
    return { viewToken, viewSessionId: row.id, accountId: access.accountId, membershipId, fullName: person.user.fullName, expiresAt };
  }

  end(view: MemberViewContext) {
    const now = this.now();
    return this.db.run({ accountId: view.accountId, userId: view.viewer.userId }, async (tx) => {
      await this.close(tx, { accountId: view.accountId, userId: view.viewer.userId }, view.sessionId, view.membershipId, now);
      return { endedAt: now };
    });
  }

  private async close(tx: Tx, actor: { accountId: string; userId: string }, id: string, membershipId: string, now: Date) {
    const { count } = await tx.memberViewSession.updateMany({ where: { id, endedAt: null }, data: { endedAt: now } });
    if (count) await audit(tx, actor, { action: 'member.view_ended', entityType: 'Membership', entityId: membershipId, meta: { sessionId: id } });
  }

  /** Kimlik kapısı için: görüntüleme hâlâ geçerliyse kimin göründüğü ve kesişen yetki. */
  async validate(claims: MemberViewClaims, accountHeader: unknown, path: string): Promise<{ view: MemberViewContext; access: Access }> {
    const accountId = claims.acc;
    if (accountHeader !== accountId) throw new ForbiddenException('Görüntüleme yalnızca açıldığı hesapta geçerlidir.');
    const now = this.now();
    const row = await this.db.run({ accountId }, (tx) =>
      tx.memberViewSession.findFirst({
        where: { id: claims.sub, endedAt: null, expiresAt: { gt: now } },
        include: { viewer: { select: { userId: true } }, viewed: { select: { userId: true } } },
      }),
    );
    if (!row) throw ended();
    const viewerUserId = row.viewer.userId;
    const session = await this.db.run({ userId: viewerUserId }, async (tx) => {
      const user = await tx.user.findUnique({ where: { id: viewerUserId }, select: { passwordChangedAt: true } });
      return sessionActive(tx, viewerUserId, row.viewerSessionId, { passwordChangedAt: user?.passwordChangedAt ?? null, touch: false, now });
    });
    if (session.state !== 'open') throw ended();
    const viewer = await this.accessService.load(viewerUserId, accountId, { id: row.viewerSessionId, openedAt: session.openedAt! });
    if (!viewer.ok || viewer.accountStatus === 'SUSPENDED' || !viewer.access.has('MEMBER_MANAGE')) throw ended();
    const { person, ...scope } = await this.db
      .run({ accountId, userId: viewerUserId }, async (tx) => {
        const person = await managedPerson(tx, viewer.access, row.viewedMembershipId, 'RIGHTS');
        const branches = await tx.branch.findMany({ select: { id: true, businessId: true } });
        return {
          person,
          branches,
          businessIds: (await tx.business.findMany({ select: { id: true } })).map((b) => b.id),
          worksAt: await worksAt(tx, person, branches),
        };
      })
      .catch((e: unknown) => {
        throw e instanceof HttpException && e.getStatus() < 500 ? ended() : e;
      });
    const viewed = await this.accessService.load(row.viewed.userId, accountId);
    if (!viewed.ok || person.status !== 'ACTIVE' || (viewed.access.isOwner && !viewer.access.isOwner)) throw ended();
    return {
      view: {
        sessionId: row.id,
        accountId,
        membershipId: person.id,
        userId: person.userId,
        fullName: person.user.fullName,
        viewer: { membershipId: row.viewerMembershipId, userId: viewerUserId },
        expiresAt: row.expiresAt,
      },
      access: viewedAccess(viewed.access, viewer.access, { ...scope, viewId: row.id, path }),
    };
  }
}

/** Kişinin bağlı olduğu ve o türden kaydı bulunan şubeler. */
async function worksAt(tx: Tx, person: ManagedPerson, branches: { id: string; businessId: string }[]): Promise<Record<OwnWork, string[]>> {
  const membershipId = person.id;
  const units = person.units.flatMap((u) => (u.branchId ? [u.branchId] : branches.filter((b) => b.businessId === u.businessId).map((b) => b.id)));
  const [shifts, records, tasks] = await Promise.all([
    tx.shift.groupBy({ by: ['branchId'], where: { membershipId } }),
    tx.attendanceRecord.groupBy({ by: ['branchId'], where: { membershipId } }),
    tx.task.groupBy({ by: ['branchId'], where: { assigneeId: membershipId } }),
  ]);
  const at = (rows: { branchId: string }[]) => [...new Set([...units, ...rows.map((r) => r.branchId)])];
  return { SHIFT_VIEW: at(shifts), ATTENDANCE_VIEW: at(records), TASK_VIEW: at(tasks) };
}
