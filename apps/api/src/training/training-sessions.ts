import { randomInt } from 'node:crypto';
import { t, type Lang } from '../i18n/dictionary';

/**
 * Yüz yüze eğitim oturumu ve eğitim ihtiyacı için saf kurallar
 * (kapanış turu, k-egitim). Veritabanına dokunmaz; birim testleri burada.
 */

export const SESSION_STATUSES = ['PLANNED', 'DONE', 'CANCELLED'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
export const RSVP_STATES = ['INVITED', 'ACCEPTED', 'DECLINED', 'WAITLIST'] as const;
export type Rsvp = (typeof RSVP_STATES)[number];

export const NEED_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type NeedPriority = (typeof NEED_PRIORITIES)[number];
export const NEED_STATUSES = ['OPEN', 'PLANNED', 'DONE', 'REJECTED'] as const;
export type NeedStatus = (typeof NEED_STATUSES)[number];
export const NEED_SOURCES = ['INSPECTION', 'COMPLAINT'] as const;
export type NeedSource = (typeof NEED_SOURCES)[number];

export const RSVP_LABEL: Record<Rsvp, string> = { INVITED: 'Yanıt bekleniyor', ACCEPTED: 'Katılacak', DECLINED: 'Katılmayacak', WAITLIST: 'Bekleme listesinde' };
export const NEED_PRIORITY_LABEL: Record<NeedPriority, string> = { LOW: 'Düşük', MEDIUM: 'Orta', HIGH: 'Yüksek' };
export const NEED_STATUS_LABEL: Record<NeedStatus, string> = { OPEN: 'Açık', PLANNED: 'Planlandı', DONE: 'Karşılandı', REJECTED: 'Reddedildi' };

/** Yoklama kodu karışan harfleri (I, O, 0, 1) içermez. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

export function checkInCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

/** Kullanıcının yazdığı kodu karşılaştırmaya hazırlar (boşluk, tire, küçük harf). */
export const normalizeCode = (code: string): string => code.replace(/[\s-]/g, '').toUpperCase();

/** Kodla yoklama oturum başlamadan 60 dakika önce açılır, bittikten 60 dakika sonra kapanır. */
export const CHECK_IN_EARLY_MS = 60 * 60_000;
export const CHECK_IN_LATE_MS = 60 * 60_000;

export function checkInOpen(s: { startsAt: Date; endsAt: Date; status: string }, now: Date): boolean {
  if (s.status !== 'PLANNED') return false;
  return now.getTime() >= s.startsAt.getTime() - CHECK_IN_EARLY_MS && now.getTime() <= s.endsAt.getTime() + CHECK_IN_LATE_MS;
}

export interface SeatRow {
  membershipId: string;
  rsvp: string;
  waitlistedAt: Date | null;
  checkedInAt?: Date | null;
  absentAt?: Date | null;
}

/** Yer tutan kişi: katılacağını söyleyen ya da yoklamada bulunan. Katılmadı işaretlenen yerini bırakır. */
export const holdsSeat = (r: SeatRow): boolean => !!r.checkedInAt || (r.rsvp === 'ACCEPTED' && !r.absentAt);

export type Attendance = 'PRESENT' | 'ABSENT';

/**
 * Kişinin katılımı; henüz belli değilse null. İşareti olmayan eski kapanmış
 * oturumda yoklamada bulunmayan katılmamıştır. Bekleme listesinde yer
 * bulamayan kişi katılmadı sayılmaz.
 */
export function attendanceOf(r: SeatRow, sessionStatus: string): Attendance | null {
  if (r.checkedInAt) return 'PRESENT';
  if (r.absentAt || (sessionStatus === 'DONE' && r.rsvp !== 'WAITLIST')) return 'ABSENT';
  return null;
}

export function seatsTaken(rows: SeatRow[]): number {
  return rows.filter(holdsSeat).length;
}

export function hasRoom(capacity: number | null, rows: SeatRow[]): boolean {
  return capacity == null || seatsTaken(rows) < capacity;
}

/**
 * Katılıyorum yanıtının sonucu: yer varsa ACCEPTED, yoksa bekleme listesi
 * açıksa WAITLIST, kapalıysa FULL.
 */
export function acceptOutcome(capacity: number | null, waitlist: boolean, others: SeatRow[]): 'ACCEPTED' | 'WAITLIST' | 'FULL' {
  if (hasRoom(capacity, others)) return 'ACCEPTED';
  return waitlist ? 'WAITLIST' : 'FULL';
}

/** Boşalan yerlere bekleme listesinden sırayla (ilk giren ilk çıkar) alınacak kişiler. */
export function promotions(capacity: number | null, rows: SeatRow[]): string[] {
  const queue = rows.filter((r) => r.rsvp === 'WAITLIST' && !r.checkedInAt && !r.absentAt).sort((a, b) => (a.waitlistedAt?.getTime() ?? 0) - (b.waitlistedAt?.getTime() ?? 0));
  if (capacity == null) return queue.map((r) => r.membershipId);
  const free = Math.max(0, capacity - seatsTaken(rows));
  return queue.slice(0, free).map((r) => r.membershipId);
}

export interface FeedbackRow {
  rating: number | null;
  feedback: string | null;
}

/** Oturum değerlendirmesi: ortalama puan, dağılım ve yorumlar. */
export function feedbackSummary(rows: FeedbackRow[]) {
  const rated = rows.filter((r) => r.rating != null) as { rating: number; feedback: string | null }[];
  const counts = [1, 2, 3, 4, 5].map((n) => rated.filter((r) => r.rating === n).length);
  const avg = rated.length ? Math.round((rated.reduce((a, r) => a + r.rating, 0) / rated.length) * 10) / 10 : null;
  return { count: rated.length, average: avg, counts, comments: rows.map((r) => r.feedback?.trim()).filter((x): x is string => !!x) };
}

export interface NeedRow {
  branchId: string | null;
  status: string;
  priority: string;
  subject: string;
}

/** Şube bazında ihtiyaç özeti. Şubesiz ihtiyaçlar "" anahtarında toplanır. */
export function needSummary(rows: NeedRow[]) {
  const map = new Map<string, { branchId: string | null; open: number; planned: number; done: number; rejected: number; highOpen: number; subjects: Map<string, number> }>();
  for (const r of rows) {
    const k = r.branchId ?? '';
    const x = map.get(k) ?? { branchId: r.branchId, open: 0, planned: 0, done: 0, rejected: 0, highOpen: 0, subjects: new Map<string, number>() };
    if (r.status === 'OPEN') x.open++;
    else if (r.status === 'PLANNED') x.planned++;
    else if (r.status === 'DONE') x.done++;
    else if (r.status === 'REJECTED') x.rejected++;
    if (r.priority === 'HIGH' && (r.status === 'OPEN' || r.status === 'PLANNED')) x.highOpen++;
    if (r.status === 'OPEN' || r.status === 'PLANNED') {
      const s = r.subject.trim().toLocaleLowerCase('tr');
      x.subjects.set(s, (x.subjects.get(s) ?? 0) + 1);
    }
    map.set(k, x);
  }
  return [...map.values()]
    .map((x) => ({
      branchId: x.branchId,
      open: x.open,
      planned: x.planned,
      done: x.done,
      rejected: x.rejected,
      highOpen: x.highOpen,
      topSubjects: [...x.subjects.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr')).slice(0, 3).map(([subject, count]) => ({ subject, count })),
    }))
    .sort((a, b) => b.highOpen - a.highOpen || b.open + b.planned - (a.open + a.planned));
}

/** Bağlantı kurulunca açık ihtiyaç "planlandı"ya geçer. */
export function needStatusAfterLink(status: string, linked: boolean): string {
  if (linked && status === 'OPEN') return 'PLANNED';
  if (!linked && status === 'PLANNED') return 'OPEN';
  return status;
}

// ---------------------------------------------------------------------------
// Üstünlük turu (u-personel): takvim daveti ve bir gün önce hatırlatma
// ---------------------------------------------------------------------------

/** Hatırlatmanın gideceği pencere: başlangıçtan bu kadar önce. */
export const REMINDER_LEAD_MS = 24 * 60 * 60_000;

/** Hatırlatma alacak yanıtlar: katılacak ya da henüz yanıtlamamış (reddeden ve bekleme listesi almaz). */
export const REMINDER_RSVPS: readonly Rsvp[] = ['INVITED', 'ACCEPTED'];

/**
 * Hatırlatma zamanı geldi mi: oturum planlı, hatırlatması gitmemiş, 24 saat
 * içinde başlıyor ve davet 24 saatten önce açılmış (yeni açılan oturumda
 * davet bildirimi zaten taze; ikinci bildirim gürültü olur).
 */
export function reminderDue(s: { status: string; reminderSentAt: Date | null; startsAt: Date; createdAt: Date }, now: Date): boolean {
  if (s.status !== 'PLANNED' || s.reminderSentAt) return false;
  const left = s.startsAt.getTime() - now.getTime();
  if (left <= 0 || left > REMINDER_LEAD_MS) return false;
  return s.startsAt.getTime() - s.createdAt.getTime() > REMINDER_LEAD_MS;
}

const icsEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** RFC 5545 satır katlama: 75 sekizliden uzun satır bölünür, devam satırı boşlukla başlar. */
function fold(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.map((l, i) => (i ? ` ${l}` : l));
}

/**
 * Eğitim oturumu için takvim daveti (.ics). Saatler UTC yazılır; telefon
 * takvimi kişinin saat dilimine çevirir. Bir gün önce ve bir saat önce uyarı.
 * İptal edilen oturum `STATUS:CANCELLED` ve `METHOD:CANCEL` ile gider; aynı
 * UID takvimdeki kaydı günceller.
 */
export function sessionIcs(
  s: { id: string; title: string; description: string | null; location: string; trainerName: string; startsAt: Date; endsAt: Date; status: string; updatedAt: Date },
  extra: { branchName?: string | null; now: Date; lang?: Lang },
): { filename: string; body: string } {
  const cancelled = s.status === 'CANCELLED';
  const lang = extra.lang ?? 'tr';
  const desc = [s.description ?? '', t(lang, 'Eğitmen: {egitmen}', { egitmen: s.trainerName }), extra.branchName ? t(lang, 'Şube: {sube}', { sube: extra.branchName }) : ''].filter(Boolean).join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//isletmekontrol//egitim-oturumu//TR',
    'CALSCALE:GREGORIAN',
    `METHOD:${cancelled ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${s.id}@egitim-oturumu`,
    `DTSTAMP:${icsTime(extra.now)}`,
    `LAST-MODIFIED:${icsTime(s.updatedAt)}`,
    `SEQUENCE:${Math.floor(s.updatedAt.getTime() / 1000) % 2_000_000_000}`,
    `DTSTART:${icsTime(s.startsAt)}`,
    `DTEND:${icsTime(s.endsAt)}`,
    `SUMMARY:${icsEsc(t(lang, 'Eğitim: {egitim}', { egitim: s.title }))}`,
    `LOCATION:${icsEsc(s.location)}`,
    `DESCRIPTION:${icsEsc(desc)}`,
    `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
  ];
  if (!cancelled) {
    for (const trigger of ['-P1D', '-PT1H']) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(s.title)}`, `TRIGGER:${trigger}`, 'END:VALARM');
    }
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  const slug = s.title
    .toLocaleLowerCase('tr')
    .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return { filename: `egitim-${slug || 'oturum'}.ics`, body: lines.flatMap(fold).join('\r\n') + '\r\n' };
}
