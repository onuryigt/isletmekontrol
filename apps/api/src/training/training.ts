/**
 * Eğitim modülü (kapanış turu, k-egitim): saf mantık. Veritabanına dokunmaz.
 *
 * Kurs → dersler (metin, bağlantı, dosya) → isteğe bağlı kısa sınav →
 * sertifika. Kişinin durumu bir satır olarak saklanmaz; ilerleme kaydından,
 * kursun ayarlarından ve sertifikalardan her okumada hesaplanır.
 */
import { createHash, randomBytes } from 'node:crypto';

export const COURSE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];
export const LESSON_KINDS = ['TEXT', 'LINK', 'FILE'] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];

export const MAX_LESSONS = 60;
export const MAX_QUESTIONS = 40;
export const MAX_COURSES = 300;

export type PersonTrainingState =
  /** Hiç açmadı. */
  | 'NOT_STARTED'
  /** Dersleri sürüyor. */
  | 'IN_PROGRESS'
  /** Dersler bitti, sınav bekliyor. */
  | 'QUIZ'
  /** Deneme hakkı bitti, sınavı geçemedi (yönetici hakkı yeniler). */
  | 'FAILED'
  /** Tamamladı; sertifikası geçerli. */
  | 'COMPLETED'
  /** Tamamladı ama sertifikanın süresi doldu: yeniden alması gerekir. */
  | 'EXPIRED';

export const STATE_LABEL: Record<PersonTrainingState, string> = {
  NOT_STARTED: 'Başlamadı',
  IN_PROGRESS: 'Devam ediyor',
  QUIZ: 'Sınav bekliyor',
  FAILED: 'Sınavı geçemedi',
  COMPLETED: 'Tamamladı',
  EXPIRED: 'Sertifika süresi doldu',
};

export const LESSON_KIND_LABEL: Record<LessonKind, string> = { TEXT: 'Metin', LINK: 'Bağlantı', FILE: 'Dosya' };

export interface ProgressLike {
  completedLessonIds: string[];
  attempts: number;
  passedAt: Date | null;
  completedAt: Date | null;
}

export interface CertificateLike {
  issuedAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/** Dersin tamamlanmış sayılan kısmı (silinmiş dersler sayılmaz). */
export function lessonsDone(lessonIds: string[], progress: Pick<ProgressLike, 'completedLessonIds'> | null): number {
  if (!progress) return 0;
  const done = new Set(progress.completedLessonIds);
  return lessonIds.filter((id) => done.has(id)).length;
}

/** En son verilen, iptal edilmemiş sertifika. */
export function latestCertificate<C extends CertificateLike>(certs: C[]): C | null {
  return certs.filter((c) => !c.revokedAt).reduce<C | null>((best, c) => (!best || c.issuedAt > best.issuedAt ? c : best), null);
}

export function personState(o: {
  lessonIds: string[];
  questionCount: number;
  maxAttempts: number;
  progress: ProgressLike | null;
  certificate: CertificateLike | null;
  now: Date;
}): PersonTrainingState {
  const p = o.progress;
  if (p?.completedAt) {
    if (o.certificate?.expiresAt && o.certificate.expiresAt <= o.now) return 'EXPIRED';
    return 'COMPLETED';
  }
  if (!p) return 'NOT_STARTED';
  const done = lessonsDone(o.lessonIds, p);
  if (done < o.lessonIds.length) return done === 0 && p.attempts === 0 ? 'NOT_STARTED' : 'IN_PROGRESS';
  if (o.questionCount > 0 && !p.passedAt) {
    if (o.maxAttempts > 0 && p.attempts >= o.maxAttempts) return 'FAILED';
    return 'QUIZ';
  }
  return 'IN_PROGRESS';
}

/** Kurs yüzde kaçı bitti (sınav varsa bir adım sayılır). */
export function percentDone(o: { lessonIds: string[]; questionCount: number; progress: ProgressLike | null }): number {
  if (o.progress?.completedAt) return 100;
  const steps = o.lessonIds.length + (o.questionCount > 0 ? 1 : 0);
  if (steps === 0) return 0;
  const done = lessonsDone(o.lessonIds, o.progress) + (o.questionCount > 0 && o.progress?.passedAt ? 1 : 0);
  return Math.min(100, Math.round((done / steps) * 100));
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Kişinin son günü: kurs yayından (sonradan katılana katıldığı günden)
 * itibaren `dueDays` gün. Süre yoksa null.
 */
export function dueDayFor(o: { dueDays: number | null; publishedDay: string | null; joinedDay: string }): string | null {
  if (!o.dueDays || !o.publishedDay) return null;
  const start = o.joinedDay > o.publishedDay ? o.joinedDay : o.publishedDay;
  return addDays(start, o.dueDays);
}

/** Süresi geçmiş mi? Tamamlayan (geçerli sertifikalı) kişi gecikmiş sayılmaz. */
export function isOverdue(state: PersonTrainingState, dueDay: string | null, today: string): boolean {
  if (!dueDay) return false;
  if (state === 'COMPLETED') return false;
  return today > dueDay;
}

export interface QuizQuestion {
  id: string;
  options: string[];
  correctIndex: number;
}

/**
 * Sınavı puanlar. Cevap dizisi soruların sırasıyladır; eksik ya da geçersiz
 * cevap yanlış sayılır. Puan yüzde olarak aşağı yuvarlanır (geçme notuna
 * yuvarlamayla ulaşılmaz).
 */
export function gradeQuiz(questions: QuizQuestion[], answers: (number | null | undefined)[]): { correct: number; total: number; score: number; results: { id: string; chosen: number | null; correct: boolean }[] } {
  const results = questions.map((q, i) => {
    const a = answers[i];
    const chosen = typeof a === 'number' && Number.isInteger(a) && a >= 0 && a < q.options.length ? a : null;
    return { id: q.id, chosen, correct: chosen === q.correctIndex };
  });
  const correct = results.filter((r) => r.correct).length;
  const total = questions.length;
  return { correct, total, score: total === 0 ? 100 : Math.floor((correct / total) * 100), results };
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Sertifika numarası: "EGT-2027-7K3M9QXA" (karışan harfler yok). */
export function certificateNumber(year: number, bytes: Buffer = randomBytes(8)): string {
  let code = '';
  for (let i = 0; i < 8; i++) code += ALPHABET[bytes[i] % ALPHABET.length];
  return `EGT-${year}-${code}`;
}

/**
 * Doğrulama kodu: numara, kişi, kurs ve veriliş anından türeyen kısa özet.
 * Sertifikanın üstüne basılır; panelde numarayla sorgulanınca aynı kod
 * çıkmıyorsa belge üzerinde oynanmıştır.
 */
export function verificationCode(c: { number: string; personName: string; courseTitle: string; issuedAt: Date }): string {
  const h = createHash('sha256').update(JSON.stringify([c.number, c.personName, c.courseTitle, c.issuedAt.toISOString()]), 'utf8').digest('hex');
  return h.slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, '$1-');
}

/** Bağlantı dersi yalnız http(s) adresi olabilir. */
export function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  try {
    const u = new URL(t);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Metni saklanacak hale getirir (HTML saklanmaz, denetim karakterleri atılır). */
export function cleanText(raw: string | null | undefined, max: number): string {
  return (raw ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .slice(0, max);
}

/** Tamamlama raporu için oran (yüzde, tam sayı). */
export const rate = (done: number, total: number) => (total > 0 ? Math.round((done / total) * 100) : 0);
