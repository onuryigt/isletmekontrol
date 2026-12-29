import { BadRequestException, Body, ConflictException, Controller, Get, Header, Inject, Put } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsObject, IsString, Length, Max, Min, ValidateIf, ValidateNested,
} from 'class-validator';

import { BILLING_PRICING } from '../billing/branch-limit';
import { assertCurrentTariff, marketTariff, validateRenewalAmounts, type Tariff } from '../billing/market-tariff';
import { quote, type PricingConfig } from '../billing/pricing';
import { PrismaService } from '../db/prisma.service';
import { MARKET_INTEGRATIONS, MARKET_VERSION, marketRequirements } from '../modules/market';
import { MODULE_KEYS, MODULES, moduleCategoryLabel, isModuleKey, isStandardModule } from '../modules/modules';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';

const keys = [...MODULE_KEYS, ...MARKET_INTEGRATIONS.map(i => i.key)];
const maxPrice = 10_000_000;

class MarketItem {
  @IsString() @Length(1, 80) key!: string;
  @IsBoolean() open!: boolean;
  @ValidateIf((_, value) => value !== null)
  @IsInt() @Min(0) @Max(maxPrice) monthlyKurus!: number | null;
}

class PublishMarket {
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(12, 300) reason!: string;
  @IsInt() @Min(1) @Max(maxPrice) singleBranchMonthlyKurus!: number;
  @IsInt() @Min(1) @Max(maxPrice) multiBranchMonthlyKurus!: number;
  @IsInt() @Min(1) @Max(maxPrice) extraBranchMonthlyKurus!: number;
  @IsInt() @Min(0) @Max(11) yearlyFreeMonths!: number;
  @IsArray() @ArrayMinSize(keys.length) @ArrayMaxSize(keys.length)
  @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => MarketItem)
  items!: MarketItem[];
}

function editable(c: PricingConfig) {
  const { singleBranchMonthlyKurus, multiBranchMonthlyKurus, extraBranchMonthlyKurus, yearlyFreeMonths, modulePricesKurus } = c;
  return { singleBranchMonthlyKurus, multiBranchMonthlyKurus, extraBranchMonthlyKurus, yearlyFreeMonths, modulePricesKurus };
}

function catalog({ pricing, closed, revision, updatedAt }: Tariff) {
  const { modulePricesKurus, ...fields } = editable(pricing);
  return {
    revision, updatedAt, ...fields, vatPercent: pricing.vatPercent, multiBranchUpTo: pricing.multiBranchUpTo,
    items: [
      ...MODULES.map(({ key, label, category, description, requires }) => ({
        kind: 'module', key, label, description, requires, category: moduleCategoryLabel(category),
        status: 'available', version: MARKET_VERSION, standard: isStandardModule(key),
        open: isStandardModule(key) || !closed.includes(key), monthlyKurus: isStandardModule(key) ? 0 : modulePricesKurus[key],
      })),
      ...MARKET_INTEGRATIONS.map(({ key, label, category, description, status, version }) => ({
        kind: 'integration', key, label, category, description, status, version,
        requires: marketRequirements(key), monthlyKurus: null, open: !closed.includes(key),
      })),
    ],
  };
}

@Controller('platform/market')
export class PlatformMarketController {
  constructor(private readonly db: PrismaService, @Inject(BILLING_PRICING) private readonly base: PricingConfig) {}

  @Get()
  @PlatformOnly('OPERATIONS')
  @Header('Cache-Control', 'no-store')
  read(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.db.run({ userId: actor.userId }, async tx => {
      const tariff = await marketTariff(tx, this.base);
      await platformAudit(tx, actor.userId, { action: 'market.viewed', meta: { revision: tariff.revision } });
      return catalog(tariff);
    });
  }

  @Put()
  @PlatformOnly('ADMIN')
  @Header('Cache-Control', 'no-store')
  publish(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: PublishMarket) {
    const items = new Map(dto.items.map(item => [item.key, item]));
    const closed: string[] = [];
    const modulePricesKurus = { ...this.base.modulePricesKurus };
    for (const key of keys) {
      const item = items.get(key);
      if (!item) throw new BadRequestException('Katalog eksik veya yinelenen ürün var. Sayfayı yenileyin.');
      if (isModuleKey(key)) {
        if (item.monthlyKurus === null) throw new BadRequestException('Modül fiyatı gerekli.');
        // Standart modül temel ücrete dahildir: ne fiyatı olur ne satışı kapanır.
        if (isStandardModule(key)) {
          if (item.monthlyKurus !== 0 || !item.open) throw new BadRequestException('Standart abonelikteki modülün ayrı fiyatı olmaz ve satışı kapatılamaz.');
          modulePricesKurus[key] = 0;
          continue;
        }
        if (item.monthlyKurus < 1) throw new BadRequestException('Ek modülün fiyatı sıfır olamaz.');
        modulePricesKurus[key] = item.monthlyKurus;
      } else if (item.monthlyKurus !== null) {
        throw new BadRequestException('Entegrasyonlar bağlı oldukları modüle dahildir.');
      }
      if (!item.open) closed.push(key);
    }
    const { singleBranchMonthlyKurus, multiBranchMonthlyKurus, extraBranchMonthlyKurus, yearlyFreeMonths } = dto;
    const pricing = { singleBranchMonthlyKurus, multiBranchMonthlyKurus, extraBranchMonthlyKurus, yearlyFreeMonths, modulePricesKurus };
    const next = { ...this.base, ...pricing };
    quote(next, 1, 'YEARLY', MODULE_KEYS);
    quote(next, 10, 'YEARLY');

    return this.db.run({ userId: actor.userId }, async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(110723, 1)::text`;
      const prior = await marketTariff(tx, this.base);
      assertCurrentTariff(prior, dto.revision);
      await validateRenewalAmounts(tx, next);
      const count = await tx.$executeRaw`UPDATE platform_market_tariff
        SET pricing=${JSON.stringify(pricing)}::jsonb, closed=${closed}::text[],
            revision=revision+1, updated_at=clock_timestamp()
        WHERE singleton AND revision=${dto.revision}`;
      if (count !== 1) throw new ConflictException('Market değişti. Güncel tarifeyi yükleyip yeniden deneyin.');
      await platformAudit(tx, actor.userId, {
        action: 'market.published', reason: dto.reason, targetType: 'market',
        meta: {
          before: { revision: prior.revision, pricing: editable(prior.pricing), closed: prior.closed },
          after: { revision: prior.revision + 1, pricing, closed },
        },
      });
      return catalog(await marketTariff(tx, this.base));
    });
  }
}
