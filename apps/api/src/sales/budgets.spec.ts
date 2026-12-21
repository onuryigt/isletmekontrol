import { daysInMonth, expectedShare, monthState, parseBudgetCell, planBudgetImport, shouldAlert, suggestFromLastYear, BUDGET_HEADERS, BudgetImportBranch } from './budgets';
import { monthlyLimitState } from '../pos/staff-points';
import { leaveActual } from '../workforce/leave-actuals';
import { changePct, digestSheets, renderDigest, DigestData } from '../report-delivery/digest';

describe('aylık ciro bütçesi', () => {
  it('ay uzunlukları ve gün sayısıyla beklenen pay', () => {
    expect(daysInMonth(2027, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(expectedShare(2027, 1, 0)).toBe(0);
    expect(expectedShare(2027, 1, 31)).toBe(1);
    expect(expectedShare(2027, 4, 15)).toBeCloseTo(0.5);
  });

  it('haftagünü ağırlığı: hafta sonu yoğun şubede ilk günler daha az pay', () => {
    // 2027-03-01 pazartesi. Yalnız cumartesi-pazar hedefi var.
    const weekendOnly = [0, 0, 0, 0, 0, 100, 100];
    expect(expectedShare(2027, 3, 5, weekendOnly)).toBe(0); // pazartesi-cuma: kapalı günler payı yok
    expect(expectedShare(2027, 3, 7, weekendOnly)).toBeGreaterThan(expectedShare(2027, 3, 7));
    // Hiç hedef yoksa gün oranına döner.
    expect(expectedShare(2027, 3, 10, [0, 0, 0, 0, 0, 0, 0])).toBeCloseTo(10 / 31);
  });

  it('ay durumları: gelecek, geçmiş, geride, yolunda, önde, tuttu', () => {
    const base = { year: 2027, budget: 3_000_000, thresholdPct: 90 };
    expect(monthState({ ...base, month: 5, actual: 0, today: '2027-04-10' }).status).toBe('FUTURE');
    expect(monthState({ ...base, month: 3, actual: 3_100_000, today: '2027-04-10' }).status).toBe('MET');
    expect(monthState({ ...base, month: 3, actual: 1_000_000, today: '2027-04-10' })).toMatchObject({ status: 'MISSED', gap: -2_000_000, expectedPct: 100 });
    // Nisan: 30 gün, 10'u geçti (bugün 11) → beklenen 1.000.000.
    const behind = monthState({ ...base, month: 4, actual: 800_000, today: '2027-04-11' });
    expect(behind).toMatchObject({ status: 'BEHIND', gap: -200_000, forecast: 2_400_000 });
    expect(behind.expectedPct).toBeCloseTo(33.3, 1);
    expect(monthState({ ...base, month: 4, actual: 950_000, today: '2027-04-11' }).status).toBe('ON_TRACK');
    expect(monthState({ ...base, month: 4, actual: 1_200_000, today: '2027-04-11' }).status).toBe('AHEAD');
    expect(monthState({ ...base, month: 4, budget: null, actual: 5, today: '2027-04-11' })).toMatchObject({ status: 'NONE', progressPct: null });
  });

  it('sapma uyarısı ilk haftadan sonra ve ayda bir kez', () => {
    const s = monthState({ year: 2027, month: 4, budget: 3_000_000, actual: 100_000, today: '2027-04-05', thresholdPct: 90 });
    expect(s.status).toBe('BEHIND');
    expect(shouldAlert(s, '2027-04-05', false)).toBe(false);
    const later = monthState({ year: 2027, month: 4, budget: 3_000_000, actual: 100_000, today: '2027-04-09', thresholdPct: 90 });
    expect(shouldAlert(later, '2027-04-09', false)).toBe(true);
    expect(shouldAlert(later, '2027-04-09', true)).toBe(false);
  });

  it('geçen yıldan öneri 100 TL yuvarlı, satış yoksa boş', () => {
    expect(suggestFromLastYear([1_234_567, 0], 10)).toEqual([1_360_000, null]);
  });

  it('Excel hücresi ve içe aktarma planı', () => {
    expect(parseBudgetCell('1.250.000,50')).toBe(125_000_050);
    expect(parseBudgetCell(250000)).toBe(25_000_000);
    expect(parseBudgetCell('')).toBeNull();
    expect(parseBudgetCell(0)).toBeNull();
    expect(parseBudgetCell('abc')).toBeUndefined();
    expect(parseBudgetCell(30_000_000)).toBeUndefined();
    const months = (v: number | null) => Array.from({ length: 12 }, () => v);
    const b = (id: string, name: string, canManage = true, current = months(null)): BudgetImportBranch => ({ id, name, businessName: 'Kafe', canManage, current });
    const list = [b('a', 'Merkez'), b('c', 'Sahil', false), b('d', 'Moda', true, months(10_000_000))];
    const { rows, missingColumns } = planBudgetImport(
      [
        BUDGET_HEADERS,
        ['', 'Merkez', '', ...months(100_000), 1_200_000],
        ['', 'Sahil', '', ...months(1), null],
        ['', '', 'd', ...months(100_000), null],
        ['', 'Yok', '', ...months(1), null],
        ['', 'Merkez', '', ...months(1), null],
        ['', '', 'a', 'x', ...months(1).slice(1), null],
      ],
      list,
    );
    expect(missingColumns).toEqual([]);
    expect(rows.map((r) => r.status)).toEqual(['NEW', 'ERROR', 'SAME', 'ERROR', 'ERROR', 'ERROR']);
    expect(rows[0].months?.[0]).toBe(10_000_000);
    expect(planBudgetImport([['Şube', 'Ocak']], list).missingColumns).toContain('Şubat');
  });
});

describe('personel indirimi aylık limiti', () => {
  it('limit yok, yaklaşıyor ve doldu', () => {
    expect(monthlyLimitState(null, 500)).toMatchObject({ monthlyLimit: null, monthLevel: 'NONE', monthUsed: 500 });
    expect(monthlyLimitState(100_000, 50_000)).toMatchObject({ monthLeft: 50_000, monthPct: 50, monthLevel: 'OK' });
    expect(monthlyLimitState(100_000, 85_000)).toMatchObject({ monthLevel: 'NEAR' });
    expect(monthlyLimitState(100_000, 120_000)).toMatchObject({ monthLeft: 0, monthLevel: 'FULL' });
    expect(monthlyLimitState(0, 0)).toMatchObject({ monthLevel: 'FULL' });
  });
});

describe('rapor aboneliği: bütçe ve müşteri uygulaması bölümleri', () => {
  const figures = (n: number) => ({ activeMembers: n, installs: n, notificationsSent: 10, openRate: 0.5, inAppOrders: n, inAppOrderTotal: n * 1000, ratingAvg: 4.5 });
  const data: DigestData = {
    period: { from: '2027-04-10', to: '2027-04-10' },
    compare: null,
    totals: { net: 0, gross: 0, receipts: 0, avgBasket: 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 },
    branches: [],
    products: [],
    categories: [],
    payments: [],
    hours: [],
    budget: { month: 'Nisan 2027', rows: [{ branch: 'Merkez', budget: 3_000_000, actual: 800_000, progressPct: 26.7, expectedPct: 33.3, forecast: 2_400_000, behind: true }] },
    mobile: [{ business: 'Kafe', current: figures(12), previous: figures(10) }],
  };
  it('e-posta metni ve XLSX sayfaları', () => {
    const mail = renderDigest({ name: 'Özet', sections: ['budget', 'mobile'], scopeLabel: '1 şube', appName: 'Uygulama', link: 'https://ornek' }, data);
    expect(mail.text).toContain('AYLIK BÜTÇE İLERLEMESİ · NİSAN 2027');
    expect(mail.text).toContain('Merkez (geride)');
    expect(mail.text).toContain('MÜŞTERİ UYGULAMASI');
    expect(mail.text).toContain('Aktif üye · 12 · +20%');
    const sheets = digestSheets({ name: 'Özet', sections: ['budget', 'mobile'], scopeLabel: '1 şube' }, data);
    expect(sheets.map((s) => s.name)).toEqual(['Özet', 'Bütçe', 'Müşteri uygulaması']);
    expect(sheets[2].rows).toHaveLength(3);
  });
  it('yetki yoksa ve bütçe yoksa açıklama', () => {
    const mail = renderDigest({ name: 'Özet', sections: ['budget', 'mobile'], scopeLabel: '1 şube', appName: 'Uygulama', link: 'https://ornek' }, { ...data, budget: { month: 'Nisan 2027', rows: [] }, mobile: null });
    expect(mail.text).toContain('Bu ay için girilmiş bütçe yok.');
    expect(mail.text).toContain('Müşteri uygulaması raporunu görme yetkiniz yok.');
    expect(changePct(5, 0)).toBeNull();
  });
});

describe('izinde planlanan ile gerçekleşen', () => {
  const base = { id: 'l', membershipId: 'm', status: 'APPROVED', startDate: '2027-03-01', endDate: '2027-03-05', days: 5, workDays: 5, startTime: null };
  it('izin günlerinde çalışılan gün farkı; aralık dışı sayılmaz', () => {
    const w = [{ day: '2027-03-02', minutes: 120 }, { day: '2027-03-02', minutes: 60 }, { day: '2027-03-04', minutes: 30 }, { day: '2027-03-06', minutes: 500 }];
    expect(leaveActual(base, '2027-03-10', w)).toEqual({ plannedDays: 5, elapsedDays: 5, workedDays: 2, workedMinutes: 210, actualDays: 3, diffDays: -2 });
    expect(leaveActual(base, '2027-03-03', [])).toMatchObject({ elapsedDays: 3, workedDays: 0, diffDays: 0 });
  });
  it('başlamamış, onaysız ve saatlik izinde yok', () => {
    expect(leaveActual(base, '2027-02-28', [])).toBeNull();
    expect(leaveActual({ ...base, status: 'PENDING' }, '2027-03-10', [])).toBeNull();
    expect(leaveActual({ ...base, startTime: '09:00' }, '2027-03-10', [])).toBeNull();
    expect(leaveActual({ ...base, workDays: null }, '2027-03-10', [{ day: '2027-03-01', minutes: 0 }])).toMatchObject({ plannedDays: 5, actualDays: 4 });
  });
});
