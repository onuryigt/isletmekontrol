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
import { coversAllUnits, seesMember } from '../access/member-visibility';
import { assertMayChange } from '../access/person-rights';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { lockRow } from '../db/row-lock';
import { MAIL_SENDER, MailSender, sendsRealMail } from '../mail/mail';
import { invitationMail } from '../mail/templates';
import { settleCourierShifts, lockCourierShifts } from '../pos/delivery/courier-guard';
import { PosEventsService } from '../pos/events.service';
import { beginMemberChange, finishMemberChange } from '../pos/member-change';
import { choosePin, endTillSessions, lockAccountPins, removeGivenPin, removeStaffPin, sellBranches } from '../pos/pin-assign';
import { runPinTx } from '../pos/pin-queue';
import { assertApproverPinKept } from '../pos/refund-rule';
import { coversWhole } from '../personnel/person';
import { PersonnelFileStorage } from '../personnel/personnel-file-storage';
import { CreateInvitationDto, UnitDto, UpdateMemberDto } from './dto';
import { buildInvitationToken, newInvitationSecret } from './invitation-token';
import { tmsg } from '../i18n/msg';
import { accountLanguage, requestLanguage } from '../i18n/language';
import { customerUrl } from '../platform/portal';
import { checkOnboardingInvitation, hasPendingInvitation, invitationPending, lockInvitee } from './onboarding-invitation';
import { loginTypeOf } from './login-type';
import { managedRegions } from '../network/region-access';
import { MEMBER_ROW_INCLUDE, memberRow, unitViews } from './member-row';
import { assertMemberVersion, memberVersion } from './member-version';
import { revokePhoneLinks } from './revoke-phone-links';
import { assertTillBranches, assertTillRole, assertTillRoom, canRemoveTillStaff, tillBranchInvalid, tillHistory, TILL_MAX_BRANCHES } from './till-rules';

export const INVITATION_TTL_DAYS = 7;
/** Aynı davet en sık bu aralıkla yeniden gönderilir (alıcıyı e-postaya boğmamak için). */
export const INVITATION_RESEND_GAP_MS = 5 * 60_000;
/** Bir davet en çok bu kadar kez gönderilir (ilk gönderim dahil). */
export const INVITATION_MAX_SENDS = 10;

interface ResolvedUnit {
  businessId: string | null;
  branchId: string | null;
  branchBusinessId?: string;
  branchArchivedAt?: Date | null;
}

const unitKeys = (units: { businessId?: string | null; branchId?: string | null }[]) =>
  [...new Set(units.map((u) => `${u.businessId ?? ''}/${u.branchId ?? ''}`.toLowerCase()))].sort().join();
const uniqueBranches = (units: UnitDto[]) => [...new Map(units.map((u) => [u.branchId!.toLowerCase(), u])).values()];

@Injectable()
export class MembersService {
  private readonly logger = new Logger('Members');

  constructor(
    private readonly db: PrismaService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    private readonly personnelFiles: PersonnelFileStorage,
    private readonly events: PosEventsService,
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
    return coversAllUnits(access, permission, units);
  }

  private toResolved(units: { businessId: string | null; branchId: string | null; branch: { businessId: string; archivedAt?: Date | null } | null }[]) {
    return units.map((u) => ({
      businessId: u.businessId,
      branchId: u.branchId,
      branchBusinessId: u.branch?.businessId,
      branchArchivedAt: u.branch?.archivedAt,
    }));
  }

  async list(access: Access) {
    return this.db.run(access, async (tx) => {
      const members = await tx.membership.findMany({
        include: MEMBER_ROW_INCLUDE,
        orderBy: { createdAt: 'asc' },
      });
      const seen = members.filter((m) => seesMember(access, m));
      const regions = await managedRegions(tx, seen.map((m) => m.id));
      // Yönettiği bölge yoksa alan hiç yazılmaz: satır, kişi ekleme yanıtıyla aynı kalır.
      return seen.map((m) => ({ ...memberRow(access, m), ...(regions.get(m.id)?.length ? { regions: regions.get(m.id) } : {}) }));
    });
  }

  /** Kişi işlem açılmadan önce de ayrılmış mıydı? */
  private async departed(access: Access, membershipId: string) {
    const m = await this.db.run(access, (tx) => tx.membership.findUnique({ where: { id: membershipId }, select: { leftOn: true } }));
    return !!m?.leftOn;
  }

  /** İşlem kaydı için birimlerin adları (şube yoksa bütün işletme). */
  private async unitNames(tx: Tx, units: { businessId: string | null; branchId: string | null }[]) {
    const [branches, businesses] = await Promise.all([
      tx.branch.findMany({ where: { id: { in: units.flatMap((u) => (u.branchId ? [u.branchId] : [])) } }, select: { name: true } }),
      tx.business.findMany({ where: { id: { in: units.flatMap((u) => (!u.branchId && u.businessId ? [u.businessId] : [])) } }, select: { name: true } }),
    ]);
    return [...businesses, ...branches].map((x) => x.name).sort((a, b) => a.localeCompare(b, 'tr'));
  }

  async update(access: Access, membershipId: string, dto: UpdateMemberDto) {
    const seenDeparted = dto.status === 'ACTIVE' && (await this.departed(access, membershipId));
    const lang = await requestLanguage();
    return runPinTx(this.db, access, async (tx) => {
      // Kilit sırası her yerde aynı: hesabın PIN kilidi, şubelerin paket kilidi, sonra üyelik satırı. Kişi kilitlerden sonra okunur.
      const change = await beginMemberChange(tx, access.accountId, { ids: [membershipId] });
      await lockRow(tx, 'memberships', membershipId);
      const target = await tx.membership.findUnique({
        where: { id: membershipId },
        include: { role: true, user: { select: { fullName: true, tillAccountId: true } }, units: { include: { branch: { select: { businessId: true, archivedAt: true } } } } },
      });
      if (!target) throw new NotFoundException({ statusCode: 404, code: 'MEMBER_NOT_FOUND', message: 'Kişi bulunamadı.' });
      if (target.id === access.membershipId && !access.isOwner) {
        throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_SELF', message: 'Kendi rolünüzü veya şubenizi değiştiremezsiniz.' });
      }
      if (target.role.isOwner && !access.isOwner) {
        throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_OWNER', message: 'Hesap sahibini yalnızca hesap sahibi değiştirebilir.' });
      }
      const renamed = dto.fullName != null && dto.fullName !== target.user.fullName;
      const roleChanges = !!dto.roleId && dto.roleId !== target.roleId;
      const unitsChange = !!dto.units && unitKeys(dto.units) !== unitKeys(target.units);
      const statusChanges = !!dto.status && dto.status !== target.status;
      const disables = statusChanges && dto.status === 'DISABLED';
      // Yalnız pasife almada işten çıkıştaki kural da yeter: kapatılmış şubeye bakılmaz.
      const covered =
        this.unitsCovered(access, 'MEMBER_MANAGE', this.toResolved(target.units)) ||
        (disables && !roleChanges && !unitsChange && !renamed && coversWhole(access, 'MEMBER_MANAGE', target));
      if (!covered) throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_NOT_COVERED', message: 'Bu kişiyi yönetme yetkiniz yok.' });
      await assertMayChange(tx, access, target.id, ...(roleChanges || unitsChange ? (['RIGHTS'] as const) : []), ...(statusChanges ? (['EMPLOYMENT'] as const) : []));

      assertMemberVersion(dto.expectedVersion, target);

      // Ayrılışı bu sırada kaydedilen kişi, ayrılıştan habersiz gönderilen istekle geri alınmaz.
      if (dto.status === 'ACTIVE' && target.leftOn && !seenDeparted) {
        throw new ConflictException({ statusCode: 409, code: 'MEMBER_CHANGED', message: 'Kişinin işten ayrılışı az önce kaydedildi. Sayfayı yenileyip yeniden deneyin.' });
      }
      // Sürüm göndermeyen ekran kişiyi hâlâ çalışıyor sanıyor olabilir: ayrılış sessizce silinmez.
      if (dto.status === 'ACTIVE' && target.leftOn && dto.expectedVersion == null) {
        throw new ConflictException({ statusCode: 409, code: 'MEMBER_DEPARTED', message: 'Bu kişinin işten ayrılışı kayıtlı. Yeniden çalışacaksa kişi kartından yeniden işe alın.' });
      }

      const till = loginTypeOf(target.user) === 'TILL';
      if (dto.fullName != null && !till) {
        throw new BadRequestException({ statusCode: 400, code: 'MEMBER_NAME_LOCKED', message: 'Panel üyesi adını kendi hesabından değiştirir.' });
      }
      if (till && dto.units) this.assertTillUnits(dto.units);
      // İş kalan vardiya, ayrılıştaki gibi, kişi pasife alınmadan önce kapatılır.
      if (disables) await settleCourierShifts(tx, access, change.shifts);

      if (roleChanges) {
        const role = await tx.role.findUnique({ where: { id: dto.roleId }, include: { permissions: true } });
        if (!role) throw new BadRequestException({ statusCode: 400, code: 'ROLE_NOT_FOUND', message: 'Rol bulunamadı.' });
        if (role.isOwner && !access.isOwner) {
          throw new ForbiddenException({ statusCode: 403, code: 'ROLE_OWNER_ONLY', message: 'Hesap Sahibi rolünü yalnızca hesap sahibi verebilir.' });
        }
        if (!access.canGrant(role.permissions)) {
          throw new ForbiddenException({ statusCode: 403, code: 'ROLE_ABOVE_YOUR_RIGHTS', message: 'Kendi yetkinizden geniş bir rol veremezsiniz.' });
        }
        if (till) assertTillRole(access, role, lang);
      }

      let newUnits: ResolvedUnit[] | undefined;
      if (dto.units && unitsChange) {
        newUnits = await this.resolveUnits(tx, till ? uniqueBranches(dto.units) : dto.units);
        if (!this.unitsCovered(access, 'MEMBER_MANAGE', newUnits)) {
          throw new ForbiddenException('Kişiyi yetkiniz dışındaki bir birime atayamazsınız.');
        }
      }

      const losesOwner = target.role.isOwner && (roleChanges || dto.status === 'DISABLED');
      if (losesOwner) await this.assertAnotherOwner(tx, target.id);
      if (till) await this.checkTillPlace(tx, access, target.id, { status: target.status, units: this.toResolved(target.units) }, dto.status ?? target.status, newUnits);

      // Ayrılmış kişi yeniden etkinleştirilirse ayrılış bilgileri de kalkar
      // (39. aşama): "ayrıldı" yalnızca pasif üyelikte durabilir.
      const rehired = dto.status === 'ACTIVE' && !!target.leftOn;
      if (renamed) await tx.user.update({ where: { id: target.userId }, data: { fullName: dto.fullName! } });
      await tx.membership.update({
        where: { id: target.id },
        data: {
          roleId: dto.roleId,
          status: dto.status,
          ...(rehired ? { leftOn: null, leaveReason: null, leaveNote: null, departedAt: null, departedById: null } : {}),
        },
      });
      // Pasif kişi kasadan düşer, PIN'i durur (pasiflik geçicidir). Yeniden işe alınana yeni PIN verilir.
      if (rehired) await removeStaffPin(tx, access.accountId, target.id);
      else if (dto.status === 'DISABLED') await endTillSessions(tx, target.id);
      if (disables) await revokePhoneLinks(tx, target.id);
      if (newUnits) {
        await tx.membershipUnit.deleteMany({ where: { membershipId: target.id } });
        if (newUnits.length) {
          await tx.membershipUnit.createMany({
            data: newUnits.map((u) => ({ accountId: access.accountId, membershipId: target.id, businessId: u.businessId, branchId: u.branchId })),
          });
        }
      }
      // Kasada yetkisi artan kişi (`pin-authority`), başkasının verdiği PIN'le kalmaz; hesap sahibi olan da.
      const gained = await finishMemberChange(tx, access, { ...change, shifts: disables ? [] : change.shifts }, this.events);
      const after = await tx.membership.findUnique({
        where: { id: target.id },
        include: { role: { select: { id: true, name: true, isOwner: true } }, units: { select: { businessId: true, branchId: true, branch: { select: { businessId: true, archivedAt: true } } } }, user: { select: { email: true, fullName: true, tillAccountId: true } } },
      });
      const pinRemoved = gained > 0 || (!!after?.role.isOwner && !target.role.isOwner && (await removeGivenPin(tx, access.accountId, target.id)));
      await audit(tx, access, {
        action: 'member.updated',
        entityType: 'Membership',
        entityId: target.id,
        meta: {
          email: after?.user.email,
          ...(roleChanges ? { roleFrom: target.role.name, roleTo: after?.role.name } : {}),
          ...(statusChanges ? { statusFrom: target.status, statusTo: dto.status } : {}),
          ...(newUnits ? { unitsChanged: true, ...changed({ units: await this.unitNames(tx, target.units) }, { units: await this.unitNames(tx, newUnits) }) } : {}),
          ...(renamed ? { nameChanged: true } : {}),
          ...(rehired ? { rehired: true } : {}),
          ...(pinRemoved ? { pinRemoved: true } : {}),
        },
      });
      if (!after) return after;
      const { user: _user, role, ...rest } = after;
      return { ...rest, role: { id: role.id, name: role.name }, units: unitViews(access, after), version: memberVersion(after), ...(pinRemoved ? { pinRemoved } : {}) };
    });
  }

  /** Kasa personeli yalnız şubeye bağlanır; işletmenin tamamına ya da hiçbir yere bağlanamaz. */
  private assertTillUnits(units: UnitDto[]) {
    if (!units.length || units.some((u) => !u.branchId || u.businessId)) {
      throw new BadRequestException({ statusCode: 400, code: 'TILL_UNITS_BRANCH_ONLY', message: 'Kasa personeli yalnız şubeye bağlanır.' });
    }
    if (uniqueBranches(units).length > TILL_MAX_BRANCHES) {
      throw new BadRequestException({ statusCode: 400, code: 'TILL_UNITS_BRANCH_ONLY', message: tmsg('Kasa personeli en çok {sinir} şubeye bağlanabilir.', { sinir: TILL_MAX_BRANCHES }) });
    }
  }

  /**
   * Kasa personelini etkinleştirmek ya da şubesini değiştirmek, sonuçtaki ve
   * çıkarıldığı bütün açık şubelerde PIN yönetme yetkisi de ister; yeni girdiği
   * şubede yer olmalı.
   */
  private async checkTillPlace(tx: Tx, access: Access, id: string, before: { status: string; units: ResolvedUnit[] }, status: string, newUnits?: ResolvedUnit[]) {
    const units = newUnits ?? before.units;
    const old = new Set(before.units.map((u) => u.branchId));
    const added = units.filter((u) => !old.has(u.branchId));
    const activated = status === 'ACTIVE' && before.status !== 'ACTIVE';
    const kept = new Set(units.map((u) => u.branchId));
    const removed = before.units.filter((u) => !kept.has(u.branchId));
    if (!activated && !added.length && !removed.length) return;
    assertTillBranches(access, units.map((u) => ({ id: u.branchId!, businessId: u.branchBusinessId! })));
    if (!removed.every((u) => canRemoveTillStaff(access, { id: u.branchId!, businessId: u.branchBusinessId!, archivedAt: u.branchArchivedAt ?? null }))) {
      throw new ForbiddenException({ statusCode: 403, code: 'TILL_BRANCH_FORBIDDEN', message: 'Kişinin çalıştığı şubelerden birinde PIN yönetme yetkiniz yok; kişiyi o şubeden çıkaramazsınız.' });
    }
    if (await tx.branch.count({ where: { id: { in: added.map((u) => u.branchId!) }, archivedAt: { not: null } } })) throw tillBranchInvalid();
    if (status === 'ACTIVE') await assertTillRoom(tx, (activated ? units : added).map((u) => u.branchId!), id);
  }

  async remove(access: Access, membershipId: string) {
    const result = await this.removeRow(access, membershipId);
    // Kişinin fotoğrafı ve belge dosyaları da silinir (satırları üyelikle birlikte gitti).
    await this.personnelFiles.removeMember(access.accountId, membershipId);
    return result;
  }

  private async removeRow(access: Access, membershipId: string) {
    return runPinTx(this.db, access, async (tx) => {
      // Süren giriş, teslimat ve kayıt bitsin; bundan sonra bu kişiye yeni kayıt bağlanamaz.
      await lockAccountPins(tx, access.accountId);
      const shifts = await lockCourierShifts(tx, access.accountId, [membershipId]);
      await tx.$queryRaw`SELECT id FROM memberships WHERE id = ${membershipId}::uuid FOR UPDATE`;
      const target = await tx.membership.findUnique({
        where: { id: membershipId },
        include: { role: true, user: { select: { tillAccountId: true } }, units: { include: { branch: { select: { businessId: true } } } } },
      });
      if (!target) throw new NotFoundException('Kişi bulunamadı.');
      const till = loginTypeOf(target.user) === 'TILL';
      if (target.role.isOwner) {
        if (!access.isOwner) throw new ForbiddenException('Hesap sahibini yalnızca hesap sahibi çıkarabilir.');
        await this.assertAnotherOwner(tx, target.id);
      } else if (!this.unitsCovered(access, 'MEMBER_MANAGE', this.toResolved(target.units))) {
        throw new ForbiddenException('Bu kişiyi yönetme yetkiniz yok.');
      }
      await assertMayChange(tx, access, target.id, 'EMPLOYMENT');
      await settleCourierShifts(tx, access, shifts);
      const person = await tx.user.findUnique({ where: { id: target.userId }, select: { email: true, fullName: true } });
      if (till) {
        const history = await tillHistory(tx, target.id);
        if (history) {
          throw new ConflictException({
            statusCode: 409,
            code: 'TILL_STAFF_HAS_HISTORY',
            message:
              history === 'WORK'
                ? tmsg('Bu kişinin satış, mesai ya da ödeme kaydı var. Silmek yerine işten ayrılışını kaydedin.')
                : tmsg('Bu kişinin izin, ücret, belge ya da görev kaydı var. Silmek yerine işten ayrılışını kaydedin.'),
          });
        }
        await removeStaffPin(tx, access.accountId, target.id);
        // Üyeliğe yabancı anahtarı olmayan satırlar kendiliğinden silinmez.
        await tx.posStaffLogin.deleteMany({ where: { membershipId: target.id } });
        await tx.memberPermissionOverride.deleteMany({ where: { membershipId: target.id } });
      }
      await tx.membership.delete({ where: { id: target.id } });
      if (till) await tx.user.delete({ where: { id: target.userId } });
      await audit(tx, access, {
        action: 'member.removed',
        entityType: 'Membership',
        entityId: target.id,
        // Kasa personelinin kullanıcı satırı da silindi: adı yalnız burada kalır.
        meta: { ...(till ? { name: person?.fullName } : { email: person?.email }), role: target.role.name },
      });
      return { deleted: true };
    });
  }

  private async assertAnotherOwner(tx: Tx, exceptMembershipId: string) {
    const others = await tx.membership.count({
      where: { id: { not: exceptMembershipId }, status: 'ACTIVE', role: { isOwner: true } },
    });
    if (others === 0) throw new ConflictException({ statusCode: 409, code: 'LAST_OWNER', message: 'Hesapta en az bir hesap sahibi kalmalı.' });
  }

  async invite(access: Access, dto: CreateInvitationDto) {
    const work = async (tx: Tx) => {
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
        if (!role.permissions.some((p) => p.permission === 'POS_SELL')) throw new BadRequestException('Bu rolde satış ekranı yetkisi yok; PIN yalnız "Satış ekranında satış yap" izni olan rolle verilir.');
        if (!this.unitsCovered(access, 'POS_MANAGE', units)) throw new ForbiddenException('Bu birimlerde satış ekranı PIN\'i belirleme yetkiniz yok.');
        await lockAccountPins(tx, access.accountId);
        // Davetlinin satış yapabileceği şubeler: rolü ve davetteki birimleriyle.
        const invitee = new Access({
          userId: '',
          accountId: access.accountId,
          membershipId: '',
          roleId: role.id,
          isOwner: false,
          permissions: role.permissions,
          unitBusinessIds: units.filter((u) => u.businessId).map((u) => u.businessId!),
          unitBranches: units.filter((u) => u.branchId).map((u) => ({ branchId: u.branchId!, businessId: u.branchBusinessId! })),
        });
        const branches = await sellBranches(tx, invitee);
        await assertApproverPinKept(tx, access, invitee, branches);
        const chosen = await choosePin(tx, { accountId: access.accountId, branches, pin: dto.posPin, actorUserId: access.userId });
        // Hata işlem bittikten sonra atılır: kullanılan PIN'in denetim kaydı kalır.
        if (chosen instanceof Error) return chosen;
        posPinHash = chosen.pinHash;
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
        link: `${customerUrl()}/davet#${token}`,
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
    };
    const r = await (dto.posPin ? runPinTx(this.db, access, work) : this.db.run(access, work));
    if (r instanceof Error) throw r;
    return r;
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
      const inv = await tx.invitation.findUnique({ where: { id }, include: { role: { include: { permissions: true } } } });
      if (!inv || inv.acceptedAt || inv.revokedAt) throw new NotFoundException('Davet bulunamadı.');
      const units = await this.resolveUnits(tx, inv.units as UnitDto[]);
      if (!this.unitsCovered(access, 'MEMBER_MANAGE', units)) {
        throw new ForbiddenException('Bu daveti yeniden gönderme yetkiniz yok.');
      }
      // Yanıttaki bağlantıyla davet kabul edilebilir: rolü veremeyen kişi bağlantısını da alamaz.
      if (!access.canGrant(inv.role.permissions)) {
        throw new ForbiddenException('Kendi yetkinizden geniş bir rolle davet gönderemezsiniz.');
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
        link: `${customerUrl()}/davet#${token}`,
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
