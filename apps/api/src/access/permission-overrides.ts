/**
 * Kişiye özel izin istisnaları (54. aşama, P12).
 *
 * Bir kişiye rolünden bağımsız bir izin verilir (GRANT, kapsamıyla) ya da
 * rolündeki bir izin geri alınır (REVOKE). İsteğe bağlı bitiş tarihi
 * vardır; süresi dolan istisna kendiliğinden etkisizdir.
 *
 * Kurallar:
 *  - Yetki: ROLE_MANAGE ve kişiyi kapsayan MEMBER_MANAGE.
 *  - Kişi kendisine istisna tanımlayamaz (hesap sahibi hariç); hesap
 *    sahibine istisna tanımlanmaz (zaten bütün izinleri vardır).
 *  - Yalnız "kendisi" kapsamında olan izinler (ör. kendi giriş-çıkışı)
 *    istisnaya konu olmaz: verilmez, alınmaz.
 *  - Kendinde olmayan izni ya da kendininkinden geniş kapsamı veremez;
 *    kendinde olmayan izni geri de alamaz (yetki yükseltme koruması).
 *  - Yetkisi kendininkinden geniş kişinin istisnasını değiştiremez (`person-rights`).
 *  - Onay ya da kasa yönetimi yetkisi, onaycıyken iade ya da ödeme silme
 *    izni kazanan kişinin (`pos/pin-authority`), kendisinin seçmediği
 *    PIN'i kaldırılır; satış yetkisini yitirenin kurye vardiyası önce kapatılır.
 *  - Hassas izin (özlük, ücret, finans onayı) verilirken açık onay ister.
 *  - Kasa personeline yalnız kasada kullanılan izinler, en çok şube kapsamında verilir.
 *  - Modül kapalıysa o modülün izni istisnayla da açılmaz.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PermissionScope } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import type { Lang } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { PosEventsService } from '../pos/events.service';
import { beginMemberChange, finishMemberChange } from '../pos/member-change';
import { runPinTx } from '../pos/pin-queue';
import { Access } from './access';
import { getPermission, PERMISSIONS, SCOPE_RANK } from './permissions';
import { assertMayChange } from './person-rights';
import { permissionText } from './role-text';
import { applyTillCeiling, tillAllows } from './till-permissions';
import { loginTypeOf } from '../members/login-type';
import { tmsg } from '../i18n/msg';

/** Verilirken açık onay isteyen izinler. */
export const SENSITIVE_PERMISSIONS = ['PERSONNEL_SENSITIVE', 'PAYROLL_VIEW', 'PAYROLL_MANAGE', 'FINANCE_APPROVE'];

export class SetOverrideDto {
  @IsIn(['GRANT', 'REVOKE']) effect: 'GRANT' | 'REVOKE';
  @ValidateIf((o) => o.effect === 'GRANT') @IsIn(['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN']) scope?: PermissionScope;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() expiresAt?: string | null;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(300)
  note?: string | null;
  /** Hassas izin verilirken true olmalı. */
  @IsOptional() @IsBoolean() confirmSensitive?: boolean;
}

/** İstisnaya konu olabilen izin mi: yalnız "kendisi" kapsamındakiler olamaz. */
export function overridable(permission: string): boolean {
  const def = getPermission(permission);
  return !!def && def.scopes.some((s) => s !== 'OWN');
}

@Injectable()
export class PermissionOverridesService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  private async target(tx: Tx, access: Access, membershipId: string, write: boolean) {
    const m = await tx.membership.findUnique({
      where: { id: membershipId },
      include: {
        role: { include: { permissions: true } },
        user: { select: { fullName: true, tillAccountId: true } },
        units: { include: { branch: { select: { businessId: true } } } },
      },
    });
    if (!m) throw new NotFoundException('Kişi bulunamadı.');
    const units = m.units.map((u) => ({ businessId: u.businessId, branchId: u.branchId, branchBusinessId: u.branch?.businessId }));
    const permission = write ? 'MEMBER_MANAGE' : 'MEMBER_VIEW';
    const covered = access.isOwner || (units.length > 0 && units.every((u) => access.coversUnit(permission, u, u.branchBusinessId)));
    if (!covered) throw write ? new ForbiddenException('Bu kişiyi yönetme yetkiniz yok.') : new NotFoundException('Kişi bulunamadı.');
    return m;
  }

  private view(o: { id: string; permission: string; effect: string; scope: PermissionScope | null; expiresAt: Date | null; note: string | null; createdByName: string | null; createdAt: Date; updatedAt: Date }, lang: Lang, now = new Date()) {
    return {
      id: o.id,
      permission: o.permission,
      ...permissionText(o.permission, lang),
      effect: o.effect,
      scope: o.scope,
      expiresAt: o.expiresAt,
      expired: !!o.expiresAt && o.expiresAt <= now,
      note: o.note,
      sensitive: SENSITIVE_PERMISSIONS.includes(o.permission),
      createdByName: o.createdByName,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    };
  }

  /** Kişinin rol izinleri, istisnaları ve sonuçtaki etkin izinleri. */
  async forMember(access: Access, membershipId: string) {
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const m = await this.target(tx, access, membershipId, false);
      const rows = await tx.memberPermissionOverride.findMany({ where: { membershipId }, orderBy: { createdAt: 'asc' } });
      const now = new Date();
      const role = new Map(m.role.permissions.map((p) => [p.permission, p.scope]));
      const effective = new Map(role);
      if (!m.role.isOwner) {
        for (const o of rows) {
          if (o.expiresAt && o.expiresAt <= now) continue;
          if (o.effect === 'REVOKE') effective.delete(o.permission);
          else if (o.scope && (!effective.get(o.permission) || SCOPE_RANK[o.scope] > SCOPE_RANK[effective.get(o.permission)!])) effective.set(o.permission, o.scope);
        }
        if (loginTypeOf(m.user) === 'TILL') applyTillCeiling(effective);
      }
      const canManage =
        !m.role.isOwner && (access.isOwner || (m.id !== access.membershipId && access.has('ROLE_MANAGE') && access.has('MEMBER_MANAGE')));
      return {
        membershipId: m.id,
        fullName: m.user.fullName,
        role: { id: m.role.id, name: m.role.name, isOwner: m.role.isOwner },
        rolePermissions: Object.fromEntries(role),
        effectivePermissions: m.role.isOwner ? Object.fromEntries(PERMISSIONS.map((p) => [p.key, 'ACCOUNT'])) : Object.fromEntries(effective),
        overrides: rows.map((o) => this.view(o, lang, now)),
        canManage,
        sensitivePermissions: SENSITIVE_PERMISSIONS,
      };
    });
  }

  /** Hesaptaki bütün istisnalar (roller sayfasında işaretlemek için). */
  async listAll(access: Access) {
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const rows = await tx.memberPermissionOverride.findMany({ orderBy: { createdAt: 'asc' } });
      const ids = [...new Set(rows.map((r) => r.membershipId))];
      const members = ids.length
        ? await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, roleId: true, status: true, user: { select: { fullName: true } } } })
        : [];
      const byId = new Map(members.map((m) => [m.id, m]));
      const now = new Date();
      return rows
        .filter((r) => byId.get(r.membershipId)?.status === 'ACTIVE')
        .map((r) => ({ ...this.view(r, lang, now), membershipId: r.membershipId, roleId: byId.get(r.membershipId)!.roleId, fullName: byId.get(r.membershipId)!.user.fullName }));
    });
  }

  async set(access: Access, membershipId: string, permission: string, dto: SetOverrideDto) {
    this.assertManager(access);
    const def = getPermission(permission);
    if (!def) throw new BadRequestException('Böyle bir izin yok.');
    if (!overridable(permission)) throw new BadRequestException('Yalnız kişinin kendisi için olan izinler istisnayla verilmez ya da alınmaz.');
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) throw new BadRequestException('Bitiş tarihi gelecekte olmalı.');
    const lang = await requestLanguage();
    return runPinTx(this.db, access, async (tx) => {
      const change = await beginMemberChange(tx, access.accountId, { ids: [membershipId] });
      await lockRow(tx, 'memberships', membershipId);
      const m = await this.target(tx, access, membershipId, true);
      this.assertTarget(access, m);
      await assertMayChange(tx, access, membershipId, 'RIGHTS');
      const roleScope = m.role.permissions.find((p) => p.permission === permission)?.scope;
      let scope: PermissionScope | null = null;
      if (dto.effect === 'GRANT') {
        scope = dto.scope!;
        if (!def.scopes.includes(scope)) throw new BadRequestException('Bu izin bu kapsamda verilemez.');
        if (loginTypeOf(m.user) === 'TILL' && !tillAllows({ permission, scope })) {
          throw new BadRequestException({ statusCode: 400, code: 'TILL_PERMISSION_NOT_ALLOWED', message: 'Bu izin kasa personeline verilemez. Yalnız kasada kullanılan izinler şube kapsamında verilir.' });
        }
        if (roleScope && SCOPE_RANK[roleScope] >= SCOPE_RANK[scope]) {
          throw new BadRequestException('Kişinin rolü bu izni zaten bu kapsamda veriyor.');
        }
        if (!access.canGrant([{ permission, scope }])) throw new ForbiddenException('Kendinizde olmayan bir izni ya da daha geniş bir kapsamı veremezsiniz.');
        if (SENSITIVE_PERMISSIONS.includes(permission) && dto.confirmSensitive !== true) {
          throw new BadRequestException({ statusCode: 400, code: 'SENSITIVE_CONFIRM_REQUIRED', message: tmsg('"{izin}" hassas bir izindir; vermek için onaylayın.', { izin: def.label }) });
        }
      } else {
        if (!roleScope) throw new BadRequestException('Kişinin rolünde bu izin yok; geri alınacak bir şey yok.');
        if (!access.canGrant([{ permission, scope: roleScope }])) throw new ForbiddenException('Kendinizde olmayan bir izni geri alamazsınız.');
      }
      const data = { effect: dto.effect, scope, expiresAt, note: dto.note ?? null, createdById: access.userId, createdByName: await this.actorName(tx, access) };
      const prev = await tx.memberPermissionOverride.findUnique({ where: { membershipId_permission: { membershipId, permission } } });
      const row = await tx.memberPermissionOverride.upsert({
        where: { membershipId_permission: { membershipId, permission } },
        create: { accountId: access.accountId, membershipId, permission, ...data },
        update: data,
      });
      const pinRemoved = (await finishMemberChange(tx, access, change, this.events)) > 0;
      await audit(tx, access, {
        action: 'member.permission_override_set',
        entityType: 'MEMBER',
        entityId: membershipId,
        meta: { name: m.user.fullName, permission, effect: dto.effect, scope, expiresAt, previous: prev ? { effect: prev.effect, scope: prev.scope } : null, ...(pinRemoved ? { pinRemoved } : {}) },
      });
      return { ...this.view(row, lang), ...(pinRemoved ? { pinRemoved } : {}) };
    });
  }

  async remove(access: Access, membershipId: string, permission: string) {
    this.assertManager(access);
    return runPinTx(this.db, access, async (tx) => {
      const change = await beginMemberChange(tx, access.accountId, { ids: [membershipId] });
      await lockRow(tx, 'memberships', membershipId);
      const m = await this.target(tx, access, membershipId, true);
      this.assertTarget(access, m);
      await assertMayChange(tx, access, membershipId, 'RIGHTS');
      const row = await tx.memberPermissionOverride.findUnique({ where: { membershipId_permission: { membershipId, permission } } });
      if (!row) throw new NotFoundException('İstisna bulunamadı.');
      // Kaldırmak da yetki değiştirir: kişinin kazanacağı rol iznini veremeyen, kaldıramaz.
      if (row.effect === 'GRANT' && row.scope && !access.canGrant([{ permission, scope: row.scope }])) {
        throw new ForbiddenException('Bu istisnayı kaldırma yetkiniz yok.');
      }
      if (row.effect === 'REVOKE') {
        const roleScope = m.role.permissions.find((p) => p.permission === permission)?.scope;
        if (roleScope && !access.canGrant([{ permission, scope: roleScope }])) throw new ForbiddenException('Bu istisnayı kaldırma yetkiniz yok.');
      }
      await tx.memberPermissionOverride.delete({ where: { id: row.id } });
      const pinRemoved = (await finishMemberChange(tx, access, change, this.events)) > 0;
      await audit(tx, access, {
        action: 'member.permission_override_removed',
        entityType: 'MEMBER',
        entityId: membershipId,
        meta: { name: m.user.fullName, permission, effect: row.effect, scope: row.scope, ...(pinRemoved ? { pinRemoved } : {}) },
      });
      return { removed: true, ...(pinRemoved ? { pinRemoved } : {}) };
    });
  }

  private assertManager(access: Access) {
    if (access.isOwner) return;
    if (!access.has('ROLE_MANAGE') || !access.has('MEMBER_MANAGE')) {
      throw new ForbiddenException('İzin istisnası için rol yönetimi ve kişi yönetimi yetkisi gerekir.');
    }
  }

  private assertTarget(access: Access, m: { id: string; role: { isOwner: boolean } }) {
    if (m.role.isOwner) throw new BadRequestException('Hesap sahibinin bütün izinleri vardır; istisna tanımlanmaz.');
    if (m.id === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi izinlerinizi değiştiremezsiniz.');
  }

  private async actorName(tx: Tx, access: Access) {
    const u = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
    return u?.fullName ?? null;
  }
}
