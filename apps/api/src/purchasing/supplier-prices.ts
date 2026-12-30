/**
 * Tedarikçi fiyatları: anlaşma ya da süreli teklif. Aynı tedarikçi ve üründe
 * bir günde birden çok kayıt geçerliyse en son başlayan sayılır; böylece süreli
 * bir teklif bitince önceki anlaşma kendiliğinden geri gelir.
 */
import type { Tx } from '../db/prisma.service';
import { convertUnitPrice, Dec, dec, ImportCell, parseNumberCell, UnitRef } from '../stock/stock';

export interface SupplierPriceRow {
  id: string;
  supplierId: string;
  productId: string;
  unitId: string;
  /** `unitId` birimi başına KDV hariç kuruş. */
  unitPrice: Dec;
  validFrom: Date;
  validTo: Date | null;
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const covers = (r: SupplierPriceRow, day: string) => dayOf(r.validFrom) <= day && (!r.validTo || dayOf(r.validTo) >= day);

/** Kayıtlardan güne göre geçerli fiyatı bulur. */
export class PriceBook<T extends SupplierPriceRow = SupplierPriceRow> {
  private readonly byProduct = new Map<string, T[]>();

  constructor(rows: readonly T[]) {
    for (const r of [...rows].sort((a, b) => b.validFrom.getTime() - a.validFrom.getTime())) this.byProduct.set(r.productId, [...(this.byProduct.get(r.productId) ?? []), r]);
  }

  /** Tedarikçinin üründe o gün geçerli fiyatı. */
  on(supplierId: string, productId: string, day: string): T | null {
    return this.byProduct.get(productId)?.find((r) => r.supplierId === supplierId && covers(r, day)) ?? null;
  }

  /** Ürünün o gün geçerli fiyatları, tedarikçi başına bir tane. */
  offers(productId: string, day: string): T[] {
    const seen = new Set<string>();
    return (this.byProduct.get(productId) ?? []).filter((r) => covers(r, day) && !seen.has(r.supplierId) && !!seen.add(r.supplierId));
  }
}

export async function loadPriceBook(tx: Tx, where: { businessIds: string[]; supplierIds?: string[]; productIds?: string[] }): Promise<PriceBook> {
  if (!where.businessIds.length || where.supplierIds?.length === 0 || where.productIds?.length === 0) return new PriceBook([]);
  return new PriceBook(
    await tx.supplierPrice.findMany({
      where: {
        businessId: { in: where.businessIds },
        archivedAt: null,
        ...(where.supplierIds ? { supplierId: { in: [...new Set(where.supplierIds)] } } : {}),
        ...(where.productIds ? { productId: { in: [...new Set(where.productIds)] } } : {}),
      },
      select: { id: true, supplierId: true, productId: true, unitId: true, unitPrice: true, validFrom: true, validTo: true },
    }),
  );
}

/** Fiyatı istenen birime çevirir; birim ailesi tutmuyorsa null. */
export function priceIn(row: Pick<SupplierPriceRow, 'unitId' | 'unitPrice'>, units: ReadonlyMap<string, UnitRef>, unitId: string): Dec | null {
  const from = units.get(row.unitId);
  const to = units.get(unitId);
  return from && to && from.family === to.family ? convertUnitPrice(row.unitPrice, from, to) : null;
}

/** Tedarikçinin fiyat listesi dosyasının sütunları (şablonla aynı sıra ve başlıklar). */
export const PRICE_COLUMNS = [
  { key: 'code', header: 'Stok kodu' },
  { key: 'supplierCode', header: 'Tedarikçi ürün kodu' },
  { key: 'barcode', header: 'Barkod' },
  { key: 'name', header: 'Ürün adı' },
  { key: 'unit', header: 'Birim' },
  { key: 'unitPrice', header: 'Birim fiyat (TL, KDV hariç)' },
  { key: 'note', header: 'Not' },
] as const;

/** Fiyat hücresi (TL) kuruşa çevrilir, kuruşun dört ondalığı korunur: "1.250" bin iki yüz elli liradır. */
export function priceCell(v: ImportCell): Dec | null | 'invalid' {
  const text = typeof v === 'string' ? v.replace(/₺|TRY|TL/gi, '').trim() : v;
  const n = parseNumberCell(typeof text === 'string' && /^[1-9]\d{0,2}(\.\d{3})+$/.test(text) ? text.replace(/\./g, '') : text);
  if (n === null || n === 'invalid') return n;
  const kurus = n.mul(100).toDecimalPlaces(4);
  return kurus.gt(0) && kurus.lte(2_147_483_647) ? kurus : 'invalid';
}

export interface ComparedOffer {
  supplierId: string;
  /** Stok birimi başına kuruş; çevrilemiyorsa null. */
  basePrice: number | null;
  best: boolean;
  /** En ucuza göre fark (yüzde, bir ondalık). */
  diffPct: number | null;
}

/** Teklifleri ortak birim fiyatıyla sıralar. Eşit en ucuzların hepsi `best` olur. */
export function rankOffers<T extends { supplierId: string; basePrice: Dec | null }>(offers: readonly T[]): (Omit<T, 'basePrice'> & ComparedOffer)[] {
  const priced = offers.filter((o) => o.basePrice);
  const best = priced.reduce<Dec | null>((m, o) => (!m || o.basePrice!.lt(m) ? o.basePrice : m), null);
  return offers
    .map((o) => ({
      ...o,
      basePrice: o.basePrice && Number(o.basePrice),
      best: !!best && !!o.basePrice?.eq(best),
      diffPct: best?.gt(0) && o.basePrice ? Number(o.basePrice.sub(best).div(best).mul(100).toDecimalPlaces(1)) : null,
    }))
    .sort((a, b) => (a.basePrice === null ? 1 : b.basePrice === null ? -1 : a.basePrice - b.basePrice));
}

export interface AgreementWarning {
  lineId: string;
  productName: string;
  supplierPriceId: string;
  /** Kalemin birimi başına kuruş (KDV hariç, iskontolar düşülmüş). */
  unitNet: number;
  agreedUnitPrice: number;
  unit: string;
  overPct: number;
  /** Kalemde fazladan ödenen tutar (kuruş). */
  overAmount: number;
  validFrom: string;
  validTo: string | null;
}

interface InvoiceLineRef {
  id: string;
  productName: string;
  quantity: Dec | number;
  net: number;
  discountShare: number;
  stockProductId: string | null;
  stockUnitId: string | null;
}

/** Satır tutarları kuruşa yuvarlandığı için bu kadar fark anlaşmadan yüksek sayılmaz. */
const ROUNDING = 1;

/** Alış faturasında, belge gününde geçerli anlaşma fiyatından pahalı kalemler. */
export async function agreementWarnings(tx: Tx, inv: { businessId: string; partyId: string | null; documentDate: Date; kind: string; isReturn: boolean }, lines: readonly InvoiceLineRef[]): Promise<AgreementWarning[]> {
  const cards = lines.map((l) => l.stockProductId).filter((x): x is string => !!x);
  if (inv.kind !== 'PURCHASE' || inv.isReturn || !inv.partyId || !cards.length) return [];
  const book = await loadPriceBook(tx, { businessIds: [inv.businessId], supplierIds: [inv.partyId], productIds: cards });
  const day = dayOf(inv.documentDate);
  const agreed = lines.flatMap((line) => {
    const price = line.stockProductId ? book.on(inv.partyId!, line.stockProductId, day) : null;
    return price ? [{ line, price }] : [];
  });
  if (!agreed.length) return [];
  const products = new Map((await tx.stockProduct.findMany({ where: { id: { in: cards } }, select: { id: true, unitId: true } })).map((p) => [p.id, p.unitId]));
  const units = new Map((await tx.stockUnit.findMany({ select: { id: true, abbreviation: true, family: true, ratio: true } })).map((u) => [u.id, u]));
  return agreed.flatMap(({ line, price }) => {
    const from = units.get(price.unitId);
    const to = units.get(line.stockUnitId ?? products.get(line.stockProductId!) ?? '');
    const quantity = dec(line.quantity);
    if (!from || !to || from.family !== to.family || quantity.lte(0)) return [];
    const paid = dec(line.net - line.discountShare);
    // Yuvarlanmış birim fiyat değil tam oran: gramla yazılan büyük miktarda kuruş artığı fark sanılmasın.
    const expected = quantity.mul(price.unitPrice).mul(to.ratio).div(from.ratio);
    const over = paid.sub(expected);
    // Faturaya birim fiyat en çok iki ondalıkla yazılır; anlaşmanın o hanelere yuvarlanmış hali pahalı değildir.
    const agreedUnit = expected.div(quantity);
    const step = agreedUnit.toDecimalPlaces(2).sub(agreedUnit).abs().mul(quantity);
    if (over.lte(step.add(ROUNDING))) return [];
    return [
      {
        lineId: line.id,
        productName: line.productName,
        supplierPriceId: price.id,
        unitNet: Number(paid.div(quantity).toDecimalPlaces(4)),
        agreedUnitPrice: Number(agreedUnit.toDecimalPlaces(4)),
        unit: to.abbreviation,
        overPct: Number(over.div(expected).mul(100).toDecimalPlaces(1)),
        overAmount: Math.round(Number(over)),
        validFrom: dayOf(price.validFrom),
        validTo: price.validTo && dayOf(price.validTo),
      },
    ];
  });
}
