// Sunucudaki apps/api/src/pos/printing/print-settings.ts dosyasının birebir kopyası. Elle değiştirmeyin:
// sunucudaki dosyayı değiştirip `node apps/web/scripts/sync-print-render.mjs` çalıştırın.
/**
 * POS-6: yazdırma ayarları (Kardo'nun 14 anahtarı + fazlası) ve kural tablosu.
 * Kardo karşılıkları `K pos/05:17-28`, `K pos/16:63-66`.
 * SÖZLEŞME: `DEFAULT_PRINT_SETTINGS`, `PrintSettingsValues`, `targetsFor`.
 */
import { PRINT_CHANNELS, PRINT_EVENTS, type PrintChannel, type PrintEvent, type PrintRule, type PrintTarget } from './print-types';
import { tmsg } from '../../i18n/msg';

/** 'A4' (3 × 8 tabaka) ya da etiketin eni x boyu, mm ('60x40'). */
export type LabelSize = 'A4' | `${number}x${number}`;
export const LABEL_ORIENTATIONS = ['HORIZONTAL', 'VERTICAL'] as const;
export type LabelOrientation = (typeof LABEL_ORIENTATIONS)[number];
/** Etiketin eni ve boyu için sınırlar (mm). */
export const LABEL_MM = { min: 20, max: 150 };
/** Etiketteki yazıların boyutu için sınırlar (yüzde). */
export const LABEL_TEXT = { min: 50, max: 200 };

/** Etiketin eni ve boyu (mm); A4 tabakada ve geçersiz ölçüde null. */
export function labelMm(size: unknown): { width: number; height: number } | null {
  const m = typeof size === 'string' ? /^([1-9]\d{1,2})x([1-9]\d{1,2})$/.exec(size) : null;
  if (!m) return null;
  const [width, height] = [Number(m[1]), Number(m[2])];
  return [width, height].every((n) => n >= LABEL_MM.min && n <= LABEL_MM.max) ? { width, height } : null;
}

export const isLabelSize = (size: unknown): size is LabelSize => size === 'A4' || !!labelMm(size);

export interface PrintSettingsValues {
  // ---- Kardo "Yazdırma" anahtarları (1–14) ----
  /** 1 Sipariş girilince (mutfağa gönderilince) yazdır. */
  printOnOrder: boolean;
  /** 2 Fişte logo. */
  logoOnReceipt: boolean;
  /** 3 Masa değişikliğinde (taşımada) yazdır. */
  printOnTableMove: boolean;
  /** 4 Masa birleşmede yazdır. */
  printOnMerge: boolean;
  /** 5 İptal/iade yazdır. */
  printOnVoid: boolean;
  /** 6 Masalı satışta kapanışta (ödeme) adisyon fişi yazdır. */
  printOnCloseTable: boolean;
  /** 7 Hızlı satışta kapanışta yazdır. */
  printOnCloseQuick: boolean;
  /** 8 Paket servis çıktısı onaylanınca gelsin (POS-7 olayı). */
  printOnDeliveryConfirm: boolean;
  /** 9 Mutfak fişinde küçük yazı. */
  kitchenSmallFont: boolean;
  /** 10 Menü ürünlerini tek satırda birleştir (ürün bayrağı `printAsSingleLine` de bunu yapar). */
  setMenuSingleLine: boolean;
  /** 11 Hesap yazdırılınca masa rengi değişsin (5 dk nötr; masa "hesap istendi"). */
  billPrintedColor: boolean;
  /** 12 Fişte fiş (adisyon) numarası. */
  receiptNumber: boolean;
  /** 13 Fişte personel adı. */
  staffName: boolean;
  /** 14 Adisyon yazdırırken notları göster. */
  notesOnBill: boolean;
  // ---- Genel bölümden ----
  /** 15 Hızlı satışta ürünleri mutfağa gönder/yazdır (KDS ve numaratörü etkiler). */
  quickSaleKitchen: boolean;
  /** Marş (kurs) sistemi. */
  scaleEnabled: boolean;
  coursesEnabled: boolean;
  /** Marş adları (1. marş = ilk ad). */
  courseNames: string[];
  /** Menü bileşenlerini kendi istasyonlarına ayrı kart/fiş olarak böl. */
  splitSetComponents: boolean;
  /** Sipariş zil numarası: OFF, TICKET (adisyon no), MANUAL (garson girer). */
  callNumberMode: 'OFF' | 'TICKET' | 'MANUAL';
  /** Ürünün kendi yazıcısı istasyon yönlendirmesinden önce (`use_own_printers_on_products`). */
  useOwnPrinters: boolean;
  /** Gel-al siparişinde yazdır. */
  printOnTakeaway: boolean;
  /** Yeni kuver eklenince yazdır. */
  printOnNewCover: boolean;
  /** Tek fiş: aynı istasyonun kalemleri tek fişte (kapalıysa kalem başına fiş). */
  singleTicket: boolean;
  /** Kapanışta müşteri nüshası. */
  customerCopy: boolean;
  /** Yazıcıya serbest mesaj (200 karakter). */
  printerMessages: boolean;
  /** Mutfak fişinde fiyat yok; adisyon fişinde KDV tablosu. */
  taxTableOnBill: boolean;
  // ---- Kardo `K pos/16:63` ve bizim ekler ----
  /** Adisyon (hesap/kapanış) fişinin kopya sayısı (Kardo `receipt_print_count`, 1–5). */
  billCopies: number;
  /** Müşteri ekranında canlı adisyon (Kardo "arka ekranda adisyon göster"); kapalıysa ekran hep boşta slayt. */
  customerDisplayTicket: boolean;
  /** Etiket basımında son kullanılan ölçü (işletmede hatırlanır): A4 tabaka ya da en x boy, mm. */
  labelSize: LabelSize;
  /** Yazının etiketteki yönü: enine (HORIZONTAL) ya da boyuna (VERTICAL). A4 tabakada geçmez. */
  labelOrientation: LabelOrientation;
  /** Etikette ad, fiyat, birim fiyat ve barkod numarasının boyutu, yüzde (PDF basımı). */
  labelNameSize: number;
  labelPriceSize: number;
  labelUnitPriceSize: number;
  labelBarcodeSize: number;
  // ---- Kuyruk ----
  /** Deneme hakkı (iş başına). */
  maxAttempts: number;
  /** Art arda bu kadar hatadan sonra yedek yazıcıya aktar. */
  failoverAfter: number;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettingsValues = {
  printOnOrder: true,
  logoOnReceipt: false,
  printOnTableMove: true,
  printOnMerge: true,
  printOnVoid: true,
  printOnCloseTable: false,
  printOnCloseQuick: false,
  printOnDeliveryConfirm: true,
  kitchenSmallFont: false,
  setMenuSingleLine: false,
  billPrintedColor: true,
  receiptNumber: true,
  staffName: true,
  notesOnBill: true,
  quickSaleKitchen: true,
  scaleEnabled: true,
  coursesEnabled: false,
  courseNames: ['Başlangıç', 'Ana yemek', 'Tatlı'],
  splitSetComponents: true,
  callNumberMode: 'TICKET',
  useOwnPrinters: true,
  printOnTakeaway: true,
  printOnNewCover: false,
  singleTicket: true,
  customerCopy: false,
  printerMessages: true,
  taxTableOnBill: true,
  billCopies: 1,
  customerDisplayTicket: true,
  labelSize: 'A4',
  labelOrientation: 'HORIZONTAL',
  labelNameSize: 100,
  labelPriceSize: 100,
  labelUnitPriceSize: 100,
  labelBarcodeSize: 100,
  maxAttempts: 6,
  failoverAfter: 2,
};

/**
 * Bir olay ve kanal için uygulanan kurallar (etkin olanlar, kopya sayısıyla).
 * Kurallar boşsa ayarlardan türetilen varsayılan kurallar kullanılır
 * (`PosReceiptsService.printSettings` her zaman geçerli kuralları döner).
 */
export function targetsFor(rules: PrintRule[], event: PrintEvent, channel: PrintChannel): PrintRule[] {
  return rules.filter((r) => r.enabled && r.event === event && (!r.channels.length || r.channels.includes(channel)));
}

// ---------------------------------------------------------------------------
// Doğrulama (yalnız değiştirilen anahtarlar saklanır)
// ---------------------------------------------------------------------------

export class PrintSettingsError extends Error {}
export type PrintSettingKey = keyof PrintSettingsValues;
export const PRINT_SETTING_KEYS = Object.keys(DEFAULT_PRINT_SETTINGS) as PrintSettingKey[];

const ENUMS: Partial<Record<PrintSettingKey, readonly string[]>> = {
  callNumberMode: ['OFF', 'TICKET', 'MANUAL'],
  labelOrientation: LABEL_ORIENTATIONS,
};
const RANGES: Partial<Record<PrintSettingKey, [number, number]>> = {
  maxAttempts: [1, 10],
  failoverAfter: [1, 10],
  billCopies: [1, 5],
  labelNameSize: [LABEL_TEXT.min, LABEL_TEXT.max],
  labelPriceSize: [LABEL_TEXT.min, LABEL_TEXT.max],
  labelUnitPriceSize: [LABEL_TEXT.min, LABEL_TEXT.max],
  labelBarcodeSize: [LABEL_TEXT.min, LABEL_TEXT.max],
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Kısmi ayar katmanı: bilinmeyen anahtar ya da yanlış tür hata; `null` anahtarı siler (varsayılana döner). */
export function normalizePrintSettings(raw: unknown): Partial<PrintSettingsValues> {
  if (raw === null || raw === undefined) return {};
  if (!isObj(raw)) throw new PrintSettingsError(tmsg('Ayarlar nesne olmalı.'));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in DEFAULT_PRINT_SETTINGS)) throw new PrintSettingsError(tmsg('Bilinmeyen ayar: {ayar}.', { ayar: k }));
    if (v === null || v === undefined) continue;
    const key = k as PrintSettingKey;
    const def = DEFAULT_PRINT_SETTINGS[key];
    if (typeof def === 'boolean') {
      if (typeof v !== 'boolean') throw new PrintSettingsError(tmsg('{ayar} açık/kapalı olmalı.', { ayar: k }));
      out[k] = v;
    } else if (typeof def === 'number') {
      const [min, max] = RANGES[key] ?? [0, 1000];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new PrintSettingsError(tmsg('{ayar} {en_az}–{en_cok} arasında tam sayı olmalı.', { ayar: k, en_az: min, en_cok: max }));
      out[k] = v;
    } else if (Array.isArray(def)) {
      if (!Array.isArray(v) || v.length < 1 || v.length > 9 || !v.every((x) => typeof x === 'string' && x.trim().length >= 1 && x.trim().length <= 30)) {
        throw new PrintSettingsError(tmsg('Marş adları 1–9 ad, her biri 1–30 karakter olmalı.'));
      }
      out[k] = v.map((x: string) => x.trim());
    } else {
      const allowed = ENUMS[key];
      if (typeof v !== 'string' || (allowed && !allowed.includes(v)) || (key === 'labelSize' && !isLabelSize(v))) throw new PrintSettingsError(tmsg('{ayar} geçersiz.', { ayar: k }));
      out[k] = v;
    }
  }
  return out as Partial<PrintSettingsValues>;
}

/** Saklanan katman + varsayılan → geçerli değerler. Tanınmayan ya da bozuk anahtar yalnız kendisi varsayılana düşer. */
export function effectivePrintSettings(stored: unknown): PrintSettingsValues {
  let layer: Partial<PrintSettingsValues> = {};
  for (const [k, v] of isObj(stored) ? Object.entries(stored) : []) {
    try {
      layer = { ...layer, ...normalizePrintSettings({ [k]: v }) };
    } catch {
      /* bu anahtar varsayılanda kalır */
    }
  }
  return { ...DEFAULT_PRINT_SETTINGS, ...layer, courseNames: [...(layer.courseNames ?? DEFAULT_PRINT_SETTINGS.courseNames)] };
}

/** Yalnız varsayılandan farklı anahtarlar (saklanacak katman). */
export function diffFromDefaults(values: PrintSettingsValues): Partial<PrintSettingsValues> {
  const out: Record<string, unknown> = {};
  for (const k of PRINT_SETTING_KEYS) if (JSON.stringify(values[k]) !== JSON.stringify(DEFAULT_PRINT_SETTINGS[k])) out[k] = values[k];
  return out as Partial<PrintSettingsValues>;
}

// ---------------------------------------------------------------------------
// Kural tablosu ↔ Kardo'nun anahtarları
// ---------------------------------------------------------------------------

export const EVENT_LABEL: Record<PrintEvent, string> = {
  ORDER: 'Sipariş girilince (mutfağa gönderim)',
  VOID: 'İptal / iade',
  MOVE_TABLE: 'Masa taşıma',
  MERGE: 'Masa birleştirme',
  CLOSE_TABLE: 'Masalı satış kapanışı',
  CLOSE_QUICK: 'Hızlı satış kapanışı',
  BILL: 'Hesap (ön hesap) istenince',
  DELIVERY_CONFIRM: 'Paket siparişi onaylanınca',
  TAKEAWAY: 'Gel-al siparişi',
  NEW_COVER: 'Yeni kuver eklenince',
};
export const CHANNEL_LABEL: Record<PrintChannel, string> = { DINE_IN: 'Masalı satış', QUICK: 'Hızlı satış', TAKEAWAY: 'Gel-al', DELIVERY: 'Paket' };
export const TARGET_LABEL: Record<PrintTarget, string> = { STATIONS: 'Kalemlerin istasyon yazıcıları', BILL_PRINTER: 'Adisyon yazıcısı', PRINTER: 'Seçilen yazıcı' };

/**
 * Kardo'nun anahtarı → kural satırı. `channels` boşsa bütün kanallar.
 * Sıra Kardo'nun "Yazdırma" bölümündeki sıradır (`K pos/05:17-28`).
 */
export const KARDO_RULE_KEYS: { key: PrintSettingKey; kardo: string; event: PrintEvent; channels: PrintChannel[]; target: PrintTarget }[] = [
  { key: 'printOnOrder', kardo: 'Sipariş girilince yazdır', event: 'ORDER', channels: [], target: 'STATIONS' },
  { key: 'printOnTableMove', kardo: 'Masa değişikliğinde yazdır', event: 'MOVE_TABLE', channels: ['DINE_IN'], target: 'STATIONS' },
  { key: 'printOnMerge', kardo: 'Masa birleşmede yazdır', event: 'MERGE', channels: ['DINE_IN'], target: 'STATIONS' },
  { key: 'printOnVoid', kardo: 'İptal/iade yazdır', event: 'VOID', channels: [], target: 'STATIONS' },
  { key: 'printOnCloseTable', kardo: 'Masalı satışta kapanışta yazdır', event: 'CLOSE_TABLE', channels: ['DINE_IN'], target: 'BILL_PRINTER' },
  { key: 'printOnCloseQuick', kardo: 'Hızlı satışta kapanışta yazdır', event: 'CLOSE_QUICK', channels: ['QUICK', 'TAKEAWAY', 'DELIVERY'], target: 'BILL_PRINTER' },
  { key: 'printOnDeliveryConfirm', kardo: 'Paket servis çıktısı onaylanınca gelsin', event: 'DELIVERY_CONFIRM', channels: ['DELIVERY'], target: 'STATIONS' },
  { key: 'printOnTakeaway', kardo: 'Gel-al siparişinde yazdır (take_away_print_enabled)', event: 'TAKEAWAY', channels: ['TAKEAWAY'], target: 'STATIONS' },
  { key: 'printOnNewCover', kardo: 'Yeni kuver eklenince yazdır (print_on_new_couvert)', event: 'NEW_COVER', channels: ['DINE_IN'], target: 'STATIONS' },
];

/** Kurallar saklanmamışsa (boş) ayarlardan türetilen tablo; her olayın bir satırı vardır. */
export function defaultRules(values: PrintSettingsValues): PrintRule[] {
  const rules: PrintRule[] = KARDO_RULE_KEYS.map((m) => {
    let channels = [...m.channels];
    // "Hızlı satışta ürün yazdır" kapalı: hızlı satış siparişi mutfağa basılmaz (KDS/numaratör de etkilenir).
    if (m.event === 'ORDER' && !values.quickSaleKitchen) channels = PRINT_CHANNELS.filter((c) => c !== 'QUICK');
    const billTarget = m.target === 'BILL_PRINTER';
    return {
      id: `default-${m.event}`,
      event: m.event,
      channels,
      target: m.target,
      printerId: null,
      copies: billTarget ? values.billCopies + (values.customerCopy ? 1 : 0) : 1,
      enabled: !!values[m.key],
    };
  });
  rules.push({ id: 'default-BILL', event: 'BILL', channels: [], target: 'BILL_PRINTER', printerId: null, copies: values.billCopies, enabled: true });
  return rules;
}

/** Kural tablosundan Kardo anahtarları (tablo değişince anahtarlar da tutarlı kalsın). */
export function keysFromRules(rules: PrintRule[], values: PrintSettingsValues): PrintSettingsValues {
  const next = { ...values };
  for (const m of KARDO_RULE_KEYS) {
    const rows = rules.filter((r) => r.event === m.event);
    (next as Record<string, unknown>)[m.key] = rows.some((r) => r.enabled);
  }
  const order = rules.filter((r) => r.event === 'ORDER' && r.enabled);
  if (order.length) next.quickSaleKitchen = order.some((r) => !r.channels.length || r.channels.includes('QUICK'));
  return next;
}

export const MAX_RULES = 50;

/** Gelen kural tablosunu doğrular. */
export function normalizeRules(raw: unknown): PrintRule[] {
  if (!Array.isArray(raw)) throw new PrintSettingsError(tmsg('Kurallar liste olmalı.'));
  if (raw.length > MAX_RULES) throw new PrintSettingsError(tmsg('En çok {sayi} kural olabilir.', { sayi: MAX_RULES }));
  const ids = new Set<string>();
  return raw.map((r, i) => {
    if (!isObj(r)) throw new PrintSettingsError(tmsg('{sira}. kural geçersiz.', { sira: i + 1 }));
    const event = r.event as PrintEvent;
    if (!PRINT_EVENTS.includes(event)) throw new PrintSettingsError(tmsg('{sira}. kural: olay geçersiz.', { sira: i + 1 }));
    const channels = r.channels === undefined || r.channels === null ? [] : r.channels;
    if (!Array.isArray(channels) || !channels.every((c) => PRINT_CHANNELS.includes(c as PrintChannel))) throw new PrintSettingsError(tmsg('{sira}. kural: kanal geçersiz.', { sira: i + 1 }));
    const target = r.target as PrintTarget;
    if (!['STATIONS', 'BILL_PRINTER', 'PRINTER'].includes(target)) throw new PrintSettingsError(tmsg('{sira}. kural: hedef geçersiz.', { sira: i + 1 }));
    const printerId = typeof r.printerId === 'string' && r.printerId ? r.printerId : null;
    if (target === 'PRINTER' && (!printerId || !/^[0-9a-f-]{36}$/i.test(printerId))) throw new PrintSettingsError(tmsg('{sira}. kural: yazıcı seçin.', { sira: i + 1 }));
    const copies = r.copies === undefined ? 1 : r.copies;
    if (typeof copies !== 'number' || !Number.isInteger(copies) || copies < 1 || copies > 5) throw new PrintSettingsError(tmsg('{sira}. kural: kopya 1–5 olmalı.', { sira: i + 1 }));
    let id = typeof r.id === 'string' && r.id.length <= 64 && r.id ? r.id : `rule-${i + 1}`;
    if (ids.has(id)) id = `${id}-${i + 1}`;
    ids.add(id);
    return { id, event, channels: [...new Set(channels as PrintChannel[])], target, printerId: target === 'PRINTER' ? printerId : null, copies, enabled: r.enabled === undefined ? true : !!r.enabled };
  });
}

/** Saklanan kurallar (boş ya da bozuksa ayarlardan türetilir). */
export function effectiveRules(stored: unknown, values: PrintSettingsValues): { rules: PrintRule[]; custom: boolean } {
  if (Array.isArray(stored) && stored.length) {
    try {
      return { rules: normalizeRules(stored), custom: true };
    } catch {
      /* bozuk tablo: varsayılan */
    }
  }
  return { rules: defaultRules(values), custom: false };
}

// ---------------------------------------------------------------------------
// Senaryo başına hazır setler (Kardo'da anahtar anahtar; `E·A-01` "kazanmak için iş")
// ---------------------------------------------------------------------------

export const PRINT_PRESETS = ['CAFE', 'RESTAURANT', 'DELIVERY_KITCHEN'] as const;
export type PrintPreset = (typeof PRINT_PRESETS)[number];

export const PRESET_INFO: Record<PrintPreset, { label: string; description: string; values: Partial<PrintSettingsValues> }> = {
  CAFE: {
    label: 'Kafe',
    description: 'Hızlı satış ağırlıklı: sipariş bara basılır, kapanışta fiş, zil numarası adisyon no.',
    values: {
      printOnOrder: true,
      quickSaleKitchen: true,
      printOnCloseQuick: true,
      printOnCloseTable: false,
      printOnTableMove: false,
      printOnMerge: false,
      printOnVoid: true,
      coursesEnabled: false,
      callNumberMode: 'TICKET',
      customerCopy: false,
      kitchenSmallFont: false,
      singleTicket: true,
    },
  },
  RESTAURANT: {
    label: 'Restoran',
    description: 'Masalı servis: marş sistemi, taşıma/birleştirme fişi, kapanışta adisyon, zil numarası yok.',
    values: {
      printOnOrder: true,
      quickSaleKitchen: false,
      printOnCloseQuick: false,
      printOnCloseTable: true,
      printOnTableMove: true,
      printOnMerge: true,
      printOnVoid: true,
      printOnNewCover: false,
      coursesEnabled: true,
      callNumberMode: 'OFF',
      customerCopy: false,
      singleTicket: true,
    },
  },
  DELIVERY_KITCHEN: {
    label: 'Paket mutfağı',
    description: 'Paket ve gel-al: onaylanınca mutfağa, kapanışta müşteri nüshasıyla fiş, zil numarası.',
    values: {
      printOnOrder: true,
      quickSaleKitchen: true,
      printOnDeliveryConfirm: true,
      printOnTakeaway: true,
      printOnCloseQuick: true,
      printOnCloseTable: false,
      printOnTableMove: false,
      printOnMerge: false,
      coursesEnabled: false,
      callNumberMode: 'TICKET',
      customerCopy: true,
      singleTicket: true,
    },
  },
};

/** Hazır set uygulanır; kural tablosu yeniden ayarlardan türetilir. */
export function applyPreset(values: PrintSettingsValues, preset: PrintPreset): PrintSettingsValues {
  return { ...values, ...PRESET_INFO[preset].values };
}
