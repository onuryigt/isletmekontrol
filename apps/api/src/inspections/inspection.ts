/**
 * Operasyon denetimi (44. aşama): puanlama, uygunluk ve zamanlama kuralları
 * (saf mantık; veritabanına dokunmaz).
 *
 * Puan: her sorunun ağırlığı vardır. Evet/Hayır sorusunda "Evet" ağırlığın
 * tamamını, "Hayır" sıfırı alır. 1-5 ölçekte 1 sıfır, 5 tam puandır (arası
 * doğrusal); 3 ve üstü uygun sayılır. Sayısal soruda uygun aralık verildiyse
 * aralık içi tam puan, dışı sıfırdır; aralık yoksa soru puana girmez. Metin
 * sorusu puana girmez. "Uygulanmaz" yanıtı puanın paydasına girmez.
 *
 * Sonuç: kazanılan / alınabilecek puan yüzdesi. Kritik bir soru uygunsuz
 * yanıtlandıysa denetim, yüzde ne olursa olsun başarısız sayılır.
 */
import { isoWeekday, lastDayOfMonth, WEEKDAY_NAMES } from '../workforce/task-recurrence';
import { tmsg } from '../i18n/msg';

export type AnswerType = 'YES_NO' | 'SCALE' | 'NUMBER' | 'TEXT';
export type PhotoRule = 'NONE' | 'ALWAYS' | 'ON_FAIL';
export type InspectionStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type Frequency = 'WEEKLY' | 'MONTHLY';

export const ANSWER_TYPES: { key: AnswerType; label: string; help: string }[] = [
  { key: 'YES_NO', label: 'Evet / Hayır', help: '"Evet" uygun, "Hayır" uygunsuz sayılır.' },
  { key: 'SCALE', label: '1-5 puan', help: '1 en kötü, 5 en iyi. 3 ve üstü uygundur; puan doğrusal hesaplanır.' },
  { key: 'NUMBER', label: 'Sayı (ölçüm)', help: 'Ör. buzdolabı sıcaklığı. Uygun aralık verilirse aralık dışı uygunsuzdur.' },
  { key: 'TEXT', label: 'Not (puansız)', help: 'Yalnızca açıklama alınır, puana girmez.' },
];

export const PHOTO_RULES: { key: PhotoRule; label: string }[] = [
  { key: 'NONE', label: 'Fotoğraf istenmez' },
  { key: 'ALWAYS', label: 'Her yanıtta fotoğraf zorunlu' },
  { key: 'ON_FAIL', label: 'Uygunsuzsa fotoğraf zorunlu' },
];

export const STATUS_LABEL: Record<InspectionStatus, string> = {
  PLANNED: 'Planlandı',
  IN_PROGRESS: 'Sürüyor',
  COMPLETED: 'Tamamlandı',
  CANCELLED: 'İptal edildi',
};

export const ANSWER_TYPE_LABEL: Record<AnswerType, string> = Object.fromEntries(ANSWER_TYPES.map((t) => [t.key, t.label])) as Record<AnswerType, string>;

export const MAX_QUESTIONS_PER_FORM = 200;
export const MAX_PHOTOS_PER_ANSWER = 10;
export const MAX_PHOTOS_PER_INSPECTION = 120;
export const SCALE_PASS = 3;

/** Bir sorunun tanımı (bankadaki ya da denetime kopyalanmış hali). */
export interface QuestionDef {
  answerType: AnswerType;
  weight: number;
  critical: boolean;
  photoRule: PhotoRule;
  noteOnFail: boolean;
  allowNa: boolean;
  numberMin: number | null;
  numberMax: number | null;
}

/** Bir yanıt. `answered` false ise henüz yanıtlanmamıştır. */
export interface AnswerValue {
  answered: boolean;
  na: boolean;
  yes: boolean | null;
  scale: number | null;
  number: number | null;
  textValue: string | null;
  note: string | null;
}

export interface Scored {
  /** Puana giriyor mu (yanıtlanmış, uygulanır ve puanlı soru). */
  scored: boolean;
  earned: number;
  possible: number;
  /** Uygun mu? Puansız ya da yanıtsız soruda null. */
  passed: boolean | null;
}

/** Soru puana girebilir mi (metin ve aralıksız sayı sorusu girmez)? */
export function isScorable(q: Pick<QuestionDef, 'answerType' | 'numberMin' | 'numberMax'>): boolean {
  if (q.answerType === 'TEXT') return false;
  if (q.answerType === 'NUMBER') return q.numberMin !== null || q.numberMax !== null;
  return true;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function scoreAnswer(q: QuestionDef, a: AnswerValue): Scored {
  const none: Scored = { scored: false, earned: 0, possible: 0, passed: null };
  if (!a.answered || a.na || !isScorable(q)) return none;
  const w = q.weight;
  if (q.answerType === 'YES_NO') {
    if (a.yes === null) return none;
    return { scored: true, earned: a.yes ? w : 0, possible: w, passed: a.yes };
  }
  if (q.answerType === 'SCALE') {
    if (a.scale === null) return none;
    return { scored: true, earned: round2((w * (a.scale - 1)) / 4), possible: w, passed: a.scale >= SCALE_PASS };
  }
  // NUMBER (aralıklı)
  if (a.number === null) return none;
  const ok = (q.numberMin === null || a.number >= q.numberMin) && (q.numberMax === null || a.number <= q.numberMax);
  return { scored: true, earned: ok ? w : 0, possible: w, passed: ok };
}

/**
 * Yanıt girilmeden önce doğrulanır: türüne uygun değer var mı? Hata metni
 * ya da null döner.
 */
export function answerError(q: QuestionDef, a: AnswerValue): string | null {
  if (a.na) return q.allowNa ? null : tmsg('Bu soru için "Uygulanmaz" seçilemez.');
  if (q.answerType === 'YES_NO' && a.yes === null) return tmsg('Evet ya da Hayır seçin.');
  if (q.answerType === 'SCALE' && (a.scale === null || !Number.isInteger(a.scale) || a.scale < 1 || a.scale > 5)) return tmsg('1 ile 5 arasında bir puan seçin.');
  if (q.answerType === 'NUMBER' && (a.number === null || !Number.isFinite(a.number))) return tmsg('Ölçülen değeri sayı olarak girin.');
  if (q.answerType === 'TEXT' && !a.textValue?.trim()) return tmsg('Yanıtı yazın.');
  return null;
}

/** Yanıtın tamamlanmaya engel eksiği (fotoğraf, açıklama). */
export function completionGap(q: QuestionDef, a: AnswerValue, photoCount: number): 'UNANSWERED' | 'PHOTO' | 'NOTE' | null {
  if (!a.answered) return 'UNANSWERED';
  if (a.na) return null;
  const failed = scoreAnswer(q, a).passed === false;
  if (q.photoRule === 'ALWAYS' && photoCount === 0) return 'PHOTO';
  if (q.photoRule === 'ON_FAIL' && failed && photoCount === 0) return 'PHOTO';
  if (q.noteOnFail && failed && !a.note?.trim()) return 'NOTE';
  return null;
}

export const GAP_TEXT: Record<'UNANSWERED' | 'PHOTO' | 'NOTE', string> = {
  UNANSWERED: 'yanıtlanmadı',
  PHOTO: 'fotoğraf eklenmedi',
  NOTE: 'uygunsuzluk açıklaması yazılmadı',
};

export interface SummaryInput extends QuestionDef, AnswerValue {
  sectionName: string | null;
}

export interface SectionSummary {
  name: string;
  earned: number;
  possible: number;
  pct: number | null;
  questions: number;
  failed: number;
}

export interface Summary {
  earned: number;
  possible: number;
  /** Yüzde (bir ondalık); puanlanan soru yoksa null. */
  pct: number | null;
  answered: number;
  total: number;
  passedCount: number;
  failedCount: number;
  naCount: number;
  criticalFailed: number;
  sections: SectionSummary[];
}

export const pct1 = (earned: number, possible: number): number | null => (possible > 0 ? Math.round((earned / possible) * 1000) / 10 : null);

export const NO_SECTION = 'Genel';

export function summarize(items: SummaryInput[]): Summary {
  let earned = 0;
  let possible = 0;
  let answered = 0;
  let passedCount = 0;
  let failedCount = 0;
  let naCount = 0;
  let criticalFailed = 0;
  const sections = new Map<string, SectionSummary>();
  for (const it of items) {
    const name = it.sectionName || NO_SECTION;
    const sec = sections.get(name) ?? { name, earned: 0, possible: 0, pct: null, questions: 0, failed: 0 };
    sec.questions += 1;
    if (it.answered) answered += 1;
    if (it.answered && it.na) naCount += 1;
    const s = scoreAnswer(it, it);
    if (s.scored) {
      earned += s.earned;
      possible += s.possible;
      sec.earned += s.earned;
      sec.possible += s.possible;
    }
    if (s.passed === true) passedCount += 1;
    if (s.passed === false) {
      failedCount += 1;
      sec.failed += 1;
      if (it.critical) criticalFailed += 1;
    }
    sections.set(name, sec);
  }
  return {
    earned: round2(earned),
    possible: round2(possible),
    pct: pct1(earned, possible),
    answered,
    total: items.length,
    passedCount,
    failedCount,
    naCount,
    criticalFailed,
    sections: [...sections.values()].map((s) => ({ ...s, earned: round2(s.earned), possible: round2(s.possible), pct: pct1(s.earned, s.possible) })),
  };
}

/** Denetim geçti mi? Kritik uygunsuzluk varsa hayır; puanlanan soru yoksa geçti sayılır. */
export function passes(summary: Pick<Summary, 'pct' | 'criticalFailed'>, passPct: number): boolean {
  if (summary.criticalFailed > 0) return false;
  return summary.pct === null || summary.pct >= passPct;
}

// ---------------------------------------------------------------------------
// Zamanlama
// ---------------------------------------------------------------------------

export interface ScheduleRule {
  frequency: Frequency;
  weekdays: number[];
  monthDays: number[];
}

/** Zamanlama verilen günde denetim açar mı? Ay kısaysa seçili büyük gün ayın son gününe düşer. */
export function scheduleOccursOn(rule: ScheduleRule, day: string): boolean {
  if (rule.frequency === 'WEEKLY') return rule.weekdays.includes(isoWeekday(day));
  const dom = Number(day.slice(8, 10));
  if (rule.monthDays.includes(dom)) return true;
  return dom === lastDayOfMonth(day) && rule.monthDays.some((d) => d > dom);
}

/** Kuralı doğrular ve sıraya koyar; hata metni ya da düzgün kural döner. */
export function normalizeSchedule(input: { frequency: Frequency; weekdays?: number[]; monthDays?: number[] }): ScheduleRule | string {
  const uniq = (xs: number[] | undefined) => [...new Set((xs ?? []).filter((n) => Number.isInteger(n)))].sort((a, b) => a - b);
  if (input.frequency === 'WEEKLY') {
    const weekdays = uniq(input.weekdays);
    if (weekdays.length === 0) return tmsg('Haftanın en az bir gününü seçin.');
    if (weekdays.some((d) => d < 1 || d > 7)) return tmsg('Hafta günü 1 (pazartesi) ile 7 (pazar) arasında olmalı.');
    return { frequency: 'WEEKLY', weekdays, monthDays: [] };
  }
  const monthDays = uniq(input.monthDays);
  if (monthDays.length === 0) return tmsg('Ayın en az bir gününü seçin.');
  if (monthDays.some((d) => d < 1 || d > 31)) return tmsg('Ayın günü 1 ile 31 arasında olmalı.');
  return { frequency: 'MONTHLY', weekdays: [], monthDays };
}

export function describeSchedule(rule: ScheduleRule & { dueTime?: string | null }): string {
  let text: string;
  if (rule.frequency === 'MONTHLY') text = `Her ayın ${rule.monthDays.join(', ')}. günü`;
  else if (rule.weekdays.length === 7) text = 'Her gün';
  else if (rule.weekdays.length === 5 && rule.weekdays.every((d, i) => d === i + 1)) text = 'Hafta içi her gün';
  else text = `Her ${rule.weekdays.map((d) => WEEKDAY_NAMES[d - 1]).join(', ')}`;
  return rule.dueTime ? `${text} · ${rule.dueTime}'e kadar` : text;
}

/** Verilen günden başlayarak kuralın sonraki gününü bulur (en çok 62 gün ileri bakar). */
export function nextOccurrence(rule: ScheduleRule, fromDay: string): string | null {
  let d = new Date(`${fromDay}T00:00:00.000Z`);
  for (let i = 0; i < 62; i++) {
    const day = d.toISOString().slice(0, 10);
    if (scheduleOccursOn(rule, day)) return day;
    d = new Date(d.getTime() + 86_400_000);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Karşılaştırma
// ---------------------------------------------------------------------------

/** Ortalama (bir ondalık); boşsa null. */
export function avg1(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}

/** Haftanın pazartesi günü ("YYYY-MM-DD"). */
export function weekStart(day: string): string {
  const w = isoWeekday(day);
  const d = new Date(`${day}T00:00:00.000Z`);
  return new Date(d.getTime() - (w - 1) * 86_400_000).toISOString().slice(0, 10);
}

/** Dönem anahtarı: haftalık (pazartesi) ya da aylık ("YYYY-MM-01"). */
export function bucketOf(day: string, grain: 'week' | 'month'): string {
  return grain === 'week' ? weekStart(day) : `${day.slice(0, 7)}-01`;
}

/** Aralık uzunluğuna göre grafik dönemi: 92 günden kısa aralık haftalık, uzunu aylık. */
export function grainFor(from: string, to: string): 'week' | 'month' {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return days <= 92 ? 'week' : 'month';
}

/** Aynı uzunluktaki önceki dönem. */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  const len = t - f + 86_400_000;
  return { from: new Date(f - len).toISOString().slice(0, 10), to: new Date(f - 86_400_000).toISOString().slice(0, 10) };
}
