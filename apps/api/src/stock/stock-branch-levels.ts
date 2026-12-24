/**
 * Şubeye özel kritik/azami seviye: kart değerinin şube bazında ezilmesi.
 *
 * Kural: şube satırındaki boş alan kart değerine düşer; 0 o şubede izlemeyi
 * kapatır. Kritik hesap yapan her yer (stok durumu, ürün listesi, genel bakış,
 * şube matrisi, şubeler geneli kritik liste, kritik bildirimi) etkin seviyeyi
 * bu dosyadaki yardımcılarla bulur.
 */
import type { Tx } from '../db/prisma.service';
import { Dec } from './stock';

export interface CardLevels {
  criticalLevel: Dec | null;
  maxLevel?: Dec | null;
}

export interface BranchOverride {
  criticalLevel: Dec | null;
  maxLevel: Dec | null;
  updatedByName?: string;
  updatedAt?: Date;
}

export type BranchLevelMap = Map<string, BranchOverride>;

export const levelKey = (branchId: string, productId: string) => `${branchId}|${productId}`;

/** Şube ezmelerini okur (anahtar: şube|ürün). Süzgeç verilmezse boş döner. */
export async function loadBranchLevels(tx: Tx, where: { productIds?: string[]; branchIds?: string[]; businessIds?: string[] }): Promise<BranchLevelMap> {
  if (where.productIds?.length === 0 || where.branchIds?.length === 0 || where.businessIds?.length === 0) return new Map();
  if (!where.productIds && !where.branchIds && !where.businessIds) return new Map();
  const rows = await tx.stockBranchLevel.findMany({
    where: {
      ...(where.productIds ? { productId: { in: where.productIds } } : {}),
      ...(where.branchIds ? { branchId: { in: where.branchIds } } : {}),
      ...(where.businessIds ? { businessId: { in: where.businessIds } } : {}),
    },
    select: { branchId: true, productId: true, criticalLevel: true, maxLevel: true, updatedByName: true, updatedAt: true },
  });
  return new Map(rows.map((r) => [levelKey(r.branchId, r.productId), { criticalLevel: r.criticalLevel, maxLevel: r.maxLevel, updatedByName: r.updatedByName, updatedAt: r.updatedAt }]));
}

export interface EffectiveLevels {
  /** İzlenen kritik seviye; izlenmiyorsa null. */
  critical: Dec | null;
  /** Azami seviye; yoksa null. */
  max: Dec | null;
  criticalSource: 'BRANCH' | 'CARD';
  maxSource: 'BRANCH' | 'CARD';
  /** Şube ezmesi kritik seviyeyi 0 yaparak izlemeyi kapattı mı? */
  monitoringOff: boolean;
}

/** Etkin seviye = şube ezmesi ?? kart değeri; 0 ya da boş "izlenmiyor" demektir. */
export function effectiveLevels(card: CardLevels, override?: BranchOverride | null): EffectiveLevels {
  const branchCritical = override?.criticalLevel ?? null;
  const branchMax = override?.maxLevel ?? null;
  const c = branchCritical ?? card.criticalLevel;
  const m = branchMax ?? card.maxLevel ?? null;
  return {
    critical: c && c.gt(0) ? c : null,
    max: m && m.gt(0) ? m : null,
    criticalSource: branchCritical !== null ? 'BRANCH' : 'CARD',
    maxSource: branchMax !== null ? 'BRANCH' : 'CARD',
    monitoringOff: branchCritical !== null && branchCritical.isZero(),
  };
}

/**
 * Kritik seviye ne kadar girilmiş: boş kritik listesi "stoklar yeterli" demek
 * değildir, seviyesi olmayan ürünün azaldığı bilinemez.
 */
export interface LevelCoverage {
  /** Bakılan ürün. */
  levelProductCount: number;
  /** Görünen şubelerin en az birinde kritik seviyesi izlenen ürün. */
  levelTrackedCount: number;
  /** Kritik seviyesi hiç girilmemiş ya da bulunduğu bir şubede eksik ürün (0 yazılıp izlemesi kapatılan sayılmaz). */
  levelMissingCount: number;
}

/** Bir ürünün seviyesi izleniyor mu, eksik mi. `carried`: şubede hareketi var. */
export function levelState(card: CardLevels, branches: { override?: BranchOverride | null; carried: boolean }[]): { tracked: boolean; missing: boolean } {
  const list = branches.map((b) => ({ carried: b.carried, level: b.override?.criticalLevel ?? card.criticalLevel }));
  // Görünen şube yoksa yalnız ürün kartına bakılır.
  if (!list.length) list.push({ carried: false, level: card.criticalLevel });
  return {
    tracked: list.some((b) => !!b.level && b.level.gt(0)),
    missing: list.some((b) => b.carried && b.level === null) || list.every((b) => b.level === null),
  };
}

export const levelCoverage = (states: { tracked: boolean; missing: boolean }[]): LevelCoverage => ({
  levelProductCount: states.length,
  levelTrackedCount: states.filter((s) => s.tracked).length,
  levelMissingCount: states.filter((s) => s.missing).length,
});

/** Kısayol: şubedeki etkin kritik seviye (izlenmiyorsa null). */
export const effectiveCritical = (map: BranchLevelMap, branchId: string, productId: string, card: CardLevels) => effectiveLevels(card, map.get(levelKey(branchId, productId))).critical;
