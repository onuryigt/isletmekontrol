/**
 * Hesap sahipliğini devretme (39. aşama).
 *
 * Yalnızca hesap sahibi başlatır ve parolasını yeniden girer. Devralan kişi
 * Hesap Sahibi rolüne geçer; devreden kişi seçtiği (sahip olmayan) role
 * iner. İşlem tek adımda ve hesap satırı kilitlenerek yapılır: hesap hiçbir
 * an sahipsiz kalmaz. İşlem kaydına yazılır, iki tarafa bildirim gider.
 */
import { t } from '../i18n/dictionary';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { verifyPassword } from '../auth/password';
import { PrismaService } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { emailText, loginTypeOf, PANEL_USERS } from '../members/login-type';
import { NotificationsService } from '../notifications/notifications.service';
import { PosEventsService } from '../pos/events.service';
import { beginMemberChange, finishMemberChange } from '../pos/member-change';
import { removeGivenPin } from '../pos/pin-assign';
import { runPinTx } from '../pos/pin-queue';
import { TransferOwnershipDto } from './personnel.dto';

@Injectable()
export class OwnershipService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly events: PosEventsService,
  ) {}

  /** Devir ekranı için: devralabilecek kişiler ve devreden kişinin geçebileceği roller. */
  async options(access: Access) {
    return this.db.run(access, async (tx) => {
      const [members, roles] = await Promise.all([
        tx.membership.findMany({
          where: { status: 'ACTIVE', id: { not: access.membershipId }, role: { isOwner: false }, ...PANEL_USERS },
          select: { id: true, user: { select: { fullName: true, email: true } }, role: { select: { name: true } } },
          orderBy: { createdAt: 'asc' },
        }),
        tx.role.findMany({ where: { isOwner: false }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } }),
      ]);
      return {
        candidates: members.map((m) => ({ membershipId: m.id, fullName: m.user.fullName, email: emailText(m.user.email), roleName: m.role.name })),
        roles,
      };
    });
  }

  async transfer(access: Access, dto: TransferOwnershipDto) {
    if (!access.isOwner) throw new ForbiddenException('Bu işlemi yalnızca hesap sahibi yapabilir.');
    if (dto.membershipId === access.membershipId) throw new BadRequestException('Sahipliği kendinize devredemezsiniz.');
    const user = await this.db.run({ userId: access.userId }, (tx) => tx.user.findUnique({ where: { id: access.userId }, select: { passwordHash: true } }));
    if (!user) throw new NotFoundException('Kullanıcı bulunamadı.');
    if (!(await verifyPassword(dto.password, user.passwordHash))) throw new BadRequestException('Parola yanlış.');

    return runPinTx(this.db, access, async (tx) => {
      // Kilit sırası her yerde aynı: hesabın PIN kilidi, şubelerin paket kilidi, sonra üyelik satırları.
      const change = await beginMemberChange(tx, access.accountId, { ids: [access.membershipId] });
      // Aynı anda iki devir ya da sahip değişikliği yarışmasın.
      // NO KEY UPDATE: kişiyi kilitleyip işlem kaydı yazan istek (hesaba yabancı anahtar) beklemez, iki işlem birbirini kilitlemez.
      await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${access.accountId}::uuid FOR NO KEY UPDATE`);
      // Kişiler kilitlendikten sonra okunur: o sırada ayrılışı ya da pasifliği kaydedilen kişiye sahiplik geçmez.
      for (const id of [access.membershipId, dto.membershipId.toLowerCase()].sort()) await lockRow(tx, 'memberships', id);
      const [me, target, ownerRole, newRole, account] = await Promise.all([
        tx.membership.findUnique({ where: { id: access.membershipId }, include: { role: true, user: { select: { fullName: true, email: true } }, units: true } }),
        tx.membership.findUnique({ where: { id: dto.membershipId }, include: { role: true, user: { select: { fullName: true, email: true, tillAccountId: true } } } }),
        tx.role.findFirst({ where: { isOwner: true }, orderBy: { createdAt: 'asc' } }),
        tx.role.findUnique({ where: { id: dto.newRoleId } }),
        tx.account.findUniqueOrThrow({ where: { id: access.accountId }, select: { name: true, deletionScheduledFor: true } }),
      ]);
      if (!me || me.status !== 'ACTIVE' || !me.role.isOwner) throw new ForbiddenException('Bu işlemi yalnızca hesap sahibi yapabilir.');
      if (!target) throw new NotFoundException('Kişi bulunamadı.');
      if (target.status !== 'ACTIVE') throw new BadRequestException('Sahiplik yalnızca etkin bir kişiye devredilebilir.');
      if (loginTypeOf(target.user) === 'TILL') {
        throw new BadRequestException({ statusCode: 400, code: 'TILL_CANNOT_OWN', message: 'Hesap sahipliği kasa personeline devredilemez.' });
      }
      if (target.role.isOwner) throw new ConflictException('Bu kişi zaten hesap sahibi.');
      if (!ownerRole) throw new ConflictException('Hesap Sahibi rolü bulunamadı.');
      if (!newRole) throw new BadRequestException('Rol bulunamadı.');
      if (newRole.isOwner) throw new BadRequestException('Devirden sonraki rolünüz Hesap Sahibi olamaz. Başka bir rol seçin.');
      if (account.deletionScheduledFor) throw new ConflictException('Hesap kapatılmak üzere. Önce kapatma talebini geri alın.');

      await tx.membership.update({ where: { id: target.id }, data: { roleId: ownerRole.id } });
      await tx.membership.update({ where: { id: me.id }, data: { roleId: newRole.id } });
      // PIN'ini başkası vermişse o kişi artık hesap sahibi olarak kasaya girebilirdi: yeni sahip PIN'ini kendisi belirler.
      const pinRemoved = await removeGivenPin(tx, access.accountId, target.id);
      // Birimi olmayan eski sahip, yeni rolünde hiçbir işletmeyi kapsamazdı:
      // bütün işletmelere atanır; yeni sahip sonradan daraltabilir.
      let unitsAssigned = 0;
      if (!me.units.length) {
        const businesses = await tx.business.findMany({ where: { archivedAt: null }, select: { id: true } });
        if (businesses.length) {
          await tx.membershipUnit.createMany({
            data: businesses.map((b) => ({ accountId: access.accountId, membershipId: me.id, businessId: b.id, branchId: null })),
          });
          unitsAssigned = businesses.length;
        }
      }
      // Eski sahip yeni rolünde satış yapamayacaksa elindeki kurye nakdi önce teslim edilir.
      await finishMemberChange(tx, access, change, this.events);
      await audit(tx, access, {
        action: 'account.ownership_transferred',
        entityType: 'Account',
        entityId: access.accountId,
        meta: {
          from: me.user.email,
          to: target.user.email,
          toMembershipId: target.id,
          previousOwnerRole: newRole.name,
          newOwnerPreviousRole: target.role.name,
          unitsAssigned,
          pinRemoved,
        },
      });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'OWNERSHIP_TRANSFERRED',
        title: (lang) => t(lang, '{hesap} hesabının sahibi oldunuz', { hesap: account.name }),
        body: (lang) => t(lang, '{ad} hesap sahipliğini size devretti. Abonelik, roller ve hesap ayarları artık sizin yetkinizde.', { ad: me.user.fullName }),
        entityType: 'ACCOUNT',
        entityId: access.accountId,
        link: '/panel',
        recipients: [target.id],
      });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'OWNERSHIP_TRANSFERRED',
        title: (lang) => t(lang, 'Hesap sahipliğini devrettiniz'),
        body: (lang) => t(lang, '{hesap} hesabının yeni sahibi {ad}. Yeni rolünüz: {rol}.', { hesap: account.name, ad: target.user.fullName, rol: newRole.name }),
        entityType: 'ACCOUNT',
        entityId: access.accountId,
        link: '/panel',
        recipients: [me.id],
      });
      return {
        transferred: true,
        newOwner: { membershipId: target.id, fullName: target.user.fullName },
        previousOwner: { membershipId: me.id, roleId: newRole.id, roleName: newRole.name },
        unitsAssigned,
        /** Yeni sahibin PIN'i kaldırıldı: yöneticinin verdiği PIN'di, kendisi yenisini belirler. */
        pinRemoved,
      };
    });
  }
}
