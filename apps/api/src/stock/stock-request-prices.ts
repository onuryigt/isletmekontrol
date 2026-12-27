/**
 * Ürün talebinde görünen fiyat: talep bugün sevk edilse transfer satırına
 * yazılacak öneriyle aynı hesaptır (depo çiftinin kuralı, kartın şube fiyatı,
 * son maliyet). Saklanmaz; sevk edilince geçerli tutar transferindir.
 */
import type { Tx } from '../db/prisma.service';
import { convertUnitPrice, type Dec, num, splitPrice } from './stock';
import { transferLineTotal } from './stock-calc';
import { documentDay, iso, unitMap } from './stock-common';
import { loadPairRule, PRICE_CARD, suggestPrice, type TransferSide } from './stock-transfer-suggestions';

export const NO_PRICE = { unitPrice: null, exactUnitPrice: null, discountBp: null };

/** Kartların bugünkü önerilen fiyatı, istenen birimle. Fiyatı bilinmeyende alanlar boştur. */
export async function requestPrices(tx: Tx, supply: TransferSide, target: TransferSide, productIds: string[]) {
  const ids = [...new Set(productIds)];
  const { currency, timezone } = await tx.business.findUniqueOrThrow({ where: { id: supply.businessId }, select: { currency: true, timezone: true } });
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: supply.branchId }, select: { timezone: true } });
  const cards = new Map((await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { ...PRICE_CARD, unitId: true } })).map((c) => [c.id, c]));
  const rule = await loadPairRule(tx, supply, target, iso(documentDay(undefined, branch.timezone ?? timezone)), ids);
  const units = await unitMap(tx);
  const suggested = (productId: string, unitId?: string) => {
    const card = cards.get(productId);
    const s = card && suggestPrice(card, supply, target, rule);
    return s?.price ? { price: unitId ? convertUnitPrice(s.price, units.get(card!.unitId)!, units.get(unitId)!) : s.price, discountBp: s.discountBp } : null;
  };
  const shown = (s: { price: Dec; discountBp: number } | null) => {
    if (!s) return NO_PRICE;
    const { unitPrice, exactUnitPrice } = splitPrice(s.price);
    return { unitPrice, exactUnitPrice: num(exactUnitPrice), discountBp: s.discountBp };
  };
  return {
    currency,
    /** Kartın kendi birimiyle ya da verilen birimle. */
    of: (productId: string, unitId?: string) => shown(suggested(productId, unitId)),
    /** Satırların tutarı ve toplamı. Hiçbirinin fiyatı bilinmiyorsa toplam boştur. */
    lines(list: readonly { productId: string; unitId: string; quantity: Dec }[]) {
      const lines = list.map((l) => {
        const s = suggested(l.productId, l.unitId);
        return { productId: l.productId, ...shown(s), lineTotal: s ? transferLineTotal(l.quantity, s.price, s.discountBp) : null };
      });
      const priced = lines.filter((l) => l.lineTotal !== null);
      return {
        currency,
        total: priced.length ? priced.reduce((sum, l) => sum + l.lineTotal!, 0) : null,
        unpricedCount: list.filter((l, i) => lines[i].lineTotal === null && l.quantity.gt(0)).length,
        lines,
      };
    },
  };
}
