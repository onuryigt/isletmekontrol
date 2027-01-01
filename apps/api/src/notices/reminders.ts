/**
 * Zamanlanmış hatırlatmalar (42. aşama): saf mantık. Veritabanına dokunmaz.
 *
 * Zamanlayıcı her çalıştığında "şimdi" (dışarıdan verilen saat) ile
 * vardiyalara, giriş-çıkış kayıtlarına ve görevlere bakar; zamanı gelen
 * hatırlatmayı tekil bir anahtarla günlüğe yazar ve yalnızca yazabildiyse
 * gönderir. Böylece sunucu yeniden başlasa ya da iki sunucu aynı anda
 * çalışsa da aynı hatırlatma iki kez gitmez. Saatler her zaman şubenin
 * saat diliminde yorumlanır.
 */
import { addDays, formatHm, localClock, zonedInstant } from '../common/clock';
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { cameToShift } from '../reports/punctuality';

export interface ReminderPolicyValue {
  shiftEveningEnabled: boolean;
  shiftEveningMinute: number;
  shiftBeforeEnabled: boolean;
  shiftBeforeMinutes: number;
  remindUnconfirmed: boolean;
  lateToleranceMinutes: number;
  notStartedEnabled: boolean;
  notStartedMinutes: number;
  /** İş günü bitince hiç gelmeyenler; kayıtta boşsa `notStartedEnabled` geçerlidir. */
  noShowEnabled: boolean;
  lateArrivalEnabled: boolean;
  lateArrivalMinutes: number;
  clockOutEnabled: boolean;
  clockOutMinutes: number;
  clockOutEscalateMinutes: number;
  taskDueEnabled: boolean;
  taskDueMinutes: number;
  taskOverdueEnabled: boolean;
  taskDigestEnabled: boolean;
  taskDigestMinute: number;
}

export const DEFAULT_REMINDER_POLICY: ReminderPolicyValue = {
  shiftEveningEnabled: true,
  shiftEveningMinute: 20 * 60,
  shiftBeforeEnabled: true,
  shiftBeforeMinutes: 60,
  remindUnconfirmed: true,
  lateToleranceMinutes: 5,
  notStartedEnabled: true,
  notStartedMinutes: 15,
  noShowEnabled: true,
  lateArrivalEnabled: true,
  lateArrivalMinutes: 15,
  clockOutEnabled: true,
  clockOutMinutes: 30,
  clockOutEscalateMinutes: 120,
  taskDueEnabled: true,
  taskDueMinutes: 30,
  taskOverdueEnabled: true,
  taskDigestEnabled: true,
  taskDigestMinute: 19 * 60,
};

export const REMINDER_POLICY_KEYS = Object.keys(DEFAULT_REMINDER_POLICY) as (keyof ReminderPolicyValue)[];

/** Sayısal alanların izin verilen aralıkları (veritabanındaki CHECK ile aynı). */
export const REMINDER_LIMITS: Partial<Record<keyof ReminderPolicyValue, [number, number]>> = {
  shiftEveningMinute: [0, 1439],
  shiftBeforeMinutes: [5, 720],
  lateToleranceMinutes: [0, 120],
  notStartedMinutes: [1, 240],
  lateArrivalMinutes: [1, 240],
  clockOutMinutes: [5, 720],
  clockOutEscalateMinutes: [5, 1440],
  taskDueMinutes: [5, 1440],
  taskDigestMinute: [0, 1439],
};

export function reminderPolicyView(row: { [K in keyof ReminderPolicyValue]?: ReminderPolicyValue[K] | null } | null | undefined): ReminderPolicyValue {
  const out = { ...DEFAULT_REMINDER_POLICY } as Record<string, unknown>;
  if (row) for (const k of REMINDER_POLICY_KEYS) if (row[k] !== undefined && row[k] !== null) out[k] = row[k];
  if (row && (row.noShowEnabled === undefined || row.noShowEnabled === null)) out.noShowEnabled = out.notStartedEnabled;
  return out as unknown as ReminderPolicyValue;
}

/** Ayar girişini doğrular; hatalıysa Türkçe ileti döner. */
export function reminderPolicyProblem(v: ReminderPolicyValue): string | null {
  for (const [key, [min, max]] of Object.entries(REMINDER_LIMITS) as [keyof ReminderPolicyValue, [number, number]][]) {
    const n = v[key] as number;
    if (!Number.isInteger(n) || n < min || n > max) {
      const range = FIELD_RANGE[key];
      return range ? tmsg(range, { min, max }) : tmsg('{alan} {min} ile {max} arasında olmalı.', { alan: key, min, max });
    }
  }
  if (v.clockOutEscalateMinutes <= v.clockOutMinutes) return tmsg('Yöneticiye bildirim, çalışana hatırlatmadan sonra gitmeli (dakikası daha büyük olmalı).');
  return null;
}

/** Aralık dışı ayar iletisi (alan adı iletinin içinde: her dilde ayrı çevrilir). */
const FIELD_RANGE: Partial<Record<keyof ReminderPolicyValue, string>> = {
  shiftEveningMinute: tmsg('Akşam hatırlatma saati {min} ile {max} arasında olmalı.'),
  shiftBeforeMinutes: tmsg('Vardiyadan önce hatırlatma süresi {min} ile {max} arasında olmalı.'),
  lateToleranceMinutes: tmsg('Geç sayılma eşiği {min} ile {max} arasında olmalı.'),
  notStartedMinutes: tmsg('Giriş yapılmadı bildirimi süresi {min} ile {max} arasında olmalı.'),
  lateArrivalMinutes: tmsg('Geç giriş bildirimi eşiği {min} ile {max} arasında olmalı.'),
  clockOutMinutes: tmsg('Çıkış hatırlatma süresi {min} ile {max} arasında olmalı.'),
  clockOutEscalateMinutes: tmsg('Çıkış için yöneticiye bildirim süresi {min} ile {max} arasında olmalı.'),
  taskDueMinutes: tmsg('Görev hatırlatma süresi {min} ile {max} arasında olmalı.'),
  taskDigestMinute: tmsg('Görev özeti saati {min} ile {max} arasında olmalı.'),
};

const MIN = 60_000;

/** Bildirim günlüğündeki türler ve arayüzdeki adları. */
export const NOTICE_KINDS = {
  SHIFT_EVENING: 'Yarınki vardiya (akşamdan)',
  SHIFT_SOON: 'Vardiya yaklaşıyor',
  NOT_STARTED: 'Vardiya başladı, giriş yok',
  NOT_STARTED_MANUAL: 'Giriş yapmayana elle hatırlatma',
  LATE_ARRIVAL: 'Geç giriş',
  NO_SHOW: 'Mesaiye gelmedi',
  CLOCK_OUT: 'Çıkış unutuldu (çalışana)',
  CLOCK_OUT_TEAM: 'Çıkış unutuldu (yöneticiye)',
  TASK_DUE: 'Görevin son zamanı yaklaşıyor',
  TASK_OVERDUE: 'Görevin süresi geçti',
  TASK_DIGEST: 'Akşam görev özeti',
  OPEN_TICKET: 'Gün bitti, adisyon açık kaldı',
  LONG_OPEN_TICKET: 'Adisyon uzun süredir açık',
} as const;
export type NoticeKind = keyof typeof NOTICE_KINDS;
export const NOTICE_KIND_CODES = Object.keys(NOTICE_KINDS) as NoticeKind[];

/** Günlükteki tekil anahtar. Vardiya/görev zamanı anahtara girer: zaman değişirse yeni hatırlatma hakkı doğar. */
export const noticeKey = (kind: NoticeKind, ...parts: (string | Date)[]) =>
  [kind, ...parts.map((p) => (p instanceof Date ? p.toISOString() : p))].join(':');

/**
 * Akşam hatırlatması zamanı geldiyse hangi günün vardiyaları hatırlatılır
 * (şubenin saatine göre "yarın"), gelmediyse null. Hatırlatma saatinden
 * sonra gün bitene kadar geç kalan çalıştırmalar da gönderir.
 */
export function eveningTarget(now: Date, timeZone: string, eveningMinute: number): { day: string; at: Date } | null {
  const local = localClock(now, timeZone);
  if (local.minute < eveningMinute) return null;
  return { day: addDays(local.day, 1), at: zonedInstant(local.day, eveningMinute, timeZone) };
}

/** Vardiyanın şubenin saatine göre günü. */
export const localDayOf = (instant: Date, timeZone: string) => localClock(instant, timeZone).day;

export interface ShiftLite {
  id: string;
  membershipId: string;
  branchId: string;
  startsAt: Date;
  endsAt: Date;
  createdAt: Date;
  confirmedAt: Date | null;
}

/** Bu vardiya hatırlatılabilir mi (onay kuralı)? */
export const remindable = (s: Pick<ShiftLite, 'confirmedAt'>, p: Pick<ReminderPolicyValue, 'remindUnconfirmed'>) =>
  p.remindUnconfirmed || s.confirmedAt !== null;

/**
 * "Vardiyanız yaklaşıyor" zamanı geldi mi? Vardiya `beforeMinutes`
 * içinde başlıyor olmalı. Bu pencere açıldıktan sonra yazılan vardiya
 * hatırlatılmaz: kişi zaten "vardiya yazıldı" bildirimi aldı.
 */
export function soonDue(s: ShiftLite, now: Date, beforeMinutes: number): boolean {
  const windowStart = s.startsAt.getTime() - beforeMinutes * MIN;
  return now.getTime() >= windowStart && now.getTime() < s.startsAt.getTime() && s.createdAt.getTime() <= windowStart;
}

/** Vardiya başlayalı `minutes` oldu ve henüz sürüyor mu? */
export function startedFor(s: Pick<ShiftLite, 'startsAt' | 'endsAt'>, now: Date, minutes: number): boolean {
  return now.getTime() >= s.startsAt.getTime() + minutes * MIN && now.getTime() < s.endsAt.getTime();
}

/** Açık kaydın, vardiyası yoksa varsayılan bitişi: girişten bu kadar sonra. */
export const OPEN_RECORD_DEFAULT_HOURS = 10;

/**
 * Açık bir giriş kaydı için çıkış hatırlatmasının dayandığı bitiş: kayda
 * denk gelen vardiyanın bitişi; vardiya yoksa girişten 10 saat sonrası.
 */
export function expectedEnd(clockInAt: Date, shiftEnd: Date | null): Date {
  return shiftEnd ?? new Date(clockInAt.getTime() + OPEN_RECORD_DEFAULT_HOURS * 3_600_000);
}

/** Bitişten bu yana geçen dakika (henüz bitmediyse negatif). */
export const minutesSince = (at: Date, now: Date) => Math.floor((now.getTime() - at.getTime()) / MIN);

/** Kişinin giriş kaydına denk gelen vardiya: girişten en çok 3 saat sonra başlayan ve giriş anında bitmemiş olan. */
export function shiftForRecord<S extends Pick<ShiftLite, 'membershipId' | 'startsAt' | 'endsAt'>>(
  shifts: S[],
  rec: { membershipId: string; clockInAt: Date },
): S | null {
  const t = rec.clockInAt.getTime();
  const mine = shifts
    .filter((s) => s.membershipId === rec.membershipId && s.endsAt.getTime() > t && s.startsAt.getTime() - 3 * 3_600_000 <= t)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return mine[0] ?? null;
}

/** Kaydın bitmesi beklenen vardiya: biten vardiyanın hemen ardından ikincisi başladıysa ya da kişi içerideyken başkasının yerine yazıldıysa sonuncusu. */
export function lastShiftForRecord<S extends Pick<ShiftLite, 'membershipId' | 'startsAt' | 'endsAt'> & { coversShiftId?: string | null }>(
  shifts: S[],
  rec: { membershipId: string; clockInAt: Date; clockOutAt: Date | null },
  now: Date,
): S | null {
  const mine = shifts.filter((s) => s.membershipId === rec.membershipId).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const stayed = (s: S) => s.startsAt <= now && cameToShift(s, rec, now);
  let last = shiftForRecord(mine, rec) ?? mine.find(stayed) ?? null;
  for (let next = last; next; ) {
    last = next;
    const { startsAt, endsAt } = next;
    next = mine.find((s) => s.startsAt > startsAt && s.endsAt > endsAt && (s.startsAt.getTime() <= endsAt.getTime() + 30 * MIN || (!!s.coversShiftId && stayed(s)))) ?? null;
  }
  return last;
}

/** İş günü bittikten sonra gelmeyenlerin ve açık adisyonların bildirilmesi için beklenen süre (açık kasa bildirimiyle aynı). */
export const DAY_END_GRACE_MINUTES = 60;
/** Bu kadar süre geçtiyse artık bildirilmez (sunucu uzun kapalı kaldı ya da ayar yeni açıldı). */
export const NO_SHOW_WINDOW_HOURS = 24;
/** Şubede bu kadar iş günü hiç giriş yoksa mesai girişi kullanılmıyor sayılır. */
export const CLOCKING_LOOKBACK_DAYS = 14;

/** Vardiyaya gelmeyenin bildirileceği an: iş gününün bitişinden 60 dakika sonra, geceyi aşan vardiyada vardiya bitince. */
export const noShowAt = (shiftEnd: Date, businessDayEnd: Date) => new Date(Math.max(shiftEnd.getTime(), businessDayEnd.getTime() + DAY_END_GRACE_MINUTES * MIN));

/** İzin, başladığı güne düşen vardiyayı bütünüyle kapsıyor mu? Saatlik izin vardiyanın yalnız bir kısmıysa gelmemeyi açıklamaz. */
export const leaveCoversShift = (l: { startMinute: number | null; endMinute: number | null }, s: Pick<ShiftLite, 'startsAt' | 'endsAt'>, tz: string) => {
  if (l.startMinute === null || l.endMinute === null) return true;
  const start = localClock(s.startsAt, tz).minute;
  return l.startMinute <= start && l.endMinute >= start + (s.endsAt.getTime() - s.startsAt.getTime()) / MIN;
};

/** Görevin son zamanından önceki hatırlatma zamanı geldi mi? Pencere açıldıktan sonra açılan görev hatırlatılmaz. */
export function taskDueSoon(t: { dueAt: Date; createdAt: Date }, now: Date, minutes: number): boolean {
  const windowStart = t.dueAt.getTime() - minutes * MIN;
  return now.getTime() >= windowStart && now.getTime() < t.dueAt.getTime() && t.createdAt.getTime() <= windowStart;
}

/** Akşam görev özeti zamanı geldi mi (şubenin saatine göre bugünün günü)? */
export function digestDay(now: Date, timeZone: string, minute: number): string | null {
  const local = localClock(now, timeZone);
  return local.minute >= minute ? local.day : null;
}

// ---------------------------------------------------------------------------
// Bugün geç kalanlar (canlı liste)
// ---------------------------------------------------------------------------

export type LateStatus = 'LATE' | 'NOT_STARTED' | 'ON_TIME' | 'ABSENT' | 'ON_LEAVE' | 'UPCOMING';

export const LATE_STATUS_LABEL: Record<LateStatus, string> = {
  LATE: 'Geç geldi',
  NOT_STARTED: 'Henüz gelmedi',
  ON_TIME: 'Zamanında',
  ABSENT: 'Gelmedi',
  ON_LEAVE: 'İzinli',
  UPCOMING: 'Vardiyası başlamadı',
};

/** Ağır gecikme eşiği (dakika): listede kırmızı rozet. */
export const SEVERE_LATE_MINUTES = 30;

export interface LateRowInput {
  startsAt: Date;
  endsAt: Date;
  firstClockIn: Date | null;
  onLeave: boolean;
}

/**
 * Bir vardiyanın canlı durumu. Gecikme, giriş varsa girişin; yoksa şimdinin
 * vardiya başlangıcından farkıdır. Eşiği (`tolerance`) geçmeyen giriş
 * zamanında sayılır.
 */
export function lateStatus(r: LateRowInput, now: Date, tolerance: number): { status: LateStatus; lateMinutes: number } {
  if (r.firstClockIn) {
    const late = Math.round((r.firstClockIn.getTime() - r.startsAt.getTime()) / MIN);
    return late > tolerance ? { status: 'LATE', lateMinutes: late } : { status: 'ON_TIME', lateMinutes: 0 };
  }
  if (r.onLeave) return { status: 'ON_LEAVE', lateMinutes: 0 };
  if (now.getTime() < r.startsAt.getTime()) return { status: 'UPCOMING', lateMinutes: 0 };
  if (now.getTime() >= r.endsAt.getTime()) return { status: 'ABSENT', lateMinutes: Math.round((r.endsAt.getTime() - r.startsAt.getTime()) / MIN) };
  return { status: 'NOT_STARTED', lateMinutes: Math.max(0, Math.floor((now.getTime() - r.startsAt.getTime()) / MIN)) };
}

export interface LateSummary {
  scheduled: number;
  started: number;
  onTime: number;
  late: number;
  severe: number;
  notStarted: number;
  absent: number;
  onLeave: number;
  upcoming: number;
  /** Geç gelenlerin ortalama gecikmesi (dakika); yoksa null. */
  averageLateMinutes: number | null;
  /** Başlamış vardiyalarda zamanında gelme yüzdesi; başlayan yoksa null. */
  onTimePercent: number | null;
}

export function summarizeLate(rows: { status: LateStatus; lateMinutes: number }[]): LateSummary {
  const count = (s: LateStatus) => rows.filter((r) => r.status === s).length;
  const late = rows.filter((r) => r.status === 'LATE');
  const started = rows.filter((r) => r.status !== 'UPCOMING' && r.status !== 'ON_LEAVE').length;
  const onTime = count('ON_TIME');
  return {
    scheduled: rows.length,
    started,
    onTime,
    late: late.length,
    severe: rows.filter((r) => (r.status === 'LATE' || r.status === 'NOT_STARTED') && r.lateMinutes >= SEVERE_LATE_MINUTES).length,
    notStarted: count('NOT_STARTED'),
    absent: count('ABSENT'),
    onLeave: count('ON_LEAVE'),
    upcoming: count('UPCOMING'),
    averageLateMinutes: late.length ? Math.round(late.reduce((a, r) => a + r.lateMinutes, 0) / late.length) : null,
    onTimePercent: started ? Math.round((onTime * 100) / started) : null,
  };
}

/** "14:00" biçiminde şube saati. */
export const hmIn = (instant: Date, timeZone: string) => formatHm(localClock(instant, timeZone).minute);

/** "45 dk" / "1 sa 20 dk" */
export function durationText(minutes: number, lang: Lang = 'tr'): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return t(lang, '{dk} dk', { dk: m });
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? t(lang, '{sa} sa {dk} dk', { sa: h, dk: r }) : t(lang, '{sa} sa', { sa: h });
}
