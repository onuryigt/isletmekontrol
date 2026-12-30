/**
 * Menüde olmayan ürün: kasiyer adını, fiyatını ve KDV'sini yazar. Katalog ürünü değildir; anahtarı menü
 * ürünleriyle çakışmaz, reçetesi aranmaz ve stoktan düşmez. Raporda yazılan adla görünür.
 */
import type { Tx } from '../db/prisma.service';
import { normKey } from '../sales/parse';

const PREFIX = 'pos:custom:';
export const CUSTOM_CATEGORY = 'Menü dışı ürün';

export const customItemKey = (name: string) => `${PREFIX}${normKey(name)}`.slice(0, 200);
export const isCustomItem = (item: { productKey?: string | null }) => !!item.productKey?.startsWith(PREFIX);
export const CUSTOM_KEY_LIKE = `${PREFIX}%`;

const LEGAL_RATES = [0, 100, 1000, 2000];
/** İşletmede seçilebilecek KDV oranları, küçükten büyüğe. */
export async function knownTaxRates(tx: Tx, businessId: string): Promise<number[]> {
  const [groups, items] = await Promise.all([
    tx.posTaxGroup.findMany({ where: { businessId }, select: { rateBp: true } }),
    tx.posMenuItem.findMany({ where: { businessId, archivedAt: null }, distinct: ['taxRateBp'], select: { taxRateBp: true } }),
  ]);
  return [...new Set([...LEGAL_RATES, ...groups.map((g) => g.rateBp), ...items.map((i) => i.taxRateBp)])].sort((a, b) => a - b);
}
/** Elle yazılan KDV oranı: yasal oranlar, KDV grupları ya da menüde kullanılan bir oran. */
export async function knownTaxRate(tx: Tx, businessId: string, rateBp: number) {
  return LEGAL_RATES.includes(rateBp)
    || !!(await tx.posTaxGroup.findFirst({ where: { businessId, rateBp }, select: { id: true } }))
    || !!(await tx.posMenuItem.findFirst({ where: { businessId, taxRateBp: rateBp, archivedAt: null }, select: { id: true } }));
}
