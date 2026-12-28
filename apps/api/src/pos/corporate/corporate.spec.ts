import {
  addMonths,
  companyShareCap,
  contractCovers,
  corporateCheck,
  dayIn,
  effectiveAmount,
  employeeLimitOf,
  fillPercent,
  initials,
  isValidCode,
  monthBounds,
  monthIn,
  monthsBetween,
  normalizeCode,
  remainingOf,
  type UsageState,
} from './corporate';
import { contractState } from './corporate.service';

const base: UsageState = { employeeUsed: 0, employeeLimit: null, companyUsed: 0, companyLimit: null, mealsToday: 0, dailyMealLimit: null, sameMeal: false };

describe('kurumsal yemek: limit hesabı', () => {
  it('limit yoksa her tutar geçer, kalan null', () => {
    expect(corporateCheck(base, 1_000_000)).toEqual({ ok: true, reasons: [], employeeRemaining: null, companyRemaining: null, mealsLeft: null });
  });

  it('çalışan limiti: tam sınıra kadar geçer, bir kuruş fazlası takılır', () => {
    const s = { ...base, employeeUsed: 40_000, employeeLimit: 50_000 };
    expect(corporateCheck(s, 10_000).ok).toBe(true);
    const r = corporateCheck(s, 10_001);
    expect(r).toMatchObject({ ok: false, reasons: ['EMPLOYEE_LIMIT'], employeeRemaining: 10_000 });
  });

  it('şirket limiti çalışan limitinden bağımsız denetlenir; iki neden birlikte döner', () => {
    const s = { ...base, employeeUsed: 9_000, employeeLimit: 10_000, companyUsed: 99_500, companyLimit: 100_000 };
    expect(corporateCheck(s, 2_000).reasons).toEqual(['EMPLOYEE_LIMIT', 'COMPANY_LIMIT']);
    expect(corporateCheck(s, 500)).toMatchObject({ ok: true, companyRemaining: 500, employeeRemaining: 1_000 });
  });

  it('günlük öğün sınırı: aynı adisyondaki ikinci ödeme yeni öğün sayılmaz', () => {
    const s = { ...base, mealsToday: 1, dailyMealLimit: 1 };
    expect(corporateCheck(s, 100).reasons).toEqual(['DAILY_MEALS']);
    expect(corporateCheck({ ...s, sameMeal: true }, 100).ok).toBe(true);
    expect(corporateCheck({ ...s, mealsToday: 0 }, 100)).toMatchObject({ ok: true, mealsLeft: 1 });
  });

  it('kişisel limit şirket varsayılanını ezer; yoksa şirketinki geçer', () => {
    expect(employeeLimitOf({ monthlyLimit: 30_000 }, { employeeMonthlyLimit: 50_000 })).toBe(30_000);
    expect(employeeLimitOf({ monthlyLimit: null }, { employeeMonthlyLimit: 50_000 })).toBe(50_000);
    expect(employeeLimitOf({ monthlyLimit: null }, { employeeMonthlyLimit: null })).toBeNull();
  });

  it('doluluk yüzdesi bir ondalık; limit yoksa null; kalan eksiye düşmez', () => {
    expect(fillPercent(33_333, 100_000)).toBe(33.3);
    expect(fillPercent(120_000, 100_000)).toBe(120);
    expect(fillPercent(5, null)).toBeNull();
    expect(remainingOf(120, 100)).toBe(0);
    expect(remainingOf(20, null)).toBeNull();
  });

  it('sübvansiyon payı: yüzde (on binde, aşağı yuvarlanır), sabit tutar adisyonu aşmaz, yoksa sınırsız', () => {
    expect(companyShareCap(12_345, { subsidyType: 'PERCENT', subsidyValue: 5_000, maxPerMeal: null })).toBe(6_172);
    expect(companyShareCap(10_000, { subsidyType: 'PERCENT', subsidyValue: 10_000, maxPerMeal: null })).toBe(10_000);
    expect(companyShareCap(10_000, { subsidyType: 'FIXED', subsidyValue: 15_000, maxPerMeal: null })).toBe(10_000);
    expect(companyShareCap(30_000, { subsidyType: 'FIXED', subsidyValue: 15_000, maxPerMeal: null })).toBe(15_000);
    expect(companyShareCap(30_000, { subsidyType: 'NONE', subsidyValue: 0, maxPerMeal: null })).toBeNull();
    // Öğün üst sınırı her türde geçerlidir.
    expect(companyShareCap(30_000, { subsidyType: 'PERCENT', subsidyValue: 5_000, maxPerMeal: 9_000 })).toBe(9_000);
    expect(companyShareCap(10_000, { subsidyType: 'PERCENT', subsidyValue: 5_000, maxPerMeal: 9_000 })).toBe(5_000);
    expect(companyShareCap(30_000, { subsidyType: 'NONE', subsidyValue: 0, maxPerMeal: 9_000 })).toBe(9_000);
    expect(companyShareCap(4_000, { subsidyType: 'NONE', subsidyValue: 0, maxPerMeal: 9_000 })).toBe(4_000);
  });

  it('etkin tutar: geri alınan harcama 0, kısmi iade düşülür', () => {
    expect(effectiveAmount({ amount: 10_000 }, { reversed: true }, 0)).toBe(0);
    expect(effectiveAmount({ amount: 10_000 }, { reversed: false }, 2_500)).toBe(7_500);
    expect(effectiveAmount({ amount: 10_000 }, undefined, 20_000)).toBe(0);
  });
});

describe('kurumsal yemek: ay sınırları ve saat dilimi', () => {
  it('ayın ilk ve son günü; artık yıl şubatı', () => {
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthBounds('2027-02')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(monthBounds('2027-12')).toEqual({ from: '2027-12-01', to: '2027-12-31' });
    expect(() => monthBounds('2027-13')).toThrow();
  });

  it('ay ekleme yıl sınırını geçer; aralık eskiden yeniye ve sınırlı', () => {
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-03', -11)).toBe('2026-04');
    expect(monthsBetween('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(monthsBetween('2020-01', '2027-01', 3)).toHaveLength(3);
  });

  it('ay işletmenin saat dilimine göre: UTC ay sonu gecesi İstanbul’da yeni aydır', () => {
    const at = new Date('2027-01-31T22:30:00.000Z');
    expect(monthIn(at, 'UTC')).toBe('2027-01');
    expect(monthIn(at, 'Europe/Istanbul')).toBe('2027-02');
    expect(dayIn(at, 'Europe/Istanbul')).toBe('2027-02-01');
    expect(dayIn(new Date('2027-03-01T02:00:00.000Z'), 'America/New_York')).toBe('2027-02-28');
  });

  it('sözleşme uçları dahil; boş uç sınırsız', () => {
    const c = { contractStart: '2027-01-01', contractEnd: '2027-06-30' };
    expect(contractCovers(c, '2027-01-01')).toBe(true);
    expect(contractCovers(c, '2027-06-30')).toBe(true);
    expect(contractCovers(c, '2026-12-31')).toBe(false);
    expect(contractCovers(c, '2027-07-01')).toBe(false);
    expect(contractCovers({ contractStart: null, contractEnd: null }, '1999-01-01')).toBe(true);
    expect(contractState({ active: true, ...c }, '2026-12-01')).toBe('NOT_STARTED');
    expect(contractState({ active: true, ...c }, '2027-08-01')).toBe('EXPIRED');
    expect(contractState({ active: false, ...c }, '2027-03-01')).toBe('PASSIVE');
    expect(contractState({ active: true, ...c }, '2027-03-01')).toBe('ACTIVE');
  });
});

describe('kurumsal yemek: kod', () => {
  it('boşluklar atılır, büyük harf (Türkçe i dönüşümü yok); biçim denetlenir', () => {
    expect(normalizeCode(' ab 12-x ')).toBe('AB12-X');
    expect(normalizeCode('sicil.i9')).toBe('SICIL.I9');
    expect(isValidCode('AB12-X')).toBe(true);
    expect(isValidCode('A')).toBe(false);
    expect(isValidCode('AB/12')).toBe(false);
    expect(initials('ayşe nur yılmaz')).toBe('A. N. Y.');
  });
});
