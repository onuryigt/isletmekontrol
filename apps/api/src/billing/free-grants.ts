/**
 * Ücretsiz süre: platform sahibi bir hesaba ya da tek şubeye, standart abonelik
 * veya bir ek modül için gün, ay ya da yıl tanımlar (HQ › müşteri sayfası).
 *
 *  - Standart abonelik: denemesi ya da ödemesi bitmiş hesap bu süre boyunca çalışır.
 *    Tek şubeye verildiyse yalnız o şubede satış yapılır.
 *  - Ek modül: abonelikte olmasa da açılır; tek şubeye verildiyse yalnız orada.
 *  - Ödeyen hesapta süreye denk gelen bölüm yenileme ücretinden düşer
 *    (`freeCreditKurus`), hepsi ücretsizse karttan çekim yapılmaz.
 *
 * Hak her istekte tarihe göre hesaplanır; bitişi işleyen ayrı bir iş yoktur.
 */
import type { Tx } from '../db/prisma.service';
import { isModuleKey, isStandardModule, MODULE_KEYS, STANDARD_MODULES, type ModuleKey } from '../modules/modules';
import { effectiveAccountState } from './account-state';
import { type BillingPeriodKey, modulePriceKurus, monthlyNetKurus, periodMonths, type PricingConfig, type Quote, vatOf } from './pricing';

export const FREE_UNITS = ['DAY', 'MONTH', 'YEAR'] as const;
export type FreeUnit = (typeof FREE_UNITS)[number];
export const FREE_LIMITS: Record<FreeUnit, number> = { DAY: 3660, MONTH: 120, YEAR: 10 };

export interface FreeGrant {
  branchId: string | null;
  /** Boşsa standart abonelik. */
  module: string | null;
  startsAt: Date;
  endsAt: Date;
}

/** Başlangıca gün, ay ya da yıl ekler; ay sonları taşmaz (31 Ocak + 1 ay → 28/29 Şubat). */
export function addFreePeriod(start: Date, amount: number, unit: FreeUnit): Date {
  const d = new Date(start.getTime());
  if (unit === 'DAY') {
    d.setUTCDate(d.getUTCDate() + amount);
    return d;
  }
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + amount * (unit === 'YEAR' ? 12 : 1));
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
}

export interface FreeRights {
  /** Hesabı şu an ayakta tutan ücretsiz standart süre mi (deneme ya da ödeme bitmiş)? */
  granted: boolean;
  /** Ücretsiz süreyle açılan ek modüller. */
  keys: ModuleKey[];
  /** Şubede kapalı kalacak modüller: ücretsiz süre o şubeyi kapsamıyor. */
  blockedIn: (branchId: string) => ModuleKey[];
}

/** Şu an süren tanımlardan hak ve şube sınırı (saf mantık). */
export function freeRights(grants: readonly FreeGrant[], base: { granted: boolean; all: boolean; bought: readonly string[] }, now: Date): FreeRights {
  const live = grants.filter((g) => g.startsAt <= now && g.endsAt > now);
  const scope = (module: string | null) => {
    const own = live.filter((g) => g.module === module);
    return { any: own.length > 0, everywhere: own.some((g) => !g.branchId), branches: new Set(own.map((g) => g.branchId)) };
  };
  // Denemede ve platformun elle açtığı hesapta zaten her şey açık.
  const keys = base.all ? [] : MODULE_KEYS.filter((k) => !isStandardModule(k) && !base.bought.includes(k) && scope(k).any);
  const standard = scope(null);
  const partial = keys.map((key) => ({ key, ...scope(key) })).filter((m) => !m.everywhere);
  return {
    granted: base.granted,
    keys,
    blockedIn: (branchId) => {
      // Satış geçmişi salt okunur hesapta da görünür; bu yüzden SALES kapanmaz, satış ekranı kapanır.
      if (base.granted && !standard.everywhere && !standard.branches.has(branchId)) return MODULE_KEYS.filter((k) => k !== 'SALES');
      return partial.filter((m) => !m.branches.has(branchId)).map((m) => m.key);
    },
  };
}

/** Hesabın ücretsiz hakları; süren tanım yoksa null (tanımlar hiç okunmaz). */
export async function loadFreeRights(tx: Tx, accountId: string, now: Date = new Date()): Promise<FreeRights | null> {
  const account = await tx.account.findUnique({
    where: { id: accountId },
    select: { status: true, trialEndsAt: true, accessEndsAt: true, trialDeniedReason: true, deletionScheduledFor: true, freeAccessFrom: true, freeAccessUntil: true, freeGrantsUntil: true },
  });
  if (!account?.freeGrantsUntil || account.freeGrantsUntil <= now) return null;
  const [grants, subscription] = await Promise.all([
    tx.accountFreeGrant.findMany({
      where: { accountId, revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now } },
      select: { branchId: true, module: true, startsAt: true, endsAt: true },
    }),
    tx.subscription.findUnique({ where: { accountId }, select: { modules: true } }),
  ]);
  const granted = !!effectiveAccountState(account, now).granted;
  return freeRights(grants, { granted, all: !granted && !subscription, bought: granted ? STANDARD_MODULES : subscription?.modules ?? [] }, now);
}

/** Aralıkların [from, to) içinde kapladığı süre (ms); üst üste binen bölüm bir kez sayılır. */
function covered(spans: readonly { startsAt: Date; endsAt: Date }[], from: number, to: number): number {
  let total = 0;
  let edge = from;
  for (const s of [...spans].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    const start = Math.max(edge, s.startsAt.getTime());
    const end = Math.min(to, s.endsAt.getTime());
    if (end <= start) continue;
    total += end - start;
    edge = end;
  }
  return total;
}

/**
 * Ücretin ücretsiz süreye denk gelen bölümü (KDV hariç kuruş). Temel ücret şube
 * başı ortalamayla bölünür; `from` dönem içinden verilirse yalnız kalan kısım sayılır.
 */
export function freeCreditKurus(
  c: PricingConfig,
  args: {
    grants: readonly FreeGrant[];
    /** Etkin şubeler; ücretli şube sayısı daha fazlaysa boş haklar yalnız hesap geneli tanımla düşer. */
    branchIds: readonly string[];
    branches: number;
    modules: readonly string[];
    period: BillingPeriodKey;
    periodStart: Date;
    periodEnd: Date;
    from?: Date;
  },
): number {
  const start = args.periodStart.getTime();
  const end = args.periodEnd.getTime();
  const from = Math.max(start, args.from?.getTime() ?? start);
  if (!args.grants.length || end <= start || from >= end) return 0;
  const slots = Array.from({ length: args.branches }, (_, i) => args.branchIds[i] ?? null);
  const share = (module: string | null) => {
    const own = args.grants.filter((g) => g.module === module);
    if (!own.length) return 0;
    return slots.reduce((sum, id) => sum + covered(own.filter((g) => !g.branchId || g.branchId === id), from, end), 0) / (end - start);
  };
  const months = periodMonths(c, args.period);
  let credit = (monthlyNetKurus(c, args.branches) / args.branches) * share(null);
  for (const k of new Set(args.modules)) if (isModuleKey(k)) credit += modulePriceKurus(c, k) * share(k);
  return Math.round(credit * months);
}

export async function billableGrants(tx: Tx, accountId: string, from: Date) {
  const account = await tx.account.findUnique({ where: { id: accountId }, select: { freeGrantsUntil: true } });
  if (!account?.freeGrantsUntil || account.freeGrantsUntil <= from) return { grants: [], branchIds: [] };
  const [grants, branches] = await Promise.all([
    tx.accountFreeGrant.findMany({ where: { accountId, revokedAt: null, endsAt: { gt: from } }, select: { branchId: true, module: true, startsAt: true, endsAt: true } }),
    tx.branch.findMany({ where: { archivedAt: null }, select: { id: true } }),
  ]);
  return { grants, branchIds: branches.map((b) => b.id) };
}

/** Yenileme teklifinden ücretsiz süreyi düşer. Kısmi kuruşta sıfırın altına inmez. */
export async function withFreeCredit(tx: Tx, accountId: string, c: PricingConfig, q: Quote, periodStart: Date, periodEnd: Date): Promise<Quote & { discountKurus: number }> {
  const { grants, branchIds } = await billableGrants(tx, accountId, periodStart);
  const discountKurus = Math.min(q.netKurus, freeCreditKurus(c, { grants, branchIds, branches: q.branches, modules: q.modules, period: q.period, periodStart, periodEnd }));
  const netKurus = q.netKurus - discountKurus;
  const taxKurus = vatOf(c, netKurus);
  return { ...q, discountKurus, netKurus, taxKurus, totalKurus: netKurus + taxKurus };
}

/** Bütün şubeleri kapsayan ücretsiz standart süre `from` anında sürüyorsa bittiği an; yoksa `from`. */
export async function freeUntil(tx: Tx, accountId: string, from: Date): Promise<Date> {
  const { grants } = await billableGrants(tx, accountId, from);
  let end = from;
  for (const g of grants.filter((x) => !x.module && !x.branchId).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    if (g.startsAt <= end && g.endsAt > end) end = g.endsAt;
  }
  return end;
}
