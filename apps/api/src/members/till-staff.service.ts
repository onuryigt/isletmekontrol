/**
 * E-postasız kasa personeli: ad, rol, şube ve PIN ile eklenir, kaydedildiği
 * anda kasada satış yapabilir. Kişinin e-postası ve parolası yoktur; panele
 * giremez. Düzenleme ve silme `members.service`, PIN `pos/staff.service`dedir.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { roleDescription } from '../access/role-text';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import type { Lang } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { assertHireDay, todayDay } from '../personnel/person';
import { dayDate } from '../personnel/validators';
import { choosePin, lockAccountPins } from '../pos/pin-assign';
import { runPinTx } from '../pos/pin-queue';
import { addCourier } from '../pos/delivery/settings';
import { actorName } from '../stock/stock-common';
import { CreateTillStaffDto } from './dto';
import { MEMBER_ROW_INCLUDE, memberRow } from './member-row';
import { activeTillStaff, assertTillBranches, assertTillRole, assertTillRoom, canAddTillStaff, hasMemberTrace, tillBranchInvalid, TILL_STAFF_LIMIT, tillRoleCheck } from './till-rules';

const idUsed = () =>
  new ConflictException({ statusCode: 409, code: 'TILL_STAFF_ID_USED', message: 'Bu kayıt daha önce başka bilgilerle gönderilmiş. Formu yeniden açın.' });

/** Dış kod bu arada başka bir kişiye yazılmış. */
export const externalCodeUsed = () =>
  new ConflictException({ statusCode: 409, code: 'EXTERNAL_ID_CONFLICT', message: 'Bu kod ya da bu kişi daha önce başka bir kayıtla eşleştirilmiş.' });

/** Uç POS_MANAGE ister (modül kapalıysa MODULE_DISABLED döner); kişi yönetme yetkisi burada aranır. */
function assertMemberManage(access: Access) {
  if (!access.has('MEMBER_MANAGE')) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
}

@Injectable()
export class TillStaffService {
  constructor(private readonly db: PrismaService) {}

  /** Ekleme formu: verilebilen ve verilemeyen roller, eklenebilecek şubeler. */
  async options(access: Access) {
    assertMemberManage(access);
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const [roles, branches] = await Promise.all([
        tx.role.findMany({ where: { isOwner: false }, include: { permissions: true }, orderBy: { createdAt: 'asc' } }),
        tx.branch.findMany({
          where: { archivedAt: null },
          select: { id: true, name: true, businessId: true, business: { select: { name: true } } },
          orderBy: { createdAt: 'asc' },
        }),
      ]);
      const mine = branches.filter((b) => canAddTillStaff(access, b));
      const counts = await activeTillStaff(tx, mine.map((b) => b.id));
      return {
        /** Ekleme isteğinin kabul ettiği yeni alanlar; yoksa sunucu eskidir, göndermeyin. */
        accepts: ['phone', 'courier'],
        roles: roles.map((r) => ({ id: r.id, name: r.name, description: roleDescription(r, lang), ...tillRoleCheck(access, r, lang) })),
        branches: mine.map((b) => ({
          id: b.id,
          name: b.name,
          businessId: b.businessId,
          businessName: b.business.name,
          activeTillStaff: counts.get(b.id)!,
          limit: TILL_STAFF_LIMIT,
        })),
      };
    });
  }

  /**
   * Kişiyi, birimlerini ve PIN'ini tek işlemde yazar. `dto.id` üyeliğin
   * kimliği olur: yanıtı kaybolan istek aynı kimlikle yeniden gönderilince
   * ikinci kişi açılmaz. `outside`: kişiyi dış program yazıyor; kodu aynı
   * işlemde kaydedilir ve PIN üretilmez, PIN'i panelden yönetici verir.
   */
  async create(access: Access, dto: CreateTillStaffDto, outside?: { code: string }) {
    assertMemberManage(access);
    if (dto.hiredOn) assertHireDay(dto.hiredOn, todayDay());
    const lang = await requestLanguage();
    const r = await runPinTx(this.db, access, (tx) => this.createIn(tx, access, dto, lang, outside)).catch((e: unknown) => {
      // Kimlik başka bir hesabın üyeliğinde: satır bize görünmez, yalnız tekil anahtar söyler.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && e.meta?.modelName === 'Membership') throw idUsed();
      throw e;
    });
    // Kullanılan PIN'in denetim kaydı kalsın diye hata işlem bittikten sonra atılır.
    if (r instanceof Error) throw r;
    return r;
  }

  private async createIn(tx: Tx, access: Access, dto: CreateTillStaffDto, lang: Lang, outside?: { code: string }) {
    const { accountId } = access;
    const branches = await tx.branch.findMany({ where: { id: { in: dto.branchIds }, archivedAt: null }, select: { id: true, businessId: true } });
    if (branches.length !== dto.branchIds.length) {
      throw tillBranchInvalid();
    }
    assertTillBranches(access, branches);

    // Aynı kimliğin paralel istekleri ve şube sınırı bu kilitle sıraya girer.
    await lockAccountPins(tx, accountId);
    if (outside && (await tx.memberExternalCode.count({ where: { accountId, code: outside.code } }))) throw externalCodeUsed();
    const existing = await tx.membership.findUnique({ where: { id: dto.id }, include: MEMBER_ROW_INCLUDE });
    if (existing) {
      const units = existing.units.map((u) => u.branchId);
      const same =
        existing.user.tillAccountId === accountId &&
        existing.user.fullName === dto.fullName &&
        existing.roleId === dto.roleId &&
        units.length === dto.branchIds.length &&
        dto.branchIds.every((id) => units.includes(id));
      if (!same) throw idUsed();
      return { member: memberRow(access, existing), pin: null, replayed: true };
    }
    // Silinen kişinin kimliği yeniden kullanılırsa eski kayıtları yeni kişinin görünürdü.
    if (await hasMemberTrace(tx, dto.id)) throw idUsed();

    const role = await tx.role.findUnique({ where: { id: dto.roleId }, include: { permissions: true } });
    if (!role) throw new BadRequestException('Rol bulunamadı.');
    assertTillRole(access, role, lang);
    await assertTillRoom(tx, dto.branchIds);

    // PIN kişi yazılmadan seçilir: hata dönerse işlem yalnız denemenin kaydıyla biter.
    const chosen = outside ? null : await choosePin(tx, { accountId, membershipId: dto.id, branches, pin: dto.pin ?? undefined, actorUserId: access.userId });
    if (chosen instanceof Error) return chosen;

    const user = await tx.user.create({ data: { fullName: dto.fullName, email: null, passwordHash: '!', tillAccountId: accountId } });
    await tx.membership.create({
      data: {
        id: dto.id,
        accountId,
        userId: user.id,
        roleId: role.id,
        shiftEnabled: dto.shiftEnabled ?? true,
        hiredOn: dto.hiredOn ? dayDate(dto.hiredOn) : null,
      },
    });
    await tx.membershipUnit.createMany({ data: dto.branchIds.map((branchId) => ({ accountId, membershipId: dto.id, branchId })) });
    if (outside) await tx.memberExternalCode.create({ data: { accountId, membershipId: dto.id, code: outside.code } });
    if (chosen) {
      await tx.posStaffPin.create({
        data: { accountId, membershipId: dto.id, pinHash: chosen.pinHash, pinLength: chosen.pin.length, setByName: await actorName(tx, access), temporary: true },
      });
    }
    if (dto.phone) await tx.memberProfile.create({ data: { accountId, membershipId: dto.id, mobilePhone: dto.phone, updatedById: access.userId } });
    if (dto.courier) for (const branchId of [...dto.branchIds].sort()) await addCourier(tx, access, branchId, dto.id);
    const generated = !!chosen && dto.pin == null;
    await audit(tx, access, {
      action: 'member.till_created',
      entityType: 'Membership',
      entityId: dto.id,
      meta: { role: role.name, branchIds: dto.branchIds, pinGenerated: generated, ...(dto.phone ? { hasPhone: true } : {}), ...(dto.courier ? { courier: true } : {}), ...(outside ? { externalId: outside.code } : {}) },
    });
    const member = await tx.membership.findUniqueOrThrow({ where: { id: dto.id }, include: MEMBER_ROW_INCLUDE });
    return { member: memberRow(access, member), pin: generated ? chosen.pin : null, replayed: false };
  }
}
