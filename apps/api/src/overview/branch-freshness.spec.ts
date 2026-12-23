import { everyDay, openAt, silenceReference } from '../common/clock';
import { weekSpans, WorkingDay } from '../settings/working-hours';
import { branchFreshness, FreshnessBranch, FreshnessSource } from './period-range';

const TZ = 'Europe/Istanbul';
/** Şube saatiyle an (UTC+3). */
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
const D = '2026-12-10';
const E = '2026-12-11';
const DAYTIME = everyDay({ openHour: 9, closeHour: 23 });
const NIGHT = everyDay({ openHour: 18, closeHour: 2 });
/** Haftalık saatler: verilmeyen günler kapalı (0 pazartesi). 10 Aralık 2026 perşembedir (3). */
const week = (days: Record<number, [open: number, close: number]>) =>
  weekSpans(Array.from({ length: 7 }, (_, weekday): WorkingDay => ({ weekday, closed: !days[weekday], openMinute: (days[weekday]?.[0] ?? 9) * 60, closeMinute: (days[weekday]?.[1] ?? 18) * 60 })));

const source = (over: Partial<FreshnessSource> = {}): FreshnessSource => ({
  name: 'Kasa',
  kind: 'API',
  businessWide: false,
  paused: false,
  createdAt: at('2026-11-01', '10:00'),
  lastDataAt: at(D, '12:00'),
  staleAfterMinutes: 60,
  lastSyncOkAt: null,
  lastSyncError: null,
  syncFailures: 0,
  ...over,
});
const branch = (over: Partial<FreshnessBranch> = {}): FreshnessBranch => ({
  id: 'b1',
  name: 'Merkez',
  businessName: 'Kafe',
  timeZone: TZ,
  hours: DAYTIME,
  lastSaleAt: at(D, '12:00'),
  sources: [source()],
  lastSaleSource: null,
  seesBusinessSources: false,
  ...over,
});
const one = (b: Partial<FreshnessBranch>, now: Date) => branchFreshness([branch(b)], now).branches[0]!;

describe('sessizliğin ölçüldüğü an', () => {
  it('açıkken ve açılıştan sınır kadar sonra şimdi; yoksa son kapanış', () => {
    expect(silenceReference(at(D, '15:00'), TZ, DAYTIME, 60)).toEqual(at(D, '15:00'));
    expect(silenceReference(at(D, '10:00'), TZ, DAYTIME, 60)).toEqual(at(D, '10:00'));
    expect(silenceReference(at(D, '09:59'), TZ, DAYTIME, 60)).toEqual(at('2026-12-09', '23:00'));
    expect(silenceReference(at(D, '23:30'), TZ, DAYTIME, 60)).toEqual(at(D, '23:00'));
    expect(silenceReference(at(E, '08:00'), TZ, DAYTIME, 60)).toEqual(at(D, '23:00'));
  });

  it('gece yarısını geçen saatler ve saat girilmemiş şube', () => {
    expect(silenceReference(at(E, '01:30'), TZ, NIGHT, 60)).toEqual(at(E, '01:30'));
    expect(silenceReference(at(E, '02:30'), TZ, NIGHT, 60)).toEqual(at(E, '02:00'));
    expect(silenceReference(at(E, '18:30'), TZ, NIGHT, 60)).toEqual(at(E, '02:00'));
    expect(silenceReference(at(D, '03:00'), TZ, null, 60)).toEqual(at(D, '03:00'));
    // 24 saat açık: gün dönümünde son kapanış gece yarısıdır.
    expect(silenceReference(at(E, '00:10'), TZ, everyDay({ openHour: 0, closeHour: 24 }), 60)).toEqual(at(E, '00:00'));
  });
});

describe('haftalık çalışma saatleri', () => {
  it('kapalı günde son açık günün kapanışı, farklı günlerde o günün kendi saati geçerlidir', () => {
    const w = week({ 1: [9, 18], 2: [9, 20], 4: [12, 22] });
    // Perşembe kapalı: çarşambanın kapanışı.
    expect(silenceReference(at(D, '15:00'), TZ, w, 60)).toEqual(at('2026-12-09', '20:00'));
    expect(silenceReference(at(E, '12:30'), TZ, w, 60)).toEqual(at('2026-12-09', '20:00'));
    expect(silenceReference(at(E, '13:00'), TZ, w, 60)).toEqual(at(E, '13:00'));
    // Pazartesi: cuma kapanışı.
    expect(silenceReference(at('2026-12-14', '15:00'), TZ, w, 60)).toEqual(at(E, '22:00'));
    expect([openAt(at(D, '15:00'), TZ, w), openAt(at(E, '11:59'), TZ, w), openAt(at(E, '12:00'), TZ, w), openAt(at(E, '22:00'), TZ, w)]).toEqual([false, false, true, false]);
  });

  it('gece yarısını geçen gün, ertesi gün kapalı olsa da kapanışına kadar açıktır', () => {
    const w = week({ 3: [18, 2] });
    expect(openAt(at(E, '01:30'), TZ, w)).toBe(true);
    expect(silenceReference(at(E, '01:30'), TZ, w, 60)).toEqual(at(E, '01:30'));
    expect(openAt(at(E, '02:00'), TZ, w)).toBe(false);
    expect(silenceReference(at(E, '15:00'), TZ, w, 60)).toEqual(at(E, '02:00'));
    expect(week({ 3: [9, 0] })(D)).toEqual({ open: 540, close: 1440 });
  });

  it('haftada tek gün açık şubede bir önceki haftaya bakılır; bütün günler kapalıysa an yoktur', () => {
    expect(silenceReference(at(D, '09:30'), TZ, week({ 3: [9, 18] }), 60)).toEqual(at('2026-12-03', '18:00'));
    expect(silenceReference(at(D, '15:00'), TZ, week({}), 60)).toBeNull();
    expect(openAt(at(D, '15:00'), TZ, week({}))).toBe(false);
  });
});

describe('şube başına kasa tazeliği', () => {
  it('kapalı günde kapanışa kadar satan kasa gecikmiş değildir, kapanıştan önce susan gecikmiştir', () => {
    const hours = week({ 0: [9, 18], 1: [9, 18], 2: [9, 18] });
    const last = (hm: string) => ({ hours, sources: [source({ lastDataAt: at('2026-12-09', hm) })] });
    expect(one(last('17:30'), at(D, '15:00'))).toMatchObject({ late: false, state: 'STALE', openNow: false });
    expect(one(last('16:30'), at(D, '15:00'))).toMatchObject({ late: true, openNow: false });
    expect(one({ ...last('16:30'), hours: week({}) }, at(D, '15:00'))).toMatchObject({ late: false, openNow: false });
    expect(one({ hours: week({}), sources: [source({ lastSyncError: 'x', syncFailures: 1 })] }, at(D, '15:00'))).toMatchObject({ late: true, state: 'ERROR' });
  });

  it('öğlen susan kasa kapanıştan sonra da ertesi sabah da gecikmiştir', () => {
    expect(one({}, at(D, '23:30'))).toMatchObject({ late: true, state: 'STALE', openNow: false, minutesSince: 690, limitMinutes: 60, sourceName: 'Kasa' });
    expect(one({}, at(E, '08:00'))).toMatchObject({ late: true, openNow: false });
  });

  it('kapanışa kadar satan kasa gece ve açılışın ilk dakikalarında gecikmiş değildir, sonra olur', () => {
    const b = { sources: [source({ lastDataAt: at(D, '22:55') })] };
    expect(one(b, at(E, '03:00'))).toMatchObject({ late: false, state: 'STALE', openNow: false });
    expect(one(b, at(E, '09:30'))).toMatchObject({ late: false, openNow: true });
    expect(one(b, at(E, '10:00'))).toMatchObject({ late: true, openNow: true });
  });

  it('gece yarısını geçen çalışma saatleri', () => {
    const b = { hours: NIGHT, sources: [source({ lastDataAt: at(E, '01:50') })] };
    expect(one(b, at(E, '12:00'))).toMatchObject({ late: false, openNow: false });
    expect(one(b, at(E, '18:59'))).toMatchObject({ late: false, openNow: true });
    expect(one(b, at(E, '19:00'))).toMatchObject({ late: true });
  });

  it('çalışma saati yoksa şimdiye göre; tam sınırda gecikme yok, bir dakika sonra var', () => {
    const b = { hours: null };
    expect(one(b, at(D, '13:00'))).toMatchObject({ late: false, state: 'FRESH', openNow: null, minutesSince: 60 });
    expect(one(b, at(D, '13:01'))).toMatchObject({ late: true, state: 'LATE', openNow: null, minutesSince: 61 });
  });

  it('sınırı olmayan eski kaynak yeni veriyi gizlemez; sınırı olup susan kaynak gecikmiş gösterilir', () => {
    const now = at(D, '15:00');
    const old = source({ name: 'Eski kasa', staleAfterMinutes: null, lastDataAt: at('2026-11-05', '12:00') });
    const fresh = source({ name: 'Yeni kasa', staleAfterMinutes: null, lastDataAt: at(D, '14:50') });
    expect(one({ sources: [old, fresh] }, now)).toMatchObject({ sourceName: 'Yeni kasa', state: 'FRESH', late: false, limitMinutes: null, minutesSince: 10 });
    expect(one({ sources: [source({ name: 'Susan' }), fresh] }, now)).toMatchObject({ sourceName: 'Susan', state: 'STALE', late: true });
    expect(one({ sources: [old] }, now)).toMatchObject({ state: 'STALE', late: false });
  });

  it('gecikenlerden en kötüsü seçilir, eşitlikte verisi en eski olan', () => {
    const now = at(D, '15:00');
    const err = source({ name: 'Hatalı', lastDataAt: at(D, '14:59'), lastSyncError: 'gizli ayrıntı', syncFailures: 2 });
    const late = source({ name: 'Geciken', staleAfterMinutes: 120 });
    const older = source({ name: 'Daha eski', lastDataAt: at(D, '08:00') });
    expect(one({ sources: [late, source(), older] }, now)).toMatchObject({ sourceName: 'Daha eski', state: 'STALE' });
    const row = one({ sources: [older, late, err] }, now);
    expect(row).toMatchObject({ sourceName: 'Hatalı', state: 'ERROR', late: true });
    expect(JSON.stringify(row)).not.toContain('gizli ayrıntı');
  });

  it('hiç veri göndermeyen kaynak sınır varsa kuruluşundan sayılır', () => {
    const now = at(D, '15:00');
    const never = { lastDataAt: null };
    expect(one({ sources: [source({ ...never, createdAt: at(D, '14:30') })] }, now)).toMatchObject({ state: 'NEVER', late: false, lastDataAt: null, minutesSince: null });
    expect(one({ sources: [source({ ...never, createdAt: at(D, '13:30') })] }, now)).toMatchObject({ state: 'NEVER', late: true });
    expect(one({ sources: [source({ ...never, staleAfterMinutes: null })] }, now)).toMatchObject({ state: 'NEVER', late: false });
    // Veri göndermiş bir kaynak varsa "hiç gelmedi" yazılmaz.
    expect(one({ sources: [source({ ...never, staleAfterMinutes: null }), source({ staleAfterMinutes: null })] }, now)).toMatchObject({ state: 'FRESH' });
  });

  it('duraklatılmış ve kaynaksız şube uyarı değildir, ayrıntı alanları boştur', () => {
    const now = at(D, '23:30');
    const blank = { late: false, lastDataAt: null, lastSyncOkAt: null, minutesSince: null, limitMinutes: null, sourceName: null, lastSaleAt: at(D, '12:00').toISOString() };
    expect(one({ sources: [source({ paused: true, lastSyncError: 'x', syncFailures: 1 })] }, now)).toMatchObject({ state: 'PAUSED', ...blank });
    expect(one({ sources: [] }, now)).toMatchObject({ state: 'NO_SOURCE', ...blank });
    expect(one({ sources: [source({ kind: 'FILE', staleAfterMinutes: null })] }, now)).toMatchObject({ state: 'NO_SOURCE' });
    expect(one({ sources: [source({ kind: 'FILE' })] }, now)).toMatchObject({ state: 'STALE', late: true });
    expect(one({ sources: [source({ paused: true }), source({ name: 'Çalışan' })] }, now)).toMatchObject({ sourceName: 'Çalışan', late: true });
  });

  it('işletme düzeyindeki kaynak şubenin son satışıyla değerlendirilir; adı yalnız işletmeyi görene yazılır', () => {
    const now = at(D, '15:00');
    const wide = source({ name: 'Ortak kasa', businessWide: true, lastDataAt: at(D, '14:59'), lastSyncOkAt: at(D, '14:58') });
    const b = { sources: [], lastSaleSource: wide };
    expect(one(b, now)).toMatchObject({ state: 'STALE', late: true, lastDataAt: at(D, '12:00').toISOString(), minutesSince: 180, limitMinutes: 60, sourceName: null, lastSyncOkAt: null });
    expect(one({ ...b, seesBusinessSources: true }, now)).toMatchObject({ sourceName: 'Ortak kasa', lastSyncOkAt: at(D, '14:58').toISOString() });
    expect(one({ sources: [], lastSaleSource: { ...wide, kind: 'FILE' } }, now)).toMatchObject({ state: 'NO_SOURCE' });
    // Başka şubeye bağlı kaynak bu şubenin adayı olmaz.
    expect(one({ sources: [], lastSaleSource: { ...wide, businessWide: false } }, now)).toMatchObject({ state: 'NO_SOURCE' });
  });

  it('ileri tarihli veri eksi dakika vermez', () => {
    expect(one({ sources: [source({ lastDataAt: at(D, '16:00') })] }, at(D, '15:00'))).toMatchObject({ minutesSince: 0, state: 'FRESH' });
  });

  it('gecikenler önce, sonra durum, sonra süre, sonra Türkçe ad; en çok 50 satır, sayılar tam', () => {
    const now = at(D, '15:00');
    const list = [
      branch({ id: 'fresh', name: 'Fresh', sources: [source({ lastDataAt: at(D, '14:59') })] }),
      branch({ id: 'none-z', name: 'Zonguldak', sources: [] }),
      branch({ id: 'none-c', name: 'Çankaya', sources: [] }),
      branch({ id: 'none-d', name: 'Datça', sources: [] }),
      branch({ id: 'paused', name: 'Duran', sources: [source({ paused: true })] }),
      branch({ id: 'old', name: 'Eski', sources: [source({ staleAfterMinutes: null, lastDataAt: at('2026-12-01', '12:00') })] }),
      branch({ id: 'late', name: 'Geciken', sources: [source({ staleAfterMinutes: 120 })] }),
      branch({ id: 'later', name: 'Daha geciken', sources: [source({ staleAfterMinutes: 150, lastDataAt: at(D, '11:00') })] }),
    ];
    const res = branchFreshness(list, now);
    expect(res.branches.map((b) => b.branchId)).toEqual(['later', 'late', 'old', 'paused', 'none-c', 'none-d', 'none-z', 'fresh']);
    expect(res).toMatchObject({ branchTotal: 8, lateCount: 2 });

    const many = branchFreshness(Array.from({ length: 51 }, (_, i) => branch({ id: `b${i}`, name: `Şube ${i}` })), now);
    expect(many.branches).toHaveLength(50);
    expect(many).toMatchObject({ branchTotal: 51, lateCount: 51 });
    expect(branchFreshness([], now)).toEqual({ branchTotal: 0, lateCount: 0, branches: [] });
  });
});
