/**
 * rapor3: şube royalty oranları ve kişinin kendi rapor kısayolları.
 *
 * Royalty oranı şube başınadır; okumak satış raporu izniyle, değiştirmek
 * satış yönetimi izniyle ve şube kapsamıyla olur, her değişiklik işlem
 * geçmişine yazılır. Tek işletmeli hesapta kapalıdır.
 *
 * Kısayollar kişiye aittir: kişi yalnız kendi kısayollarını görür, ekler ve
 * kaldırır. Yol yalnız panel içi adres olabilir.
 */
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsNumber, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

import { Access } from '../access/access';
import { requireBranches } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { rateToBp } from './network-reports';

const PERM = 'SALES_VIEW';
export const MAX_SHORTCUTS = 24;

export class SetRoyaltyRateDto {
  /** Yüzde (0–50); boş: oranı kaldır. */
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(50)
  percent!: number | null;
}

export class AddShortcutDto {
  @IsString()
  @MaxLength(500)
  @Matches(/^\/panel\/[^\s]*$/, { message: 'Kısayol yalnız panel içi bir adres olabilir.' })
  path!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;
}

/** Adresi tek biçime getirir: sondaki "?" ve "#…" atılır, kök dışında sondaki "/" kaldırılır. */
export function normalizePath(raw: string): string {
  const [noHash] = raw.split('#');
  const [path, query] = noHash.split('?');
  const clean = path.length > 7 ? path.replace(/\/+$/, '') : path;
  if (!/^\/panel(\/[^\s?#]*)?$/.test(clean) || clean.includes('..') || clean.includes('//')) throw new BadRequestException('Kısayol yalnız panel içi bir adres olabilir.');
  return query ? `${clean}?${query}` : clean;
}

@Injectable()
export class ReportNetworkService {
  constructor(private readonly db: PrismaService) {}

  royaltyRates(access: Access) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const where = access.branchWhere(PERM);
      if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
      const branches = await tx.branch.findMany({ where: { AND: [where, { archivedAt: null }] }, select: { id: true, name: true, businessId: true, business: { select: { name: true } } }, orderBy: { name: 'asc' } });
      const rates = await tx.branchRoyaltyRate.findMany({ where: { branchId: { in: branches.map((b) => b.id) } }, select: { branchId: true, rateBp: true, updatedAt: true } });
      const rate = new Map(rates.map((r) => [r.branchId, r]));
      return branches.map((b) => ({
        branchId: b.id,
        branchName: b.name,
        businessName: b.business.name,
        percent: rate.has(b.id) ? rate.get(b.id)!.rateBp / 100 : null,
        updatedAt: rate.get(b.id)?.updatedAt ?? null,
        canManage: access.coversBranch('SALES_MANAGE', { id: b.id, businessId: b.businessId }),
      }));
    });
  }

  setRoyaltyRate(access: Access, branchId: string, percent: number | null) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, name: true, archivedAt: true } });
      if (!branch || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch('SALES_MANAGE', { id: branch.id, businessId: branch.businessId })) throw new ForbiddenException('Bu şubenin royalty oranını değiştiremezsiniz.');
      const before = await tx.branchRoyaltyRate.findUnique({ where: { branchId }, select: { rateBp: true } });
      if (percent === null) {
        if (before) await tx.branchRoyaltyRate.delete({ where: { branchId } });
      } else {
        const rateBp = rateToBp(percent);
        await tx.branchRoyaltyRate.upsert({
          where: { branchId },
          create: { accountId: access.accountId, branchId, rateBp, updatedById: access.userId },
          update: { rateBp, updatedById: access.userId },
        });
      }
      const after = percent === null ? null : rateToBp(percent);
      if ((before?.rateBp ?? null) !== after) {
        await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'sales.royalty_rate_set', entityType: 'BRANCH', entityId: branchId, meta: { branch: branch.name, before: before ? before.rateBp / 100 : null, after: after === null ? null : after / 100 } });
      }
      return { branchId, percent: after === null ? null : after / 100 };
    });
  }

  shortcuts(access: Access) {
    return this.db.run(access, (tx) =>
      tx.reportShortcut.findMany({ where: { membershipId: access.membershipId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, path: true, title: true, createdAt: true } }),
    );
  }

  addShortcut(access: Access, dto: AddShortcutDto) {
    const path = normalizePath(dto.path);
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Kısayolun adı boş olamaz.');
    return this.db.run(access, async (tx) => {
      const existing = await tx.reportShortcut.findUnique({ where: { membershipId_path: { membershipId: access.membershipId, path } }, select: { id: true, path: true, title: true, createdAt: true } });
      if (existing) {
        if (existing.title === title) return existing;
        return tx.reportShortcut.update({ where: { id: existing.id }, data: { title }, select: { id: true, path: true, title: true, createdAt: true } });
      }
      const count = await tx.reportShortcut.count({ where: { membershipId: access.membershipId } });
      if (count >= MAX_SHORTCUTS) throw new BadRequestException(`En çok ${MAX_SHORTCUTS} kısayol eklenebilir. Önce birini kaldırın.`);
      const last = await tx.reportShortcut.aggregate({ where: { membershipId: access.membershipId }, _max: { position: true } });
      return tx.reportShortcut.create({
        data: { accountId: access.accountId, membershipId: access.membershipId, path, title, position: (last._max.position ?? -1) + 1 },
        select: { id: true, path: true, title: true, createdAt: true },
      });
    });
  }

  removeShortcut(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const n = await tx.reportShortcut.deleteMany({ where: { id, membershipId: access.membershipId } });
      if (!n.count) throw new NotFoundException('Kısayol bulunamadı.');
    });
  }
}

@Controller('sales-reports-network')
@RequirePermission(PERM)
export class ReportNetworkController {
  constructor(private readonly svc: ReportNetworkService) {}

  @Get('royalty-rates')
  rates(@CurrentAccess() access: Access) {
    return this.svc.royaltyRates(access);
  }

  @Put('royalty-rates/:branchId')
  @RequirePermission('SALES_MANAGE')
  setRate(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: SetRoyaltyRateDto) {
    return this.svc.setRoyaltyRate(access, branchId, dto.percent ?? null);
  }
}

/** Kişinin kendi kısayolları: yetki gerekmez, yalnız oturumdaki kişinin satırları. */
@Controller('report-shortcuts')
export class ReportShortcutsController {
  constructor(private readonly svc: ReportNetworkService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.svc.shortcuts(access);
  }

  @Post()
  add(@CurrentAccess() access: Access, @Body() dto: AddShortcutDto) {
    return this.svc.addShortcut(access, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.svc.removeShortcut(access, id);
  }
}

export const REPORT_NETWORK_CONTROLLERS = [ReportNetworkController, ReportShortcutsController];
export const REPORT_NETWORK_PROVIDERS = [ReportNetworkService];
