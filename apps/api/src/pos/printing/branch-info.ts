/**
 * POS-6: şube bilgisi (panel, POS_MANAGE şube kapsamında): fişte, müşteri
 * ekranında ve numaratörde görünen Wi-Fi ağları (en çok 5), fiş alt metni
 * (en çok 300 karakter) ve fişteki QR bloğunun varsayılan bağlantısı (yalnız
 * https). Kardo'da Wi-Fi şifreleri ayrı sayfa ve fişe elle yazılıyor
 * (`K 00-site-semasi.md:61`); bizde tek yerden, şube kaydından gelir.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, Length, MaxLength, ValidateIf, ValidateNested } from 'class-validator';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { actorName } from '../../stock/stock-common';
import { MAX_FOOTER } from './print-types';
import { isHttpsUrl } from './receipt-blocks';
import { parseWifi } from './receipts.service';
import { tmsg } from '../../i18n/msg';

const PERM = 'POS_MANAGE';
export const MAX_WIFI = 5;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

export class WifiDto {
  /** IEEE 802.11: SSID en çok 32 bayt. */
  @Transform(trim) @IsString() @Length(1, 32) ssid!: string;
  /** WPA2: 8–63 karakter; açık ağda boş. */
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(63) password?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(40) label?: string | null;
}

export class PutBranchInfoDto {
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_WIFI) @ValidateNested({ each: true }) @Type(() => WifiDto) wifi?: WifiDto[];
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(MAX_FOOTER) receiptFooter?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(500) qrUrl?: string | null;
}

@Injectable()
export class PosBranchInfoService {
  constructor(private readonly db: PrismaService) {}

  private async branch(tx: Tx, access: Access, branchId: string) {
    const br = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, businessId: true, archivedAt: true } });
    if (!br || br.archivedAt) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch(PERM, { id: br.id, businessId: br.businessId })) throw new ForbiddenException('Bu şubenin satış ekranı bilgilerini yönetme yetkiniz yok.');
    return br;
  }

  private async view(tx: Tx, br: { id: string; name: string }) {
    const row = await tx.posBranchInfo.findUnique({ where: { branchId: br.id } });
    return {
      branchId: br.id,
      branchName: br.name,
      wifi: parseWifi(row?.wifi),
      receiptFooter: row?.receiptFooter ?? null,
      qrUrl: row?.qrUrl ?? null,
      limits: { wifi: MAX_WIFI, receiptFooter: MAX_FOOTER },
      updatedByName: row?.updatedByName ?? null,
      updatedAt: row?.updatedAt ?? null,
    };
  }

  get(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => this.view(tx, await this.branch(tx, access, branchId)));
  }

  put(access: Access, branchId: string, dto: PutBranchInfoDto) {
    return this.db.run(access, async (tx) => {
      const br = await this.branch(tx, access, branchId);
      const qrUrl = dto.qrUrl === undefined ? undefined : dto.qrUrl ? dto.qrUrl : null;
      if (qrUrl && !isHttpsUrl(qrUrl)) throw bad('POS_BRANCH_INFO_INVALID', tmsg('QR bağlantısı https:// ile başlamalı.'));
      const wifi = dto.wifi?.map((w) => ({ ssid: w.ssid, password: w.password ? w.password : null, label: w.label ? w.label : null }));
      if (wifi && new Set(wifi.map((w) => w.ssid)).size !== wifi.length) throw bad('POS_BRANCH_INFO_INVALID', tmsg('Aynı ağ adı iki kez yazılmış.'));
      const footer = dto.receiptFooter === undefined ? undefined : dto.receiptFooter?.trim() || null;
      const by = await actorName(tx, access);
      const data = {
        ...(wifi !== undefined ? { wifi: wifi as Prisma.InputJsonValue } : {}),
        ...(footer !== undefined ? { receiptFooter: footer } : {}),
        ...(qrUrl !== undefined ? { qrUrl } : {}),
        updatedByName: by,
      };
      await tx.posBranchInfo.upsert({ where: { branchId: br.id }, create: { accountId: access.accountId, branchId: br.id, ...data }, update: data });
      // Şifreler işlem geçmişine yazılmaz; yalnız ağ adları.
      await audit(tx, access, { action: 'pos.settings_updated', entityType: 'Branch', entityId: br.id, meta: { section: 'branch_info', wifi: wifi?.map((w) => w.ssid) ?? null, receiptFooter: footer !== undefined, qrUrl: qrUrl ?? null } });
      return this.view(tx, br);
    });
  }
}

@Controller('pos/branch-info')
export class PosBranchInfoController {
  constructor(private readonly info: PosBranchInfoService) {}

  @Get(':branchId')
  @RequirePermission('POS_MANAGE')
  get(@CurrentAccess() access: Access, @Param('branchId', new ParseUUIDPipe()) branchId: string) {
    return this.info.get(access, branchId);
  }

  @Put(':branchId')
  @RequirePermission('POS_MANAGE')
  put(@CurrentAccess() access: Access, @Param('branchId', new ParseUUIDPipe()) branchId: string, @Body() dto: PutBranchInfoDto) {
    return this.info.put(access, branchId, dto);
  }
}
