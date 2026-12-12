/**
 * Gün sonu kör sayım (33. aşama): beklenen değer ve fark hesabı.
 *
 * Saf mantık: veritabanına dokunmaz. Satış toplamları ve önceki sayım
 * servisten verilir; burada yalnızca hesap yapılır.
 *
 * Kör sayım: personel saydığı değeri beklenen değeri görmeden girer. Fark
 * yalnızca sayım farklarını görebilen yöneticiye gösterilir.
 *
 * Birimler: nakit tutarlar kuruş (tam sayı), ürün miktarları ondalıklı sayı.
 */

export type CountItemKind = 'CASH' | 'ITEM';
export type CountExpectation = 'NONE' | 'PREVIOUS' | 'SALES';

export const MAX_TEMPLATE_ITEMS = 60;
export const MAX_TEMPLATES_PER_BUSINESS = 30;
export const MAX_CASH_OUTS = 30;
export const MAX_PRODUCT_MATCH = 20;
/** Rapor aralığı (gün). */
export const MAX_REPORT_DAYS = 62;

export const EXPECTATION_LABEL: Record<CountItemKind, Partial<Record<CountExpectation, string>>> = {
  CASH: {
    NONE: 'Yalnızca sayım (beklenen hesaplanmaz)',
    SALES: 'Açılış + nakit satış - kasadan çıkan',
  },
  ITEM: {
    NONE: 'Yalnızca sayım (beklenen hesaplanmaz)',
    PREVIOUS: 'Önceki sayım + gelen (demirbaş, tabak-bardak)',
    SALES: 'Önceki sayım + gelen - satılan',
  },
};

/** Bu kalem türünde bu beklenen hesabı seçilebilir mi? */
export function expectationAllowed(kind: CountItemKind, e: CountExpectation): boolean {
  return EXPECTATION_LABEL[kind][e] !== undefined;
}

/** Varsayılan beklenen hesabı: nakitte satıştan, üründe yok. */
export function defaultExpectation(kind: CountItemKind): CountExpectation {
  return kind === 'CASH' ? 'SALES' : 'NONE';
}

/** Neden beklenen hesaplanamadı? (yöneticiye açıklama) */
export type NoExpectedReason =
  /** Kalemde beklenen hesabı seçilmemiş. */
  | 'NOT_TRACKED'
  /** Satış ve kasa modülü kapalı. */
  | 'SALES_MODULE_OFF'
  /** Üründe önceki sayım yok (ilk sayım). */
  | 'NO_PREVIOUS'
  /** Satıştan beklenen üründe eşleşen ürün adı/kodu tanımlanmamış. */
  | 'NO_PRODUCT_MATCH';

export const NO_EXPECTED_TEXT: Record<NoExpectedReason, string> = {
  NOT_TRACKED: 'Bu kalemde beklenen hesaplanmıyor.',
  SALES_MODULE_OFF: 'Satış ve kasa modülü kapalı: beklenen hesaplanmaz, yalnızca sayım kaydı tutulur.',
  NO_PREVIOUS: 'İlk sayım: karşılaştırılacak önceki sayım yok.',
  NO_PRODUCT_MATCH: 'Satıştaki ürün adı ya da kodu tanımlanmamış.',
};

export interface EntryInput {
  kind: CountItemKind;
  expectation: CountExpectation;
  /** Nakit: kasa avansı (kuruş). */
  openingAmount: number | null;
  productMatch: string[];
  /** Nakit: kuruş, ürün: birim. Boş: 0. */
  tolerance: number | null;
  /** Nakit: sayılan tutar (kuruş). Ürün: sayılan miktar. */
  counted: number;
  /** Ürün: gelen miktar. */
  received: number | null;
  /** Nakit: kasadan çıkan toplam (kuruş). */
  cashOutTotal: number;
}

export interface ExpectationContext {
  salesModuleOn: boolean;
  /** Ürün: aynı kalemin bir önceki geçerli sayımı (yoksa null). */
  previousCounted: number | null;
  /**
   * Penceredeki satış: nakitte net nakit tahsilat (kuruş), üründe net
   * satılan miktar. Hesaplanmadıysa (gerekmediyse) null.
   */
  sales: number | null;
}

export interface EntryResult {
  expected: number | null;
  /** Sayılan - beklenen. Nakitte eksi: kasa açığı, artı: kasa fazlası. */
  difference: number | null;
  flagged: boolean;
  reason: NoExpectedReason | null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function expectedFor(e: EntryInput, ctx: ExpectationContext): { expected: number | null; reason: NoExpectedReason | null } {
  if (e.expectation === 'NONE') return { expected: null, reason: 'NOT_TRACKED' };
  if (e.kind === 'CASH') {
    // Nakitte yalnızca satıştan beklenen vardır.
    if (!ctx.salesModuleOn) return { expected: null, reason: 'SALES_MODULE_OFF' };
    return { expected: (e.openingAmount ?? 0) + (ctx.sales ?? 0) - e.cashOutTotal, reason: null };
  }
  if (e.expectation === 'SALES') {
    if (!ctx.salesModuleOn) return { expected: null, reason: 'SALES_MODULE_OFF' };
    if (e.productMatch.length === 0) return { expected: null, reason: 'NO_PRODUCT_MATCH' };
  }
  if (ctx.previousCounted === null) return { expected: null, reason: 'NO_PREVIOUS' };
  const sold = e.expectation === 'SALES' ? ctx.sales ?? 0 : 0;
  return { expected: round3(ctx.previousCounted + (e.received ?? 0) - sold), reason: null };
}

/** Fark ve işaret. Fark, toleransı aşarsa (eşit değil, aşarsa) işaretlenir. */
export function evaluate(e: EntryInput, ctx: ExpectationContext): EntryResult {
  const { expected, reason } = expectedFor(e, ctx);
  if (expected === null) return { expected: null, difference: null, flagged: false, reason };
  const difference = e.kind === 'CASH' ? Math.round(e.counted - expected) : round3(e.counted - expected);
  const tolerance = e.tolerance ?? 0;
  return { expected, difference, flagged: Math.abs(difference) > tolerance + 1e-9, reason: null };
}

/** TL → kuruş. */
export const toKurus = (tl: number) => Math.round(tl * 100);
/** Kuruş → TL. */
export const toTl = (kurus: number) => Math.round(kurus) / 100;

/**
 * Satış eşleşmesi: boşlukları kırpar, tekrarları (büyük/küçük harf farkı
 * gözetmeden) atar. Karşılaştırma veritabanında `lower()` ile yapılır.
 */
export function normalizeMatch(values: string[] | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values ?? []) {
    const t = v.trim().replace(/\s+/g, ' ');
    const key = t.toLowerCase();
    if (t && !seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out.slice(0, MAX_PRODUCT_MATCH);
}

/**
 * Personelin seçebileceği iş günleri: şubenin bugünü ve dünü (gece yarısından
 * sonra kapanan şube dünün sayımını girer).
 */
export function allowedBusinessDates(today: string): string[] {
  const d = new Date(`${today}T00:00:00.000Z`);
  const yesterday = new Date(d.getTime() - 86_400_000).toISOString().slice(0, 10);
  return [today, yesterday];
}

export interface SessionSummary {
  items: number;
  flagged: number;
  /** Nakit kalemlerin toplam farkı (kuruş), hesaplanabilenlerde. */
  cashDifference: number | null;
}

export function summarize(entries: { kind: CountItemKind; difference: number | null; flagged: boolean }[]): SessionSummary {
  const cash = entries.filter((e) => e.kind === 'CASH' && e.difference !== null);
  return {
    items: entries.length,
    flagged: entries.filter((e) => e.flagged).length,
    cashDifference: cash.length ? cash.reduce((a, e) => a + (e.difference ?? 0), 0) : null,
  };
}
