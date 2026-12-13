import { alertLevelFor, allowanceUsage, matchRule, resolveAllowance, rulesOverlap } from './break-allowance';

const rules = [
  { id: 'r1', minShiftMinutes: 240, maxShiftMinutes: 480, breakMinutes: 30, maxBreaks: 2 },
  { id: 'r2', minShiftMinutes: 480, maxShiftMinutes: null, breakMinutes: 60, maxBreaks: null },
];
const at = (hm: string) => new Date(`2027-01-18T${hm}:00.000Z`);

describe('günlük mola hakkı', () => {
  it('kural aralığı: alt sınır dahil, üst sınır hariç', () => {
    expect(matchRule(rules, 239)).toBeNull();
    expect(matchRule(rules, 240)?.id).toBe('r1');
    expect(matchRule(rules, 479)?.id).toBe('r1');
    expect(matchRule(rules, 480)?.id).toBe('r2');
    expect(matchRule(rules, 900)?.id).toBe('r2');
    expect(matchRule(rules, null)).toBeNull();
  });

  it('aralık çakışması', () => {
    expect(rulesOverlap(rules[0], rules[1])).toBe(false);
    expect(rulesOverlap(rules[0], { minShiftMinutes: 400, maxShiftMinutes: 500 })).toBe(true);
    expect(rulesOverlap(rules[1], { minShiftMinutes: 600, maxShiftMinutes: null })).toBe(true);
    expect(rulesOverlap(rules[0], { minShiftMinutes: 0, maxShiftMinutes: 240 })).toBe(false);
  });

  it('öncelik: kişi > rol > vardiya kuralı > işletme > yok', () => {
    const allowances = [
      { target: 'BUSINESS' as const, roleId: null, membershipId: null, dailyMinutes: 45, maxBreaks: null },
      { target: 'ROLE' as const, roleId: 'garson', membershipId: null, dailyMinutes: 40, maxBreaks: 3 },
      { target: 'MEMBER' as const, roleId: null, membershipId: 'ali', dailyMinutes: 0, maxBreaks: null },
    ];
    const base = { allowances, rules, shiftMinutes: 540 };
    expect(resolveAllowance({ ...base, membershipId: 'ali', roleId: 'garson' })).toMatchObject({ source: 'MEMBER', dailyMinutes: 0 });
    expect(resolveAllowance({ ...base, membershipId: 'ece', roleId: 'garson' })).toMatchObject({ source: 'ROLE', dailyMinutes: 40, maxBreaks: 3 });
    expect(resolveAllowance({ ...base, membershipId: 'ece', roleId: 'asci' })).toMatchObject({ source: 'RULE', dailyMinutes: 60, ruleId: 'r2' });
    expect(resolveAllowance({ ...base, membershipId: 'ece', roleId: 'asci', shiftMinutes: null })).toMatchObject({ source: 'BUSINESS', dailyMinutes: 45 });
    expect(resolveAllowance({ membershipId: 'ece', roleId: 'asci', allowances: [], rules: [], shiftMinutes: 100 })).toMatchObject({ source: 'NONE', dailyMinutes: null });
  });

  it('kullanım: kalan, aşım, adet sınırı ve yönetici onayıyla eklenen süre', () => {
    const resolved = { dailyMinutes: 30, maxBreaks: 2, source: 'RULE' as const, ruleId: 'r1' };
    const one = allowanceUsage(resolved, [{ startedAt: at('10:00'), endedAt: at('10:20') }], at('12:00'));
    expect(one).toMatchObject({ usedMinutes: 20, usedCount: 1, remainingMinutes: 10, exceededMinutes: 0, exhausted: false });
    const open = allowanceUsage(resolved, [{ startedAt: at('10:00'), endedAt: at('10:20') }, { startedAt: at('11:30'), endedAt: null }], at('12:00'));
    expect(open).toMatchObject({ usedMinutes: 50, usedCount: 2, remainingMinutes: 0, exceededMinutes: 20, exhausted: true });
    const extra = allowanceUsage(resolved, [{ startedAt: at('10:00'), endedAt: at('10:30') }], at('12:00'), { minutes: 15, breaks: 1 });
    expect(extra).toMatchObject({ remainingMinutes: 15, exhausted: false, extraMinutes: 15 });
    const unlimited = allowanceUsage({ dailyMinutes: null, maxBreaks: null, source: 'NONE', ruleId: null }, [{ startedAt: at('10:00'), endedAt: at('11:30') }], at('12:00'));
    expect(unlimited).toMatchObject({ remainingMinutes: null, exceededMinutes: 0, exhausted: false });
    // 0 dakika: mola hakkı yok, ilk moladan önce de dolu.
    expect(allowanceUsage({ dailyMinutes: 0, maxBreaks: null, source: 'MEMBER', ruleId: null }, [], at('12:00')).exhausted).toBe(true);
  });

  it('aşım kademeleri', () => {
    expect([0, 1, 15, 16, 30, 31, 90].map(alertLevelFor)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
});
