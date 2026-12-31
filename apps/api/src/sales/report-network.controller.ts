/**
 * rapor3: şube royalty oranları ve kişinin kendi rapor kısayolları.
 *
 * Royalty oranı şube başınadır; okumak satış raporu izniyle, değiştirmek
 * satış yönetimi izniyle ve şube kapsamıyla olur, her değişiklik işlem
 * geçmişine yazılır. Tek işletmeli hesapta kapalıdır. Oran tarihlidir
 * (s-rapor): her kayıt "geçerlilik başlangıcı" gününden itibaren geçerlidir;
 * tarih verilmeyen kayıt bütün dönemlere uygulanır (2000-01-01).
 *
 * Kısayollar kişiye aittir: kişi yalnız kendi kısayollarını görür, ekler, düzenler ve
 * kaldırır. Yol yalnız panel içi adres olabilir.
 */
import { recordedClock, recordedDayShift } from '../common/clock';
import { EAdisyonController, EAdisyonService } from './e-adisyon';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

import { Access } from '../access/access';
import { requireBranches } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { ALL_TIME, rateOnDay, rateToBp } from './network-reports';
import { SalesReportSettingsController, SalesReportSettingsService } from './sales-report-settings';
import { tmsg } from '../i18n/msg';

const PERM = 'SALES_VIEW';
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const MAX_SHORTCUTS = 24;

export class SetRoyaltyRateDto {
  /** Yüzde (0–50); boş: oranı kaldır. */
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(50)
  percent!: number | null;

  /** Geçerlilik başlangıcı (YYYY-AA-GG); boş: bütün dönemler. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Geçerlilik tarihi YYYY-AA-GG biçiminde olmalı.' })
  validFrom?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_KURUS = 2_000_000_000;

/** Paket platformunun bir dönem için ödediği gerçek hakediş (s-rapor). */
export class CreateChannelSettlementDto {
  @IsUUID()
  branchId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  platform!: string;

  @Matches(DAY, { message: 'Dönem başı YYYY-AA-GG biçiminde olmalı.' })
  periodFrom!: string;

  @Matches(DAY, { message: 'Dönem sonu YYYY-AA-GG biçiminde olmalı.' })
  periodTo!: string;

  /** Hesaba geçen net hakediş (kuruş). */
  @Type(() => Number)
  @IsInt()
  @Min(-MAX_KURUS)
  @Max(MAX_KURUS)
  payoutAmount!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_KURUS)
  grossAmount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_KURUS)
  commissionAmount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional()
  @IsUUID()
  clientRequestId?: string | null;
}

export class ChannelSettlementQueryDto {
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @IsOptional()
  @Matches(DAY)
  to?: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;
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

  royaltyRates(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const where = access.branchWhere(PERM);
      if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
      const branches = await tx.branch.findMany({ where: { AND: [where, { archivedAt: null }] }, select: { id: true, name: true, businessId: true, timezone: true, dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } }, business: { select: { name: true, timezone: true } } }, orderBy: { name: 'asc' } });
      const rates = await tx.branchRoyaltyRate.findMany({ where: { branchId: { in: branches.map((b) => b.id) } }, select: { branchId: true, rateBp: true, validFrom: true, updatedAt: true }, orderBy: { validFrom: 'asc' } });
      return branches.map((b) => {
        const history = rates.filter((r) => r.branchId === b.id).map((r) => ({ validFrom: iso(r.validFrom), rateBp: r.rateBp, updatedAt: r.updatedAt }));
        const today = recordedClock(now, b.timezone ?? b.business.timezone, recordedDayShift(b.dayCutoffHour, b.salesTarget)).day;
        const current = rateOnDay(history, today);
        const cur = current === undefined ? undefined : [...history].reverse().find((h) => h.validFrom <= today);
        return {
          branchId: b.id,
          branchName: b.name,
          businessName: b.business.name,
          percent: current === undefined ? null : current / 100,
          validFrom: cur && cur.validFrom !== ALL_TIME ? cur.validFrom : null,
          updatedAt: cur?.updatedAt ?? null,
          history: history.map((h) => ({ validFrom: h.validFrom === ALL_TIME ? null : h.validFrom, percent: h.rateBp / 100, updatedAt: h.updatedAt })),
          canManage: access.coversBranch('SALES_MANAGE', { id: b.id, businessId: b.businessId }),
        };
      });
    });
  }

  /**
   * Oranı verilen günden itibaren ayarlar (gün yoksa bütün dönemler). Yüzde
   * boşsa: gün verilmişse o günün kaydı, verilmemişse şubenin bütün oranları
   * kaldırılır.
   */
  setRoyaltyRate(access: Access, branchId: string, percent: number | null, validFrom?: string) {
    const day = validFrom ?? ALL_TIME;
    if (validFrom && Number.isNaN(Date.parse(`${validFrom}T00:00:00Z`))) throw new BadRequestException('Geçerlilik tarihi geçersiz.');
    const at = new Date(`${day}T00:00:00Z`);
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, name: true, archivedAt: true } });
      if (!branch || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch('SALES_MANAGE', { id: branch.id, businessId: branch.businessId })) throw new ForbiddenException('Bu şubenin royalty oranını değiştiremezsiniz.');
      const before = await tx.branchRoyaltyRate.findUnique({ where: { branchId_validFrom: { branchId, validFrom: at } }, select: { rateBp: true } });
      let removed = 0;
      if (percent === null) {
        removed = (await tx.branchRoyaltyRate.deleteMany({ where: validFrom ? { branchId, validFrom: at } : { branchId } })).count;
      } else {
        const rateBp = rateToBp(percent);
        await tx.branchRoyaltyRate.upsert({
          where: { branchId_validFrom: { branchId, validFrom: at } },
          create: { accountId: access.accountId, branchId, rateBp, validFrom: at, updatedById: access.userId },
          update: { rateBp, updatedById: access.userId },
        });
      }
      const after = percent === null ? null : rateToBp(percent);
      if ((before?.rateBp ?? null) !== after || removed > 0) {
        await audit(tx, { accountId: access.accountId, userId: access.userId }, {
          action: 'sales.royalty_rate_set',
          entityType: 'BRANCH',
          entityId: branchId,
          meta: { branch: branch.name, before: before ? before.rateBp / 100 : null, after: after === null ? null : after / 100, validFrom: validFrom ?? null, ...(percent === null && !validFrom ? { removedAll: removed } : {}) },
        });
      }
      return { branchId, percent: after === null ? null : after / 100, validFrom: validFrom ?? null };
    });
  }

  // ---- s-rapor: paket platformu hakedişleri ----

  /** Görülebilen şubelerin hakedişleri; dönemle kesişenler. */
  settlements(access: Access, q: ChannelSettlementQueryDto) {
    return this.db.run(access, async (tx) => {
      const where = access.branchWhere(PERM);
      if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
      const branches = await tx.branch.findMany({ where, select: { id: true, name: true, businessId: true } });
      const ids = branches.filter((b) => !q.branchId || b.id === q.branchId).map((b) => b.id);
      const rows = await tx.channelSettlement.findMany({
        where: {
          branchId: { in: ids },
          ...(q.to ? { periodFrom: { lte: new Date(`${q.to}T00:00:00Z`) } } : {}),
          ...(q.from ? { periodTo: { gte: new Date(`${q.from}T00:00:00Z`) } } : {}),
        },
        orderBy: [{ periodFrom: 'desc' }, { createdAt: 'desc' }],
        take: 500,
      });
      const byId = new Map(branches.map((b) => [b.id, b]));
      return rows.map((r) => ({
        id: r.id,
        branchId: r.branchId,
        branchName: byId.get(r.branchId)?.name ?? '',
        platform: r.platform,
        periodFrom: iso(r.periodFrom),
        periodTo: iso(r.periodTo),
        grossAmount: r.grossAmount,
        commissionAmount: r.commissionAmount,
        payoutAmount: r.payoutAmount,
        note: r.note,
        createdByName: r.createdByName,
        createdAt: r.createdAt.toISOString(),
        canManage: access.coversBranch('SALES_MANAGE', { id: r.branchId, businessId: byId.get(r.branchId)!.businessId }),
      }));
    });
  }

  createSettlement(access: Access, dto: CreateChannelSettlementDto) {
    const platform = dto.platform.trim();
    if (!platform) throw new BadRequestException('Platform adını yazın.');
    const from = new Date(`${dto.periodFrom}T00:00:00Z`);
    const to = new Date(`${dto.periodTo}T00:00:00Z`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new BadRequestException('Dönem tarihi geçersiz.');
    if (from > to) throw new BadRequestException('Dönem başı, dönem sonundan sonra olamaz.');
    if (to.getTime() - from.getTime() > 92 * 86_400_000) throw new BadRequestException('Bir hakediş kaydı en çok 92 günü kapsayabilir.');
    const request = requestKey(access, ['channel-settlement'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: dto.branchId }, select: { id: true, businessId: true, name: true, archivedAt: true } });
      if (!branch || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch('SALES_MANAGE', { id: branch.id, businessId: branch.businessId })) throw new ForbiddenException('Bu şubenin hakedişini giremezsiniz.');
      if (request && (await seenRequest(tx, access, request))) {
        const old = (await tx.channelSettlement.findUnique({ where: { id: request.id }, select: { id: true } })) ?? requestReused();
        return { id: old.id, duplicate: true };
      }
      const me = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const row = await tx.channelSettlement.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          branchId: branch.id,
          platform,
          periodFrom: from,
          periodTo: to,
          payoutAmount: dto.payoutAmount,
          grossAmount: dto.grossAmount ?? null,
          commissionAmount: dto.commissionAmount ?? null,
          note: dto.note?.trim() || null,
          createdById: access.userId,
          createdByName: me?.fullName ?? 'Kullanıcı',
        },
      });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, {
        action: 'sales.channel_settlement_created',
        entityType: 'BRANCH',
        entityId: branch.id,
        meta: { branch: branch.name, platform, from: dto.periodFrom, to: dto.periodTo, payout: dto.payoutAmount },
        request,
      });
      return { id: row.id };
    }));
  }

  removeSettlement(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.channelSettlement.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Hakediş kaydı bulunamadı.');
      const branch = await tx.branch.findUnique({ where: { id: row.branchId }, select: { id: true, businessId: true, name: true } });
      if (!branch || !access.coversBranch('SALES_MANAGE', { id: branch.id, businessId: branch.businessId })) throw new ForbiddenException('Bu hakedişi silemezsiniz.');
      await tx.channelSettlement.delete({ where: { id } });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, {
        action: 'sales.channel_settlement_deleted',
        entityType: 'BRANCH',
        entityId: branch.id,
        meta: { branch: branch.name, platform: row.platform, from: iso(row.periodFrom), to: iso(row.periodTo), payout: row.payoutAmount },
      });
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
      if (count >= MAX_SHORTCUTS) throw new BadRequestException(tmsg('En çok {sayi} kısayol eklenebilir. Önce birini kaldırın.', { sayi: MAX_SHORTCUTS }));
      const last = await tx.reportShortcut.aggregate({ where: { membershipId: access.membershipId }, _max: { position: true } });
      return tx.reportShortcut.create({
        data: { accountId: access.accountId, membershipId: access.membershipId, path, title, position: (last._max.position ?? -1) + 1 },
        select: { id: true, path: true, title: true, createdAt: true },
      });
    });
  }

  /** Kayıtlı raporun adı ve adresi (süzgeç, dönem) değişir; sırası korunur. */
  editShortcut(access: Access, id: string, dto: AddShortcutDto) {
    const path = normalizePath(dto.path);
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Kısayolun adı boş olamaz.');
    return this.db.run(access, async (tx) => {
      const mine = await tx.reportShortcut.findFirst({ where: { id, membershipId: access.membershipId }, select: { id: true } });
      if (!mine) throw new NotFoundException('Kısayol bulunamadı.');
      const same = await tx.reportShortcut.findFirst({ where: { membershipId: access.membershipId, path, id: { not: id } }, select: { title: true } });
      if (same) throw new ConflictException(tmsg('Bu görünüm zaten "{ad}" adıyla kayıtlı.', { ad: same.title }));
      return tx.reportShortcut.update({ where: { id }, data: { path, title }, select: { id: true, path: true, title: true, createdAt: true } });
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
    return this.svc.setRoyaltyRate(access, branchId, dto.percent ?? null, dto.validFrom);
  }

  @Get('channel-settlements')
  settlements(@CurrentAccess() access: Access, @Query() q: ChannelSettlementQueryDto) {
    return this.svc.settlements(access, q);
  }

  @Post('channel-settlements')
  @RequirePermission('SALES_MANAGE')
  createSettlement(@CurrentAccess() access: Access, @Body() dto: CreateChannelSettlementDto) {
    return this.svc.createSettlement(access, dto);
  }

  @Delete('channel-settlements/:id')
  @HttpCode(204)
  @RequirePermission('SALES_MANAGE')
  removeSettlement(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeSettlement(access, id);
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

  @Patch(':id')
  edit(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddShortcutDto) {
    return this.svc.editShortcut(access, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.svc.removeShortcut(access, id);
  }
}

export const REPORT_NETWORK_CONTROLLERS = [ReportNetworkController, ReportShortcutsController, SalesReportSettingsController];
export const REPORT_NETWORK_PROVIDERS = [ReportNetworkService, SalesReportSettingsService];
// u-muhasebe A1: seçili adisyonların e-Adisyon XML arşivi.
(REPORT_NETWORK_CONTROLLERS as unknown[]).push(EAdisyonController);
(REPORT_NETWORK_PROVIDERS as unknown[]).push(EAdisyonService);
