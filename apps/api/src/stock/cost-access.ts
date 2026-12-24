/**
 * Reçete ve malzeme maliyetini kim görür: stok ekranlarıyla aynı kural
 * (stok değerini gören ya da stoku yöneten). Satış yetkisi maliyet göstermez;
 * satış ve kasa yanıtları maliyeti bu denetimden geçirerek verir.
 */
import type { Access, BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';

export const COST_READERS = ['STOCK_VIEW', 'STOCK_MANAGE'] as const;

export const COST_PERMISSION_NOTE = 'Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.';

const seesBranchCost = (access: Access, b: BranchRef) => COST_READERS.some((p) => access.coversBranch(p, b));

/** Rapor: kapsadığı bütün şubelerde maliyet yetkisi gerekir. */
export const seesCost = (access: Access, branches: BranchRef[]): boolean => access.isOwner || branches.every((b) => seesBranchCost(access, b));

/** Reçete işletmenindir: şubelerinden birinde yetkisi olan reçete ekranında maliyeti görür; ürün kartı da öyle. */
export const seesRecipeCost = (access: Access, branches: BranchRef[]): boolean => access.isOwner || branches.some((b) => seesBranchCost(access, b));

/**
 * Depo transferinin fiyatı: iki taraftan birinde maliyet yetkisi yeter. Şube
 * müdürü başka şubeye kendi gönderdiği malın tutarını görmeyi sürdürür.
 */
export const seesTransferCost = (access: Access, t: { sourceBranchId: string; sourceBusinessId: string; targetBranchId: string; targetBusinessId: string }): boolean =>
  seesRecipeCost(access, [{ id: t.sourceBranchId, businessId: t.sourceBusinessId }, { id: t.targetBranchId, businessId: t.targetBusinessId }]);

/** İşletmenin (verilmezse hesabın) bütün şubeleri, arşivdekiler dahil: maliyet denetiminin kapsamı. */
export const costBranches = (tx: Tx, businessId?: string): Promise<BranchRef[]> => tx.branch.findMany({ where: businessId ? { businessId } : {}, select: { id: true, businessId: true } });

/** İşlem geçmişinde stok maliyeti taşıyan alanlar. Miktar ve ad alanları kalır. */
const AUDIT_COST_KEYS = ['unitCost', 'previousCost', 'unitCostBefore', 'unitCostAfter', 'cost', 'diffAmount', 'totalAmount', 'grandTotal', 'valueBefore', 'priceDeviations', 'extraCostChanges', 'priceChanges', 'markupBp'];

/** İşlem kaydının ayrıntısı; stok, üretim ve satın alma kaydından maliyet alanları çıkarılarak. */
export function auditMetaWithoutCost<T>(action: string, meta: T): T {
  if (!/^(stock|production|purchase)\./.test(action) || !meta || typeof meta !== 'object' || Array.isArray(meta)) return meta;
  // Transfer düzeltmesinde önceki ve sonraki tutar, fiyat kuralında önceki oran bu adlarla yazılır; öteki kayıtlarda miktardır.
  const hidden = action === 'stock.transfer_updated' || action.startsWith('stock.transfer_price_rule_') ? [...AUDIT_COST_KEYS, 'before', 'after'] : AUDIT_COST_KEYS;
  return Object.fromEntries(Object.entries(meta).filter(([k]) => !hidden.includes(k))) as T;
}

/** Adisyon olayının içeriği; yetkisi olmayana ikramda saklanan reçete maliyeti çıkarılarak. */
export function eventPayloadFor<T>(type: string, payload: T, showCost: boolean): T {
  if (showCost || !payload || typeof payload !== 'object' || (type !== 'TREAT' && type !== 'UNTREAT')) return payload;
  const { cost: _cost, ...rest } = payload as Record<string, unknown>;
  if (rest.from && typeof rest.from === 'object') {
    const { cost: _from, ...from } = rest.from as Record<string, unknown>;
    rest.from = from;
  }
  return rest as T;
}
