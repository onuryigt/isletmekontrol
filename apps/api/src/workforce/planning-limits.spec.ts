import { DEFAULT_PLANNING_RULES } from './planning-rules';
import { BusinessLimits, effectiveLimits, EMPTY_LIMITS, isEmptyLimits, validateLimits, worksOnWeekday } from './planning-limits';

const business: BusinessLimits = { weeklyLimitMinutes: 45 * 60, rules: { ...DEFAULT_PLANNING_RULES, minRestHours: 11, maxConsecutiveDays: 6 } };

describe('kişi planlama sınırları', () => {
  it('kişi > rol > işletme sırasıyla gelir', () => {
    const e = effectiveLimits({ weeklyMaxMinutes: 30 * 60 }, { weeklyMaxMinutes: 40 * 60, dailyMaxMinutes: 9 * 60, workDays: [1, 2, 3] }, business);
    expect(e.weeklyMaxMinutes).toEqual({ value: 1800, source: 'PERSON' });
    expect(e.dailyMaxMinutes).toEqual({ value: 540, source: 'ROLE' });
    expect(e.workDays).toEqual({ value: [1, 2, 3], source: 'ROLE' });
    const none = effectiveLimits(null, null, business);
    expect(none.weeklyMaxMinutes).toEqual({ value: 2700, source: 'BUSINESS' });
    expect(none.workDays.value).toEqual([]);
  });

  it('yalnızca daraltır: işletmeden geniş değerler yok sayılır', () => {
    const e = effectiveLimits({ weeklyMaxMinutes: 50 * 60, minRestHours: 8, maxConsecutiveDays: 7 }, null, business);
    expect(e.weeklyMaxMinutes.source).toBe('BUSINESS');
    expect(e.rules.minRestHours).toBe(11);
    expect(e.minRestSource).toBe('BUSINESS');
    expect(e.rules.maxConsecutiveDays).toBe(6);
    const narrow = effectiveLimits({ minRestHours: 12, maxConsecutiveDays: 5 }, null, business);
    expect(narrow.rules).toMatchObject({ minRestHours: 12, maxConsecutiveDays: 5 });
    expect(narrow.minRestSource).toBe('PERSON');
    expect(narrow.consecutiveSource).toBe('PERSON');
  });

  it('hedef haftalık sınıra kırpılır', () => {
    const e = effectiveLimits({ weeklyTargetMinutes: 40 * 60, weeklyMaxMinutes: 30 * 60 }, null, business);
    expect(e.weeklyTargetMinutes.value).toBe(1800);
  });

  it('doğrulama işletme kuralını aşan ve tutarsız değerleri reddeder', () => {
    const errs = validateLimits(
      { ...EMPTY_LIMITS, weeklyMaxMinutes: 50 * 60, minRestHours: 8, maxConsecutiveDays: 7, weeklyTargetMinutes: 60 * 60, workDays: [1, 1] },
      [{ name: 'Merkez', limits: business }],
    );
    expect(errs).toEqual(
      expect.arrayContaining([
        expect.stringContaining('haftalık normal çalışmasını'),
        expect.stringContaining('En az dinlenme'),
        expect.stringContaining('Üst üste'),
        expect.stringContaining('Haftalık hedef'),
        expect.stringContaining('tekrar edemez'),
      ]),
    );
    expect(validateLimits({ ...EMPTY_LIMITS, weeklyMaxMinutes: 30 * 60, dailyMaxMinutes: 8 * 60, minRestHours: 12 }, [{ name: 'Merkez', limits: business }])).toEqual([]);
  });

  it('boş kayıt ve çalışma günleri', () => {
    expect(isEmptyLimits({ ...EMPTY_LIMITS })).toBe(true);
    expect(isEmptyLimits({ ...EMPTY_LIMITS, note: 'not' })).toBe(false);
    expect(worksOnWeekday({ workDays: { value: [], source: 'BUSINESS' } }, 7)).toBe(true);
    expect(worksOnWeekday({ workDays: { value: [1, 2], source: 'PERSON' } }, 3)).toBe(false);
  });
});
