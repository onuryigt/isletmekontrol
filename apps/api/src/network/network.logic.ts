/**
 * Genel merkez ağ yönetiminin saf kuralları (veritabanına dokunmaz):
 * şube durumları ve geçişleri, belge türleri ve uyum hesabı, açılış
 * projesinin hazır aşama listesi ve gecikme hesabı, lansman hazırlığı.
 */

import { labelText, replyText } from '../i18n/label-text';

export const BRANCH_STATUSES = ['PLANNED', 'OPENING', 'ACTIVE', 'RENOVATION', 'TEMP_CLOSED', 'CLOSED'] as const;
export type BranchStatus = (typeof BRANCH_STATUSES)[number];

export const STATUS_LABEL: Record<BranchStatus, string> = {
  PLANNED: 'Planlandı',
  OPENING: 'Açılış hazırlığında',
  ACTIVE: 'Açık',
  RENOVATION: 'Tadilatta',
  TEMP_CLOSED: 'Geçici kapalı',
  CLOSED: 'Kapandı',
};

/** Kayıttaki Türkçe hedef ("Bölge: Ege · 3 şube") istek dilinde; adlar olduğu gibi kalır. */
export const targetText = (label: string) => label.split(' · ').map((x) => replyText(x)).join(' · ');

/**
 * İzin verilen durum geçişleri. Kapanan şube yeniden yalnız "açılış
 * hazırlığı"na alınabilir (eski kayıtları korur); planlanan şube doğrudan
 * kapanabilir (proje iptali).
 */
const NEXT: Record<BranchStatus, BranchStatus[]> = {
  PLANNED: ['OPENING', 'ACTIVE', 'CLOSED'],
  OPENING: ['ACTIVE', 'PLANNED', 'CLOSED'],
  ACTIVE: ['RENOVATION', 'TEMP_CLOSED', 'CLOSED'],
  RENOVATION: ['ACTIVE', 'TEMP_CLOSED', 'CLOSED'],
  TEMP_CLOSED: ['ACTIVE', 'RENOVATION', 'CLOSED'],
  CLOSED: ['OPENING'],
};

export function canMove(from: BranchStatus, to: BranchStatus): boolean {
  return from !== to && NEXT[from].includes(to);
}

export function allowedNext(from: BranchStatus): BranchStatus[] {
  return NEXT[from];
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const DAY_MS = 86_400_000;

export function isRealDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = dayDate(day);
  return !Number.isNaN(d.getTime()) && isoDay(d) === day;
}

/** İstanbul saatine göre bugün (YYYY-AA-GG). */
export function todayIn(now = new Date(), timeZone = 'Europe/Istanbul'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / DAY_MS);
}

// ---------------------------------------------------------------------------
// Şube belgeleri
// ---------------------------------------------------------------------------

export interface DocumentKind {
  key: string;
  label: string;
  /** Açık her şubede bulunması beklenir mi (uyum hesabına girer). */
  required: boolean;
  /** Bu türde bitiş tarihi beklenir mi. */
  hasExpiry: boolean;
}

export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  { key: 'OPENING_LICENSE', label: 'İşyeri açma ve çalışma ruhsatı', required: true, hasExpiry: false },
  { key: 'LEASE', label: 'Kira sözleşmesi', required: true, hasExpiry: true },
  { key: 'FIRE', label: 'Yangın uygunluk belgesi', required: true, hasExpiry: true },
  { key: 'INSURANCE', label: 'İşyeri sigortası', required: true, hasExpiry: true },
  { key: 'TAX_PLATE', label: 'Vergi levhası', required: true, hasExpiry: false },
  { key: 'FOOD_REGISTRATION', label: 'Gıda işletme kayıt belgesi', required: true, hasExpiry: false },
  { key: 'SIGNAGE', label: 'Tabela / ilan izni', required: false, hasExpiry: true },
  { key: 'PEST_CONTROL', label: 'İlaçlama sözleşmesi', required: false, hasExpiry: true },
  { key: 'FRANCHISE_AGREEMENT', label: 'Franchise sözleşmesi', required: false, hasExpiry: true },
  { key: 'OTHER', label: 'Diğer', required: false, hasExpiry: true },
];
export const DOCUMENT_KIND_KEYS = DOCUMENT_KINDS.map((k) => k.key);
export const kindOf = (key: string) => DOCUMENT_KINDS.find((k) => k.key === key);

export type DocStatus = 'NO_EXPIRY' | 'VALID' | 'EXPIRING' | 'EXPIRED';

export function documentStatus(expiresOn: string | null, warnDays: number, today: string): { status: DocStatus; daysLeft: number | null } {
  if (!expiresOn) return { status: 'NO_EXPIRY', daysLeft: null };
  const daysLeft = daysBetween(today, expiresOn);
  if (daysLeft < 0) return { status: 'EXPIRED', daysLeft };
  if (daysLeft <= warnDays) return { status: 'EXPIRING', daysLeft };
  return { status: 'VALID', daysLeft };
}

export interface DocLike {
  kind: string;
  expiresOn: string | null;
  warnDays: number;
}

/**
 * Şubenin belge uyumu: zorunlu türlerin her biri için geçerli (süresi
 * dolmamış) en az bir belge var mı. Yüzde, karşılanan zorunlu tür
 * sayısının zorunlu tür sayısına oranıdır.
 */
export function compliance(docs: readonly DocLike[], today: string) {
  const required = DOCUMENT_KINDS.filter((k) => k.required);
  const missing: string[] = [];
  const expired: string[] = [];
  let expiring = 0;
  for (const kind of required) {
    const own = docs.filter((d) => d.kind === kind.key);
    if (!own.length) {
      missing.push(labelText(kind.label));
      continue;
    }
    const statuses = own.map((d) => documentStatus(d.expiresOn, d.warnDays, today).status);
    if (statuses.every((s) => s === 'EXPIRED')) expired.push(labelText(kind.label));
    else if (!statuses.some((s) => s === 'VALID' || s === 'NO_EXPIRY')) expiring++;
  }
  const met = required.length - missing.length - expired.length;
  return { requiredCount: required.length, met, percent: Math.round((met / required.length) * 100), missing, expired, expiring };
}

// ---------------------------------------------------------------------------
// Açılış projeleri
// ---------------------------------------------------------------------------

/** Hazır aşama listesi: proje açılırken boşsa bu adımlarla başlar. `offset`: hedef günden kaç gün önce. */
export const OPENING_TEMPLATE: readonly { phase: string; title: string; offset: number }[] = [
  { phase: 'Yer ve sözleşme', title: 'Kira sözleşmesi imzalandı', offset: 90 },
  { phase: 'Yer ve sözleşme', title: 'Franchise sözleşmesi imzalandı', offset: 90 },
  { phase: 'İzinler', title: 'İşyeri açma ruhsatı başvurusu', offset: 60 },
  { phase: 'İzinler', title: 'Yangın uygunluk belgesi', offset: 45 },
  { phase: 'İnşaat ve dekorasyon', title: 'Proje ve keşif onayı', offset: 75 },
  { phase: 'İnşaat ve dekorasyon', title: 'İnşaat tamamlandı', offset: 30 },
  { phase: 'Ekipman', title: 'Mutfak ekipmanı kuruldu', offset: 21 },
  { phase: 'Ekipman', title: 'Kasa, yazıcı ve internet kuruldu', offset: 14 },
  { phase: 'Personel', title: 'Şube müdürü atandı', offset: 45 },
  { phase: 'Personel', title: 'Ekip işe alındı ve eğitildi', offset: 10 },
  { phase: 'Menü ve stok', title: 'Şube fiyatları ve menü yayını', offset: 7 },
  { phase: 'Menü ve stok', title: 'İlk stok sevkiyatı', offset: 5 },
  { phase: 'Açılış', title: 'Deneme servisi', offset: 2 },
  { phase: 'Açılış', title: 'Açılış günü', offset: 0 },
];

export interface StepLike {
  phase: string;
  dueOn: string | null;
  doneAt: Date | string | null;
}

/**
 * Projenin ilerlemesi ve gecikmesi: tamamlanan adım yüzdesi, son günü geçip
 * tamamlanmayan adımlar, aşama aşama durum ve hedef güne kalan gün.
 */
export function projectProgress(steps: readonly StepLike[], targetOn: string | null, today: string) {
  const done = steps.filter((s) => s.doneAt).length;
  const overdue = steps.filter((s) => !s.doneAt && s.dueOn && s.dueOn < today);
  const phases: { phase: string; total: number; done: number; overdue: number }[] = [];
  for (const s of steps) {
    let p = phases.find((x) => x.phase === s.phase);
    if (!p) phases.push((p = { phase: s.phase, total: 0, done: 0, overdue: 0 }));
    p.total++;
    if (s.doneAt) p.done++;
    else if (s.dueOn && s.dueOn < today) p.overdue++;
  }
  const maxLate = overdue.reduce((m, s) => Math.max(m, daysBetween(s.dueOn!, today)), 0);
  return {
    total: steps.length,
    done,
    percent: steps.length ? Math.round((done / steps.length) * 100) : 0,
    overdueCount: overdue.length,
    maxLateDays: maxLate,
    daysToTarget: targetOn ? daysBetween(today, targetOn) : null,
    /** Hedef güne yetişme riski: geciken adım varsa ya da hedef geçmiş ve iş bitmemişse. */
    atRisk: overdue.length > 0 || (!!targetOn && targetOn < today && done < steps.length),
    phases,
  };
}

export function addDays(day: string, n: number): string {
  return isoDay(new Date(dayDate(day).getTime() + n * DAY_MS));
}

// ---------------------------------------------------------------------------
// Ürün lansmanı
// ---------------------------------------------------------------------------

export interface AutoCheck {
  key: string;
  label: string;
  ok: boolean;
  hint?: string;
}

/**
 * Bağlı kasa ürünü için şubede otomatik hazırlık denetimi: ürün bu şubenin
 * işletmesinde mi, şubede satışa açık mı (fiyat var ve kapatılmamış),
 * reçetesi var mı, görseli var mı.
 */
export function autoChecks(input: {
  item: { businessId: string; active: boolean; archived: boolean; hasImage: boolean; price: number } | null;
  branchBusinessId: string;
  override: { price: number | null; available: boolean } | null;
  hasRecipe: boolean;
}): AutoCheck[] {
  const { item } = input;
  if (!item) return [];
  const sameBusiness = item.businessId === input.branchBusinessId;
  const price = input.override?.price ?? item.price;
  const onSale = sameBusiness && item.active && !item.archived && input.override?.available !== false && price > 0;
  return [
    { key: 'auto:business', label: labelText('Ürün şubenin menüsünde'), ok: sameBusiness, hint: sameBusiness ? undefined : labelText('Ürün başka bir işletmenin menüsünde.') },
    { key: 'auto:price', label: labelText('Şubede fiyatlı ve satışa açık'), ok: onSale, hint: onSale ? undefined : labelText('Şube fiyatı yok ya da ürün şubede kapalı.') },
    { key: 'auto:recipe', label: labelText('Reçetesi tanımlı'), ok: sameBusiness && input.hasRecipe },
    { key: 'auto:image', label: labelText('Ürün görseli var'), ok: item.hasImage },
  ];
}

/** Elle işaretlenen madde listesini temizler: boşları ve tekrarları atar, en çok 20 madde. */
export function cleanChecklist(items: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of items) {
    const t = raw.trim().slice(0, 120);
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 20);
}

export function readiness(manual: readonly string[], checks: Record<string, unknown>, auto: readonly AutoCheck[]) {
  const manualDone = manual.filter((m) => !!checks[m]).length;
  const autoDone = auto.filter((a) => a.ok).length;
  const total = manual.length + auto.length;
  const done = manualDone + autoDone;
  return { total, done, percent: total ? Math.round((done / total) * 100) : 100, ready: done === total };
}

// ---------------------------------------------------------------------------
// Bölge kırılımı
// ---------------------------------------------------------------------------

/** Önceki eşit uzunluktaki dönem: [from, to] için [from - n, from - 1]. */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const n = daysBetween(from, to) + 1;
  return { from: addDays(from, -n), to: addDays(from, -1) };
}

export function changePct(now: number, before: number): number | null {
  if (!before) return null;
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
}
