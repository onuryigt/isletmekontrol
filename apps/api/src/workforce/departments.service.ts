/**
 * Bölümler: işletmenin çalışma saatini ayırdığı birimler (mutfak, servis).
 * Çalışan girişte ya da girişten hemen sonra bölümünü seçer; yönetici kaydı
 * düzeltirken değiştirir. Arşivlenen bölüm yeni girişte seçilemez, eski
 * kayıtlarda ve raporda adıyla kalır.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { escapeLike } from '../db/tr-search';
import { tmsg } from '../i18n/msg';
import { CreateDepartmentDto, UpdateDepartmentDto } from './departments.dto';

const MAX_DEPARTMENTS = 50;

type DepartmentRow = { id: string; businessId: string; name: string; sortOrder: number; archivedAt: Date | null };

const departmentView = (d: DepartmentRow) => ({ id: d.id, businessId: d.businessId, name: d.name, sortOrder: d.sortOrder, archived: !!d.archivedAt });

/** İşletmelerin girişte seçilebilecek bölümleri. */
export function activeDepartments(tx: Tx, businessIds: string[]) {
  return tx.department.findMany({
    where: { businessId: { in: businessIds }, archivedAt: null },
    select: { id: true, businessId: true, name: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

/** Seçilen bölüm kaydın işletmesinde ve açık olmalı; bölümsüz seçim null döner. */
export async function usableDepartment(tx: Tx, id: string | null | undefined, businessId: string): Promise<string | null> {
  if (!id) return null;
  const d = await tx.department.findUnique({ where: { id }, select: { businessId: true, archivedAt: true } });
  if (!d || d.archivedAt || d.businessId !== businessId) {
    throw new BadRequestException({ statusCode: 400, code: 'DEPARTMENT_NOT_FOUND', message: 'Seçilen çalışma bölümü bu şubede kullanılmıyor.' });
  }
  return id;
}

@Injectable()
export class DepartmentsService {
  constructor(private readonly db: PrismaService) {}

  /** Bölümleri giriş kayıtlarını gören de, işletme ayarını yöneten de okur. */
  private canSee(access: Access, businessId: string) {
    return ['ATTENDANCE_VIEW', 'BUSINESS_UPDATE'].some((p) => {
      const visible = access.visibleBusinessIds(p);
      return visible === 'ALL' || !!visible?.includes(businessId);
    });
  }

  private assertManager(access: Access, businessId: string) {
    if (!access.coversBusiness('BUSINESS_UPDATE', businessId)) throw new ForbiddenException('Bu işletmenin çalışma bölümlerini düzenleme yetkiniz yok.');
  }

  private taken() {
    return new ConflictException({ statusCode: 409, code: 'NAME_TAKEN', message: 'Bu adda bir çalışma bölümü zaten var.' });
  }

  private async assertUniqueName(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const hit = await tx.department.findFirst({
      where: { businessId, archivedAt: null, name: { equals: escapeLike(name), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (hit) throw this.taken();
  }

  /** Aynı anda yazılan aynı ad benzersiz dizine takılır. */
  private async write<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw this.taken();
      throw e;
    }
  }

  private async one(tx: Tx, access: Access, id: string) {
    await lockRow(tx, 'departments', id);
    const d = await tx.department.findUnique({ where: { id } });
    if (!d || !this.canSee(access, d.businessId)) throw new NotFoundException('Çalışma bölümü bulunamadı.');
    this.assertManager(access, d.businessId);
    return d;
  }

  async list(access: Access, businessId: string, archived = false) {
    if (!this.canSee(access, businessId)) return [];
    return this.db.run(access, async (tx) => {
      const rows = await tx.department.findMany({ where: { businessId, archivedAt: archived ? { not: null } : null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
      return rows.map(departmentView);
    });
  }

  async create(access: Access, dto: CreateDepartmentDto) {
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: dto.businessId }, select: { archivedAt: true } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      this.assertManager(access, dto.businessId);
      await this.assertUniqueName(tx, dto.businessId, dto.name);
      const count = await tx.department.count({ where: { businessId: dto.businessId } });
      if (count >= MAX_DEPARTMENTS) throw new BadRequestException(tmsg('Bir işletmede en fazla {adet} çalışma bölümü olabilir.', { adet: MAX_DEPARTMENTS }));
      const row = await this.write(() => tx.department.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, sortOrder: count } }));
      await audit(tx, access, { action: 'department.created', entityType: 'DEPARTMENT', entityId: row.id, meta: { name: row.name, businessId: row.businessId } });
      return departmentView(row);
    });
  }

  async update(access: Access, id: string, dto: UpdateDepartmentDto) {
    return this.db.run(access, async (tx) => {
      const current = await this.one(tx, access, id);
      if (current.archivedAt) throw new NotFoundException('Çalışma bölümü bulunamadı.');
      if (dto.name !== undefined && dto.name !== current.name) await this.assertUniqueName(tx, current.businessId, dto.name, id);
      const row = await this.write(() => tx.department.update({ where: { id }, data: { name: dto.name, sortOrder: dto.sortOrder } }));
      await audit(tx, access, { action: 'department.updated', entityType: 'DEPARTMENT', entityId: id, meta: { name: row.name, businessId: row.businessId, ...changed(current, row, ['name', 'sortOrder']) } });
      return departmentView(row);
    });
  }

  async archive(access: Access, id: string, archive: boolean) {
    return this.db.run(access, async (tx) => {
      const current = await this.one(tx, access, id);
      if (!archive) await this.assertUniqueName(tx, current.businessId, current.name, id);
      const row = await this.write(() => tx.department.update({ where: { id }, data: { archivedAt: archive ? (current.archivedAt ?? new Date()) : null } }));
      await audit(tx, access, {
        action: archive ? 'department.archived' : 'department.restored',
        entityType: 'DEPARTMENT',
        entityId: id,
        meta: { name: row.name, businessId: row.businessId, ...changed({ archived: !!current.archivedAt }, { archived: archive }) },
      });
      return departmentView(row);
    });
  }
}
