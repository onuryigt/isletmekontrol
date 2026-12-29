/**
 * Excel ile yeni ürün içe aktarma: başlık eşleme, satır çıkarma ve sunucu
 * yanıtının türleri. Dosya tarayıcıda okunur; sunucuya yalnız satırlar gider.
 */
import { LANGS } from '../../../lib/posCatalog';
import type { Cell, Table } from '../../../lib/sheet';
import { t, tx } from '../../../i18n';

export type ProductColumn = 'category' | 'subCategory' | 'name' | 'code' | 'barcode' | 'extraBarcodes' | 'unit' | 'price' | 'tax' | 'description';

export const PRODUCT_COLUMN_LABEL: Record<ProductColumn, string> = {
  category: tx('Kategori'),
  subCategory: tx('Alt kategori'),
  name: tx('Ürün'),
  code: tx('Kod'),
  barcode: tx('Barkod'),
  extraBarcodes: tx('Ek barkodlar'),
  unit: tx('Birim'),
  price: tx('Fiyat (TL)'),
  tax: tx('KDV (%)'),
  description: tx('Açıklama'),
};

const fold = (s: string) =>
  s
    .toLocaleLowerCase('tr')
    .replace(/[ıi̇]/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Başlık kalıpları (Türkçe harfler sadeleştirilmiş, küçük harf). Sıra önemlidir: "Alt kategori" "Kategori"den önce. */
const HEADERS: [ProductColumn, RegExp][] = [
  ['subCategory', /^(alt kategori|alt grup|subcategory|sub category)$/],
  ['category', /^(kategori|ust kategori|satis kategorisi|kategori adi|grup|category)$/],
  ['name', /^(urun|urun adi|ad|adi|urun ismi|isim|name|product|item)$/],
  ['code', /^(kod|kisa kod|urun kodu|stok kodu|plu|sku|code)$/],
  ['extraBarcodes', /^(ek barkodlar|ek barkod|diger barkodlar|extra barcodes)$/],
  ['barcode', /^(barkod|barkod no|barkodu|barcode|ean)$/],
  ['unit', /^(birim|satis birimi|unit)$/],
  ['price', /^(fiyat|fiyat tl|fiyati|satis fiyati|kdv dahil fiyat|fiyat kdv dahil|price|tutar)$/],
  ['tax', /^(kdv|kdv orani|kdv yuzde|kdv %|vergi|vergi orani|tax|vat)$/],
  // Menü açıklaması (QR menü ve kioskta ürünün altında görünür).
  ['description', /^(aciklama|urun aciklamasi|menu aciklamasi|tanim|description)$/],
];

export type ProductMapping = Partial<Record<ProductColumn, number>>;

/** Başlık satırını sütunlara eşler; her sütun bir kez kullanılır. */
export function mapProductHeaders(headers: Cell[]): ProductMapping {
  const out: ProductMapping = {};
  const keys = headers.map((h) => fold(h === null ? '' : String(h)));
  for (const [col, re] of HEADERS) {
    const i = keys.findIndex((k, idx) => k !== '' && re.test(k) && !Object.values(out).includes(idx));
    if (i >= 0) out[col] = i;
  }
  return out;
}

/** Dışa aktarılan dosyadaki dil sütunları: "Ürün (de)", "Açıklama (de)". Tanınmayan dil atlanır. */
export function productTextColumns(headers: Cell[]): { index: number; field: 'nameI18n' | 'descriptionI18n'; lang: string; label: string }[] {
  return headers.flatMap((h, index) => {
    const m = /^\s*(.+?)\s*\((\w\w)\)\s*$/u.exec(String(h ?? ''));
    const lang = m && LANGS.find((l) => l === m[2].toLowerCase());
    const col = m && (['name', 'description'] as const).find((c) => HEADERS.some(([k, re]) => k === c && re.test(fold(m[1]))));
    return lang && col ? [{ index, field: col === 'name' ? 'nameI18n' as const : 'descriptionI18n' as const, lang, label: `${t(PRODUCT_COLUMN_LABEL[col])} (${lang})` }] : [];
  });
}

/** Eksik zorunlu sütun: Ürün, Fiyat ve Kategori. */
export function productMappingProblem(m: ProductMapping): string | null {
  const missing = (['name', 'price', 'category'] as ProductColumn[]).filter((c) => m[c] === undefined).map((c) => `"${t(PRODUCT_COLUMN_LABEL[c])}"`);
  if (!missing.length) return null;
  return (missing.length > 1 ? t('Dosyada {sutunlar} sütunları yok. Örnek dosyadaki başlıkları kullanın.', { sutunlar: missing.join(', ') }) : t('Dosyada {sutun} sütunu yok. Örnek dosyadaki başlıkları kullanın.', { sutun: missing.join(', ') }));
}

export interface ProductImportRow {
  row: number;
  category?: string | null;
  subCategory?: string | null;
  name?: string | null;
  code?: string | null;
  barcode?: string | null;
  extraBarcodes?: string | null;
  unit?: string | null;
  price?: string | number | null;
  taxPercent?: string | number | null;
  description?: string | null;
  /** Dil → metin; yalnız dolu hücreler. */
  nameI18n?: Record<string, string>;
  descriptionI18n?: Record<string, string>;
}

const cellText = (c: Cell | undefined) => (c === null || c === undefined ? null : String(c).trim() || null);
const cellValue = (c: Cell | undefined) => (typeof c === 'number' ? c : cellText(c));

/** Tablo (ilk satır başlık) → satırlar. `row` dosyadaki satır numarasıdır; boş satırlar atlanır. */
export function productImportRows(table: Table, m: ProductMapping): ProductImportRow[] {
  const out: ProductImportRow[] = [];
  const texts = productTextColumns(table[0] ?? []);
  table.slice(1).forEach((r, i) => {
    if (!r.some((c) => c !== null && String(c).trim() !== '')) return;
    const get = (col: ProductColumn) => (m[col] === undefined ? undefined : r[m[col]!]);
    const row: ProductImportRow = { row: i + 2 };
    for (const col of ['category', 'subCategory', 'name', 'code', 'barcode', 'extraBarcodes', 'unit', 'description'] as const) {
      // Kod ve barkod hücresi sayı olarak okunabilir (ör. 8690000000017): metne çevrilir.
      if (m[col] !== undefined) row[col] = cellText(get(col));
    }
    if (m.price !== undefined) row.price = cellValue(get('price'));
    if (m.tax !== undefined) row.taxPercent = cellValue(get('tax'));
    for (const { index, field, lang } of texts) {
      const text = cellText(r[index]);
      if (text) row[field] = { ...row[field], [lang]: text };
    }
    out.push(row);
  });
  return out;
}

/** Örnek dosya (CSV, Excel'de açılır). */
export const SAMPLE_CSV =
  '\uFEFF' +
  [
    tx('Kategori;Alt kategori;Ürün;Kod;Barkod;Ek barkodlar;Birim;Fiyat (TL);KDV (%);Açıklama'),
    tx('Kahveler;;Americano;AME;;;adet;75,50;10;Espresso ve sıcak su'),
    tx('Kahveler;Soğuk kahveler;Buzlu latte;;;;adet;90;10;'),
    tx('İçecekler;Meşrubat;Kola;;8690000000017;;adet;40;20;'),
    tx('Şarküteri;;Beyaz peynir;;;;kg;320;1;'),
  ].join('\r\n') +
  '\r\n';

/** POST /pos/menu/items-import yanıtı. */
export interface ProductImportResult {
  summary: { create: number; exists: number; errors: number; newCategories: number };
  rows: {
    row: number;
    status: 'create' | 'exists' | 'error';
    name: string | null;
    category: string | null;
    newCategory: boolean;
    price: number | null;
    taxRateBp: number | null;
    unit: 'PIECE' | 'KG' | null;
    message: string | null;
  }[];
  newCategories: { name: string; parent: string | null }[];
  created: number;
  categoriesCreated: number;
}
