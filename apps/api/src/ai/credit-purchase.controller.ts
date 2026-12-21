import { Body, Controller, ForbiddenException, Get, Inject, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Min } from 'class-validator';

import { Access } from '../access/access';
import { BillingService } from '../billing/billing.service';
import { BILLING_PRICING } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { CREDIT_PACKS, daysCovered, packTotals, recommendPack } from './credit-packs';
import { OwnKeysService } from './own-key/own-keys.service';

const DAY = 86_400_000;

export class BuyCreditsDto {
  @IsIn(CREDIT_PACKS.map((p) => p.key)) pack!: string;
  /** Ekranda gösterilen KDV dahil tutar (kuruş); fiyat değiştiyse satın alma durur. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) expectedTotalKurus?: number;
}

/**
 * Yapay zekâ kredisi satın alma: paketler (kullanım hızına göre tahmini
 * yetme süresi ve öneriyle), satın alma ve geçmiş. Hesap kendi anahtarıyla
 * çalışıyorsa kredi düşmediği için satın alma kapalıdır. Ödemeyi yalnız
 * hesap sahibi yapar (abonelik ödemeleriyle aynı kural).
 */
@Controller('ai/credit-packs')
export class AiCreditPurchaseController {
  constructor(
    private readonly billing: BillingService,
    private readonly ownKeys: OwnKeysService,
    private readonly db: PrismaService,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
  ) {}

  @Get()
  @RequirePermission('AI_MANAGE')
  async packs(@CurrentAccess() access: Access) {
    const now = new Date();
    const ownKey = await this.ownKeys.activeInfo(access);
    const used30 = await this.db.run(access, async (tx) => {
      const r = await tx.aiCreditEntry.aggregate({ where: { kind: 'USAGE', createdAt: { gte: new Date(now.getTime() - 30 * DAY) } }, _sum: { amount: true } });
      return -(r._sum.amount ?? 0);
    });
    const monthlyFree = this.pricing.aiMonthlyCredits;
    const terms = this.billing.aiCreditTerms();
    return {
      /** Kendi anahtarıyla çalışan hesapta satın alma gizlenir. */
      hidden: !!ownKey,
      canBuy: access.isOwner && terms.provider.enabled && !ownKey,
      owner: access.isOwner,
      provider: terms.provider,
      usage: { last30Days: used30, monthlyFree },
      recommended: recommendPack(used30, monthlyFree),
      packs: CREDIT_PACKS.map((p) => {
        const t = packTotals(p, terms.vatPercent);
        return { ...p, ...t, daysCovered: daysCovered(t.totalCredits, used30, monthlyFree) };
      }),
    };
  }

  @Get('purchases')
  @RequirePermission('AI_MANAGE')
  purchases(@CurrentAccess() access: Access) {
    return this.billing.aiCreditPurchases(access);
  }

  @Post('purchase')
  @RequirePermission('AI_MANAGE')
  async buy(@CurrentAccess() access: Access, @Body() dto: BuyCreditsDto) {
    if (!access.isOwner) throw new ForbiddenException('Kredi satın almayı yalnız hesap sahibi yapabilir.');
    if (await this.ownKeys.activeInfo(access)) {
      throw new ForbiddenException('Hesap kendi yapay zekâ anahtarıyla çalışıyor; kredi düşmediği için satın alma kapalı.');
    }
    return this.billing.buyAiCredits(access, dto.pack, dto.expectedTotalKurus);
  }
}
