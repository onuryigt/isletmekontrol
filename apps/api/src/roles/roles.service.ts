import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { getPermission, isScopeAllowed, PERMISSIONS } from '../access/permissions';
import { roleDescription, storedRoleDescription } from '../access/role-text';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { CreateRoleDto, RolePermissionDto, UpdateRoleDto } from './dto';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';

@Injectable()
export class RolesService {
  constructor(private readonly db: PrismaService) {}

  catalog() {
    return PERMISSIONS;
  }

  async list(access: Access) {
    const lang = await requestLanguage();
    const roles = await this.db.run(access, (tx) =>
      tx.role.findMany({
        include: { permissions: { select: { permission: true, scope: true } }, _count: { select: { memberships: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    );
    return roles.map((r) => ({ ...r, description: roleDescription(r, lang) }));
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

  async update(access: Access, id: string, dto: UpdateRoleDto) {
    if (dto.permissions) {
      this.validate(dto.permissions);
      if (!access.canGrant(dto.permissions)) {
        throw new ForbiddenException('Sahip olmadığınız bir izni role ekleyemezsiniz.');
      }
    }
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const role = await tx.role.findUnique({ where: { id } });
      if (!role) throw new NotFoundException('Rol bulunamadı.');
      if (role.isOwner) throw new ForbiddenException('Hesap Sahibi rolü değiştirilemez.');
      if (!access.isOwner && role.id === access.roleId) {
        throw new ForbiddenException('Kendi rolünüzü değiştiremezsiniz.');
      }
      await tx.role.update({ where: { id }, data: { name: dto.name, description: storedRoleDescription(role, dto.description) } });
      if (dto.permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({
          data: dto.permissions.map((p) => ({ accountId: access.accountId, roleId: id, permission: p.permission, scope: p.scope })),
        });
      }
      await audit(tx, access, {
        action: 'role.updated',
        entityType: 'Role',
        entityId: id,
        meta: { name: dto.name ?? role.name, ...(dto.name && dto.name !== role.name ? { nameFrom: role.name } : {}), ...(dto.permissions ? { permissions: dto.permissions } : {}) },
      });
      const after = await tx.role.findUniqueOrThrow({ where: { id }, include: { permissions: true } });
      return { ...after, description: roleDescription(after, lang) };
    });
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const role = await tx.role.findUnique({ where: { id }, include: { _count: { select: { memberships: true } } } });
      if (!role) throw new NotFoundException('Rol bulunamadı.');
      if (role.isOwner) throw new ForbiddenException('Hesap Sahibi rolü silinemez.');
      if (role._count.memberships > 0) {
        throw new ConflictException('Bu role atanmış kişiler var. Önce başka role taşıyın.');
      }
      await tx.role.delete({ where: { id } });
      await audit(tx, access, { action: 'role.deleted', entityType: 'Role', entityId: id, meta: { name: role.name } });
      return { deleted: true };
    });
  }
}
