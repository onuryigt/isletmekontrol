import { tmsg } from '../i18n/msg';
/**
 * Gider ve kasa (47. aşama, FINANCE modülü): saf mantık.
 *
 * Veritabanına dokunmaz. Tutarlar kuruştur (tam sayı), günler "YYYY-MM-DD".
 *
 * Kavramlar:
 *  - Gider: bir şubenin bir iş gününe yazılan harcama. "Kasadan" ödenen
 *    gider o günün kasa kapanışına taşınır.
 *  - Sabit maliyet: tekrarlayan gider tanımı; düzenine göre beklenen
 *    ödemeler üretir. Ödendi işaretlenince gider kaydı oluşur.
 *  - Kasa kapanışı: şube ve iş günü başına tek beyan. Nakit satış beyanı
 *    sayımdan türetilir: sayılan − açılış + kasadan ödenen giderler.
 *  - Sistem tutarı: kasa verisi (satış ve kasa modülü) varsa o; yoksa elle
 *    girilen ciro. İkisi asla toplanmaz: kasa verisi olan günde elle ciro
 *    sayılmaz.
 */

export const MAX_AMOUNT = 100_000_000_000;
export const MAX_CATEGORIES = 60;
export const MAX_PAYMENT_LINES = 20;
export const MAX_RECURRING_PER_BRANCH = 200;
export const MAX_DOCUMENTS_PER_OWNER = 3;
/** Liste ve rapor aralığı (gün). */
export const MAX_RANGE_DAYS = 366;
/** Gelir-gider grafiği aralığı (gün): iki yıl yan yana görülebilsin; sunucu günleri toplar, satır dökmez. */
export const MAX_CHART_RANGE_DAYS = 731;
/** Kapanış listesi aralığı (gün): her şube-gün bir satırdır. */
export const MAX_CLOSING_RANGE_DAYS = 62;
/** Beklenen ödemeler bugünden bu kadar gün ileriye üretilir. */
export const OCCURRENCE_HORIZON_DAYS = 45;
/** Kapanışı yalnızca girebilen kişi bugünden bu kadar gün geriye gidebilir. */
export const SUBMIT_BACK_DAYS = 2;

const DAY_MS = 86_400_000;

export type PaymentMethodKey = 'CASH_REGISTER' | 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'OTHER';

export const PAYMENT_METHOD_LABEL: Record<PaymentMethodKey, string> = {
  CASH_REGISTER: 'Kasadan nakit',
  CASH: 'Nakit (kasa dışı)',
  CARD: 'Kart',
  BANK_TRANSFER: 'Havale / EFT',
  OTHER: 'Diğer',
};

export const EXPENSE_SOURCE_LABEL: Record<string, string> = {
  MANUAL: 'Elle',
  RECURRING: 'Sabit maliyet',
  POS: 'Satış ekranı',
  CLOSING: 'Kasa kapanışı',
  INVOICE: 'Fatura',
};

/** Yeni işletmeye gelen hazır gider kategorileri. Düzenlenebilir, arşivlenebilir. */
export const DEFAULT_CATEGORIES: { key: string; name: string }[] = [
  { key: 'SUPPLIES', name: 'Malzeme ve hammadde' },
  { key: 'RENT', name: 'Kira' },
  { key: 'UTILITIES', name: 'Elektrik, su, doğal gaz' },
  { key: 'TELECOM', name: 'İnternet ve telefon' },
  { key: 'STAFF', name: 'Personel (yemek, yol, avans)' },
  { key: 'MAINTENANCE', name: 'Bakım ve onarım' },
  { key: 'CLEANING', name: 'Temizlik ve sarf' },
  { key: 'TAX', name: 'Vergi ve harç' },
  { key: 'MARKETING', name: 'Reklam ve tanıtım' },
  { key: 'DELIVERY', name: 'Kargo ve kurye' },
  { key: 'ACCOUNTING', name: 'Muhasebe ve danışmanlık' },
  { key: 'OTHER', name: 'Diğer' },
];

export type LineKind = 'CASH' | 'CARD' | 'MEAL_CARD' | 'ONLINE' | 'TRANSFER' | 'OTHER';

export const LINE_KIND_LABEL: Record<LineKind, string> = {
  CASH: 'Nakit',
  CARD: 'Kart (banka POS)',
  MEAL_CARD: 'Yemek kartı',
  ONLINE: 'Çevrimiçi ödeme',
  TRANSFER: 'Havale / EFT',
  OTHER: 'Diğer',
};

/** Yeni işletmeye gelen hazır ödeme kalemleri. Nakit kalemi tektir ve arşivlenemez. */
export const DEFAULT_PAYMENT_LINES: { key: string; name: string; kind: LineKind }[] = [
  { key: 'CASH', name: 'Nakit', kind: 'CASH' },
  { key: 'CARD', name: 'Kredi kartı (banka POS)', kind: 'CARD' },
  { key: 'MEAL_CARD', name: 'Yemek kartı', kind: 'MEAL_CARD' },
  { key: 'ONLINE', name: 'Çevrimiçi ödeme', kind: 'ONLINE' },
  { key: 'TRANSFER', name: 'Havale / EFT', kind: 'TRANSFER' },
];

/** Kalem türünün kasadaki ödeme türü karşılığı (havalenin karşılığı yok). */
const METHOD_OF_KIND: Record<LineKind, string | null> = {
  CASH: 'CASH',
  CARD: 'CARD',
  MEAL_CARD: 'MEAL_CARD',
  ONLINE: 'ONLINE',
  TRANSFER: null,
  OTHER: 'OTHER',
};

/** Dolaşımdaki Türk lirası banknot ve madeni paraları (kuruş), büyükten küçüğe. En büyük banknot 200 TL. */
export const DENOMINATIONS: readonly number[] = [20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5];

export interface DenominationCount {
  value: number;
  count: number;
}

/** Sayım tablosunu doğrular ve sadeleştirir (0 adetler atılır). Geçersizse null. */
export function normalizeDenominations(list: DenominationCount[] | undefined | null): DenominationCount[] | null {
  const out: DenominationCount[] = [];
  const seen = new Set<number>();
  for (const d of list ?? []) {
    if (!DENOMINATIONS.includes(d.value) || !Number.isInteger(d.count) || d.count < 0 || d.count > 1_000_000 || seen.has(d.value)) return null;
    seen.add(d.value);
    if (d.count > 0) out.push({ value: d.value, count: d.count });
  }
  return out.sort((a, b) => b.value - a.value);
}

export function denominationTotal(list: DenominationCount[]): number {
  return list.reduce((a, d) => a + d.value * d.count, 0);
}

// ---------------------------------------------------------------------------
// Günler
// ---------------------------------------------------------------------------

export const dayOf = (d: Date) => d.toISOString().slice(0, 10);
export const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const plusDays = (day: string, n: number) => dayOf(new Date(dateOf(day).getTime() + n * DAY_MS));

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = dateOf(from).getTime(); t <= dateOf(to).getTime(); t += DAY_MS) out.push(dayOf(new Date(t)));
  return out;
}

const lastDayOfMonth = (year: number, month1: number) => new Date(Date.UTC(year, month1, 0)).getUTCDate();

// ---------------------------------------------------------------------------
// Sabit maliyet: ödeme günleri
// ---------------------------------------------------------------------------

export type ScheduleKind = 'NONE' | 'DAILY' | 'MONTHLY' | 'YEARLY';

export interface YearDate {
  month: number;
  day: number;
}

export interface ScheduleInput {
  schedule: ScheduleKind;
  monthDays: number[];
  yearDates: YearDate[];
  /** İlk ödeme bu günden önce olamaz. */
  startDate: string;
  endDate: string | null;
}

export const SCHEDULE_LABEL: Record<ScheduleKind, string> = {
  NONE: 'Belirtilmemiş',
  DAILY: 'Günlük',
  MONTHLY: 'Aylık',
  YEARLY: 'Yıllık',
};

const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** Düzenin okunur hali: "Aylık: 1, 15" / "Yıllık: 15 Mart". */
export function scheduleText(s: Pick<ScheduleInput, 'schedule' | 'monthDays' | 'yearDates'>): string {
  if (s.schedule === 'MONTHLY') return `Aylık: ayın ${[...s.monthDays].sort((a, b) => a - b).join(', ')}. günü`;
  if (s.schedule === 'YEARLY') {
    const list = [...s.yearDates].sort((a, b) => a.month - b.month || a.day - b.day).map((d) => `${d.day} ${MONTHS_TR[d.month - 1]}`);
    return `Yıllık: ${list.join(', ')}`;
  }
  return SCHEDULE_LABEL[s.schedule];
}

/** Düzen geçerli mi? Geçersizse Türkçe hata metni. */
export function scheduleError(s: Pick<ScheduleInput, 'schedule' | 'monthDays' | 'yearDates'>): string | null {
  if (s.schedule === 'MONTHLY') {
    if (!s.monthDays.length) return tmsg('Aylık düzende en az bir gün seçin.');
    if (s.monthDays.some((d) => !Number.isInteger(d) || d < 1 || d > 31)) return tmsg('Ayın günü 1 ile 31 arasında olmalı.');
    if (new Set(s.monthDays).size !== s.monthDays.length) return tmsg('Aynı gün iki kez seçilmiş.');
  }
  if (s.schedule === 'YEARLY') {
    if (!s.yearDates.length) return tmsg('Yıllık düzende en az bir ay ve gün seçin.');
    for (const d of s.yearDates) {
      if (!Number.isInteger(d.month) || d.month < 1 || d.month > 12) return tmsg('Ay 1 ile 12 arasında olmalı.');
      // 29 Şubat seçilebilir: artık olmayan yılda 28 Şubat'a çekilir.
      if (!Number.isInteger(d.day) || d.day < 1 || d.day > lastDayOfMonth(2024, d.month)) return tmsg('{month} ayında {day}. gün yok.', { month: MONTHS_TR[d.month - 1], day: d.day });
    }
    if (new Set(s.yearDates.map((d) => `${d.month}-${d.day}`)).size !== s.yearDates.length) return tmsg('Aynı tarih iki kez seçilmiş.');
  }
  return null;
}

/**
 * Düzenin [from, to] aralığındaki ödeme günleri (ikisi de dahil), artan sırada.
 * Ay kısaysa gün ayın son gününe çekilir (31 → 30 Nisan, 29 Şubat → 28 Şubat);
 * iki seçim aynı güne düşerse tek ödeme sayılır.
 */
export function dueDates(s: ScheduleInput, from: string, to: string): string[] {
  const lo = from > s.startDate ? from : s.startDate;
  const hi = s.endDate && s.endDate < to ? s.endDate : to;
  if (s.schedule === 'NONE' || hi < lo) return [];
  if (s.schedule === 'DAILY') return eachDay(lo, hi);
  const out = new Set<string>();
  const firstYear = Number(lo.slice(0, 4));
  const lastYear = Number(hi.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, '0');
  const push = (year: number, month: number, day: number) => {
    const d = `${year}-${pad(month)}-${pad(Math.min(day, lastDayOfMonth(year, month)))}`;
    if (d >= lo && d <= hi) out.add(d);
  };
  for (let y = firstYear; y <= lastYear; y++) {
    if (s.schedule === 'MONTHLY') {
      for (let m = 1; m <= 12; m++) for (const d of s.monthDays) push(y, m, d);
    } else {
      for (const d of s.yearDates) push(y, d.month, d.day);
    }
  }
  return [...out].sort();
}

// ---------------------------------------------------------------------------
// Ödeme kalemleri: kasadaki ödemeleri kalemlere dağıtma
// ---------------------------------------------------------------------------

export interface LineDef {
  id: string;
  kind: LineKind;
  labelMatch: string[];
  sortOrder: number;
}

export interface TillPayment {
  /** CASH, CARD, MEAL_CARD, ONLINE, OTHER ya da UNKNOWN (ödeme bilgisi gelmemiş fiş). */
  method: string;
  label: string | null;
  amount: number;
}

const norm = (s: string) => s.trim().toLocaleLowerCase('tr');

/** Etiket eşleşmesi: boşluklar kırpılır, büyük/küçük harf gözetilmez, tekrarlar atılır. */
export function normalizeLabels(values: string[] | undefined | null): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values ?? []) {
    const t = v.trim().replace(/\s+/g, ' ');
    if (t && !seen.has(norm(t))) {
      seen.add(norm(t));
      out.push(t);
    }
  }
  return out;
}

/**
 * Kasadaki ödemeleri kalemlere dağıtır. Önce kasadaki ödeme adı kalemin
 * eşleşme listesinde olanlar (ör. "Multinet" kalemi), sonra kalan ödemeler
 * türüne göre (nakit → nakit kalemi). Aynı türde birden çok genel kalem
 * varsa sırası önde olan alır. Hiçbir kaleme düşmeyen tutar `unallocated`.
 * Bir ödeme tam olarak bir yere yazılır: toplam korunur.
 */
export function allocatePayments(lines: LineDef[], payments: TillPayment[]): { byLine: Map<string, number>; unallocated: number } {
  const sorted = [...lines].sort((a, b) => a.sortOrder - b.sortOrder);
  const byLabel = new Map<string, string>();
  for (const l of sorted) for (const m of l.labelMatch) if (!byLabel.has(norm(m))) byLabel.set(norm(m), l.id);
  const generic = new Map<string, string>();
  for (const l of sorted) {
    const method = METHOD_OF_KIND[l.kind];
    if (method && l.labelMatch.length === 0 && !generic.has(method)) generic.set(method, l.id);
  }
  const byLine = new Map<string, number>(sorted.map((l) => [l.id, 0]));
  let unallocated = 0;
  for (const p of payments) {
    const target = (p.label ? byLabel.get(norm(p.label)) : undefined) ?? generic.get(p.method);
    if (target) byLine.set(target, (byLine.get(target) ?? 0) + p.amount);
    else unallocated += p.amount;
  }
  return { byLine, unallocated };
}

// ---------------------------------------------------------------------------
// Ciro kaynağı
// ---------------------------------------------------------------------------

export type RevenueSource = 'TILL' | 'MANUAL' | 'NONE';

export const REVENUE_SOURCE_LABEL: Record<RevenueSource, string> = {
  TILL: 'Kasa',
  MANUAL: 'Elle giriş',
  NONE: 'Veri yok',
};

export interface TillDay {
  /** Ciro: iade düşülmüş, ciro dışı kategorilerin tutarı sayılmaz (satış raporlarıyla aynı). */
  net: number;
  /** Alınan para: ciro dışı dahil fiş toplamı. Kasa ve ödeme karşılaştırması bununla yapılır. */
  received: number;
  receipts: number;
  payments: TillPayment[];
  /** Günün satışlarının saklanan birimleri. Birden çoksa tutarlar toplanmış sayılmaz, kullanılmaz. */
  currencies?: string[];
}

export interface ManualDay {
  total: number;
  lines: { lineId: string; amount: number }[];
}

export interface ResolvedRevenue {
  source: RevenueSource;
  net: number | null;
  receipts: number | null;
  /** O gün hem kasa verisi hem elle ciro var: elle ciro sayılmadı. */
  manualIgnored: boolean;
}

/** O gün kasadan veri gelmiş mi; yalnız ciro dışı satışı olan gün de sayılır. */
export const hasTillData = (till: TillDay | null | undefined): till is TillDay => !!till && (till.receipts > 0 || till.received !== 0);

/**
 * Bir şube-günün cirosu: kasa verisi varsa kasa, yoksa elle giriş, o da yoksa
 * veri yok. İkisi birlikte asla toplanmaz (çift sayım olmaz).
 */
export function resolveRevenue(till: TillDay | null | undefined, manual: ManualDay | null | undefined): ResolvedRevenue {
  if (hasTillData(till)) return { source: 'TILL', net: till.net, receipts: till.receipts, manualIgnored: !!manual };
  if (manual) return { source: 'MANUAL', net: manual.total, receipts: null, manualIgnored: false };
  return { source: 'NONE', net: null, receipts: null, manualIgnored: false };
}

/** Kalem kalem sistem tutarı (kaynağa göre): kasada ciro değil, alınan paranın tamamı. Veri yoksa null. */
export function systemByLine(
  lines: LineDef[],
  till: TillDay | null | undefined,
  manual: ManualDay | null | undefined,
): { source: RevenueSource; total: number; byLine: Map<string, number>; unallocated: number; receipts: number | null } | null {
  const r = resolveRevenue(till, manual);
  if (r.source === 'TILL') {
    const a = allocatePayments(lines, till!.payments);
    const allocated = [...a.byLine.values()].reduce((x, y) => x + y, 0);
    // Ödemelerin toplamı fiş toplamını tutmuyorsa aradaki fark da kaleme bağlanamayan sayılır.
    return { source: 'TILL', total: till!.received, byLine: a.byLine, unallocated: till!.received - allocated, receipts: till!.receipts };
  }
  if (r.source === 'MANUAL') {
    const byLine = new Map<string, number>(lines.map((l) => [l.id, 0]));
    let other = 0;
    for (const l of manual!.lines) {
      if (byLine.has(l.lineId)) byLine.set(l.lineId, byLine.get(l.lineId)! + l.amount);
      else other += l.amount;
    }
    return { source: 'MANUAL', total: manual!.total, byLine, unallocated: other, receipts: null };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Kasa kapanışı hesabı
// ---------------------------------------------------------------------------

export interface ClosingInput {
  openingFloat: number;
  countedCash: number;
  carryOver: number;
  /** O günün kasadan ödenen giderleri. */
  cashExpenses: number;
  /** Nakit dışındaki kalemlerin beyanı. Nakit kaleminin beyanı sayımdan türetilir. */
  lines: { lineId: string; kind: LineKind; declared: number }[];
}

export type ClosingVerdict =
  /** Toplam ve kalemler kabul edilen fark içinde. */
  | 'OK'
  /** Toplam tutuyor ama kalemler arasında kayma var (ör. kartla ödenen nakit yazılmış). */
  | 'SHIFTED'
  /** Toplamda açık ya da fazla var. */
  | 'DIFF'
  /** Karşılaştırılacak kasa verisi ya da elle ciro yok. */
  | 'NO_SYSTEM';

export const VERDICT_LABEL: Record<ClosingVerdict, string> = {
  OK: 'Tutuyor',
  SHIFTED: 'Kalemler arasında kayma',
  DIFF: 'Fark var',
  NO_SYSTEM: 'Karşılaştırılacak veri yok',
};

export interface ClosingFigures {
  /** Nakit satış beyanı: sayılan − açılış + kasadan ödenen giderler. */
  cashDeclared: number;
  declaredTotal: number;
  /** Kasadan alınan (teslim edilen): sayılan − devreden. */
  handedOver: number;
  lines: { lineId: string; declared: number; system: number | null; diff: number | null }[];
  systemTotal: number | null;
  unallocated: number | null;
  /** Beyan − (sistem + günler arası adisyon tahsilatı). Eksi: açık, artı: fazla. */
  totalDiff: number | null;
  verdict: ClosingVerdict;
}

export function closingFigures(
  c: ClosingInput,
  system: { total: number; byLine: Map<string, number>; unallocated: number; carried?: { total: number } | null } | null,
  tolerance: number,
): ClosingFigures {
  const cashDeclared = c.countedCash - c.openingFloat + c.cashExpenses;
  const lines = c.lines.map((l) => {
    const declared = l.kind === 'CASH' ? cashDeclared : l.declared;
    const sys = system ? (system.byLine.get(l.lineId) ?? 0) : null;
    return { lineId: l.lineId, declared, system: sys, diff: sys === null ? null : declared - sys };
  });
  const declaredTotal = lines.reduce((a, l) => a + l.declared, 0);
  const totalDiff = system ? declaredTotal - system.total - (system.carried?.total ?? 0) : null;
  let verdict: ClosingVerdict = 'NO_SYSTEM';
  if (system && totalDiff !== null) {
    if (Math.abs(totalDiff) > tolerance) verdict = 'DIFF';
    else if (lines.some((l) => Math.abs(l.diff ?? 0) > tolerance) || Math.abs(system.unallocated) > tolerance) verdict = 'SHIFTED';
    else verdict = 'OK';
  }
  return {
    cashDeclared,
    declaredTotal,
    handedOver: c.countedCash - c.carryOver,
    lines,
    systemTotal: system ? system.total : null,
    unallocated: system ? system.unallocated : null,
    totalDiff,
    verdict,
  };
}

// ---------------------------------------------------------------------------
// Bayat veri ve açık gün denetimi
// ---------------------------------------------------------------------------

export type ClosingWarningCode =
  | 'POS_OPEN'
  | 'DAY_OPEN'
  | 'STALE_DATA'
  | 'NO_TILL_DATA'
  | 'MANUAL_IGNORED'
  // Gün içinde iki para birimiyle satış var: sistem tutarı yoktur, fark hesaplanmaz.
  | 'MIXED_CURRENCY'
  // POS-10b: bir cihazın kuyruğunda gönderilmemiş ödeme var (onay gerekçe ister); gün içinde çevrimdışı alınan ödemeler,
  // eşlenmeyi bekleyen kart ödemeleri ve kasa farkları (bilgi).
  | 'POS_OFFLINE_QUEUE'
  | 'POS_OFFLINE_PAYMENTS'
  | 'POS_CARD_UNMATCHED'
  | 'POS_CASH_DIFFS';

export interface ClosingWarning {
  code: ClosingWarningCode;
  message: string;
  /** Onayı durdurur mu (DAY_OPEN her zaman; STALE_DATA gerekçeyle aşılabilir). */
  blocksApproval: boolean;
}

export interface GuardInput {
  now: Date;
  /** İş gününün bittiği an. */
  dayEnd: Date;
  salesModuleOn: boolean;
  /** Şubeye veri gönderen bağlı kasalar (API ya da çekme). */
  liveSources: { name: string; lastDataAt: Date | null }[];
  /** Şubenin herhangi bir satış kaynağı var mı (dosya dahil). */
  hasAnySource: boolean;
  /** O gün için kasa satışı var mı. */
  hasTillSales: boolean;
  manualIgnored: boolean;
  staleAfterHours: number;
}

/**
 * Kapanış öncesi uyarılar. Gün hâlâ açıksa ya da bağlı kasadan veri
 * gecikiyorsa sistem tutarı eksik olabilir: gönderirken uyarılır, onay
 * durdurulur.
 */
export function closingWarnings(g: GuardInput): ClosingWarning[] {
  const out: ClosingWarning[] = [];
  if (g.now < g.dayEnd) {
    out.push({ code: 'DAY_OPEN', message: tmsg('Bu iş günü henüz bitmedi: satışlar gelmeye devam edebilir, sistem tutarı değişebilir.'), blocksApproval: true });
  }
  if (g.salesModuleOn) {
    // Veri, iş günü bittikten sonra da gelmiş olmalı; değilse son satışlar eksik olabilir.
    const limit = g.staleAfterHours * 3_600_000;
    const stale = g.liveSources.filter((s) => {
      if (!s.lastDataAt) return true;
      const reference = g.now < g.dayEnd ? g.now : g.dayEnd;
      return s.lastDataAt.getTime() < reference.getTime() - limit;
    });
    if (stale.length) {
      const names = stale.map((s) => s.name).join(', ');
      out.push({
        code: 'STALE_DATA',
        message: tmsg('Kasadan veri gecikiyor ({names}): bu günün satışları eksik olabilir. Sistem tutarına güvenmeden önce kasa bağlantısını kontrol edin.', { names }),
        blocksApproval: true,
      });
    } else if (g.hasAnySource && !g.hasTillSales && !g.liveSources.length) {
      out.push({ code: 'NO_TILL_DATA', message: tmsg('Bu gün için kasadan satış gelmedi. Satış dosyası henüz yüklenmediyse fark gerçek olmayabilir.'), blocksApproval: false });
    }
  }
  if (g.manualIgnored) {
    out.push({ code: 'MANUAL_IGNORED', message: tmsg('Bu gün için hem kasa verisi hem elle girilen ciro var: kasa verisi esas alındı, elle giriş sayılmadı.'), blocksApproval: false });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dönemler ve kâr-zarar
// ---------------------------------------------------------------------------

export type FinanceBucket = 'day' | 'week' | 'month' | 'year';

/** Günün dönem anahtarı: gün, haftanın pazartesisi, "YYYY-MM" ya da "YYYY". */
export function bucketOf(day: string, size: FinanceBucket): string {
  if (size === 'day') return day;
  if (size === 'month') return day.slice(0, 7);
  if (size === 'year') return day.slice(0, 4);
  const d = dateOf(day);
  const dow = (d.getUTCDay() + 6) % 7;
  return dayOf(new Date(d.getTime() - dow * DAY_MS));
}

export function bucketLabel(key: string, size: FinanceBucket): string {
  const fmt = (o: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', ...o }).format(d);
  if (size === 'year') return key;
  if (size === 'month') return fmt({ month: 'long', year: 'numeric' }, dateOf(`${key}-01`));
  if (size === 'day') return fmt({ day: 'numeric', month: 'long', weekday: 'short' }, dateOf(key));
  const end = new Date(dateOf(key).getTime() + 6 * DAY_MS);
  return `${fmt({ day: 'numeric', month: 'short' }, dateOf(key))} - ${fmt({ day: 'numeric', month: 'short' }, end)}`;
}

/** [from, to] aralığındaki dönem anahtarları, sırayla. */
export function bucketKeys(from: string, to: string, size: FinanceBucket): string[] {
  const out: string[] = [];
  for (const d of eachDay(from, to)) {
    const k = bucketOf(d, size);
    if (out[out.length - 1] !== k) out.push(k);
  }
  return out;
}

export interface FixedCostItem {
  /** Ödeme günü. */
  day: string;
  amount: number;
  /** Günlük düzen yayılmaz. */
  schedule: ScheduleKind;
}

/**
 * Sabit maliyetleri günlere dağıtır. `spread` kapalıyken her ödeme kendi
 * gününe yazılır. Açıkken aylık ve yıllık ödemeler, ödendikleri takvim ayının
 * günlerine eşit bölünür (kira ayın 1'inde tek güne yığılmasın); kuruş
 * artığı ayın son gününe eklenir. Günlük ödemeler olduğu gibi kalır.
 */
export function fixedCostsByDay(items: FixedCostItem[], spread: boolean): Map<string, number> {
  const out = new Map<string, number>();
  const add = (day: string, v: number) => out.set(day, (out.get(day) ?? 0) + v);
  for (const it of items) {
    if (!spread || it.schedule === 'DAILY') {
      add(it.day, it.amount);
      continue;
    }
    const year = Number(it.day.slice(0, 4));
    const month = Number(it.day.slice(5, 7));
    const n = lastDayOfMonth(year, month);
    const per = Math.trunc(it.amount / n);
    for (let d = 1; d <= n; d++) {
      const day = `${it.day.slice(0, 8)}${String(d).padStart(2, '0')}`;
      add(day, d === n ? it.amount - per * (n - 1) : per);
    }
  }
  return out;
}

export interface ProfitInput {
  revenue: number;
  expenses: number;
  fixedCosts: number;
  /** Personel maliyeti görülemiyorsa null. */
  staffCost: number | null;
  otherPayments: number;
  otherCollections: number;
}

/**
 * Tahmini kâr: ciro − giderler − sabit maliyetler − personel maliyeti −
 * diğer ödemeler + diğer tahsilatlar. Muhasebe kaydı değildir.
 */
export function profitOf(p: ProfitInput): { profit: number; margin: number | null } {
  const profit = p.revenue - p.expenses - p.fixedCosts - (p.staffCost ?? 0) - p.otherPayments + p.otherCollections;
  return { profit, margin: p.revenue > 0 ? Math.round((profit / p.revenue) * 1000) / 10 : null };
}

/** Oran (%), bir ondalık. Payda 0 ise null. */
export function ratioPct(part: number, whole: number | null): number | null {
  if (!whole || whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

/** Gelirin kaynağa göre toplamı (kuruş). */
export interface RevenueSourceTotals {
  till: number;
  manual: number;
  collection: number;
}

/** Bir kaynağın önceki döneme göre değişimi. `pct` önceki dönem sıfırsa null (yeni kaynak). */
export interface SourceChange {
  current: number;
  previous: number;
  diff: number;
  pct: number | null;
}

/**
 * k4-muhasebe 41: gelir kaynağı dağılımında önceki eş döneme göre değişim.
 * Toplam satırı da aynı kuralla döner; yüzde bir ondalıklı.
 */
export function revenueSourceChanges(current: RevenueSourceTotals, previous: RevenueSourceTotals): Record<keyof RevenueSourceTotals | 'total', SourceChange> {
  const one = (c: number, p: number): SourceChange => ({ current: c, previous: p, diff: c - p, pct: p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : null });
  return {
    till: one(current.till, previous.till),
    manual: one(current.manual, previous.manual),
    collection: one(current.collection, previous.collection),
    total: one(current.till + current.manual + current.collection, previous.till + previous.manual + previous.collection),
  };
}

/** TL metni (bildirim, e-posta ve işlem kaydı için). */
export function tl(kurus: number): string {
  const sign = kurus < 0 ? '-' : '';
  const v = Math.abs(kurus) / 100;
  return `${sign}${v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
}

/** Fark metni: "340,00 TL açık" / "120,00 TL fazla" / "fark yok". */
export function diffText(diff: number): string {
  if (diff === 0) return 'fark yok';
  return `${tl(Math.abs(diff))} ${diff < 0 ? 'açık' : 'fazla'}`;
}
