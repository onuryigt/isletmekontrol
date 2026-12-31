import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Put, Query } from '@nestjs/common';
import { IsInt, IsUUID, Max, Min, ValidateIf } from 'class-validator';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { CurrentAccess } from '../common/decorators';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../finance/finance-common';
import { coversAnyBranch } from '../finance/ledger-common';
import { requireLoyalty } from './loyalty.service';

const MANAGE = ['LOYALTY_MANAGE'] as const satisfies readonly PermissionKey[];

export class FirstLoadGiftQueryDto {
  @IsUUID() businessId!: string;
}

export class SaveFirstLoadGiftDto {
  @IsUUID() businessId!: string;
  /** Hediye kataloğundan ürün; null: hediye verilmez. */
  @ValidateIf((_, v) => v !== null) @IsUUID() giftProductId!: string | null;
  /** Hediye için en az yükleme (kuruş). */
  @IsInt() @Min(0) @Max(100_000_000) minAmount!: number;
}

/** Karta ilk bakiye yüklemesinde hediye ürün ayarı; hediyenin kendisi first-load-gift.ts'te. */
@Injectable()
export class FirstLoadGiftService {
  constructor(private readonly db: PrismaService) {}

  private async business(tx: Tx, access: Access, id: string) {
    if (!(await tx.business.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
    if (!(await coversAnyBranch(tx, access, id, MANAGE))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  }

  settings(access: Access, businessId: string) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const p = await tx.loyaltyProgram.findUnique({ where: { businessId } });
      const giftProducts = await tx.mobileGiftProduct.findMany({ where: { businessId, active: true }, select: { id: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
      return { businessId, programSaved: !!p, programType: p?.type ?? null, giftProductId: p?.firstLoadGiftProductId ?? null, minAmount: p?.firstLoadMinAmount ?? 0, giftProducts };
    });
  }

  save(access: Access, dto: SaveFirstLoadGiftDto) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      if (!access.coversBusiness('LOYALTY_MANAGE', dto.businessId)) throw new ForbiddenException('Sadakat programını işletmenin tamamında sadakat yönetme yetkisi olan kişi değiştirir.');
      const p = await tx.loyaltyProgram.findUnique({ where: { businessId: dto.businessId } });
      if (!p) throw new ConflictException('Önce sadakat programını kaydedin.');
      if (dto.giftProductId && !(await tx.mobileGiftProduct.count({ where: { id: dto.giftProductId, businessId: dto.businessId } }))) throw new BadRequestException('Hediye ürünü bulunamadı.');
      const row = await tx.loyaltyProgram.update({ where: { id: p.id }, data: { firstLoadGiftProductId: dto.giftProductId, firstLoadMinAmount: dto.minAmount, updatedById: access.membershipId, updatedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'loyalty.first_load_gift_saved', entityType: 'LOYALTY_PROGRAM', entityId: row.id, meta: { gift: !!row.firstLoadGiftProductId, minAmount: row.firstLoadMinAmount } });
      return { giftProductId: row.firstLoadGiftProductId, minAmount: row.firstLoadMinAmount };
    });
  }
}

@Controller('loyalty/first-load-gift')
export class FirstLoadGiftController {
  constructor(private readonly gifts: FirstLoadGiftService) {}

  @Get()
  settings(@CurrentAccess() access: Access, @Query() q: FirstLoadGiftQueryDto) {
    return this.gifts.settings(access, q.businessId);
  }

  @Put()
  save(@CurrentAccess() access: Access, @Body() dto: SaveFirstLoadGiftDto) {
    return this.gifts.save(access, dto);
  }
}
