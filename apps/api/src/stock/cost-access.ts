/**
 * Reçete ve malzeme maliyetini kim görür: stok ekranlarıyla aynı kural
 * (stok değerini gören ya da stoku yöneten). Satış yetkisi maliyet göstermez;
 * satış ve kasa yanıtları maliyeti bu denetimden geçirerek verir.
 */
import type { Access, BranchRef } from '../access/access';

export const COST_READERS = ['STOCK_VIEW', 'STOCK_MANAGE'] as const;

export const COST_PERMISSION_NOTE = 'Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.';

const seesBranchCost = (access: Access, b: BranchRef) => COST_READERS.some((p) => access.coversBranch(p, b));

/** Rapor: kapsadığı bütün şubelerde maliyet yetkisi gerekir. */
export const seesCost = (access: Access, branches: BranchRef[]): boolean => access.isOwner || branches.every((b) => seesBranchCost(access, b));

/** Reçete işletmenindir: şubelerinden birinde yetkisi olan reçete ekranında maliyeti görür; ürün kartı da öyle. */
export const seesRecipeCost = (access: Access, branches: BranchRef[]): boolean => access.isOwner || branches.some((b) => seesBranchCost(access, b));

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
