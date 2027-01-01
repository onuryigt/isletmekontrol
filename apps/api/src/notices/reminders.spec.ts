import {
  DEFAULT_REMINDER_POLICY,
  digestDay,
  durationText,
  eveningTarget,
  expectedEnd,
  hmIn,
  lateStatus,
  leaveCoversShift,
  minutesSince,
  noShowAt,
  noticeKey,
  remindable,
  reminderPolicyProblem,
  reminderPolicyView,
  lastShiftForRecord,
  shiftForRecord,
  ShiftLite,
  soonDue,
  startedFor,
  summarizeLate,
  taskDueSoon,
} from './reminders';
import { cameToShift } from '../reports/punctuality';
import { categoryOf } from '../notifications/preferences';

const IST = 'Europe/Istanbul';
const HOUR = 3_600_000;
/** İstanbul saatiyle (UTC+3) bir an. */
const ist = (s: string) => new Date(`${s}+03:00`);

const shift = (over: Partial<ShiftLite> = {}): ShiftLite => ({
  id: 's1',
  membershipId: 'm1',
  branchId: 'b1',
  startsAt: ist('2027-03-10T09:00:00'),
  endsAt: ist('2027-03-10T17:00:00'),
  createdAt: ist('2027-03-01T10:00:00'),
  confirmedAt: null,
  ...over,
});

describe('hatırlatma ayarları', () => {
  it('boş kayıt varsayılanları verir, verilen alanlar üstüne yazılır', () => {
    expect(reminderPolicyView(null)).toEqual(DEFAULT_REMINDER_POLICY);
    expect(reminderPolicyView({ shiftBeforeMinutes: 30 }).shiftBeforeMinutes).toBe(30);
    expect(reminderPolicyView({ shiftBeforeMinutes: 30 }).shiftEveningMinute).toBe(1200);
  });

  it('aralık dışı değerleri ve sıralamayı reddeder', () => {
    expect(reminderPolicyProblem(DEFAULT_REMINDER_POLICY)).toBeNull();
    expect(reminderPolicyProblem({ ...DEFAULT_REMINDER_POLICY, shiftBeforeMinutes: 2 })).toMatch(/Vardiyadan önce/);
    expect(reminderPolicyProblem({ ...DEFAULT_REMINDER_POLICY, shiftEveningMinute: 1440 })).toMatch(/Akşam/);
    expect(reminderPolicyProblem({ ...DEFAULT_REMINDER_POLICY, clockOutMinutes: 60, clockOutEscalateMinutes: 60 })).toMatch(/Yöneticiye/);
  });
});

describe('vardiya hatırlatma zamanları', () => {
  it('akşam hatırlatması saatinden önce yok, sonra ertesi günü hedefler', () => {
    expect(eveningTarget(ist('2027-03-09T19:59:00'), IST, 1200)).toBeNull();
    const t = eveningTarget(ist('2027-03-09T20:00:00'), IST, 1200)!;
    expect(t.day).toBe('2027-03-10');
    expect(t.at.toISOString()).toBe(ist('2027-03-09T20:00:00').toISOString());
    // Gece yarısından önce geç çalışan zamanlayıcı da gönderir.
    expect(eveningTarget(ist('2027-03-09T23:59:00'), IST, 1200)!.day).toBe('2027-03-10');
  });

  it('akşam saati şubenin saat dilimine göredir', () => {
    // 20:00 Londra = 23:00 İstanbul (kışın).
    expect(eveningTarget(ist('2027-01-09T22:30:00'), 'Europe/London', 1200)).toBeNull();
    expect(eveningTarget(ist('2027-01-09T23:30:00'), 'Europe/London', 1200)?.day).toBe('2027-01-10');
    expect(eveningTarget(ist('2027-01-09T22:30:00'), IST, 1380)).toBeNull();
  });

  it('onaylanmamış vardiya, ayar kapalıysa hatırlatılmaz', () => {
    expect(remindable({ confirmedAt: null }, { remindUnconfirmed: true })).toBe(true);
    expect(remindable({ confirmedAt: null }, { remindUnconfirmed: false })).toBe(false);
    expect(remindable({ confirmedAt: new Date() }, { remindUnconfirmed: false })).toBe(true);
  });

  it('başlamadan önce: pencere içinde gider; pencere açıldıktan sonra yazılan vardiya hatırlatılmaz', () => {
    const s = shift();
    expect(soonDue(s, ist('2027-03-10T07:59:00'), 60)).toBe(false);
    expect(soonDue(s, ist('2027-03-10T08:00:00'), 60)).toBe(true);
    expect(soonDue(s, ist('2027-03-10T08:59:00'), 60)).toBe(true);
    expect(soonDue(s, ist('2027-03-10T09:00:00'), 60)).toBe(false);
    expect(soonDue(shift({ createdAt: ist('2027-03-10T08:30:00') }), ist('2027-03-10T08:40:00'), 60)).toBe(false);
  });

  it('vardiya başladı ama giriş yok: eşikten sonra ve vardiya sürerken', () => {
    const s = shift();
    expect(startedFor(s, ist('2027-03-10T09:14:00'), 15)).toBe(false);
    expect(startedFor(s, ist('2027-03-10T09:15:00'), 15)).toBe(true);
    expect(startedFor(s, ist('2027-03-10T17:00:00'), 15)).toBe(false);
  });
});

describe('çıkış hatırlatması', () => {
  it('vardiyası olmayan açık kayıt girişten 10 saat sonra biter sayılır', () => {
    const inAt = ist('2027-03-10T09:00:00');
    expect(expectedEnd(inAt, null).getTime()).toBe(inAt.getTime() + 10 * HOUR);
    expect(expectedEnd(inAt, ist('2027-03-10T17:00:00')).toISOString()).toBe(ist('2027-03-10T17:00:00').toISOString());
    expect(minutesSince(ist('2027-03-10T17:00:00'), ist('2027-03-10T17:31:00'))).toBe(31);
  });

  it('kayda denk gelen vardiya: girişten en çok 3 saat sonra başlayan ve bitmemiş olan', () => {
    const shifts = [shift({ id: 'a' }), shift({ id: 'b', startsAt: ist('2027-03-10T18:00:00'), endsAt: ist('2027-03-10T23:00:00') })];
    expect(shiftForRecord(shifts, { membershipId: 'm1', clockInAt: ist('2027-03-10T08:50:00') })?.id).toBe('a');
    expect(shiftForRecord(shifts, { membershipId: 'm1', clockInAt: ist('2027-03-10T17:30:00') })?.id).toBe('b');
    expect(shiftForRecord(shifts, { membershipId: 'm2', clockInAt: ist('2027-03-10T08:50:00') })).toBeNull();
    expect(shiftForRecord(shifts, { membershipId: 'm1', clockInAt: ist('2027-03-10T05:00:00') })).toBeNull();
  });

  it('vardiyasının ardından yerine yazılan kişiye ilk vardiyanın bitişinde çıkış hatırlatılmaz', () => {
    const own = shift({ id: 'a' });
    const cover = shift({ id: 'c', startsAt: ist('2027-03-10T17:00:00'), endsAt: ist('2027-03-10T22:00:00') });
    const rec = { membershipId: 'm1', clockInAt: ist('2027-03-10T08:50:00'), clockOutAt: null };
    expect(lastShiftForRecord([own, cover], rec, ist('2027-03-10T17:30:00'))?.id).toBe('c');
    expect(lastShiftForRecord([own], rec, ist('2027-03-10T17:30:00'))?.id).toBe('a');
    // Plansız içerideyken yazıldı.
    expect(lastShiftForRecord([cover], rec, ist('2027-03-10T17:30:00'))?.id).toBe('c');
    // Plansız kişinin yerine yazılan vardiyası biteli çok olmadı: bitiş hâlâ odur.
    expect(lastShiftForRecord([cover], rec, new Date(cover.endsAt.getTime() + 30 * 60_000))?.id).toBe('c');
    // Kendi bitişinden 30 dakikadan geç başlayan, yerine yazılan vardiya.
    const late = { ...cover, startsAt: ist('2027-03-10T18:30:00'), coversShiftId: 'x' };
    expect(lastShiftForRecord([late, own], rec, ist('2027-03-10T18:40:00'))?.id).toBe('c');
    expect(lastShiftForRecord([{ ...late, coversShiftId: null }, own], rec, ist('2027-03-10T18:40:00'))?.id).toBe('a');
    // Bölünmüş vardiya: arada çıkması gerekir.
    expect(lastShiftForRecord([own, { ...cover, startsAt: ist('2027-03-10T18:30:00') }], rec, ist('2027-03-10T17:30:00'))?.id).toBe('a');
  });
});

describe('görev hatırlatmaları', () => {
  it('son zamandan önce bir kez; pencere açıldıktan sonra açılan görev hatırlatılmaz', () => {
    const t = { dueAt: ist('2027-03-10T12:00:00'), createdAt: ist('2027-03-10T08:00:00') };
    expect(taskDueSoon(t, ist('2027-03-10T11:29:00'), 30)).toBe(false);
    expect(taskDueSoon(t, ist('2027-03-10T11:30:00'), 30)).toBe(true);
    expect(taskDueSoon(t, ist('2027-03-10T12:00:00'), 30)).toBe(false);
    expect(taskDueSoon({ ...t, createdAt: ist('2027-03-10T11:45:00') }, ist('2027-03-10T11:50:00'), 30)).toBe(false);
  });

  it('akşam özeti saatinden sonra o günün anahtarını verir', () => {
    expect(digestDay(ist('2027-03-10T18:59:00'), IST, 1140)).toBeNull();
    expect(digestDay(ist('2027-03-10T19:00:00'), IST, 1140)).toBe('2027-03-10');
  });

  it('günlük anahtarı zamanı içerir: zaman değişirse yeni hatırlatma hakkı doğar', () => {
    const a = noticeKey('SHIFT_SOON', 's1', ist('2027-03-10T09:00:00'));
    const b = noticeKey('SHIFT_SOON', 's1', ist('2027-03-10T10:00:00'));
    expect(a).toBe('SHIFT_SOON:s1:2027-03-10T06:00:00.000Z');
    expect(a).not.toBe(b);
  });
});

describe('bugün geç kalanlar', () => {
  const base = { startsAt: ist('2027-03-10T09:00:00'), endsAt: ist('2027-03-10T17:00:00'), firstClockIn: null, onLeave: false };

  it('eşik içindeki giriş zamanında sayılır, sonrası geç', () => {
    expect(lateStatus({ ...base, firstClockIn: ist('2027-03-10T09:05:00') }, ist('2027-03-10T10:00:00'), 5)).toEqual({ status: 'ON_TIME', lateMinutes: 0 });
    expect(lateStatus({ ...base, firstClockIn: ist('2027-03-10T09:06:00') }, ist('2027-03-10T10:00:00'), 5)).toEqual({ status: 'LATE', lateMinutes: 6 });
    expect(lateStatus({ ...base, firstClockIn: ist('2027-03-10T08:40:00') }, ist('2027-03-10T10:00:00'), 5).status).toBe('ON_TIME');
  });

  it('giriş yoksa: başlamadı, henüz gelmedi, gelmedi, izinli', () => {
    expect(lateStatus(base, ist('2027-03-10T08:00:00'), 5).status).toBe('UPCOMING');
    expect(lateStatus(base, ist('2027-03-10T09:40:00'), 5)).toEqual({ status: 'NOT_STARTED', lateMinutes: 40 });
    expect(lateStatus(base, ist('2027-03-10T17:00:00'), 5).status).toBe('ABSENT');
    expect(lateStatus({ ...base, onLeave: true }, ist('2027-03-10T09:40:00'), 5).status).toBe('ON_LEAVE');
  });

  it('özet sayıları ve zamanında gelme yüzdesi', () => {
    const s = summarizeLate([
      { status: 'ON_TIME', lateMinutes: 0 },
      { status: 'LATE', lateMinutes: 10 },
      { status: 'LATE', lateMinutes: 40 },
      { status: 'NOT_STARTED', lateMinutes: 35 },
      { status: 'UPCOMING', lateMinutes: 0 },
      { status: 'ON_LEAVE', lateMinutes: 0 },
    ]);
    expect(s).toMatchObject({ scheduled: 6, started: 4, onTime: 1, late: 2, severe: 2, notStarted: 1, upcoming: 1, onLeave: 1, averageLateMinutes: 25, onTimePercent: 25 });
    expect(summarizeLate([]).onTimePercent).toBeNull();
  });

  it('süre ve saat metinleri', () => {
    expect(durationText(45)).toBe('45 dk');
    expect(durationText(80)).toBe('1 sa 20 dk');
    expect(durationText(120)).toBe('2 sa');
    expect(hmIn(ist('2027-03-10T09:05:00'), IST)).toBe('09:05');
  });
});

describe('bildirim kategorileri', () => {
  it('hatırlatmalar ve duyurular kendi kategorisinde', () => {
    expect(categoryOf('REMIND_SHIFT_SOON')).toBe('REMINDERS');
    expect(categoryOf('REMIND_CLOCK_OUT')).toBe('REMINDERS');
    expect(categoryOf('ANNOUNCEMENT')).toBe('ANNOUNCEMENTS');
    expect(categoryOf('ANNOUNCEMENT_REMINDER')).toBe('ANNOUNCEMENTS');
  });

  it('gün sonu ve vade bildirimleri kapatılabilir kategorilerde', () => {
    expect(categoryOf('POS_OPEN_TICKETS')).toBe('FINANCE');
    expect(categoryOf('FINANCE_INVOICE_DUE')).toBe('FINANCE');
    expect(categoryOf('FINANCE_INVOICE_BATCH_READ')).toBe('FINANCE');
    expect(categoryOf('ATTENDANCE_NO_SHOW_TEAM')).toBe('ATTENDANCE');
  });
});

describe('mesaiye gelmeyen', () => {
  const dayEnd = ist('2027-03-11T00:00:00');
  const shift = { membershipId: 'a', startsAt: ist('2027-03-10T09:00:00'), endsAt: ist('2027-03-10T17:00:00') };
  const came = (from: string, to: string | null, membershipId = 'a', now = '2027-03-10T12:00:00') => cameToShift(shift, { membershipId, clockInAt: ist(from), clockOutAt: to ? ist(to) : null }, ist(now));

  it('iş gününün bitişinden 60 dakika sonra, geceyi aşan vardiyada vardiya bitince', () => {
    expect(noShowAt(shift.endsAt, dayEnd)).toEqual(ist('2027-03-11T01:00:00'));
    expect(noShowAt(ist('2027-03-11T06:00:00'), dayEnd)).toEqual(ist('2027-03-11T06:00:00'));
  });

  it('vardiyaya erken, geç ya da önceki kayıtla süren gelmiş sayılır', () => {
    expect(came('2027-03-10T06:30:00', '2027-03-10T07:00:00')).toBe(true);
    expect(came('2027-03-10T16:50:00', null)).toBe(true);
    expect(came('2027-03-10T02:00:00', '2027-03-10T10:00:00')).toBe(true);
    expect(came('2027-03-10T02:00:00', '2027-03-10T05:00:00')).toBe(false);
    expect(came('2027-03-10T17:00:00', null)).toBe(false);
    // Çıkışı girilmemiş kayıt: gündüz içeride olan gelmiştir; bir önceki akşam çıkışını unutan gelmemiştir.
    expect(came('2027-03-10T01:00:00', null)).toBe(true);
    expect(came('2027-03-09T20:00:00', null)).toBe(false);
    expect(came('2027-03-10T09:00:00', null, 'b')).toBe(false);
  });

  it('bölünmüş vardiya: sabah giren kişi akşam vardiyasına ancak o başlayınca ve hâlâ içerideyse gelmiş sayılır', () => {
    const evening = { membershipId: 'a', startsAt: ist('2027-03-10T18:00:00'), endsAt: ist('2027-03-10T23:00:00') };
    const rec = (to: string | null, clockOutMissing = false) => ({ membershipId: 'a', clockInAt: ist('2027-03-10T09:55:00'), clockOutAt: to ? ist(to) : null, clockOutMissing });
    expect(cameToShift(evening, rec(null), ist('2027-03-10T11:00:00'))).toBe(false);
    expect(cameToShift(evening, rec(null), ist('2027-03-10T18:10:00'))).toBe(true);
    expect(cameToShift(evening, rec('2027-03-10T14:03:00'), ist('2027-03-10T18:10:00'))).toBe(false);
    // Sistem kaydı ertesi gün giriş anıyla kapatır: akşam "gelmedi"ye dönmez.
    expect(cameToShift(evening, rec('2027-03-10T09:55:00', true), ist('2027-03-11T10:00:00'))).toBe(true);
  });

  it('önceki vardiyasından birkaç dakika geç çıkan, ardından başlayana gelmiş sayılmaz', () => {
    expect(came('2027-03-10T01:00:00', '2027-03-10T09:04:00')).toBe(false);
    expect(came('2027-03-10T01:00:00', '2027-03-10T09:20:00')).toBe(true);
  });

  it('saatlik izin yalnız vardiyanın tamamını kapsıyorsa sayılır', () => {
    const covers = (startMinute: number | null, endMinute: number | null) => leaveCoversShift({ startMinute, endMinute }, shift, 'Europe/Istanbul');
    expect(covers(null, null)).toBe(true);
    expect(covers(9 * 60, 17 * 60)).toBe(true);
    expect(covers(9 * 60, 16 * 60)).toBe(false);
    expect(covers(10 * 60, 17 * 60)).toBe(false);
  });

  it('ayar boşsa "giriş yapılmadı" anahtarını izler', () => {
    expect(reminderPolicyView({ notStartedEnabled: false, noShowEnabled: null }).noShowEnabled).toBe(false);
    expect(reminderPolicyView({ notStartedEnabled: false, noShowEnabled: true }).noShowEnabled).toBe(true);
    expect(reminderPolicyView(null).noShowEnabled).toBe(true);
  });
});
