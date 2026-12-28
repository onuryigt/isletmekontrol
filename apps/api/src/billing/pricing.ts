/**
 * Fiyat ve abonelik kuralları. Bütün tutarlar kuruş cinsindendir (tam sayı),
 * KDV hariç saklanır ve ayrıca hesaplanır.
 *
 * Varsayılan değerler fiyat önerisinden gelir ve henüz kesinleşmemiştir.
 * Kod değiştirmeden ayarlamak için `BILLING_PRICING_JSON` ortam değişkenine
 * aşağıdaki alanlardan değişecek olanlar JSON olarak verilir, örneğin:
 *   BILLING_PRICING_JSON='{"singleBranchMonthlyKurus":109000,"trialDays":30}'
 * Değerler açılışta doğrulanır; hatalıysa uygulama başlamaz.
 *
 * Temel ücret (şube başına) personel yönetimini, satış ve kasayı ve satış
 * ekranını kapsar (standart modüller, src/modules/modules.ts). Öteki modüller
 * ayrıca, şube başına aylık ücretle satılır: `modulePricesKurus`, ör.
 *   BILLING_PRICING_JSON='{"modulePricesKurus":{"STOCK":34900}}'
 */
import { BadRequestException } from '@nestjs/common';
import { isStandardModule, MODULE_KEYS, ModuleKey } from '../modules/modules';

export type BillingPeriodKey = 'MONTHLY' | 'YEARLY';

export interface PricingConfig {
  currency: 'TRY';
  /** Tek şubeli hesabın aylık ücreti. */
  singleBranchMonthlyKurus: number;
  /** 2 ile `multiBranchUpTo` arası şubede, şube başına aylık ücret. */
  multiBranchMonthlyKurus: number;
  multiBranchUpTo: number;
  /** `multiBranchUpTo`'dan sonraki her şubenin aylık ücreti. */
  extraBranchMonthlyKurus: number;
  /** KDV oranı (yüzde). Fiyatlar KDV hariçtir. */
  vatPercent: number;
  /** Yıllık ödemede bedava ay sayısı (yıllık = aylık × (12 − bu)). */
  yearlyFreeMonths: number;
  /** Kayıtta verilen ücretsiz deneme süresi. */
  trialDays: number;
  /** Deneme süresinde açılabilecek en fazla etkin şube. */
  trialBranchLimit: number;
  /** Yenileme ödemesi alınamazsa salt okunura geçmeden önceki ek süre. */
  graceDays: number;
  /** Bir hesabın satın alabileceği en fazla şube (yanlış girişe karşı). */
  maxBranches: number;
  /** İsteğe bağlı modüllerin şube başına aylık ücreti (KDV hariç). */
  modulePricesKurus: Record<ModuleKey, number>;
  /**
   * Yapay zekâ modülü açık hesaba her ay verilen ücretsiz kredi (56. aşama).
   * Kullanılmayan kredi sonraki aya devretmez.
   */
  aiMonthlyCredits: number;
}

export const DEFAULT_PRICING: PricingConfig = {
  currency: 'TRY',
  singleBranchMonthlyKurus: 99_000,
  multiBranchMonthlyKurus: 79_000,
  multiBranchUpTo: 9,
  extraBranchMonthlyKurus: 59_000,
  vatPercent: 20,
  yearlyFreeMonths: 2,
  trialDays: 14,
  trialBranchLimit: 5,
  graceDays: 3,
  maxBranches: 500,
  // Öneri: kesin fiyatlar belirlenince BILLING_PRICING_JSON ile değişir.
  modulePricesKurus: { SALES: 0, BONUS: 19_000, POS_HUB: 39_000, FINANCE: 34_000, STOCK: 36_000, API_ACCESS: 19_000, LOYALTY: 29_000, AI: 24_000, POS: 0, QR: 19_000, CHANNELS: 19_000, RESERVATION: 19_000 },
  aiMonthlyCredits: 500,
};

const INT_FIELDS: (keyof PricingConfig)[] = [
  'singleBranchMonthlyKurus',
  'multiBranchMonthlyKurus',
  'multiBranchUpTo',
  'extraBranchMonthlyKurus',
  'vatPercent',
  'yearlyFreeMonths',
  'trialDays',
  'trialBranchLimit',
  'graceDays',
  'maxBranches',
  'aiMonthlyCredits',
];

export function validatePricing(c: PricingConfig): PricingConfig {
  for (const k of INT_FIELDS) {
    const v = c[k];
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
      throw new Error(`Fiyat ayarı hatalı: ${k} sıfır ya da pozitif bir tam sayı olmalı.`);
    }
  }
  if (c.currency !== 'TRY') throw new Error('Fiyat ayarı hatalı: şimdilik yalnızca TRY destekleniyor.');
  if (c.multiBranchUpTo < 1) throw new Error('Fiyat ayarı hatalı: multiBranchUpTo en az 1 olmalı.');
  if (c.yearlyFreeMonths > 11) throw new Error('Fiyat ayarı hatalı: yearlyFreeMonths en fazla 11 olabilir.');
  if (c.trialBranchLimit < 1 || c.maxBranches < 1) {
    throw new Error('Fiyat ayarı hatalı: şube sınırları en az 1 olmalı.');
  }
  const mp = c.modulePricesKurus as Record<string, unknown>;
  if (!mp || typeof mp !== 'object' || Array.isArray(mp)) throw new Error('Fiyat ayarı hatalı: modulePricesKurus bir nesne olmalı.');
  const unknownModules = Object.keys(mp).filter((k) => !(MODULE_KEYS as string[]).includes(k));
  if (unknownModules.length) throw new Error(`Fiyat ayarı hatalı: bilinmeyen modül ${unknownModules.join(', ')}.`);
  for (const k of MODULE_KEYS) {
    const v = mp[k];
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
      throw new Error(`Fiyat ayarı hatalı: modulePricesKurus.${k} sıfır ya da pozitif bir tam sayı olmalı.`);
    }
  }
  return c;
}

export function pricingFromEnv(env: NodeJS.ProcessEnv = process.env): PricingConfig {
  const raw = env.BILLING_PRICING_JSON;
  if (!raw) return { ...DEFAULT_PRICING };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('BILLING_PRICING_JSON geçerli bir JSON değil.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('BILLING_PRICING_JSON bir nesne olmalı.');
  }
  const unknownKeys = Object.keys(parsed).filter((k) => !(k in DEFAULT_PRICING));
  if (unknownKeys.length) throw new Error(`BILLING_PRICING_JSON bilinmeyen alan: ${unknownKeys.join(', ')}`);
  const p = parsed as Partial<PricingConfig>;
  // Geçersiz listeyi yaymadan önce reddet. Aksi halde null, [] veya 0
  // sessizce varsayılan fiyatlarla satışa yol açar.
  const prices = p.modulePricesKurus;
  if (prices !== undefined && (!prices || typeof prices !== 'object' || Array.isArray(prices))) {
    throw new Error('Fiyat ayarı hatalı: modulePricesKurus bir nesne olmalı.');
  }
  return validatePricing({
    ...DEFAULT_PRICING,
    ...p,
    // Modül fiyatlarında yalnızca verilenler değişir.
    modulePricesKurus: { ...DEFAULT_PRICING.modulePricesKurus, ...(p.modulePricesKurus ?? {}) },
  });
}

/** KDV hariç aylık temel ücret (modüller hariç). */
export function monthlyNetKurus(c: PricingConfig, branches: number): number {
  if (!Number.isInteger(branches) || branches < 1) throw new RangeError('Şube sayısı en az 1 olmalı.');
  if (branches === 1) return c.singleBranchMonthlyKurus;
  if (branches <= c.multiBranchUpTo) return branches * c.multiBranchMonthlyKurus;
  return c.multiBranchUpTo * c.multiBranchMonthlyKurus + (branches - c.multiBranchUpTo) * c.extraBranchMonthlyKurus;
}

export function periodMonths(c: PricingConfig, period: BillingPeriodKey): number {
  return period === 'MONTHLY' ? 1 : 12 - c.yearlyFreeMonths;
}

export function vatOf(c: PricingConfig, netKurus: number): number {
  return Math.round((netKurus * c.vatPercent) / 100);
}

export class BillingAmountError extends BadRequestException {
  constructor() {
    super('KDV dahil abonelik tutarı fatura sınırını aşıyor. Şube sayısını, modülleri veya ödeme dönemini kontrol edin.');
  }
}

// Ödeme ve faturanın net, vergi ve toplam sütunları PostgreSQL integer.
// Tutarlar negatif olamadığından KDV dahil toplam tüm sütunları sınırlar.
function checkedTaxKurus(c: PricingConfig, net: number): number {
  const tax = vatOf(c, net);
  const total = net + tax;
  if (!Number.isSafeInteger(total) || total > 2_147_483_647) {
    throw new BillingAmountError();
  }
  return tax;
}

/** Modülün şube başına aylık ücreti. Standart modüllerde kayıtlı eski tarife ne derse desin sıfırdır. */
export function modulePriceKurus(c: PricingConfig, module: ModuleKey): number {
  return isStandardModule(module) ? 0 : c.modulePricesKurus[module];
}

/** Bir modülün aylık ücreti (şube başı × şube sayısı). */
export function moduleMonthlyNetKurus(c: PricingConfig, module: ModuleKey, branches: number): number {
  return modulePriceKurus(c, module) * branches;
}

/** KDV hariç aylık toplam: temel ücret + seçili modüller. */
export function totalMonthlyNetKurus(c: PricingConfig, branches: number, modules: readonly ModuleKey[] = []): number {
  return monthlyNetKurus(c, branches) + [...new Set(modules)].reduce((sum, m) => sum + moduleMonthlyNetKurus(c, m, branches), 0);
}

export interface QuoteModuleLine {
  key: ModuleKey;
  perBranchMonthlyKurus: number;
  monthlyNetKurus: number;
}

export interface Quote {
  branches: number;
  period: BillingPeriodKey;
  modules: ModuleKey[];
  /** Şube başına düşen aylık ortalama (gösterim için, modüller dahil). */
  perBranchMonthlyKurus: number;
  /** Aylık temel ücret (modüller hariç). */
  baseMonthlyNetKurus: number;
  moduleLines: QuoteModuleLine[];
  /** Aylık toplam (temel + modüller). */
  monthlyNetKurus: number;
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  /** Yıllıkta aylık ödemeye göre kazanç (KDV hariç). */
  savingKurus: number;
  vatPercent: number;
  currency: 'TRY';
}

export function quote(c: PricingConfig, branches: number, period: BillingPeriodKey, modules: readonly ModuleKey[] = []): Quote {
  const ordered = MODULE_KEYS.filter((k) => modules.includes(k) && !isStandardModule(k));
  const base = monthlyNetKurus(c, branches);
  const monthly = totalMonthlyNetKurus(c, branches, ordered);
  const net = monthly * periodMonths(c, period);
  const tax = checkedTaxKurus(c, net);
  return {
    branches,
    period,
    modules: ordered,
    perBranchMonthlyKurus: Math.round(monthly / branches),
    baseMonthlyNetKurus: base,
    moduleLines: ordered.map((key) => ({
      key,
      perBranchMonthlyKurus: modulePriceKurus(c, key),
      monthlyNetKurus: moduleMonthlyNetKurus(c, key, branches),
    })),
    monthlyNetKurus: monthly,
    netKurus: net,
    taxKurus: tax,
    totalKurus: net + tax,
    savingKurus: period === 'YEARLY' ? monthly * 12 - net : 0,
    vatPercent: c.vatPercent,
    currency: c.currency,
  };
}

/** Dönem sonu: başlangıçtan 1 ay ya da 1 yıl sonra (ay sonları taşmaz: 31 Ocak → 28/29 Şubat). */
export function addPeriod(start: Date, period: BillingPeriodKey): Date {
  const months = period === 'MONTHLY' ? 1 : 12;
  const d = new Date(start.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/**
 * Dönem ortasında şube artırmanın ya da modül eklemenin farkı: yeni ve eski
 * dönem ücretinin farkı, dönemin kalan kısmı oranında (KDV hariç, kuruşa
 * yuvarlanır). Ücret düşüyorsa 0 (azaltma yenilemede geçerli olur).
 */
export function upgradeNetKurus(
  c: PricingConfig,
  args: {
    fromBranches: number;
    toBranches: number;
    fromModules?: readonly ModuleKey[];
    toModules?: readonly ModuleKey[];
    period: BillingPeriodKey;
    periodStart: Date;
    periodEnd: Date;
    now: Date;
  },
): number {
  const months = periodMonths(c, args.period);
  const target = totalMonthlyNetKurus(c, args.toBranches, args.toModules ?? []) * months;
  const diff = target - totalMonthlyNetKurus(c, args.fromBranches, args.fromModules ?? []) * months;
  if (diff <= 0) return 0;
  // Kalan dönem farkı tam dönemden küçüktür. İlk yenileme de faturalanabilmeli.
  checkedTaxKurus(c, target);
  const total = args.periodEnd.getTime() - args.periodStart.getTime();
  const left = Math.max(0, args.periodEnd.getTime() - Math.max(args.now.getTime(), args.periodStart.getTime()));
  if (total <= 0) return 0;
  // Yıllık tutar ile milisaniye çarpımı Number'ın tam sayı sınırını aşabilir.
  // Bölümden önce yarım dönem ekleyerek pozitif yarım kuruşu yukarı yuvarla.
  const duration = BigInt(total);
  return Number((BigInt(diff) * BigInt(left) + duration / 2n) / duration);
}
