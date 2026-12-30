/**
 * Stok (49. aşama): saf mantık. Birim çevrimi, hareket türleri, kritik
 * seviye, stok kodu, barkod ve içe aktarma hücreleri. Veritabanına dokunmaz.
 *
 * Miktarlar ondalık sayıdır (`Prisma.Decimal`, 4 hane) ve her zaman ürünün
 * stok birimi cinsinden saklanır. Birim çevrimi yalnızca burada yapılır.
 */
import { Prisma } from '@prisma/client';

export type Dec = Prisma.Decimal;
export const dec = (v: number | string | Dec): Dec => new Prisma.Decimal(v);
export const ZERO = dec(0);

/** Miktar 4, birim fiyat 6 ondalık hane taşır. */
export const QTY_SCALE = 4;
export const COST_SCALE = 6;
export const MAX_QUANTITY = 100_000_000;
export const MAX_PRICE = 100_000_000_00;

export const roundQty = (d: Dec): Dec => d.toDecimalPlaces(QTY_SCALE, Prisma.Decimal.ROUND_HALF_UP);
export const roundCost = (d: Dec): Dec => d.toDecimalPlaces(COST_SCALE, Prisma.Decimal.ROUND_HALF_UP);
export const num = (d: Dec | null | undefined): number | null => (d === null || d === undefined ? null : Number(d));

// ---------------------------------------------------------------------------
// Birimler
// ---------------------------------------------------------------------------

export type UnitFamily = 'WEIGHT' | 'VOLUME' | 'LENGTH' | 'PIECE';

export const UNIT_FAMILIES: Record<UnitFamily, { label: string; base: string }> = {
  WEIGHT: { label: 'Ağırlık', base: 'g' },
  VOLUME: { label: 'Hacim', base: 'ml' },
  LENGTH: { label: 'Uzunluk', base: 'cm' },
  PIECE: { label: 'Adet', base: 'adet' },
};

export interface UnitDef {
  key: string;
  name: string;
  abbreviation: string;
  family: UnitFamily;
  /** Ailenin temel birimi cinsinden karşılığı. */
  ratio: number;
}

/** Her hesaba bir kez eklenen hazır birim. */
export const DEFAULT_UNITS: UnitDef[] = [
  { key: 'G', name: 'Gram', abbreviation: 'g', family: 'WEIGHT', ratio: 1 },
  { key: 'KG', name: 'Kilogram', abbreviation: 'kg', family: 'WEIGHT', ratio: 1000 },
  { key: 'ML', name: 'Mililitre', abbreviation: 'ml', family: 'VOLUME', ratio: 1 },
  { key: 'CL', name: 'Santilitre', abbreviation: 'cl', family: 'VOLUME', ratio: 10 },
  { key: 'L', name: 'Litre', abbreviation: 'lt', family: 'VOLUME', ratio: 1000 },
  { key: 'PIECE', name: 'Adet', abbreviation: 'adet', family: 'PIECE', ratio: 1 },
  { key: 'TEN', name: 'Deste', abbreviation: 'ds', family: 'PIECE', ratio: 10 },
  { key: 'DOZEN', name: 'Düzine', abbreviation: 'dz', family: 'PIECE', ratio: 12 },
  { key: 'CM', name: 'Santimetre', abbreviation: 'cm', family: 'LENGTH', ratio: 1 },
  { key: 'M', name: 'Metre', abbreviation: 'm', family: 'LENGTH', ratio: 100 },
  { key: 'MG', name: 'Miligram', abbreviation: 'mg', family: 'WEIGHT', ratio: 0.001 },
  { key: 'MM', name: 'Milimetre', abbreviation: 'mm', family: 'LENGTH', ratio: 0.1 },
];

export const MAX_UNITS = 60;

export interface UnitRef {
  family: UnitFamily;
  ratio: Dec | number | string;
}

export class UnitMismatchError extends Error {
  constructor() {
    super('Birimler aynı aileden değil.');
  }
}

/**
 * Miktarı bir birimden diğerine çevirir (aynı aile). Sonuç 4 haneye
 * yuvarlanır. Ör. 250 g → 0,25 kg; 2 düzine → 24 adet.
 */
export function convertQuantity(quantity: Dec | number | string, from: UnitRef, to: UnitRef): Dec {
  if (from.family !== to.family) throw new UnitMismatchError();
  return roundQty(dec(quantity).mul(dec(from.ratio)).div(dec(to.ratio)));
}

/**
 * Birim fiyatı çevirir: `from` birimi başına fiyat → `to` birimi başına
 * fiyat. Ör. 3000 kuruş/kg → 3 kuruş/g.
 */
export function convertUnitPrice(price: Dec | number | string, from: UnitRef, to: UnitRef): Dec {
  if (from.family !== to.family) throw new UnitMismatchError();
  return roundCost(dec(price).mul(dec(to.ratio)).div(dec(from.ratio)));
}

/** Kuruşa yuvarlanmış fiyat ve asıl değeri (tam oturuyorsa boş): 0,3 kuruş/g 0 diye kaybolmasın. */
export function splitPrice(price: Dec): { unitPrice: number; exactUnitPrice: Dec | null } {
  return { unitPrice: Number(price.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)), exactUnitPrice: price.isInteger() ? null : roundCost(price) };
}

/**
 * Satır fiyatından stok birimi maliyeti. Fiyat kartın kendi maliyetinden
 * çevrildiyse (`cardCost`) geri çevrilmez: 6 basamak artığı maliyeti kaydırırdı.
 */
export function baseCostOf(price: Dec, from: UnitRef, to: UnitRef, cardCost?: Dec | null): Dec {
  return cardCost && convertUnitPrice(cardCost, to, from).eq(price) ? cardCost : convertUnitPrice(price, from, to);
}

/** Çevrim örneği: "1 koli = 24 adet". */
export function ratioExample(unit: { abbreviation: string; family: UnitFamily; ratio: Dec | number | string }): string {
  return `1 ${unit.abbreviation} = ${formatQty(dec(unit.ratio))} ${UNIT_FAMILIES[unit.family].base}`;
}

/** Miktarı Türkçe yazımla, gereksiz sıfırlar olmadan yazar: 1250.5 → "1.250,5". */
export function formatQty(d: Dec | number): string {
  const [int, frac] = roundQty(dec(d)).toFixed().split('.');
  const neg = int.startsWith('-');
  const digits = (neg ? int.slice(1) : int).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${digits}${frac ? `,${frac}` : ''}`;
}

/** Tutar: miktar × birim fiyat, kuruşa yuvarlanmış. */
export function valueOf(quantity: Dec, unitCost: Dec | null | undefined): number | null {
  if (unitCost === null || unitCost === undefined) return null;
  return Number(quantity.mul(unitCost).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP));
}

// ---------------------------------------------------------------------------
// Hareket türleri
// ---------------------------------------------------------------------------

export type MovementType =
  | 'OPENING'
  | 'PURCHASE'
  | 'PURCHASE_REVERSAL'
  | 'WASTE'
  | 'WASTE_REVERSAL'
  | 'ADJUSTMENT'
  | 'RESET'
  | 'SALE'
  | 'SALE_REVERSAL'
  | 'COUNT_CORRECTION'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'TRANSFER_REVERSAL'
  | 'PRODUCTION_CONSUME'
  | 'PRODUCTION_OUTPUT'
  | 'PRODUCTION_REVERSAL';

export type MovementDirection = 'IN' | 'OUT' | 'BOTH';

export const MOVEMENT_TYPES: Record<MovementType, { label: string; direction: MovementDirection; reserved?: true }> = {
  OPENING: { label: 'Açılış miktarı', direction: 'IN' },
  PURCHASE: { label: 'Stok girişi', direction: 'IN' },
  PURCHASE_REVERSAL: { label: 'Stok girişi iptali', direction: 'OUT' },
  WASTE: { label: 'Atık / zayi', direction: 'OUT' },
  WASTE_REVERSAL: { label: 'Atık / zayi iptali', direction: 'IN' },
  ADJUSTMENT: { label: 'Elle düzeltme', direction: 'BOTH' },
  RESET: { label: 'Stok sıfırlama', direction: 'BOTH' },
  // 50. aşama: satıştan düşüm, onaylı sayım ve depo transferi.
  SALE: { label: 'Satış (reçeteden)', direction: 'OUT' },
  SALE_REVERSAL: { label: 'Satış düzeltmesi', direction: 'IN' },
  COUNT_CORRECTION: { label: 'Sayım düzeltmesi', direction: 'BOTH' },
  TRANSFER_OUT: { label: 'Depo transferi (çıkış)', direction: 'OUT' },
  TRANSFER_IN: { label: 'Depo transferi (giriş)', direction: 'IN' },
  TRANSFER_REVERSAL: { label: 'Depo transferi iptali', direction: 'BOTH' },
  // Üretim (ikinci tur): iş emri.
  PRODUCTION_CONSUME: { label: 'Üretim (malzeme çıkışı)', direction: 'OUT' },
  PRODUCTION_OUTPUT: { label: 'Üretim (ürün girişi)', direction: 'IN' },
  PRODUCTION_REVERSAL: { label: 'Üretim geri alma', direction: 'BOTH' },
};

export const MOVEMENT_TYPE_KEYS = Object.keys(MOVEMENT_TYPES) as MovementType[];

/** Hareketin işareti türüne uyuyor mu? (giriş artı, çıkış eksi; sıfır hareket olmaz) */
export function signFits(type: MovementType, quantity: Dec): boolean {
  if (quantity.isZero()) return false;
  const d = MOVEMENT_TYPES[type].direction;
  return d === 'BOTH' || (d === 'IN' ? quantity.isPositive() : quantity.isNegative());
}

/** Elle düzeltme nedenleri. "Diğer" seçilirse açıklama zorunludur. */
export const ADJUST_REASONS = {
  COUNT_DIFF: 'Sayım farkı',
  SPOILAGE: 'Bozulma',
  LOSS: 'Kayıp',
  WRONG_ENTRY: 'Hatalı giriş',
  OTHER: 'Diğer',
} as const;
export type AdjustReason = keyof typeof ADJUST_REASONS;
export const ADJUST_REASON_KEYS = Object.keys(ADJUST_REASONS) as AdjustReason[];

/** Depo sıfırlamada yazılması gereken onay sözcüğü. */
export const RESET_CONFIRM_WORD = 'SIFIRLA';

export const DEFAULT_WASTE_REASONS: { key: string; name: string }[] = [
  { key: 'EXPIRED', name: 'Son kullanma tarihi geçti' },
  { key: 'SPOILED', name: 'Bozulma' },
  { key: 'BROKEN', name: 'Kırılma ya da dökülme' },
  { key: 'PRODUCTION', name: 'Hatalı üretim' },
  { key: 'RETURNED', name: 'Müşteri iadesi' },
  { key: 'OTHER', name: 'Diğer' },
];

export const PRODUCT_TYPES = { RAW: 'Hammadde', SEMI: 'Yarı mamul', FINISHED: 'Mamul' } as const;
export type ProductType = keyof typeof PRODUCT_TYPES;
export const PRODUCT_TYPE_KEYS = Object.keys(PRODUCT_TYPES) as ProductType[];

// ---------------------------------------------------------------------------
// Kritik seviye
// ---------------------------------------------------------------------------

/** Kritik: seviye tanımlı (0'dan büyük) ve şube toplamı seviyede ya da altında. */
export function isCritical(total: Dec, critical: Dec | null | undefined): boolean {
  return !!critical && critical.gt(0) && total.lte(critical);
}

/**
 * Bildirim yalnızca aşağı doğru geçişte gider: önce seviyenin üstünde,
 * sonra seviyede ya da altında. Zaten kritikken yapılan çıkış tekrar etmez.
 */
export function crossedBelowCritical(before: Dec, after: Dec, critical: Dec | null | undefined): boolean {
  return !isCritical(before, critical) && isCritical(after, critical);
}

// ---------------------------------------------------------------------------
// Stok kodu ve barkod
// ---------------------------------------------------------------------------

const AUTO_CODE = /^ST(\d{6,})$/;

/** Sıradaki otomatik stok kodu: ST000001, ST000002… */
export function nextProductCode(existing: readonly string[]): string {
  let max = 0;
  for (const c of existing) {
    const m = AUTO_CODE.exec(c);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `ST${String(max + 1).padStart(6, '0')}`;
}

/** Stok kodu: boşluksuz, büyük harf; 1-40 karakter. Uygun değilse null. */
export function normalizeCode(v: string): string | null {
  const s = v.trim().toLocaleUpperCase('tr-TR');
  return /^[^\s]{1,40}$/.test(s) ? s : null;
}

/** Barkod: boşluklar atılır; 3-64 yazdırılabilir karakter. Uygun değilse null. */
export function normalizeBarcode(v: string): string | null {
  const s = v.replace(/\s+/g, '');
  return /^[\x21-\x7e]{3,64}$/.test(s) ? s : null;
}

export const MAX_BARCODES = 10;

/** Hücredeki barkod listesi: virgül, noktalı virgül, dikey çizgi ya da satır sonuyla ayrılır. */
export function splitBarcodes(v: string): string[] {
  return v
    .split(/[,;|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Ad karşılaştırması: Türkçe küçük harf, boşluklar tekilleştirilmiş. */
export function nameKey(v: string): string {
  return v.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
}

// ---------------------------------------------------------------------------
// İçe aktarma hücreleri
// ---------------------------------------------------------------------------

export type ImportCell = string | number | null | undefined;

export const cellText = (v: ImportCell): string => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v.trim());

/**
 * Sayı hücresi: Excel sayısı ya da metin ("12,5", "1.250,75", "12.5", "1.250.000").
 * Boşsa null, okunamazsa 'invalid'.
 */
export function parseNumberCell(v: ImportCell): Dec | null | 'invalid' {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? dec(v) : 'invalid';
  let s = v.trim();
  if (!s) return null;
  // Binlik ayırıcı (nokta ya da boşluk) yalnız üçlü gruplar arasında durur. "12.34,50", "5 0,00" ya da
  // İngilizce "1,250.00" ayırıcıları silinip başka bir sayı sanılmaz, reddedilir.
  // Boşluk satır içi boşluktur: alt alta yazılmış iki sayı birleştirilmez.
  if (/^-?\d{1,3}([ \u00a0\u2009\u202f]\d{3})+([.,]\d+)?$/.test(s)) s = s.replace(/[ \u00a0\u2009\u202f]/g, '');
  else if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '');
  // Virgül yokken tek nokta ondalıktır (dışa aktarılan dosyalar böyle yazar); birden çok nokta binliktir.
  else if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '');
  s = s.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return 'invalid';
  return dec(s);
}

/** Miktar hücresi: 0'dan büyük ya da eşit, 4 haneye yuvarlanmış. */
export function parseQuantityCell(v: ImportCell): Dec | null | 'invalid' {
  const n = parseNumberCell(v);
  if (n === null || n === 'invalid') return n;
  if (n.isNegative() || n.gt(MAX_QUANTITY)) return 'invalid';
  return roundQty(n);
}

/**
 * Fiyat hücresini sayıya hazırlar: para birimi yalnız başta ya da sonda bir kez silinir ("1TL2" sayı değildir),
 * "1.250" bin iki yüz elli liradır. Stok ve tedarikçi fiyatı aynı kuralı kullanır.
 */
export function parseMoneyCell(v: ImportCell): Dec | null | 'invalid' {
  if (typeof v !== 'string') return parseNumberCell(v);
  const text = v.trim();
  const bare = /^(?:₺|TRY|TL)/i.test(text) ? text.replace(/^(?:₺|TRY|TL)/i, '').trim() : text.replace(/(?:₺|TRY|TL)$/i, '').trim();
  if (text && !bare) return 'invalid';
  return parseNumberCell(/^[1-9]\d{0,2}(\.\d{3})+$/.test(bare) ? bare.replace(/\./g, '') : bare);
}

/** Fiyat hücresi (TL) → kuruş. Miktardan farkı: "1.250" bin iki yüz elli liradır, "0.250" ondalıktır. */
export function parsePriceCell(v: ImportCell): number | null | 'invalid' {
  const n = parseMoneyCell(v);
  if (n === null || n === 'invalid') return n;
  if (n.isNegative()) return 'invalid';
  const kurus = Number(n.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP));
  return kurus > MAX_PRICE ? 'invalid' : kurus;
}

const TYPE_WORDS: Record<string, ProductType> = {
  hammadde: 'RAW',
  raw: 'RAW',
  'yarı mamul': 'SEMI',
  'yari mamul': 'SEMI',
  'yarı mamül': 'SEMI',
  'yari mamül': 'SEMI',
  semi: 'SEMI',
  mamul: 'FINISHED',
  mamül: 'FINISHED',
  'bitmiş ürün': 'FINISHED',
  finished: 'FINISHED',
};

/** Ürün tipi hücresi. Boşsa null (varsayılan: hammadde), tanınmazsa 'invalid'. */
export function parseTypeCell(v: ImportCell): ProductType | null | 'invalid' {
  const s = nameKey(cellText(v));
  if (!s) return null;
  return TYPE_WORDS[s] ?? 'invalid';
}

export const MAX_IMPORT_ROWS = 2000;

/** Ürün kartı dosyasının sütunları (dışa aktarma ile aynı sıra ve başlıklar). */
export const PRODUCT_COLUMNS = [
  { key: 'code', header: 'Stok kodu' },
  { key: 'name', header: 'Ürün adı' },
  { key: 'category', header: 'Kategori' },
  { key: 'type', header: 'Tip' },
  { key: 'unit', header: 'Stok birimi' },
  { key: 'displayUnit', header: 'Gösterim birimi' },
  { key: 'criticalLevel', header: 'Kritik seviye' },
  { key: 'maxLevel', header: 'Azami seviye' },
  { key: 'listPrice', header: 'Liste fiyatı (TL)' },
  { key: 'barcodes', header: 'Barkodlar' },
  { key: 'brand', header: 'Marka' },
  { key: 'notes', header: 'Not' },
] as const;

export type ProductColumnKey = (typeof PRODUCT_COLUMNS)[number]['key'];

/** Açılış miktarı dosyasının sütunları. */
export const OPENING_COLUMNS = [
  { key: 'code', header: 'Stok kodu' },
  { key: 'name', header: 'Ürün adı' },
  { key: 'quantity', header: 'Miktar' },
  { key: 'unit', header: 'Birim' },
  { key: 'unitPrice', header: 'Birim fiyat (TL)' },
] as const;
