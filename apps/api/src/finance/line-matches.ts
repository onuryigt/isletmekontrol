/**
 * Fatura satırı eşleşmeleri (55. aşama): saf mantık.
 *
 * Bir eşleşme tedarikçinin faturasındaki satırı (adı, barkodu ya da kendi
 * ürün kodu) bir stok kartına, birime ve çarpana bağlar. Sıra: barkod,
 * tedarikçinin ürün kodu, satır adı. Her birinde tedarikçiye özel eşleşme
 * (VKN dolu) genel eşleşmeden (VKN boş: bütün tedarikçiler) önce gelir.
 */

/** Eşleşmeleri görmek ve yönetmek: fatura giren kişi. */
export const LINE_MATCH_PERMS = ['INVOICE_CREATE'] as const;

/** Satır adının karşılaştırma anahtarı: küçük harf, tek boşluk, noktalama yok. */
export function textKeyOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const key = value
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\p{L}\p{N}%.,]+/gu, ' ')
    .replace(/(?<!\d)[.,]|[.,](?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return key ? key.slice(0, 200) : null;
}

export const codeKeyOf = (value: string | null | undefined): string | null => {
  const v = (value ?? '').replace(/\s+/g, '').toUpperCase();
  return v ? v.slice(0, 60) : null;
};

export interface MatchRule {
  id: string;
  supplierTaxId: string | null;
  textKey: string | null;
  barcode: string | null;
  supplierCode: string | null;
  /** Doluysa kural yalnız bu carinindir (vergi numarası olmayan tedarikçi). */
  supplierPartyId?: string | null;
}

export interface LineKey {
  name: string;
  barcode?: string | null;
  code?: string | null;
}

export type MatchBasis = 'BARCODE' | 'CODE' | 'TEXT';

/** Satırın tedarikçisi: vergi numarası ve (biliniyorsa) cari kartı. */
export interface LineSupplier {
  taxId: string | null;
  partyId?: string | null;
}

/** Bütün tedarikçiler için geçerli kural. */
const isGeneric = (r: MatchRule) => r.supplierTaxId === null && !r.supplierPartyId;
const isOwn = (r: MatchRule, s: LineSupplier) => (!!s.taxId && r.supplierTaxId === s.taxId) || (!!s.partyId && r.supplierPartyId === s.partyId);

/** Satıra uyan eşleşme (yoksa null). Arşivlenmiş eşleşmeler önceden ayıklanmış olmalı. */
export function pickMatch<T extends MatchRule>(rules: T[], supplier: string | null | LineSupplier, line: LineKey): { rule: T; basis: MatchBasis } | null {
  const from: LineSupplier = supplier && typeof supplier === 'object' ? supplier : { taxId: supplier };
  const tries: [MatchBasis, keyof MatchRule, string | null][] = [
    ['BARCODE', 'barcode', codeKeyOf(line.barcode)],
    ['CODE', 'supplierCode', codeKeyOf(line.code)],
    ['TEXT', 'textKey', textKeyOf(line.name)],
  ];
  for (const [basis, field, value] of tries) {
    if (!value) continue;
    const hits = rules.filter((r) => r[field] === value);
    const rule = hits.find((r) => isOwn(r, from)) ?? hits.find(isGeneric);
    if (rule) return { rule, basis };
  }
  return null;
}

/**
 * Çarpanı satıra uygular: faturadaki 1 birim = çarpan x seçilen birim.
 * Miktar çarpılır, birim fiyat bölünür (kuruşun iki ondalığına yuvarlanır;
 * satır tutarı en çok birkaç kuruş oynar).
 */
export function applyMultiplier(quantity: number, unitPrice: number, multiplier: number): { quantity: number; unitPrice: number } {
  if (!Number.isFinite(multiplier) || multiplier <= 0 || multiplier === 1) return { quantity, unitPrice };
  return {
    quantity: Math.round(quantity * multiplier * 1000) / 1000,
    unitPrice: Math.round((unitPrice / multiplier) * 100) / 100,
  };
}

export interface ProductCandidate {
  id: string;
  name: string;
  code: string;
  barcodes?: string[];
}

/**
 * Tek aday önerisi: satır adına (ya da barkoduna) uyan tek stok kartı.
 * Önce barkod, sonra ad birebir; o da yoksa adın bütün kelimelerini içeren
 * tek kart. Birden fazla aday varsa öneri yapılmaz.
 */
export function suggestProduct(line: LineKey, products: ProductCandidate[]): ProductCandidate | null {
  const barcode = codeKeyOf(line.barcode);
  if (barcode) {
    const hits = products.filter((p) => (p.barcodes ?? []).some((b) => codeKeyOf(b) === barcode));
    if (hits.length === 1) return hits[0];
  }
  const code = codeKeyOf(line.code);
  if (code) {
    const hits = products.filter((p) => codeKeyOf(p.code) === code);
    if (hits.length === 1) return hits[0];
  }
  const key = textKeyOf(line.name);
  if (!key) return null;
  const exact = products.filter((p) => textKeyOf(p.name) === key);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const words = new Set(key.split(' ').filter((w) => w.length > 1));
  const contains = products.filter((p) => {
    const pk = textKeyOf(p.name);
    if (!pk) return false;
    const pw = pk.split(' ').filter((w) => w.length > 1);
    return pw.length > 0 && pw.every((w) => words.has(w));
  });
  return contains.length === 1 ? contains[0] : null;
}
