import { runWithRequestLanguage } from '../i18n/language';
import { zonedInstant } from '../common/clock';
import { DEFAULT_PLANNING_RULES } from './planning-rules';
import { BusinessLimits, effectiveLimits, LimitValues } from './planning-limits';
import { bestSlot, slotInstant, suggestionSummary, suggestWeek, unmetTargets, SuggestInput, SuggestPerson, SuggestSlot } from './shift-suggest';

const TZ = 'Europe/Istanbul';
const WEEK = '2027-02-01'; // Pazartesi
const business: BusinessLimits = { weeklyLimitMinutes: 45 * 60, rules: { ...DEFAULT_PLANNING_RULES } };
const SABAH: SuggestSlot = { quickShiftId: 'q1', name: 'Sabah', startMinute: 9 * 60, endMinute: 17 * 60, stationId: null };
const AKSAM: SuggestSlot = { quickShiftId: 'q2', name: 'Akşam', startMinute: 14 * 60, endMinute: 22 * 60, stationId: null };

const person = (id: string, limits: Partial<LimitValues> = {}, extra: Partial<SuggestPerson> = {}): SuggestPerson => ({
  membershipId: id,
  name: `Kişi ${id}`,
  limits: effectiveLimits(limits, null, business),
  shifts: [],
  leaves: [],
  availability: [],
  ...extra,
});

const base = (over: Partial<SuggestInput> = {}): SuggestInput => ({
  weekStart: WEEK,
  timeZone: TZ,
  slots: [SABAH, AKSAM],
  staffing: [{ id: 'r1', weekday: null, startMinute: 10 * 60, endMinute: 14 * 60, minPeople: 2, maxPeople: null, mode: 'WARN' }],
  people: [person('A'), person('B'), person('C')],
  branchShifts: [],
  now: new Date('2027-01-25T00:00:00Z'),
  ...over,
});

describe('kural tabanlı vardiya önerisi', () => {
  it('kadro açığını en iyi örten hazır vardiyayla kapatır', () => {
    const r = suggestWeek(base({ fillTargets: false }));
    expect(r.uncovered).toEqual([]);
    expect(r.items).toHaveLength(14);
    expect(r.items.every((i) => i.kind === 'STAFFING' && i.quickShiftId === 'q1')).toBe(true);
    for (let d = 0; d < 7; d++) {
      const day = r.items.filter((i) => i.weekday === d + 1);
      expect(new Set(day.map((i) => i.membershipId)).size).toBe(2);
    }
    // Yük dengelenir: kimse diğerinden iki vardiyadan fazla almaz.
    const counts = ['A', 'B', 'C'].map((id) => r.items.filter((i) => i.membershipId === id).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(r.items[0].reasons[0]).toContain('en az 2 kişi gerekli');
  });

  it('aynı girdiye aynı öneri', () => {
    expect(suggestWeek(base())).toEqual(suggestWeek(base()));
  });

  it('çalışabildiği günler, izin ve haftalık sınır kesin kuraldır', () => {
    const r = suggestWeek(
      base({
        fillTargets: false,
        people: [
          person('A', { weeklyMaxMinutes: 16 * 60 }),
          person('B', { workDays: [1, 2, 3] }),
          person('C', {}, { leaves: [{ startDate: new Date('2027-02-01T00:00:00Z'), endDate: new Date('2027-02-07T00:00:00Z') }] }),
          person('D'),
        ],
      }),
    );
    expect(r.items.filter((i) => i.membershipId === 'A')).toHaveLength(2);
    expect(r.items.filter((i) => i.membershipId === 'B').every((i) => i.weekday <= 3)).toBe(true);
    expect(r.items.filter((i) => i.membershipId === 'C')).toHaveLength(0);
    expect(r.skipped.LEAVE).toBeGreaterThan(0);
    expect(r.skipped.WORK_DAY).toBeGreaterThan(0);
    expect(r.skipped.WEEKLY).toBeGreaterThan(0);
  });

  it('uygun kişi kalmazsa açık kapanmadı diye raporlanır', () => {
    const r = suggestWeek(base({ fillTargets: false, people: [person('A')] }));
    expect(r.uncovered.length).toBeGreaterThan(0);
    expect(r.uncovered[0]).toMatchObject({ required: 2, planned: 1 });
    expect(suggestionSummary(r, 2)).toContain('açık kapanmadı');
  });

  it('gerekçe, açık ve özet isteğin dilinde yazılır; kaydedilen vardiya adı Türkçe kalır', () => {
    const latin = /[ğışİĞŞ]|kişi|saat|vardiya/;
    const r = runWithRequestLanguage({ headers: { 'accept-language': 'en' } }, undefined, () => {
      const out = suggestWeek(base({ slots: [], fillTargets: false, people: [person('A'), person('B', { workDays: [1] })] }));
      return { ...out, summary: suggestionSummary(out, 0) };
    });
    expect(r.items[0].reasons[0]).toMatch(/^Monday 10:00–14:00: minimum staff 2; planned before this suggestion: 0\.$/);
    expect(r.items[0].label).toContain('(kadro kuralı)');
    for (const text of [...r.items.flatMap((i) => i.reasons), ...r.uncovered.map((u) => u.message), r.summary]) expect(text).not.toMatch(latin);
    expect(r.summary).toContain('Candidates ruled out:');
  });

  it('planlı vardiyalar kadroya sayılır', () => {
    const branchShifts = Array.from({ length: 7 }, (_, i) => {
      const day = `2027-02-0${i + 1}`;
      return [
        { membershipId: 'X', startsAt: zonedInstant(day, 9 * 60, TZ), endsAt: zonedInstant(day, 17 * 60, TZ) },
        { membershipId: 'Y', startsAt: zonedInstant(day, 9 * 60, TZ), endsAt: zonedInstant(day, 17 * 60, TZ) },
      ];
    }).flat();
    const r = suggestWeek(base({ fillTargets: false, branchShifts }));
    expect(r.items).toEqual([]);
    expect(suggestionSummary(r, 2)).toContain('önerilecek vardiya yok');
  });

  it('haftalık hedefi doldurur, aşmaz; istenmezse doldurmaz', () => {
    const r = suggestWeek(base({ staffing: [], people: [person('A', { weeklyTargetMinutes: 16 * 60 })] }));
    expect(r.items).toHaveLength(2);
    expect(r.items.every((i) => i.kind === 'TARGET')).toBe(true);
    expect(r.people[0]).toMatchObject({ suggestedMinutes: 960, targetMinutes: 960 });
    expect(suggestWeek(base({ staffing: [], fillTargets: false, people: [person('A', { weeklyTargetMinutes: 960 })] })).items).toEqual([]);
  });

  it('öneri çıkmayınca hedefi dolmayan kişiyi ve eksik hazır vardiyayı söyler', () => {
    const short = suggestWeek(base({ staffing: [], slots: [], people: [person('A', { weeklyTargetMinutes: 24 * 60 }), person('B')] }));
    expect(short.items).toEqual([]);
    expect(unmetTargets(short)).toBe(1);
    expect(suggestionSummary(short, 0)).toBe('Hazır vardiya olmadığı için öneri yapılamadı. Önce hazır vardiya ekleyin.');
    const closed = suggestWeek(base({ staffing: [], slots: [SABAH], people: [person('A', { weeklyTargetMinutes: 960, dailyMaxMinutes: 6 * 60 })] }));
    expect(suggestionSummary(closed, 1)).toBe('Bu hafta için vardiya önerilemedi. Haftalık hedefi dolmayan kişi: 1.');
    const full = suggestWeek(base({ staffing: [], people: [person('B')] }));
    expect(unmetTargets(full)).toBe(0);
    expect(suggestionSummary(full, 2)).toContain('önerilecek vardiya yok');
  });

  it('dinlenme süresi ve günlük sınır', () => {
    // Pazartesi 22:00'de biten vardiya: Salı 09:00 (11 saat) olur, 08:00 olmaz.
    const early: SuggestSlot = { quickShiftId: 'q3', name: 'Erken', startMinute: 8 * 60, endMinute: 12 * 60, stationId: null };
    const mon = '2027-02-01';
    const p = person('A', { weeklyTargetMinutes: 16 * 60 }, { shifts: [{ startsAt: zonedInstant(mon, 14 * 60, TZ), endsAt: zonedInstant(mon, 22 * 60, TZ) }] });
    const r = suggestWeek(base({ staffing: [], slots: [early], people: [p] }));
    expect(r.items.find((i) => i.day === '2027-02-02')).toBeUndefined();
    expect(r.skipped.REST).toBeGreaterThan(0);
    const d = suggestWeek(base({ staffing: [], slots: [SABAH], people: [person('A', { weeklyTargetMinutes: 960, dailyMaxMinutes: 6 * 60 })] }));
    expect(d.items).toEqual([]);
    expect(d.skipped.DAILY).toBeGreaterThan(0);
  });

  it('geçmişe öneri yapılmaz', () => {
    const r = suggestWeek(base({ fillTargets: false, now: new Date('2027-02-04T00:00:00Z') }));
    expect(r.items.every((i) => i.startsAt > new Date('2027-02-04T00:00:00Z'))).toBe(true);
    expect(r.items.length).toBe(8);
  });

  it('istasyon: listede olmayan istasyona yazılmaz, ana istasyon öne geçer', () => {
    const kasa: SuggestSlot = { ...SABAH, quickShiftId: 'k', stationId: 's-kasa' };
    const r = suggestWeek(
      base({
        slots: [kasa],
        staffing: [{ id: 'r', weekday: 1, startMinute: 10 * 60, endMinute: 14 * 60, minPeople: 1, maxPeople: null, mode: 'WARN' }],
        fillTargets: false,
        people: [person('A', { stationIds: ['s-mutfak'] }), person('B', { stationIds: ['s-mutfak', 's-kasa'] }), person('C', { stationIds: ['s-kasa'] })],
        stationNames: new Map([['s-kasa', 'Kasa']]),
      }),
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0].membershipId).toBe('C');
    expect(r.items[0].reasons.join(' ')).toContain('Ana istasyonu: Kasa');
    expect(r.skipped.STATION).toBe(1);
  });

  it('hazır vardiya seçimi: tam örten en kısa', () => {
    const uzun: SuggestSlot = { ...SABAH, quickShiftId: 'u', startMinute: 8 * 60, endMinute: 20 * 60 };
    const win = { from: zonedInstant(WEEK, 10 * 60, TZ), to: zonedInstant(WEEK, 14 * 60, TZ) };
    expect(bestSlot([uzun, SABAH, AKSAM], win, WEEK, TZ)?.quickShiftId).toBe('q1');
    const night: SuggestSlot = { ...SABAH, startMinute: 22 * 60, endMinute: 6 * 60 };
    const x = slotInstant(night, WEEK, TZ);
    expect((x.endsAt.getTime() - x.startsAt.getTime()) / 3_600_000).toBe(8);
  });
});
