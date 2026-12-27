/**
 * POS-6: tartı barkodu (terazinin bastığı EAN-13 etiket).
 *
 * Biçim `PP CCCCC WWWWW K`:
 *  - PP: 27, 28 ya da 29 (mağaza içi önek),
 *  - CCCCC: 5 haneli ürün kodu (ürünün `code` alanı ya da barkodunun ilk 7 hanesi),
 *  - WWWWW: 27 ve 29'da gram, 28'de kuruş cinsinden fiyat,
 *  - K: EAN-13 denetim hanesi.
 *
 * Saf ayrıştırıcı (`parseWeighedBarcode`) ve adisyona eklemede kullanılan
 * çözücü (`resolveWeighedBarcode`): kesin eşleşen barkod varsa ona dokunmaz.
 */
import type { Tx } from '../../db/prisma.service';
import { effectivePrice } from '../catalog.service';
import { specialPrices } from '../delivery/channels';
import type { PricePlace } from '../price-lists/price-lists';

export const WEIGHED_BARCODE = /^2[789]\d{11}$/;

export interface WeighedBarcode {
  prefix: '27' | '28' | '29';
  /** 5 haneli ürün kodu (baştaki sıfırlarla). */
  itemCode: string;
  /** İlk 7 hane (önek + ürün kodu): ürün barkodu böyle tanımlanmış olabilir. */
  head: string;
  /** Gram (27, 29) ya da null. */
  grams: number | null;
  /** Kuruş (28) ya da null. */
  price: number | null;
}

/** EAN-13 denetim hanesi doğru mu. */
export function ean13Valid(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === Number(code[12]);
}

/** Tartı barkodunu ayrıştırır; biçim ya da denetim hanesi tutmazsa null. */
export function parseWeighedBarcode(code: string): WeighedBarcode | null {
  if (!WEIGHED_BARCODE.test(code) || !ean13Valid(code)) return null;
  const prefix = code.slice(0, 2) as WeighedBarcode['prefix'];
  const value = Number(code.slice(7, 12));
  if (!value) return null;
  return {
    prefix,
    itemCode: code.slice(2, 7),
    head: code.slice(0, 7),
    grams: prefix === '28' ? null : value,
    price: prefix === '28' ? value : null,
  };
}

/** Adisyona girecek miktar (kg, 3 ondalık). Fiyatlı barkodda fiyat / birim fiyat. */
export function weighedQuantity(w: WeighedBarcode, unitPrice: number): number | null {
  const q = w.grams !== null ? w.grams / 1000 : unitPrice > 0 ? w.price! / unitPrice : 0;
  const rounded = Math.round(q * 1000) / 1000;
  return rounded > 0 ? rounded : null;
}

/**
 * ADD_ITEM barkod yolu: barkod tartı barkoduysa ürün ve miktarı döner.
 * Barkodu birebir tanımlı ürün (ya da ek barkod) varsa null (normal yol).
 * Yalnız kilogramla satılan ürün eşleşir. Fiyatlı etikette miktar, kalemin gireceği fiyata bölünür:
 * müşteri etikette yazanı öder.
 */
export async function resolveWeighedBarcode(tx: Tx, businessId: string, branchId: string, barcode: string, channel: string, place: PricePlace): Promise<{ menuItemId: string; quantity: number } | null> {
  const w = parseWeighedBarcode(barcode);
  if (!w) return null;
  const exact =
    (await tx.posMenuItem.findFirst({ where: { businessId, barcode, archivedAt: null }, select: { id: true } })) ??
    (await tx.posMenuItemBarcode.findFirst({ where: { businessId, barcode }, select: { id: true } }));
  if (exact) return null;
  const codes = [...new Set([w.itemCode, String(Number(w.itemCode))])];
  const item = await tx.posMenuItem.findFirst({
    where: { businessId, archivedAt: null, saleUnit: 'KG', OR: [{ code: { in: codes } }, { barcode: w.head }, { barcode: { startsWith: w.head } }] },
    include: { prices: { where: { branchId } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], // sıra terazi dosyasıyla aynı: `scaleOwners`
  });
  if (!item) return null;
  const special = w.price === null ? undefined : (await specialPrices(tx, branchId, channel, place)).get(`item:${item.id}`);
  const quantity = weighedQuantity(w, special ?? effectivePrice(item, item.prices[0]).price);
  return quantity ? { menuItemId: item.id, quantity } : null;
}
