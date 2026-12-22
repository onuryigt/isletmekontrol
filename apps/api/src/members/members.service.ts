import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { appUrl, MAIL_SENDER, MailSender, sendsRealMail } from '../mail/mail';
import { invitationMail } from '../mail/templates';
import { hashPassword } from '../auth/password';
import { pinProblem } from '../pos/pin';
import { PersonnelFileStorage } from '../personnel/personnel-file-storage';
import { CreateInvitationDto, UnitDto, UpdateMemberDto } from './dto';
import { buildInvitationToken, newInvitationSecret } from './invitation-token';
import { tmsg } from '../i18n/msg';
import { accountLanguage } from '../i18n/language';
import { checkOnboardingInvitation, hasPendingInvitation, invitationPending, lockInvitee } from './onboarding-invitation';

export const INVITATION_TTL_DAYS = 7;
/** Aynı davet en sık bu aralıkla yeniden gönderilir (alıcıyı e-postaya boğmamak için). */
export const INVITATION_RESEND_GAP_MS = 5 * 60_000;
/** Bir davet en çok bu kadar kez gönderilir (ilk gönderim dahil). */
export const INVITATION_MAX_SENDS = 10;

interface ResolvedUnit {
  businessId: string | null;
  branchId: string | null;
  branchBusinessId?: string;
}

@Injectable()
export class MembersService {
  private readonly logger = new Logger('Members');

  constructor(
    private readonly db: PrismaService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    private readonly personnelFiles: PersonnelFileStorage,
  ) {}

  /** Birimleri doğrular ve şubelerin işletmesini bulur. */
  private async resolveUnits(tx: Tx, units: UnitDto[]): Promise<ResolvedUnit[]> {
    const out: ResolvedUnit[] = [];
    for (const u of units) {
      if (!!u.businessId === !!u.branchId) {
        throw new BadRequestException('Her birim ya bir işletme ya da bir şube olmalı.');
      }
      if (u.branchId) {
        const branch = await tx.branch.findUnique({ where: { id: u.branchId } });
        if (!branch) throw new BadRequestException('Şube bulunamadı.');
        out.push({ businessId: null, branchId: branch.id, branchBusinessId: branch.businessId });
      } else {
        const business = await tx.business.findUnique({ where: { id: u.businessId! } });
        if (!business) throw new BadRequestException('İşletme bulunamadı.');
        out.push({ businessId: business.id, branchId: null });
      }
    }
    return out;
  }

  private unitsCovered(access: Access, permission: string, units: ResolvedUnit[]) {
    if (access.scopeOf(permission) === 'ACCOUNT') return true;
    if (units.length === 0) return false;
    return units.every((u) => access.coversUnit(permission, u, u.branchBusinessId));
  }

  private toResolved(units: { businessId: string | null; branchId: string | null; branch: { businessId: string } | null }[]) {
    return units.map((u) => ({
      businessId: u.businessId,
      branchId: u.branchId,
      branchBusinessId: u.branch?.businessId,
    }));
  }

  async list(access: Access) {
    return this.db.run(access, async (tx) => {
      const members = await tx.membership.findMany({
        include: {
          user: { select: { id: true, fullName: true, email: true, phone: true } },
          role: { select: { id: true, name: true, isOwner: true } },
          units: { include: { branch: { select: { businessId: true } } } },
        },
        orderBy: { createdAt: 'asc' },
      });
      return members
        .filter((m) => {
          if (m.userId === access.userId) return true;
          if (access.scopeOf('MEMBER_VIEW') === 'ACCOUNT') return true;
          return this.toResolved(m.units).some((u) =>
            access.coversUnit('MEMBER_VIEW', u, u.branchBusinessId),
          );
        })
        .map((m) => ({
          id: m.id,
          status: m.status,
          user: m.user,
          role: m.role,
          units: m.units.map((u) => ({ businessId: u.businessId, branchId: u.branchId })),
          // Personel kartı (39. aşama): işe giriş, mesai ve ayrılış.
          hiredOn: m.hiredOn ? m.hiredOn.toISOString().slice(0, 10) : null,
          shiftEnabled: m.shiftEnabled,
          leftOn: m.leftOn ? m.leftOn.toISOString().slice(0, 10) : null,
          leaveReason: m.leaveReason,
        }));
    });
  }

  async update(access: Access, membershipId: string, dto: UpdateMemberDto) {
    return this.db.run(access, async (tx) => {
      const target = await tx.membership.findUnique({
        where: { id: membershipId },
        include: { role: true, units: { include: { branch: { select: { businessId: true } } } } },
      });
      if (!target) throw new NotFoundException('Kişi bulunamadı.');
      if (target.id === access.membershipId && !access.isOwner) {
        throw new ForbiddenException('Kendi rolünüzü veya şubenizi değiştiremezsiniz.');
      }
      if (target.role.isOwner && !access.isOwner) {
        throw new ForbiddenException('Hesap sahibini yalnızca hesap sahibi değiştirebilir.');
      }
      if (!this.unitsCovered(access, 'MEMBER_MANAGE', this.toResolved(target.units))) {
        throw new ForbiddenException('Bu kişiyi yönetme yetkiniz yok.');
      }

      if (dto.roleId && dto.roleId !== target.roleId) {
        const role = await tx.role.findUnique({ where: { id: dto.roleId }, include: { permissions: true } });
        if (!role) throw new BadRequestException('Rol bulunamadı.');
        if (role.isOwner && !access.isOwner) {
          throw new ForbiddenException('Hesap Sahibi rolünü yalnızca hesap sahibi verebilir.');
        }
        if (!access.canGrant(role.permissions)) {
          throw new ForbiddenException('Kendi yetkinizden geniş bir rol veremezsiniz.');
        }
      }

      let newUnits: ResolvedUnit[] | undefined;
      if (dto.units) {
        newUnits = await this.resolveUnits(tx, dto.units);
        if (!this.unitsCovered(access, 'MEMBER_MANAGE', newUnits)) {
          throw new ForbiddenException('Kişiyi yetkiniz dışındaki bir birime atayamazsınız.');
        }
      }

      const losesOwner =
        target.role.isOwner &&
        ((dto.roleId && dto.roleId !== target.roleId) || dto.status === 'DISABLED');
      if (losesOwner) await this.assertAnotherOwner(tx, target.id);

      // Ayrılmış kişi yeniden etkinleştirilirse ayrılış bilgileri de kalkar
      // (39. aşama): "ayrıldı" yalnızca pasif üyelikte durabilir.
      const rehired = dto.status === 'ACTIVE' && !!target.leftOn;
      await tx.membership.update({
        where: { id: target.id },
        data: {
          roleId: dto.roleId,
          status: dto.status,
          ...(rehired ? { leftOn: null, leaveReason: null, leaveNote: null, departedAt: null, departedById: null } : {}),
        },
      });
      if (newUnits) {
        await tx.membershipUnit.deleteMany({ where: { membershipId: target.id } });
        if (newUnits.length) {
          await tx.membershipUnit.createMany({
            data: newUnits.map((u) => ({ accountId: access.accountId, membershipId: target.id, businessId: u.businessId, branchId: u.branchId })),
          });
        }
      }
      const after = await tx.membership.findUnique({
        where: { id: target.id },
        include: { role: { select: { id: true, name: true } }, units: { select: { businessId: true, branchId: true } }, user: { select: { email: true } } },
      });
      await audit(tx, access, {
        action: 'member.updated',
        entityType: 'Membership',
        entityId: target.id,
        meta: {
          email: after?.user.email,
          ...(dto.roleId && dto.roleId !== target.roleId ? { roleFrom: target.role.name, roleTo: after?.role.name } : {}),
          ...(dto.status && dto.status !== target.status ? { statusFrom: target.status, statusTo: dto.status } : {}),
          ...(newUnits ? { unitsChanged: true } : {}),
          ...(rehired ? { rehired: true } : {}),
        },
      });
      if (!after) return after;
      const { user: _user, ...rest } = after;
      return rest;
    });
  }

  async remove(access: Access, membershipId: string) {
    const result = await this.removeRow(access, membershipId);
    // Kişinin fotoğrafı ve belge dosyaları da silinir (satırları üyelikle birlikte gitti).
    await this.personnelFiles.removeMember(access.accountId, membershipId);
    return result;
  }

  private async removeRow(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const target = await tx.membership.findUnique({
        where: { id: membershipId },
        include: { role: true, units: { include: { branch: { select: { businessId: true } } } } },
      });
      if (!target) throw new NotFoundException('Kişi bulunamadı.');
      if (target.role.isOwner) {
        if (!access.isOwner) throw new ForbiddenException('Hesap sahibini yalnızca hesap sahibi çıkarabilir.');
        await this.assertAnotherOwner(tx, target.id);
      } else if (!this.unitsCovered(access, 'MEMBER_MANAGE', this.toResolved(target.units))) {
        throw new ForbiddenException('Bu kişiyi yönetme yetkiniz yok.');
      }
      const person = await tx.user.findUnique({ where: { id: target.userId }, select: { email: true } });
      await tx.membership.delete({ where: { id: target.id } });
      await audit(tx, access, {
        action: 'member.removed',
        entityType: 'Membership',
        entityId: target.id,
        meta: { email: person?.email, role: target.role.name },
      });
      return { deleted: true };
    });
  }

  private async assertAnotherOwner(tx: Tx, exceptMembershipId: string) {
    const others = await tx.membership.count({
      where: { id: { not: exceptMembershipId }, status: 'ACTIVE', role: { isOwner: true } },
    });
    if (others === 0) throw new ConflictException('Hesapta en az bir hesap sahibi kalmalı.');
  }

  async invite(access: Access, dto: CreateInvitationDto) {
    return this.db.run(access, async (tx) => {
      const role = await tx.role.findUnique({ where: { id: dto.roleId }, include: { permissions: true } });
      if (!role) throw new BadRequestException('Rol bulunamadı.');
      if (role.isOwner) throw new ForbiddenException('Hesap Sahibi rolüyle davet gönderilemez.');
      if (!access.canGrant(role.permissions)) {
        throw new ForbiddenException('Kendi yetkinizden geniş bir rolle davet gönderemezsiniz.');
      }
      if (dto.onboardingStaffOnly) await checkOnboardingInvitation(tx, access, dto, role);
      const units = await this.resolveUnits(tx, dto.units);
      if (!this.unitsCovered(access, 'MEMBER_MANAGE', units)) {
        throw new ForbiddenException('Yetkiniz dışındaki bir birime davet gönderemezsiniz.');
      }
      await lockInvitee(tx, access.accountId, dto.email);
      // Üyelik sonra okunur: davet tam bu arada kabul edilirse kişi üye olarak görülür.
      const pending = await hasPendingInvitation(tx, access.accountId, dto.email);
      const existingMember = await tx.membership.findFirst({ where: { user: { email: dto.email } } });
      if (existingMember) throw new ConflictException('Bu kişi zaten hesapta.');
      if (pending) throw invitationPending();

      // D1b: davette satış ekranı PIN'i (yalnız özeti saklanır).
      let posPinHash: string | null = null;
      if (dto.posPin) {
        const problem = pinProblem(dto.posPin);
        if (problem) throw new BadRequestException({ statusCode: 400, code: 'POS_PIN_WEAK', message: problem });
        if (!role.permissions.some((p) => p.permission === 'POS_SELL')) throw new BadRequestException('Bu rolde satış ekranı yetkisi yok; PIN yalnız "Satış ekranında satış yap" izni olan rolle verilir.');
        if (!this.unitsCovered(access, 'POS_MANAGE', units)) throw new ForbiddenException('Bu birimlerde satış ekranı PIN\'i belirleme yetkiniz yok.');
        posPinHash = await hashPassword(dto.posPin);
      }
      const { secret, secretHash } = newInvitationSecret();
      const inv = await tx.invitation.create({
        data: {
          accountId: access.accountId,
          email: dto.email,
          roleId: role.id,
          units: units.map((u) => (u.branchId ? { branchId: u.branchId } : { businessId: u.businessId })),
          secretHash,
          invitedById: access.userId,
          expiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000),
          posPinHash,
        },
      });
      await audit(tx, access, {
        action: 'invitation.created',
        entityType: 'Invitation',
        entityId: inv.id,
        meta: { email: inv.email, role: role.name, ...(posPinHash ? { posPin: true } : {}) },
      });
      // Jeton yalnızca burada bir kez döner: davet eden bağlantıyı kendisi de paylaşabilir.
      const token = buildInvitationToken(access.accountId, inv.id, secret);
      const [account, inviter] = await Promise.all([
        tx.account.findUnique({ where: { id: access.accountId }, select: { name: true } }),
        access.userId ? tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } }) : null,
      ]);
      const mail = invitationMail({
        accountName: account?.name ?? '',
        inviterName: inviter?.fullName ?? null,
        roleName: role.name,
        link: `${appUrl()}/davet#${token}`,
        expiresAt: inv.expiresAt,
      }, await accountLanguage(tx, access.accountId));
      // E-posta yalnızca davet kaydedildikten sonra gider; hata daveti bozmaz.
      onCommit(() =>
        this.mail.send({ to: inv.email, ...mail }).catch((e) => this.logger.error(`Davet e-postası gönderilemedi: ${String(e)}`)),
      );
      return {
        id: inv.id,
        email: inv.email,
        expiresAt: inv.expiresAt,
        token,
        /** Gerçek bir e-posta servisiyle gönderildi mi (değilse bağlantı elle paylaşılmalı). */
        emailed: sendsRealMail(this.mail),
      };
    });
  }

  /** Bekleyen davetler; birim kapsamlı yönetici yalnız yönetebildiği birimlerin davetini görür. */
  listInvitations(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.invitation.findMany({
        where: { acceptedAt: null, revokedAt: null },
        select: { id: true, email: true, roleId: true, units: true, expiresAt: true, createdAt: true, posPinHash: true, sendCount: true, lastSentAt: true, firstOpenedAt: true, lastOpenedAt: true, openCount: true },
        orderBy: { createdAt: 'desc' },
      });
      const wide = access.scopeOf('MEMBER_MANAGE') === 'ACCOUNT';
      const businessOf = wide ? null : new Map((await tx.branch.findMany({ select: { id: true, businessId: true } })).map((b) => [b.id, b.businessId]));
      const visible = businessOf
        ? rows.filter((r) => this.unitsCovered(access, 'MEMBER_MANAGE', (r.units as UnitDto[]).map((u) => ({
            businessId: u.businessId ?? null,
            branchId: u.branchId ?? null,
            branchBusinessId: u.branchId ? businessOf.get(u.branchId) : undefined,
          }))))
        : rows;
      const now = Date.now();
      return visible.map(({ posPinHash, lastSentAt, ...r }) => ({
        ...r,
        hasPosPin: !!posPinHash,
        lastSentAt: lastSentAt ?? r.createdAt,
        expired: r.expiresAt.getTime() <= now,
      }));
    });
  }

  /**
   * Daveti yeniden gönderir (bekleyen ya da süresi dolmuş): yeni gizli değer
   * üretilir, eski bağlantı geçersiz olur, süre bugünden itibaren yeniden
   * başlar ve e-posta tekrar gider. Gönderim sayısı ve zamanı tutulur;
   * kısa aralıkla ya da sınırsız gönderim engellenir.
   */
  async resendInvitation(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const target = await tx.invitation.findUnique({ where: { id }, select: { email: true } });
      if (target) await lockInvitee(tx, access.accountId, target.email);
      const inv = await tx.invitation.findUnique({ where: { id }, include: { role: { select: { name: true } } } });
      if (!inv || inv.acceptedAt || inv.revokedAt) throw new NotFoundException('Davet bulunamadı.');
      const units = await this.resolveUnits(tx, inv.units as UnitDto[]);
      if (!this.unitsCovered(access, 'MEMBER_MANAGE', units)) {
        throw new ForbiddenException('Bu daveti yeniden gönderme yetkiniz yok.');
      }
      const existingMember = await tx.membership.findFirst({ where: { user: { email: inv.email } } });
      if (existingMember) throw new ConflictException('Bu kişi zaten hesapta.');
      const last = (inv.lastSentAt ?? inv.createdAt).getTime();
      if (now.getTime() - last < INVITATION_RESEND_GAP_MS) {
        throw new ConflictException({ statusCode: 409, code: 'INVITATION_RESEND_TOO_SOON', message: 'Davet az önce gönderildi. Birkaç dakika sonra tekrar deneyin.' });
      }
      if (inv.sendCount >= INVITATION_MAX_SENDS) {
        throw new ConflictException({ statusCode: 409, code: 'INVITATION_RESEND_LIMIT', message: tmsg('Bu davet {sayi} kez gönderildi. Daveti iptal edip yenisini oluşturun.', { sayi: INVITATION_MAX_SENDS }) });
      }
      const wasExpired = inv.expiresAt.getTime() <= now.getTime();
      // Süresi dolmuş davet yeniden canlanırken o arada açılmış davetin yanına ikincisi eklenmesin.
      if (wasExpired && (await hasPendingInvitation(tx, access.accountId, inv.email, now))) throw invitationPending();
      const { secret, secretHash } = newInvitationSecret();
      const updated = await tx.invitation.update({
        where: { id },
        data: {
          secretHash,
          expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000),
          sendCount: { increment: 1 },
          lastSentAt: now,
        },
      });
      await audit(tx, access, {
        action: 'invitation.resent',
        entityType: 'Invitation',
        entityId: id,
        meta: { email: inv.email, sendCount: updated.sendCount, wasExpired },
      });
      const token = buildInvitationToken(access.accountId, inv.id, secret);
      const [account, inviter] = await Promise.all([
        tx.account.findUnique({ where: { id: access.accountId }, select: { name: true } }),
        access.userId ? tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } }) : null,
      ]);
      const mail = invitationMail({
        accountName: account?.name ?? '',
        inviterName: inviter?.fullName ?? null,
        roleName: inv.role.name,
        link: `${appUrl()}/davet#${token}`,
        expiresAt: updated.expiresAt,
      }, await accountLanguage(tx, access.accountId));
      onCommit(() =>
        this.mail.send({ to: inv.email, ...mail }).catch((e) => this.logger.error(`Davet e-postası yeniden gönderilemedi: ${String(e)}`)),
      );
      return {
        id: inv.id,
        email: inv.email,
        expiresAt: updated.expiresAt,
        token,
        sendCount: updated.sendCount,
        lastSentAt: now,
        wasExpired,
        emailed: sendsRealMail(this.mail),
      };
    });
  }

  async revokeInvitation(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const inv = await tx.invitation.findUnique({ where: { id } });
      if (!inv || inv.acceptedAt || inv.revokedAt) throw new NotFoundException('Davet bulunamadı.');
      const units = await this.resolveUnits(tx, inv.units as UnitDto[]);
      if (!this.unitsCovered(access, 'MEMBER_MANAGE', units)) {
        throw new ForbiddenException('Bu daveti iptal etme yetkiniz yok.');
      }
      await tx.invitation.update({ where: { id }, data: { revokedAt: new Date(), posPinHash: null } });
      await audit(tx, access, { action: 'invitation.revoked', entityType: 'Invitation', entityId: id, meta: { email: inv.email } });
      return { revoked: true };
    });
  }
}
