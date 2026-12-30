// Sunucudaki apps/api/src/pos/printing/receipt-blocks.ts dosyasının birebir kopyası. Elle değiştirmeyin:
// sunucudaki dosyayı değiştirip `node apps/web/scripts/sync-print-render.mjs` çalıştırın.
/**
 * POS-6: fiş şablonu blok kataloğu (saf mantık).
 *
 * Her fiş türünün blokları, fabrika (yerleşik) ayarları, tasarımcının
 * seçenek şeması ve blokların doğrulanması burada. Kardo'nun adisyon (11
 * blok), mutfak (5 blok) ve rapor (5 blok) düzenleyicilerinden alındı
 * (`KK yeni-panel/10:61-93`, `KK yeni-panel/03:83-90`); iptal (VOID), masa
 * taşıma (MOVE) ve etiket (LABEL) bizde ek türlerdir.
 *
 * Farklar: mutfak fişinde adisyon no bandı varsayılan açık (marş, tekrar,
 * iptal, zayi bandı burada basılır); mutfakta ayrı, büyük puntolu Not/Alerjen
 * bloğu; adisyonda İşletme Bilgileri işletme kaydından kendiliğinden dolar
 * (Kardo'da elle yazılıyor, `KK 10:83`), QR bağlantısı boşsa şubenin QR
 * bağlantısı, Wi-Fi şube kaydından gelir.
 */
import type { BillReceiptData, BlockAlign, BlockFont, BlockSpace, KitchenReceiptData, LabelReceiptData, ReceiptBlock, ReceiptKind, ReportReceiptData } from './print-types';
import { tmsg } from '../../i18n/msg';

export const RECEIPT_KINDS: readonly ReceiptKind[] = ['BILL', 'KITCHEN', 'VOID', 'MOVE', 'REPORT', 'LABEL'];

export const KIND_LABEL: Record<ReceiptKind, string> = {
  BILL: 'Adisyon fişi',
  KITCHEN: 'Mutfak fişi',
  VOID: 'İptal fişi',
  MOVE: 'Masa taşıma fişi',
  REPORT: 'Rapor fişi',
  LABEL: 'Ürün etiketi',
};

export const BLOCK_SIZE_MIN = 12;
export const BLOCK_SIZE_MAX = 60;
export const MAX_BLOCKS = 20;
/** Alt metin bloğunda en çok satır ve satır uzunluğu. */
export const MAX_TEXT_LINES = 10;
export const MAX_TEXT_LINE = 200;
export const ALIGNS: readonly BlockAlign[] = ['left', 'center', 'right'];
export const FONTS: readonly BlockFont[] = ['A', 'B', 'C', 'D', 'Roboto', 'Roboto Mono', 'Open Sans', 'Merriweather'];
export const SPACES: readonly BlockSpace[] = ['NONE', 'SMALL', 'MEDIUM', 'LARGE'];
export const FONT_LABEL: Record<BlockFont, string> = { A: 'Standart', B: 'Sık (küçük)', C: 'Eş aralıklı', D: 'Tırnaklı', Roboto: 'Roboto', 'Roboto Mono': 'Roboto Mono', 'Open Sans': 'Open Sans', Merriweather: 'Merriweather' };
export const SPACE_LABEL: Record<BlockSpace, string> = { NONE: 'Yok', SMALL: 'Az', MEDIUM: 'Orta', LARGE: 'Çok' };

/** Tasarımcı punto (px) → ESC/POS karakter büyütme. Kardo varsayılanları: 26 normal, 34 mutfak başlığı, 44 bant. */
export function escposSize(px: number): 1 | 2 | 3 {
  if (px >= 48) return 3;
  if (px >= 30) return 2;
  return 1;
}

export type OptionType = 'boolean' | 'text' | 'url' | 'lines' | 'select';
export interface OptionSpec {
  key: string;
  label: string;
  type: OptionType;
  default: unknown;
  help?: string;
  /** Yalnız `select`: geçerli değerler. */
  choices?: { value: string; label: string }[];
}

/** Ortak seçeneklerden hangileri bu blokta görünür (Kardo'da bazı bloklarda hizalama/punto yok). */
type Common = 'align' | 'bold' | 'invert' | 'font' | 'size';

export interface BlockSpec {
  type: string;
  label: string;
  /** Fabrika ayarı. */
  defaults: Omit<ReceiptBlock, 'type' | 'options'>;
  common: Common[];
  options: OptionSpec[];
  help?: string;
}

const base = (over: Partial<Omit<ReceiptBlock, 'type' | 'options'>> = {}): Omit<ReceiptBlock, 'type' | 'options'> => ({
  enabled: true,
  align: 'left',
  bold: false,
  invert: false,
  font: 'A',
  size: 26,
  divider: false,
  spaceAfter: 'NONE',
  ...over,
});

const ALL: Common[] = ['align', 'bold', 'invert', 'font', 'size'];
const lines = (label = 'Satırlar'): OptionSpec => ({ key: 'lines', label, type: 'lines', default: [], help: 'Her satıra bir öğe.' });

const mergeSame = (help: string): OptionSpec => ({ key: 'mergeSame', label: 'Aynı ürünleri topla', type: 'boolean', default: false, help });

/**
 * Mutfak fişinin ikinci dili: menüdeki ek dillerden yazıcının harflerini
 * basabildikleri (`paperText`). Rusça ve Arapça kod sayfasında yoktur, sunulmaz.
 */
const SECOND_LANGUAGES = [
  { value: '', label: 'Kapalı' },
  { value: 'en', label: 'İngilizce' },
  { value: 'uz', label: 'Özbekçe' },
  { value: 'pl', label: 'Lehçe' },
  { value: 'ro', label: 'Romence' },
  { value: 'sr', label: 'Sırpça' },
  { value: 'nl', label: 'Hollandaca' },
  { value: 'de', label: 'Almanca' },
  { value: 'fr', label: 'Fransızca' },
  { value: 'es', label: 'İspanyolca' },
];

const TIP_VIEWS = [
  { value: '', label: 'Oran ve tutar' },
  { value: 'SUM', label: 'Oran, tutar ve bahşişle toplam' },
  { value: 'TOTAL', label: 'Yalnız bahşişle toplam' },
  { value: 'LINE', label: 'Tek satırda oranlar' },
  { value: 'TICK', label: 'İşaret kutulu' },
  { value: 'WRITE', label: 'Elle yazma alanı' },
];

const BILL_BLOCKS: BlockSpec[] = [
  { type: 'TICKET_BAND', label: 'Adisyon No Bandı', defaults: base({ enabled: false, bold: true, size: 44 }), common: ALL, options: [] },
  {
    type: 'LOGO',
    label: 'Logo',
    defaults: base({ align: 'center', bold: true }),
    common: ['align', 'bold', 'font', 'size'],
    options: [{ key: 'showName', label: 'İşletme adını yaz', type: 'boolean', default: true }],
    help: 'Logo işletme kaydından gelir; "Fişte logo" ayarı kapalıysa yalnız ad basılır.',
  },
  {
    type: 'HEADER',
    label: 'Başlık Alanları',
    defaults: base(),
    common: ['align', 'bold', 'font', 'size'],
    options: [
      { key: 'table', label: 'Masa', type: 'boolean', default: true },
      { key: 'date', label: 'Tarih', type: 'boolean', default: true },
      { key: 'ticket', label: 'Adisyon', type: 'boolean', default: true },
      { key: 'staff', label: 'Personel', type: 'boolean', default: true },
      { key: 'customer', label: 'Müşteri', type: 'boolean', default: true },
      { key: 'wifi', label: 'WiFi', type: 'boolean', default: true },
    ],
  },
  {
    type: 'ITEMS',
    label: 'Ürün Tablosu',
    defaults: base(),
    common: ['invert', 'font', 'size'],
    options: [
      { key: 'unitPrice', label: 'Birim fiyatı göster', type: 'boolean', default: true },
      { key: 'options', label: 'Seçenekleri göster', type: 'boolean', default: true },
      { key: 'notes', label: 'Notları göster', type: 'boolean', default: true },
      mergeSame('Fiyatı, seçimi, notu, indirimi ve KDV oranı aynı olan satırlar tek satırda toplanır.'),
    ],
  },
  {
    type: 'TOTALS',
    label: 'Toplamlar',
    defaults: base({ bold: true }),
    common: ['bold', 'font', 'size'],
    options: [
      { key: 'perPerson', label: 'Kişi başı tutarı yaz', type: 'boolean', default: false, help: 'Kişi sayısı 2 ve üstü olan adisyonda basılır.' },
      { key: 'tipSuggestions', label: 'Bahşiş önerisi yaz', type: 'boolean', default: false, help: 'Yalnız ödeme alınmadan verilen hesap fişinde basılır; paket siparişte ve kapanış fişinde çıkmaz. Oranlar satış ekranı ayarlarındaki bahşiş yüzdeleridir; toplama eklenmez.' },
      { key: 'tipView', label: 'Bahşiş önerisinin görünümü', type: 'select', default: '', choices: TIP_VIEWS, help: '"Bahşiş önerisi yaz" açıkken geçerlidir. Yazma alanında oran basılmaz; bahşişi ve toplamı müşteri elle yazar.' },
    ],
  },
  { type: 'PAYMENTS', label: 'Ödemeler', defaults: base(), common: ['align', 'invert', 'font', 'size'], options: [] },
  { type: 'TAX_TABLE', label: 'KDV Tablosu', defaults: base(), common: ['invert', 'font', 'size'], options: [], help: '"Adisyonda KDV tablosu" ayarı kapalıysa basılmaz.' },
  { type: 'NOTE', label: 'Not', defaults: base(), common: ['font', 'size'], options: [] },
  {
    type: 'QR',
    label: 'QR Kod',
    defaults: base({ align: 'center' }),
    common: [],
    options: [
      { key: 'orderTracking', label: 'Sipariş takibi için 6 saatlik QR kod kullan', type: 'boolean', default: false },
      { key: 'digitalReceipt', label: 'Karekodla 30 gün dijital fiş', type: 'boolean', default: false, help: 'Müşteri fişin ürünlerini, tutarlarını ve ödemelerini telefonunda görür; sipariş takibi de aynı koddan açılır. Karekodu gören herkes açabilir. Müşteri ve personel adı yazılmaz.' },
      { key: 'url', label: 'QR bağlantısı', type: 'url', default: '', help: 'Boşsa şube bilgisindeki QR bağlantısı.' },
      { key: 'caption', label: 'QR üstü metin', type: 'text', default: '' },
    ],
  },
  {
    type: 'FOOTER',
    label: 'Alt Metinler',
    defaults: base({ align: 'center' }),
    common: ['align', 'font', 'size'],
    options: [lines(), { key: 'branchFooter', label: 'Şubenin fiş alt metni', type: 'boolean', default: true }, { key: 'noFiscalValue', label: '"Mali değeri yoktur" yaz', type: 'boolean', default: true }],
  },
  {
    type: 'BUSINESS_INFO',
    label: 'İşletme Bilgileri',
    defaults: base({ align: 'center' }),
    common: ['align', 'bold', 'font', 'size'],
    options: [
      { key: 'legalName', label: 'Ticari unvan', type: 'boolean', default: true },
      { key: 'address', label: 'Adres', type: 'boolean', default: true },
      { key: 'phone', label: 'Telefon', type: 'boolean', default: true },
      { key: 'tax', label: 'Vergi dairesi ve no', type: 'boolean', default: true },
      { key: 'titleText', label: 'İşletme bilgileri', type: 'text', default: '' },
      { key: 'addressText', label: 'Adres metni', type: 'text', default: '' },
      { key: 'phoneText', label: 'Telefon metni', type: 'text', default: '' },
      { key: 'taxText', label: 'Vergi no', type: 'text', default: '' },
      lines('Ek satırlar'),
    ],
    help: 'Boş bırakılan alanlar işletme kaydından dolar. Değişiklik yalnız bu fişi etkiler.',
  },
];

const kitchenBand = (): BlockSpec => ({
  type: 'TICKET_BAND',
  label: 'Adisyon No Bandı',
  defaults: base({ bold: true, invert: true, size: 44 }),
  common: ALL,
  options: [],
  help: 'Adisyon no ile "2. MARŞ", "TEKRAR", "İPTAL", "ZAYİ" bandı.',
});
const kitchenHeader = (): BlockSpec => ({
  type: 'HEADER',
  label: 'Başlık Alanları',
  defaults: base({ size: 34 }),
  common: ['align', 'bold', 'font', 'size'],
  options: [
    { key: 'table', label: 'Masa', type: 'boolean', default: true },
    { key: 'date', label: 'Tarih', type: 'boolean', default: true },
    { key: 'ticket', label: 'Adisyon', type: 'boolean', default: true },
    { key: 'staff', label: 'Personel', type: 'boolean', default: true },
    { key: 'customer', label: 'Müşteri / kişi sayısı', type: 'boolean', default: true },
    { key: 'wifiBell', label: 'Wi-Fi zil numarası', type: 'boolean', default: true },
    { key: 'station', label: 'İstasyon', type: 'boolean', default: true },
    { key: 'orderType', label: 'Sipariş türü', type: 'boolean', default: true },
  ],
});
const kitchenItems = (): BlockSpec => ({
  type: 'ITEMS',
  label: 'Ürünler',
  defaults: base({ bold: true, size: 34 }),
  common: ['bold', 'invert', 'font', 'size'],
  options: [
    { key: 'options', label: 'Seçenekleri göster', type: 'boolean', default: true },
    { key: 'notes', label: 'Notları göster', type: 'boolean', default: true },
    { key: 'productDivider', label: 'Ürün ayracı', type: 'boolean', default: true },
    mergeSame('Aynı marşta seçimi ve notu aynı olan ürünler tek satırda toplanır.'),
    { key: 'secondLanguage', label: 'Ürün adının ikinci dili', type: 'select', default: '', choices: SECOND_LANGUAGES, help: 'en, uz, pl, ro, sr, nl, de ya da fr; boşsa kapalı. Çevirisi olmayan ürün yalnız kendi adıyla basılır.' },
  ],
  help: 'Mutfak fişinde fiyat yok.',
});
const kitchenNote = (): BlockSpec => ({
  type: 'NOTE',
  label: 'Not / Alerjen',
  defaults: base({ bold: true, size: 34 }),
  common: ['align', 'bold', 'invert', 'font', 'size'],
  options: [{ key: 'allergens', label: 'Alerjen notlarını ayrıca yaz', type: 'boolean', default: true }],
  help: 'Adisyon notu, iptal sebebi ve alerjen notları büyük puntoyla.',
});
const footer = (): BlockSpec => ({ type: 'FOOTER', label: 'Alt Metinler', defaults: base({ enabled: false, align: 'center' }), common: ['align', 'font', 'size'], options: [lines()] });

const KITCHEN_BLOCKS: BlockSpec[] = [kitchenBand(), kitchenHeader(), kitchenItems(), kitchenNote(), footer()];
const VOID_BLOCKS: BlockSpec[] = [kitchenBand(), kitchenHeader(), kitchenItems(), kitchenNote(), footer()];
const MOVE_BLOCKS: BlockSpec[] = [
  kitchenBand(),
  { type: 'MOVE_INFO', label: 'Taşıma Bilgisi', defaults: base({ bold: true, size: 34 }), common: ['align', 'bold', 'invert', 'font', 'size'], options: [], help: 'Eski masa → yeni masa.' },
  kitchenHeader(),
  { ...kitchenItems(), defaults: base({ size: 26 }) },
  footer(),
];

const REPORT_BLOCKS: BlockSpec[] = [
  { type: 'TITLE', label: 'Başlık', defaults: base({ align: 'center', bold: true, size: 22 }), common: ALL, options: [] },
  { type: 'CATEGORIES', label: 'Kategoriler', defaults: base(), common: ['invert', 'font', 'size'], options: [] },
  { type: 'PAYMENTS', label: 'Ödeme Türleri', defaults: base(), common: ['invert', 'font', 'size'], options: [] },
  { type: 'SUMMARY', label: 'Özet', defaults: base(), common: ['bold', 'invert', 'font', 'size'], options: [] },
  { ...footer(), defaults: base({ enabled: false, align: 'center' }) },
];

const LABEL_BLOCKS: BlockSpec[] = [
  { type: 'NAME', label: 'Ürün adı', defaults: base({ align: 'center', bold: true }), common: ALL, options: [] },
  { type: 'PRICE', label: 'Fiyat', defaults: base({ align: 'center', bold: true, size: 44 }), common: ALL, options: [] },
  { type: 'UNIT_PRICE', label: 'Birim fiyat (₺/kg)', defaults: base({ align: 'center' }), common: ALL, options: [], help: 'Fiyat Etiketi Yönetmeliği: tartılı üründe 1 kg fiyatı.' },
  { type: 'BARCODE', label: 'Barkod', defaults: base({ align: 'center' }), common: ['align'], options: [] },
];

export const BLOCK_CATALOG: Record<ReceiptKind, BlockSpec[]> = {
  BILL: BILL_BLOCKS,
  KITCHEN: KITCHEN_BLOCKS,
  VOID: VOID_BLOCKS,
  MOVE: MOVE_BLOCKS,
  REPORT: REPORT_BLOCKS,
  LABEL: LABEL_BLOCKS,
};

/** Türün fabrika şablonu (blok sırası ve ayarları). */
export function defaultBlocks(kind: ReceiptKind): ReceiptBlock[] {
  return BLOCK_CATALOG[kind].map((s) => ({ type: s.type, ...s.defaults, options: Object.fromEntries(s.options.map((o) => [o.key, cloneDefault(o.default)])) }));
}

const cloneDefault = (v: unknown) => (Array.isArray(v) ? [...v] : v);

export const DEFAULT_TEMPLATE_NAME: Record<ReceiptKind, string> = {
  BILL: 'Standart adisyon',
  KITCHEN: 'Standart mutfak fişi',
  VOID: 'Standart iptal fişi',
  MOVE: 'Standart taşıma fişi',
  REPORT: 'Standart rapor fişi',
  LABEL: 'Standart etiket',
};

export class BlockError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Tasarımcıdan gelen blokları doğrular ve tamamlar: bilinmeyen tür ya da
 * aynı türün ikinci kez gelmesi hata; eksik alanlar fabrika ayarından;
 * punto 12–60'a kırpılır; listede olmayan bloklar kapalı olarak sona eklenir.
 */
export function normalizeBlocks(kind: ReceiptKind, raw: unknown): ReceiptBlock[] {
  if (!Array.isArray(raw)) throw new BlockError(tmsg('Bloklar liste olmalı.'));
  if (raw.length > MAX_BLOCKS) throw new BlockError(tmsg('En çok {sayi} blok olabilir.', { sayi: MAX_BLOCKS }));
  const specs = new Map(BLOCK_CATALOG[kind].map((s) => [s.type, s]));
  const seen = new Set<string>();
  const out: ReceiptBlock[] = [];
  for (const item of raw) {
    if (!isObj(item) || typeof item.type !== 'string') throw new BlockError(tmsg('Her blokta tür (type) olmalı.'));
    const spec = specs.get(item.type);
    if (!spec) throw new BlockError(tmsg('"{blok}" bloğu {fis} şablonunda yok.', { blok: item.type, fis: KIND_LABEL[kind] }));
    if (seen.has(item.type)) throw new BlockError(tmsg('"{blok}" bloğu iki kez var.', { blok: spec.label }));
    seen.add(item.type);
    const d = spec.defaults;
    const pick = <T>(key: string, ok: (v: unknown) => v is T, def: T): T => (item[key] === undefined ? def : ok(item[key]) ? (item[key] as T) : bad(tmsg('{blok}: "{alan}" geçersiz.', { blok: spec.label, alan: key })));
    const bool = (v: unknown): v is boolean => typeof v === 'boolean';
    const size = pick('size', (v): v is number => typeof v === 'number' && Number.isFinite(v), d.size);
    out.push({
      type: spec.type,
      enabled: pick('enabled', bool, d.enabled),
      align: pick('align', (v): v is BlockAlign => ALIGNS.includes(v as BlockAlign), d.align),
      bold: pick('bold', bool, d.bold),
      invert: pick('invert', bool, d.invert),
      font: pick('font', (v): v is BlockFont => FONTS.includes(v as BlockFont), d.font),
      size: Math.min(BLOCK_SIZE_MAX, Math.max(BLOCK_SIZE_MIN, Math.round(size))),
      divider: pick('divider', bool, d.divider),
      spaceAfter: pick('spaceAfter', (v): v is BlockSpace => SPACES.includes(v as BlockSpace), d.spaceAfter),
      options: normalizeOptions(spec, item.options),
    });
  }
  for (const b of defaultBlocks(kind)) if (!seen.has(b.type)) out.push({ ...b, enabled: false });
  return out;
}

function bad(message: string): never {
  throw new BlockError(message);
}

function normalizeOptions(spec: BlockSpec, raw: unknown): Record<string, unknown> {
  if (raw !== undefined && raw !== null && !isObj(raw)) bad(tmsg('{blok}: seçenekler geçersiz.', { blok: spec.label }));
  const src = (raw ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const o of spec.options) {
    const v = src[o.key];
    if (v === undefined || v === null) {
      out[o.key] = cloneDefault(o.default);
      continue;
    }
    switch (o.type) {
      case 'boolean':
        if (typeof v !== 'boolean') bad(tmsg('{blok}: "{alan}" açık/kapalı olmalı.', { blok: spec.label, alan: o.label }));
        out[o.key] = v;
        break;
      case 'text':
        if (typeof v !== 'string' || v.length > MAX_TEXT_LINE) bad(tmsg('{blok}: "{alan}" en çok {sayi} karakter.', { blok: spec.label, alan: o.label, sayi: MAX_TEXT_LINE }));
        out[o.key] = v.trim();
        break;
      case 'url': {
        if (typeof v !== 'string' || v.length > 500) bad(tmsg('{blok}: "{alan}" geçersiz.', { blok: spec.label, alan: o.label }));
        const t = v.trim();
        if (t && !isHttpsUrl(t)) bad(tmsg('{blok}: "{alan}" https:// ile başlamalı.', { blok: spec.label, alan: o.label }));
        out[o.key] = t;
        break;
      }
      case 'select': {
        const t = typeof v === 'string' ? v.trim().toLowerCase() : null;
        if (t === null || !o.choices?.some((c) => c.value === t)) bad(tmsg('{blok}: "{alan}" geçersiz.', { blok: spec.label, alan: o.label }));
        out[o.key] = t;
        break;
      }
      case 'lines': {
        const arr = typeof v === 'string' ? v.split('\n') : v;
        if (!Array.isArray(arr) || !arr.every((x) => typeof x === 'string')) bad(tmsg('{blok}: "{alan}" satır listesi olmalı.', { blok: spec.label, alan: o.label }));
        const ls = (arr as string[]).map((x) => x.replace(/\s+$/, ''));
        while (ls.length && !ls[ls.length - 1]) ls.pop();
        if (ls.length > MAX_TEXT_LINES) bad(tmsg('{blok}: en çok {sayi} satır.', { blok: spec.label, sayi: MAX_TEXT_LINES }));
        if (ls.some((x) => x.length > MAX_TEXT_LINE)) bad(tmsg('{blok}: satır en çok {sayi} karakter.', { blok: spec.label, sayi: MAX_TEXT_LINE }));
        out[o.key] = ls;
        break;
      }
    }
  }
  return out;
}

export function isHttpsUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Saklı (eski ya da bozuk) blokları okurken: hata yerine fabrika şablonu. */
export function safeBlocks(kind: ReceiptKind, raw: unknown): ReceiptBlock[] {
  try {
    return normalizeBlocks(kind, raw);
  } catch {
    return defaultBlocks(kind);
  }
}

// ---------------------------------------------------------------------------
// Örnek veri (tasarımcının ön izlemesi; Kardo'nun örneğine benzer: seçenekli
// ve indirimli ürün, notlu ürün, adisyon indirimi, iki ödeme, iki KDV oranı)
// ---------------------------------------------------------------------------

const SAMPLE_AT = '2026-12-13T18:42:00.000Z';

export function sampleBill(kind: 'BILL' | 'RECEIPT' = 'RECEIPT'): BillReceiptData {
  return {
    kind,
    business: { name: 'Örnek Kafe', legalName: 'Örnek Gıda Ltd. Şti.', address: 'Caferağa Mah. Moda Cad. No:12 Kadıköy/İstanbul', phone: '0216 555 01 02', taxOffice: 'Kadıköy', taxNumber: '1234567890', logoUrl: null },
    branchName: 'Moda',
    ticketNumber: 128,
    callNumber: null,
    tableName: 'Bahçe 4',
    areaName: 'Bahçe',
    orderType: 'DINE_IN',
    openedAt: '2026-12-13T17:55:00.000Z',
    closedAt: kind === 'RECEIPT' ? SAMPLE_AT : null,
    printedAt: SAMPLE_AT,
    timezone: 'Europe/Istanbul',
    staffName: 'Ayşe Yılmaz',
    waiterName: 'Mehmet Öztürk',
    customerName: 'Gül Şahin',
    guestCount: 3,
    ticketNote: 'Doğum günü; tatlıyla mum gelsin.',
    lines: [
      { name: 'Latte', quantity: 2, unitPrice: 9_500, total: 19_000, detail: [{ kind: 'OPTION', name: 'Yulaf sütü', group: 'Süt' }, { kind: 'OPTION', name: 'Ekstra shot', group: 'Ekstra' }], discount: 1_900 },
      { name: 'Izgara köfte (çift porsiyon, pilav ve közlenmiş biber ile)', quantity: 1, unitPrice: 42_000, total: 42_000, detail: [{ kind: 'PORTION', name: '1,5 porsiyon' }], note: 'Az pişmiş, soğansız' },
      { name: 'Çay', quantity: 3, unitPrice: 2_000, total: 6_000, detail: [], treat: true },
    ],
    subtotal: 67_000,
    discountTotal: 5_400,
    serviceCharge: 0,
    treatTotal: 6_000,
    total: 55_600,
    taxes: [
      { rateBp: 1000, base: 41_455, tax: 4_145 },
      { rateBp: 2000, base: 8_333, tax: 1_667 },
    ],
    payments: [
      { name: 'Nakit', amount: 30_000, tendered: 40_000, change: 10_000 },
      { name: 'Kredi kartı', amount: 25_600 },
    ],
    paidTotal: 55_600,
    wifi: [{ ssid: 'OrnekKafe-Misafir', password: 'kahve2026', label: null }],
    qr: { url: 'https://ornek.example/yorum', caption: 'Görüşünüzü yazın' },
    trackingUrl: '',
    footer: 'Bizi tercih ettiğiniz için teşekkürler!',
    currency: 'TRY',
  };
}

export function sampleKitchen(kind: KitchenReceiptData['kind'] = 'ORDER'): KitchenReceiptData {
  return {
    kind,
    businessName: 'Örnek Kafe',
    branchName: 'Moda',
    stationName: 'Sıcak',
    ticketNumber: 128,
    callNumber: null,
    tableName: 'Bahçe 4',
    areaName: 'Bahçe',
    fromTableName: kind === 'MOVE' || kind === 'MERGE' ? 'Salon 2' : null,
    orderType: 'DINE_IN',
    guestCount: 3,
    waiterName: 'Mehmet Öztürk',
    staffName: 'Ayşe Yılmaz',
    terminalName: 'Kasa 1',
    at: SAMPLE_AT,
    timezone: 'Europe/Istanbul',
    course: 2,
    courseName: 'Ana yemek',
    ticketNote: 'Doğum günü masası',
    reason: kind === 'VOID' || kind === 'WASTE' ? 'Müşteri vazgeçti' : null,
    items: [
      { name: 'Izgara köfte (çift porsiyon, pilav ve közlenmiş biber ile)', quantity: 1, detail: [{ kind: 'PORTION', name: '1,5 porsiyon' }, { kind: 'OPTION', name: 'Acılı', group: 'Acı' }], note: 'Soğansız', names: { en: 'Grilled meatballs', uz: 'Gril kofta', pl: 'Grillowane kotleciki', ro: 'Chiftele la grătar', sr: 'Ćufte na žaru', nl: 'Gegrilde gehaktballen' } },
      { name: 'Mercimek çorbası', quantity: 2, detail: [], note: 'ALERJEN: gluten yok', names: { en: 'Lentil soup', uz: 'Yasmiq sho‘rva', pl: 'Zupa z soczewicy', ro: 'Supă de linte', sr: 'Čorba od sočiva', nl: 'Linzensoep' } },
      { name: 'Öğle menüsü', quantity: 1, detail: [{ kind: 'COMPONENT', name: 'Tavuk şiş', group: 'Ana yemek' }, { kind: 'COMPONENT', name: 'Ayran', group: 'İçecek' }] },
    ],
  };
}

export function sampleReport(): ReportReceiptData {
  return {
    title: 'Gün sonu (Z) raporu',
    businessName: 'Örnek Kafe',
    branchName: 'Moda',
    from: '2026-12-13T05:00:00.000Z',
    to: '2026-12-13T21:00:00.000Z',
    printedAt: '2026-12-13T21:05:00.000Z',
    timezone: 'Europe/Istanbul',
    categories: [
      { name: 'Sıcak içecekler', quantity: 84, total: 512_000 },
      { name: 'Ana yemekler', quantity: 31, total: 1_302_000 },
      { name: 'Tatlılar', quantity: 12, total: 168_000 },
    ],
    payments: [
      { name: 'Nakit', total: 620_000 },
      { name: 'Kredi kartı', total: 1_362_000 },
    ],
    summary: [
      { label: 'Adisyon sayısı', value: '57' },
      { label: 'Açık masa tutarı', value: '₺0,00' },
      { label: 'İkram', value: '₺120,00' },
      { label: 'İptal / iade', value: '2 / ₺85,00' },
    ],
    footer: null,
    currency: 'TRY',
  };
}

export function sampleLabel(): LabelReceiptData {
  return { name: 'Kuru kayısı (Malatya)', price: 42_000, saleUnit: 'KG', unitPrice: 42_000, barcode: '8690000000012', code: 'KYS', printedAt: SAMPLE_AT, timezone: 'Europe/Istanbul', currency: 'TRY' };
}

export function sampleData(kind: ReceiptKind) {
  switch (kind) {
    case 'BILL':
      return sampleBill();
    case 'KITCHEN':
      return sampleKitchen('ORDER');
    case 'VOID':
      return sampleKitchen('VOID');
    case 'MOVE':
      return sampleKitchen('MOVE');
    case 'REPORT':
      return sampleReport();
    case 'LABEL':
      return sampleLabel();
  }
}

/** Tasarımcı şeması: blok kataloğu, ortak seçenekler ve örnek veri. */
export function templateSchema(kind: ReceiptKind) {
  return {
    kind,
    label: KIND_LABEL[kind],
    columns: [32, 42, 48],
    common: {
      align: ALIGNS.map((v) => ({ value: v, label: v === 'left' ? 'Sol' : v === 'center' ? 'Orta' : 'Sağ' })),
      font: FONTS.map((v) => ({ value: v, label: FONT_LABEL[v] })),
      size: { min: BLOCK_SIZE_MIN, max: BLOCK_SIZE_MAX, escpos: [{ upTo: 29, size: 1 }, { upTo: 47, size: 2 }, { upTo: BLOCK_SIZE_MAX, size: 3 }] },
      spaceAfter: SPACES.map((v) => ({ value: v, label: SPACE_LABEL[v] })),
    },
    blocks: BLOCK_CATALOG[kind].map((s) => ({ type: s.type, label: s.label, help: s.help ?? null, common: s.common, options: s.options, defaults: { ...s.defaults, options: Object.fromEntries(s.options.map((o) => [o.key, o.default])) } })),
    defaults: defaultBlocks(kind),
    sample: sampleData(kind),
  };
}
