/**
 * POS-1b: satış kataloğu ekleri için saf yardımcılar (kg miktarı, toplu fiyat,
 * Excel başlık eşleme, kategori ağacı, ileri tarihli fiyat). Para kuralları
 * sunucudaki pos/money.ts ile aynıdır; tutarlar kuruş, KDV dahil.
 */
import { lineTotal, type MenuCategory, type SaleUnit } from './pos';
import { kurusOf } from './finance';
import type { Cell, Table } from './sheet';
import { categoryPath, descendants, MAX_CATEGORY_DEPTH, subtreeHeight } from './menuTree';
import { numberFormat, t as translate, tx } from '../i18n';

// ---- Satış birimi ve miktar ----

/** Ondalık miktarın en çok basamağı (sunucu Decimal(12,3)). */
export const KG_DECIMALS = 3;
/** Bir kalemde en çok miktar (sunucu üst sınırı). */
export const MAX_QUANTITY = 9999;

export const SALE_UNIT_LABEL: Record<SaleUnit, string> = { PIECE: tx('Adet'), KG: tx('Kilogram'), LODGING: tx('Konaklama') };

/**
 * Kg girişi → kilogram. "0,350" ve "0.35" → 0.35; "350 g" → 0.35;
 * "1,5 kg" → 1.5. En çok 3 ondalık; sıfır, eksi ve 9999 üstü geçersiz (null).
 */
export function parseKg(text: string): number | null {
  const raw = text.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
  if (!raw) return null;
  const m = /^(\d+(?:[.,]\d+)?)\s*(kg|gr|g)?$/.exec(raw);
  if (!m) return null;
  const [whole, frac = ''] = m[1].split(/[.,]/);
  const grams = m[2] === 'g' || m[2] === 'gr';
  if (grams) {
    // Gram: tam sayı olmalı (0,5 g anlamsız; 1 g = 0,001 kg).
    if (frac) return null;
    const g = Number(whole);
    return g > 0 && g / 1000 <= MAX_QUANTITY ? g / 1000 : null;
  }
  if (ambiguousMultiplier(m[1]) || frac.length > KG_DECIMALS) return null;
  const v = Number(`${whole}.${frac || '0'}`);
  if (!(v > 0) || v > MAX_QUANTITY) return null;
  return Math.round(v * 1000) / 1000;
}

/** Kg miktarı "0,350" (her zaman 3 ondalık). */
export const kgText = (q: number) => numberFormat({ minimumFractionDigits: KG_DECIMALS, maximumFractionDigits: KG_DECIMALS }).format(q);

/** Miktar gösterimi: kg ürününde "0,350 kg", adette "3". */
export function quantityText(q: number, unit: SaleUnit | undefined): string {
  return unit === 'KG' ? `${kgText(q)} kg` : numberFormat({ maximumFractionDigits: KG_DECIMALS }).format(q);
}

/** Satır tutarı ön izlemesi (sunucudaki lineTotal ile aynı: binde miktar, yarım kuruş yukarı). */
export const previewLineTotal = (unitPrice: number, quantity: number) => lineTotal(unitPrice, quantity);

// 1.500 hem bin beş yüz hem bir buçuk olabilir. Kararı kasiyere bırak.
export function ambiguousMultiplier(text: string) {
  return /^0*[1-9]\d*\.\d{3}$/.test(text.trim());
}

/** Tuşla yazılan belirsiz ağırlıkta yalnız satış sınırına uyan seçenekleri göster. */
export function weightChoices(text: string, limit: number): string[] {
  const value = text.trim().replace(/\s*kg$/i, '');
  if (!ambiguousMultiplier(value)) return [];
  return [value.replace('.', ''), value.replace('.', ',')].filter(choice => {
    const kg = parseKg(choice);
    return kg !== null && kg <= limit;
  });
}

/**
 * Toplu kalem girişindeki çarpan: "3" → 3, "0,250" → 0.25. Adet için tam sayı
 * 1–9999; ondalık (kg) en çok 3 basamak. Geçersizse null.
 */
export function parseMultiplier(text: string): number | null {
  const t = text.trim();
  if (ambiguousMultiplier(t) || !/^\d+([.,]\d{1,3})?$/.test(t)) return null;
  const v = Number(t.replace(',', '.'));
  return v > 0 && v <= MAX_QUANTITY ? Math.round(v * 1000) / 1000 : null;
}

/** Çarpan çipinin metni: "3 ×", "0,250 ×". */
export const multiplierText = (m: number) => `${Number.isInteger(m) ? String(m) : kgText(m)} ×`;

// ---- Toplu fiyat ----

/** "%10", "-5", "2,5" → yüzde (eksi olabilir, -90..1000). Geçersizse null. */
export function parsePercent(text: string): number | null {
  const t = text.trim().replace('%', '').replace(/[−–]/g, '-').replace(',', '.').trim();
  if (!/^[-+]?\d+(\.\d{1,2})?$/.test(t)) return null;
  const v = Number(t);
  return v >= -90 && v <= 1000 ? v : null;
}

/** Yuvarlama adımları (kuruş): yok, 0,10, 0,50, 1, 5 TL. */
export const ROUNDING_CHOICES = [
  { value: 1, label: tx('Yuvarlama yok') },
  { value: 10, label: tx('0,10 TL') },
  { value: 50, label: tx('0,50 TL') },
  { value: 100, label: tx('1 TL') },
  { value: 500, label: tx('5 TL') },
] as const;

/**
 * Fiyata yüzde uygular ve en yakın adıma yuvarlar:
 * applyPercent(4500, 10, 50) → 4950; applyPercent(4520, 10, 50) → 5000.
 * Sonuç sıfırın altına inmez; sıfırdan büyük fiyat yuvarlamayla sıfıra düşmez.
 */
export function applyPercent(price: number, percent: number, step = 1): number {
  const raw = (price * (100 + percent)) / 100;
  const s = Math.max(1, Math.round(step));
  let v = Math.round(raw / s) * s;
  if (v <= 0 && price > 0) v = s;
  return Math.max(0, v);
}

/** "5", "-2,50 TL" → kuruş (eksi olabilir). Sıfır ya da geçersizse null. */
export function parseAmount(text: string): number | null {
  const t = text.trim().replace(/\s*(TL|₺)$/i, '').replace(/^₺\s*/, '').replace(/[−–]/g, '-').trim();
  const sign = t.startsWith('-') ? -1 : 1;
  const kurus = kurusOf(t.replace(/^[-+]\s*/, ''));
  return kurus ? sign * kurus : null;
}

/**
 * Fiyata tutar ekler ve en yakın adıma yuvarlar. Sonuç sıfıra ya da altına
 * inecekse null: ürün yanlışlıkla bedava olmasın diye fiyat değiştirilmez.
 */
export function applyAmount(price: number, amount: number, step = 1): number | null {
  const raw = price + amount;
  if (raw <= 0) return null;
  const s = Math.max(1, Math.round(step));
  return Math.max(s, Math.round(raw / s) * s);
}

export interface BulkDraft {
  price: number | null;
  taxRateBp: number | null;
}

/** Toplu düzenlemede değişen satırlar: yalnız farklı alanlar gönderilir. Geçersiz satır atlanır. */
export function bulkChanges(
  items: { id: string; price: number; taxRateBp: number }[],
  drafts: ReadonlyMap<string, BulkDraft>,
): { id: string; price?: number; taxRateBp?: number }[] {
  const out: { id: string; price?: number; taxRateBp?: number }[] = [];
  for (const i of items) {
    const d = drafts.get(i.id);
    if (!d) continue;
    const row: { id: string; price?: number; taxRateBp?: number } = { id: i.id };
    if (d.price !== null && d.price !== i.price) row.price = d.price;
    if (d.taxRateBp !== null && d.taxRateBp !== i.taxRateBp) row.taxRateBp = d.taxRateBp;
    if (row.price !== undefined || row.taxRateBp !== undefined) out.push(row);
  }
  return out;
}

// ---- Excel ile fiyat ----

export type PriceColumn = 'id' | 'category' | 'name' | 'code' | 'barcode' | 'unit' | 'price' | 'tax';

export const PRICE_COLUMN_LABEL: Record<PriceColumn, string> = {
  id: tx('Kimlik'),
  category: tx('Kategori'),
  name: tx('Ürün'),
  code: tx('Kod'),
  barcode: tx('Barkod'),
  unit: tx('Birim'),
  price: tx('Fiyat (TL)'),
  tax: tx('KDV (%)'),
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

/** Başlık kalıpları (Türkçe harfler sadeleştirilmiş, küçük harf). */
const PRICE_HEADERS: [PriceColumn, RegExp][] = [
  ['id', /^(kimlik|id|urun kimligi|kayit no|uuid)$/],
  ['category', /^(kategori|satis kategorisi|grup|category)$/],
  ['name', /^(urun|urun adi|ad|adi|urun ismi|isim|name|product|item)$/],
  ['code', /^(kod|kisa kod|urun kodu|stok kodu|plu|sku|code)$/],
  ['barcode', /^(barkod|barkod no|barkodu|barcode|ean)$/],
  ['unit', /^(birim|satis birimi|unit)$/],
  ['price', /^(fiyat|fiyat tl|fiyati|satis fiyati|kdv dahil fiyat|fiyat kdv dahil|yeni fiyat|price|tutar)$/],
  ['tax', /^(kdv|kdv orani|kdv yuzde|kdv %|vergi|vergi orani|tax|vat)$/],
];

/** Başlık satırını sütunlara eşler; ilk eşleşen sütun kazanır. Dönen değer sütun sırası (0'dan). */
export function mapPriceHeaders(headers: Cell[]): Partial<Record<PriceColumn, number>> {
  const out: Partial<Record<PriceColumn, number>> = {};
  const keys = headers.map((h) => fold(h === null ? '' : String(h)));
  for (const [col, re] of PRICE_HEADERS) {
    const i = keys.findIndex((k, idx) => k !== '' && re.test(k) && !Object.values(out).includes(idx));
    if (i >= 0) out[col] = i;
  }
  return out;
}

/** Eşlemenin eksiği: ürünü bulacak bir sütun ve fiyat, KDV ya da şube sütunu gerekir. */
export function mappingProblem(m: Partial<Record<PriceColumn, number>>, branchColumns = 0): string | null {
  if (m.id === undefined && m.code === undefined && m.barcode === undefined && m.name === undefined) return translate('Dosyada ürünü bulacak bir sütun yok: Kimlik, Kod, Barkod ya da Ürün başlıklarından biri olmalı.');
  if (m.price === undefined && m.tax === undefined && !branchColumns) return translate('Dosyada "Fiyat (TL)" ya da "KDV (%)" sütunu yok.');
  return null;
}

export interface PriceImportRow {
  row: number;
  id?: string | null;
  code?: string | null;
  barcode?: string | null;
  name?: string | null;
  price?: string | number | null;
  taxPercent?: string | number | null;
  /** M6: şube sütunları (dışa aktarılan katalog dosyası). */
  branches?: { branchId: string; price?: string | number | null; available?: string }[];
}

const cellText = (c: Cell | undefined) => (c === null || c === undefined ? null : String(c).trim() || null);
const cellValue = (c: Cell | undefined) => (typeof c === 'number' ? c : cellText(c));

/**
 * Tablo (ilk satır başlık) → içe alma satırları. `row` dosyadaki satır
 * numarasıdır (başlık 1. satır). Boş satırlar atlanır.
 */
export function priceImportRows(table: Table, m: Partial<Record<PriceColumn, number>>): PriceImportRow[] {
  const out: PriceImportRow[] = [];
  table.slice(1).forEach((r, i) => {
    if (!r.some((c) => c !== null && String(c).trim() !== '')) return;
    const get = (col: PriceColumn) => (m[col] === undefined ? undefined : r[m[col]!]);
    const row: PriceImportRow = { row: i + 2 };
    if (m.id !== undefined) row.id = cellText(get('id'));
    if (m.code !== undefined) row.code = cellText(get('code'));
    if (m.barcode !== undefined) row.barcode = cellText(get('barcode'));
    if (m.name !== undefined) row.name = cellText(get('name'));
    if (m.price !== undefined) row.price = cellValue(get('price'));
    if (m.tax !== undefined) row.taxPercent = cellValue(get('tax'));
    out.push(row);
  });
  return out;
}

// ---- Kategori ağacı ----

/**
 * Kök kategoriler sırasıyla, her birinin altında alt kategorileri (menu2: en
 * çok 5 seviye, derinlik öncelikli). `depth` 0'dan başlar (kök = 0). Üstü
 * olmayan alt kategori köke çıkar; döngüdeki kategori de sona kök olarak eklenir.
 */
export function categoryTree<T extends Pick<MenuCategory, 'id' | 'parentId' | 'sortOrder'>>(cats: T[]): { category: T; depth: number }[] {
  const ids = new Set(cats.map((c) => c.id));
  const sorted = [...cats].sort((a, b) => a.sortOrder - b.sortOrder);
  const out: { category: T; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (pid: string | null, depth: number) => {
    for (const c of sorted) {
      const p = c.parentId && ids.has(c.parentId) ? c.parentId : null;
      if (p !== pid || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push({ category: c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  for (const c of sorted) if (!seen.has(c.id)) out.push({ category: c, depth: 0 });
  return out;
}

/**
 * menu2: üst kategori seçenekleri — tam yol ("Ana › Alt › Alt2"), kategorinin
 * kendisi ve alt ağacı çıkarılır; altına koyunca 5 seviyeyi aşacaklar `disabled`.
 */
export function parentChoices<T extends Pick<MenuCategory, 'id' | 'parentId' | 'sortOrder' | 'name' | 'archived'>>(cats: T[], selfId: string | null): { id: string; label: string; depth: number; disabled: boolean }[] {
  const own = selfId ? new Set([selfId, ...descendants(cats, selfId).map((c) => c.id)]) : new Set<string>();
  const height = selfId ? subtreeHeight(cats, selfId) : 1;
  return categoryTree(cats.filter((c) => !c.archived))
    .filter(({ category }) => !own.has(category.id))
    .map(({ category, depth }) => ({ id: category.id, label: categoryPath(cats, category.id), depth, disabled: depth + 1 + height > MAX_CATEGORY_DEPTH }));
}

// ---- Diller ----

/** Ürün, kategori ve seçenek metninin Türkçe dışında yazılabildiği diller (sunucuda I18N_LANGS). */
export const LANGS = ['en', 'ru', 'uz', 'pl', 'ro', 'sr', 'nl', 'de', 'fr', 'ar', 'es'] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_LABEL: Record<Lang, string> = { en: tx('İngilizce'), ru: tx('Rusça'), uz: tx('Özbekçe'), pl: tx('Lehçe'), ro: tx('Romence'), sr: tx('Sırpça'), nl: tx('Hollandaca'), de: tx('Almanca'), fr: tx('Fransızca'), ar: tx('Arapça'), es: tx('İspanyolca') };

/** Dil adlarının gönderilecek hali: boş dil "" gider (sunucu siler); değişmeyenler yine gönderilir. */
export function i18nPayload(draft: Partial<Record<Lang, string>>, initial: Record<string, string>): Record<string, string> | null {
  const out: Record<string, string> = {};
  let changed = false;
  for (const l of LANGS) {
    const v = (draft[l] ?? '').trim();
    const before = (initial[l] ?? '').trim();
    if (v !== before) changed = true;
    if (v || before) out[l] = v;
  }
  return changed ? out : null;
}

// ---- Görsel ----

/** Sunucunun kabul ettiği en büyük görsel (2 MB). */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Görselin en uzun kenarı (piksel). */
export const IMAGE_MAX_SIDE = 800;

/** Küçültülmüş boyut: en uzun kenar `max` pikseli geçmez. */
export function fitWithin(w: number, h: number, max = IMAGE_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

// ---- İleri tarihli fiyat ----

/** `<input type="datetime-local">` değeri → ISO; geçersizse null. */
export function localToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Şu andan sonraki ilk tam saat, `datetime-local` biçiminde (yerel saat). */
export function nextHourLocal(now = new Date()): string {
  const d = new Date(now.getTime());
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
