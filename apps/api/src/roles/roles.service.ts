import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import type { PermissionScope } from '@prisma/client';

import { Access } from '../access/access';
import { getPermission, isScopeAllowed, PERMISSIONS } from '../access/permissions';
import { permissionText, roleDescription, storedRoleDescription } from '../access/role-text';
import { audit } from '../audit/audit';
import { changed, changeRows, rowsOf } from '../audit/changes';
import { PrismaService, type Tx } from '../db/prisma.service';
import { PosEventsService } from '../pos/events.service';
import { beginMemberChange, finishMemberChange } from '../pos/member-change';
import { runPinTx } from '../pos/pin-queue';
import { CreateRoleDto, RolePermissionDto, UpdateRoleDto } from './dto';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';

type Grant = { permission: string; scope: string };
/** İzin izin eski ve yeni kapsam; verilmeyen izin boştur. */
function scopeChanges(before: Grant[], after: Grant[]) {
  const scope = (list: Grant[], p: string) => list.find((x) => x.permission === p)?.scope ?? null;
  return [...new Set([...before, ...after].map((x) => x.permission))].sort().flatMap((item) => rowsOf({ item }, { permission: scope(before, item) }, { permission: scope(after, item) }));
}

@Injectable()
export class RolesService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  /** İzin kaydı istek dilinde. `groupKey` dilden bağımsızdır: ekran gruplamayı ve özel grupları ona göre yapar. */
  async catalog() {
    const lang = await requestLanguage();
    return PERMISSIONS.map((p) => ({ ...p, ...permissionText(p.key, lang) }));
  }

  async list(access: Access) {
    const lang = await requestLanguage();
    const roles = await this.db.run(access, (tx) =>
      tx.role.findMany({
        include: { permissions: { select: { permission: true, scope: true } }, _count: { select: { memberships: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    );
    const manages = access.has('ROLE_MANAGE');
    return roles.map((r) => ({
      ...r,
      description: roleDescription(r, lang),
      /** Bu kişi rolü değiştirebilir ve silebilir (içinde kişi olması silmeyi ayrıca engeller). */
      canEdit: manages && !r.isOwner && (access.isOwner || r.id !== access.roleId) && access.canGrant(r.permissions),
    }));
  }

  private validate(perms: RolePermissionDto[]) {
    const seen = new Set<string>();
    for (const p of perms) {
      if (!getPermission(p.permission)) {
        throw new BadRequestException(tmsg('Tanımsız izin: {izin}', { izin: p.permission }));
      }
      if (!isScopeAllowed(p.permission, p.scope)) {
        throw new BadRequestException(tmsg('{izin} izni {kapsam} kapsamıyla verilemez.', { izin: p.permission, kapsam: p.scope }));
      }
      if (seen.has(p.permission)) throw new BadRequestException(tmsg('Tekrarlanan izin: {izin}', { izin: p.permission }));
      seen.add(p.permission);
    }
  }

  async create(access: Access, dto: CreateRoleDto) {
    this.validate(dto.permissions);
    if (!access.canGrant(dto.permissions)) {
      throw new ForbiddenException('Sahip olmadığınız bir izni role ekleyemezsiniz.');
    }
    return this.db.run(access, async (tx) => {
      const role = await tx.role.create({ data: { accountId: access.accountId, name: dto.name, description: dto.description } });
      await tx.rolePermission.createMany({
        data: dto.permissions.map((p) => ({ accountId: access.accountId, roleId: role.id, permission: p.permission, scope: p.scope })),
      });
      await audit(tx, access, { action: 'role.created', entityType: 'Role', entityId: role.id, meta: { name: role.name, permissions: dto.permissions } });
      return tx.role.findUnique({ where: { id: role.id }, include: { permissions: true } });
    });
  }

  /** Rolü değiştirmek ya da silmek, bugünkü izinlerini verebilmeyi ister. */
  private assertHolds(access: Access, role: { permissions: { permission: string; scope: PermissionScope }[] }) {
    if (access.canGrant(role.permissions)) return;
    throw new ForbiddenException({ statusCode: 403, code: 'ROLE_WIDER_RIGHTS', message: 'Bu rolün izinleri sizinkinden geniş. Bu rolü daha yetkili bir yönetici değiştirebilir ya da silebilir.' });
  }

  async update(access: Access, id: string, dto: UpdateRoleDto) {
    if (dto.permissions) {
      this.validate(dto.permissions);
      if (!access.canGrant(dto.permissions)) {
        throw new ForbiddenException('Sahip olmadığınız bir izni role ekleyemezsiniz.');
      }
    }
    const lang = await requestLanguage();
    const work = async (tx: Tx) => {
      // Rol bu kilitten sonra kimseye verilmez, kimseden alınmaz: roldeki kişiler işlem boyunca aynıdır.
      const change = dto.permissions ? await beginMemberChange(tx, access.accountId, { roleId: id }) : null;
      const role = await tx.role.findUnique({ where: { id }, include: { permissions: true } });
      if (!role) throw new NotFoundException('Rol bulunamadı.');
      if (role.isOwner) throw new ForbiddenException('Hesap Sahibi rolü değiştirilemez.');
      if (!access.isOwner && role.id === access.roleId) {
        throw new ForbiddenException('Kendi rolünüzü değiştiremezsiniz.');
      }
      this.assertHolds(access, role);
      await tx.role.update({ where: { id }, data: { name: dto.name, description: storedRoleDescription(role, dto.description) } });
      if (dto.permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({
          data: dto.permissions.map((p) => ({ accountId: access.accountId, roleId: id, permission: p.permission, scope: p.scope })),
        });
      }
      const pinRemoved = change ? await finishMemberChange(tx, access, change, this.events) : undefined;
      await audit(tx, access, {
        action: 'role.updated',
        entityType: 'Role',
        entityId: id,
        meta: { name: dto.name ?? role.name, ...(dto.name && dto.name !== role.name ? { nameFrom: role.name } : {}), ...(dto.permissions ? { permissions: dto.permissions, ...changeRows(scopeChanges(role.permissions, dto.permissions)) } : {}), ...changed(role, { description: dto.description }), ...(pinRemoved ? { pinRemoved } : {}) },
      });
      const after = await tx.role.findUniqueOrThrow({ where: { id }, include: { permissions: true } });
      return { ...after, description: roleDescription(after, lang), ...(pinRemoved === undefined ? {} : { pinRemoved }) };
    };
    return dto.permissions ? runPinTx(this.db, access, work) : this.db.run(access, work);
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const role = await tx.role.findUnique({ where: { id }, include: { permissions: true, _count: { select: { memberships: true } } } });
      if (!role) throw new NotFoundException('Rol bulunamadı.');
      if (role.isOwner) throw new ForbiddenException('Hesap Sahibi rolü silinemez.');
      this.assertHolds(access, role);
      if (role._count.memberships > 0) {
        throw new ConflictException('Bu role atanmış kişiler var. Önce başka role taşıyın.');
      }
      await tx.role.delete({ where: { id } });
      await audit(tx, access, { action: 'role.deleted', entityType: 'Role', entityId: id, meta: { name: role.name } });
      return { deleted: true };
    });
  }
}
