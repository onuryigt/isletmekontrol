import { ConflictException } from '@nestjs/common';
import type { Tx } from '../db/prisma.service';
import { getModule, type ModuleKey } from '../modules/modules';
import { BillingAmountError, quote, validatePricing, type BillingPeriodKey, type PricingConfig } from './pricing';
import { tmsg } from '../i18n/msg';

interface Row {
  revision: number;
  updatedAt: Date | null;
  closed: string[];
  pricing: Partial<Pick<PricingConfig, 'singleBranchMonthlyKurus' | 'multiBranchMonthlyKurus' |
    'extraBranchMonthlyKurus' | 'yearlyFreeMonths' | 'modulePricesKurus'>>;
}

// Always take one coherent snapshot inside the transaction preparing the
// payment. There is no mutable in-process singleton or cross-node cache.
export async function marketTariff(tx: Tx, base: PricingConfig) {
  const [row] = await tx.$queryRaw<Row[]>`SELECT revision, updated_at AS "updatedAt", pricing, closed
    FROM platform_market_tariff WHERE singleton`;
  if (!row) throw new Error('Market tarifesi bulunamadı.');
  const pricing = validatePricing({
    ...base, ...row.pricing,
    modulePricesKurus: { ...base.modulePricesKurus, ...row.pricing.modulePricesKurus },
  });
  return { ...row, pricing };
}

export type Tariff = Awaited<ReturnType<typeof marketTariff>>;

export function assertOnSale(tariff: Tariff, added: readonly ModuleKey[]) {
  const blocked = added.find(key => tariff.closed.includes(key));
  if (blocked) throw new ConflictException(tmsg('{module} yeni satışlara kapalı.', { module: getModule(blocked)!.label }));
}

export function assertCurrentTariff(tariff: Tariff, revision = 0) {
  if (tariff.revision !== revision) {
    throw new ConflictException('Market tarifesi değişti. Sayfayı yenileyip tutarı yeniden kontrol edin.');
  }
}

// A publication and the creation of a payment/scheduled renewal must not race.
// Shared readers never wait for one another. Do not hold these locks over provider I/O.
export async function purchaseTariff(tx: Tx, base: PricingConfig) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(110723, 1)::text`;
  return marketTariff(tx, base);
}

export async function validateRenewalAmounts(tx: Tx, next: PricingConfig) {
  const shapes = await tx.$queryRaw<{branches:number; period:BillingPeriodKey; modules:ModuleKey[]}[]>`
    SELECT * FROM market_renewal_shapes()`;
  try {
    for (const shape of shapes) quote(next, shape.branches, shape.period, shape.modules);
  } catch (error) {
    if (!(error instanceof BillingAmountError)) throw error;
    throw new ConflictException('Bu tarife, mevcut veya ödeme bekleyen bir aboneliğin yenilemesinde KDV dahil 21.474.836,47 TL fatura sınırını aşıyor. Fiyatları veya yıllık indirimi düzenleyin.');
  }
}
