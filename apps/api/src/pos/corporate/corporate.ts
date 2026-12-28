/**
 * Anlaşmalı şirket / kurumsal yemek: saf kurallar (veritabanı yok).
 *
 * Model: şirket bir cari karta bağlıdır (borç cari hareketinde tutulur);
 * çalışan kodla (kart ya da sicil) tanınır. Her harcama için üç sınır
 * denetlenir: çalışanın aylık limiti (kişisel limit şirket varsayılanını
 * ezer), şirketin aylık toplam limiti ve isteğe bağlı günlük öğün sayısı.
 * Ay ve gün işletmenin saat dilimindeki iş gününe göredir.
 */

export const SUBSIDY_TYPES = ['NONE', 'PERCENT', 'FIXED'] as const;
export type SubsidyType = (typeof SUBSIDY_TYPES)[number];
export const OVER_LIMIT = ['REJECT', 'APPROVAL'] as const;
export type OverLimit = (typeof OVER_LIMIT)[number];

/** Çalışanın şirketteki rolü; programda yetki vermez. */
export const EMPLOYEE_ROLES = ['EMPLOYEE', 'MANAGER'] as const;
export type EmployeeRole = (typeof EMPLOYEE_ROLES)[number];

export const CODE_RE = /^[A-Z0-9._-]{2,40}$/;

/** Kart/sicil kodu: boşluklar atılır, büyük harfe çevrilir (Türkçe değil, düz: okuyucu çıktısı ASCII). */
export function normalizeCode(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

export const isValidCode = (code: string) => CODE_RE.test(code);

/** Anın işletme saat dilimindeki günü (YYYY-MM-DD). */
export function dayIn(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Gün (YYYY-MM-DD) → ay (YYYY-MM). */
export const monthOfDay = (day: string) => day.slice(0, 7);

/** Anın işletme saat dilimindeki ayı. */
export const monthIn = (at: Date, timeZone: string) => monthOfDay(dayIn(at, timeZone));

/** `@db.Date` alanı (UTC gece yarısı) → YYYY-MM-DD. */
export const dbDay = (d: Date) => d.toISOString().slice(0, 10);

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Ayın ilk ve son günü (YYYY-MM-DD). Artık yıl dahil. */
export function monthBounds(month: string): { from: string; to: string } {
  if (!MONTH_RE.test(month)) throw new Error(`Geçersiz ay: ${month}`);
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/** Aya `n` ay ekler (eksi olabilir). */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** İki ay arası (dahil) aylar, eskiden yeniye; en çok `max` ay. */
export function monthsBetween(from: string, to: string, max = 24): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < max; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** Sözleşme o gün geçerli mi (başlangıç/bitiş dahil; boş uç sınırsız). */
export function contractCovers(c: { contractStart: string | null; contractEnd: string | null }, day: string): boolean {
  if (c.contractStart && day < c.contractStart) return false;
  if (c.contractEnd && day > c.contractEnd) return false;
  return true;
}

/**
 * Şirketin bu adisyonda karşılayabileceği en çok tutar (null: sınırsız —
 * sübvansiyon yok, tamamı şirkete). PERCENT on binde; FIXED öğün başı kuruş.
 * `maxPerMeal` her türde üst sınırdır.
 */
export function companyShareCap(ticketTotal: number, c: { subsidyType: string; subsidyValue: number; maxPerMeal: number | null }): number | null {
  const total = Math.max(0, ticketTotal);
  const value = Math.max(0, c.subsidyValue);
  const share = c.subsidyType === 'PERCENT' ? Math.floor((total * Math.min(10_000, value)) / 10_000) : c.subsidyType === 'FIXED' ? Math.min(total, value) : null;
  if (c.maxPerMeal === null) return share;
  return Math.min(share ?? total, c.maxPerMeal);
}

/** Çalışanın etkin aylık limiti: kişisel limit şirket varsayılanını ezer. */
export const employeeLimitOf = (employee: { monthlyLimit: number | null }, company: { employeeMonthlyLimit: number | null }) =>
  employee.monthlyLimit ?? company.employeeMonthlyLimit;

/** Limit doluluk yüzdesi (bir ondalık; limit yoksa null). */
export function fillPercent(used: number, limit: number | null): number | null {
  if (limit === null || limit <= 0) return null;
  return Math.round((used / limit) * 1000) / 10;
}

export const remainingOf = (used: number, limit: number | null) => (limit === null ? null : Math.max(0, limit - used));

export type LimitReason = 'EMPLOYEE_LIMIT' | 'COMPANY_LIMIT' | 'DAILY_MEALS';

export interface UsageState {
  /** Çalışanın bu ay kullandığı (kuruş). */
  employeeUsed: number;
  employeeLimit: number | null;
  /** Şirketin bu ay toplam kullanımı. */
  companyUsed: number;
  companyLimit: number | null;
  /** Çalışanın bugünkü öğün sayısı (adisyon başına bir). */
  mealsToday: number;
  dailyMealLimit: number | null;
  /** Bu adisyon bugün sayılmış bir öğün mü (aynı adisyonda ikinci ödeme yeni öğün değildir). */
  sameMeal: boolean;
}

/** Harcamanın şirket kuralları açısından denetimi. */
export function corporateCheck(s: UsageState, amount: number): { ok: boolean; reasons: LimitReason[]; employeeRemaining: number | null; companyRemaining: number | null; mealsLeft: number | null } {
  const reasons: LimitReason[] = [];
  if (s.employeeLimit !== null && s.employeeUsed + amount > s.employeeLimit) reasons.push('EMPLOYEE_LIMIT');
  if (s.companyLimit !== null && s.companyUsed + amount > s.companyLimit) reasons.push('COMPANY_LIMIT');
  if (s.dailyMealLimit !== null && !s.sameMeal && s.mealsToday >= s.dailyMealLimit) reasons.push('DAILY_MEALS');
  return {
    ok: reasons.length === 0,
    reasons,
    employeeRemaining: remainingOf(s.employeeUsed, s.employeeLimit),
    companyRemaining: remainingOf(s.companyUsed, s.companyLimit),
    mealsLeft: s.dailyMealLimit === null ? null : Math.max(0, s.dailyMealLimit - s.mealsToday),
  };
}

export const REASON_LABEL: Record<LimitReason, string> = {
  EMPLOYEE_LIMIT: 'çalışanın aylık limiti',
  COMPANY_LIMIT: 'şirketin aylık limiti',
  DAILY_MEALS: 'günlük öğün sınırı',
};

/**
 * Kullanım satırlarının etkin tutarı: cari harcaması geri alındıysa 0,
 * kısmi iade (ADJUST) varsa düşülmüş tutar.
 */
export function effectiveAmount(u: { amount: number }, charge: { reversed: boolean } | undefined, adjusted: number): number {
  if (charge?.reversed) return 0;
  return Math.max(0, u.amount - Math.max(0, adjusted));
}

/** Ad yazımında kişisel veri günlüğe girmesin diye kısaltma: "Ayşe Yılmaz" → "A. Y.". */
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${p[0]!.toLocaleUpperCase('tr-TR')}.`)
    .join(' ');
