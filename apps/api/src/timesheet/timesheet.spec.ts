import {
  cellText,
  computeRange,
  daysBetween,
  DEFAULT_TIMESHEET_SETTINGS,
  hm,
  isoWeekday,
  mondayOf,
  personTimesheet,
  PersonInput,
  TimesheetSettingsValue,
} from './timesheet';

const H = 60;

function input(net: Record<string, number>, extra: Partial<PersonInput> = {}): PersonInput {
  return {
    restDay: 7,
    netByDay: new Map(Object.entries(net)),
    openDays: new Set(),
    leaveByDay: new Map(),
    absentDays: new Set(),
    ...extra,
  };
}

const settings = (s: Partial<TimesheetSettingsValue> = {}): TimesheetSettingsValue => ({ ...DEFAULT_TIMESHEET_SETTINGS, ...s });

describe('puantaj tarih yardımcıları', () => {
  it('haftanın günü ve pazartesi', () => {
    // 1 Aralık 2026 salı.
    expect(isoWeekday('2026-12-01')).toBe(2);
    expect(isoWeekday('2026-12-06')).toBe(7);
    expect(mondayOf('2026-12-06')).toBe('2026-11-30');
    expect(mondayOf('2026-11-30')).toBe('2026-11-30');
    expect(computeRange('2026-12-01', '2026-12-31')).toEqual({ from: '2026-11-30', to: '2026-12-31' });
    expect(daysBetween('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  });

  it('saat:dakika ve hücre yazısı', () => {
    expect(hm(450)).toBe('7:30');
    expect(hm(0)).toBe('');
    expect(cellText({ status: 'WORK', netMinutes: 485 })).toBe('8:05');
    expect(cellText({ status: 'LEAVE', netMinutes: 0 })).toBe('İ');
    expect(cellText({ status: 'REST', netMinutes: 0 })).toBe('HT');
  });
});

describe('fazla mesai', () => {
  it('haftalık 45 saati aşan kısım aşmanın olduğu güne yazılır', () => {
    // 30 Kasım–5 Aralık 2026 (pzt–cmt), her gün 9 saat = 54 saat.
    const net: Record<string, number> = {};
    for (const d of daysBetween('2026-11-30', '2026-12-05')) net[d] = 9 * H;
    const r = personTimesheet(input(net), '2026-11-30', '2026-12-06', settings(), new Map());
    const ot = r.cells.map((c) => c.overtimeMinutes);
    expect(ot).toEqual([0, 0, 0, 0, 0, 9 * H, 0]);
    expect(r.totals).toMatchObject({ workedDays: 6, netMinutes: 54 * H, regularMinutes: 45 * H, overtimeMinutes: 9 * H, restDays: 1 });
    expect(r.cells[6].status).toBe('REST');
  });

  it('günlük sınır ve haftalık sınır aynı dakikayı iki kez saymaz', () => {
    // Günlük 9 saat, haftalık 45: pzt 11 saat (2 FM), sonra 4 gün 9, cuma 9 → normal toplam 9*6=54 > 45.
    const net: Record<string, number> = { '2026-11-30': 11 * H };
    for (const d of daysBetween('2026-12-01', '2026-12-05')) net[d] = 9 * H;
    const r = personTimesheet(input(net), '2026-11-30', '2026-12-06', settings({ dailyLimitMinutes: 9 * H }), new Map());
    expect(r.cells[0].overtimeMinutes).toBe(2 * H);
    // Normal kalan: 9 (pzt) + 9×5 = 54; 45'i aşan 9 saat cumartesiye düşer.
    expect(r.totals.overtimeMinutes).toBe(2 * H + 9 * H);
    expect(r.totals.regularMinutes).toBe(45 * H);
    expect(r.totals.netMinutes).toBe(r.totals.regularMinutes + r.totals.overtimeMinutes);
  });

  it('yalnızca günlük sınır: hafta toplamına bakılmaz', () => {
    const r = personTimesheet(
      input({ '2026-12-01': 10 * H, '2026-12-02': 8 * H }),
      '2026-12-01',
      '2026-12-02',
      settings({ dailyLimitMinutes: 9 * H, weeklyLimitMinutes: null }),
      new Map(),
    );
    expect(r.cells.map((c) => c.overtimeMinutes)).toEqual([H, 0]);
  });

  it('ayın ilk haftası önceki ayın günleriyle birlikte hesaplanır ama yalnızca ayın günleri döner', () => {
    // Pazartesi 30 Kasım–Çarşamba 2 Aralık: 3×16 saat = 48 saat (sınır yok günlük).
    const net = { '2026-11-30': 16 * H, '2026-12-01': 16 * H, '2026-12-02': 16 * H };
    const r = personTimesheet(input(net), '2026-12-01', '2026-12-02', settings(), new Map());
    expect(r.cells.map((c) => c.day)).toEqual(['2026-12-01', '2026-12-02']);
    // Kasım 30'da 16, 1 Aralık 32, 2 Aralık 48 → aşma 2 Aralık'ta 3 saat.
    expect(r.cells.map((c) => c.overtimeMinutes)).toEqual([0, 3 * H]);
    expect(r.totals.netMinutes).toBe(32 * H);
  });

  it('hafta tatili ve resmi tatil çalışması ayrı sayılır, fazla mesaiye girmez', () => {
    const holidays = new Map([['2026-12-02', 'Deneme Bayramı']]);
    const r = personTimesheet(input({ '2026-12-02': 8 * H, '2026-12-06': 5 * H }), '2026-11-30', '2026-12-06', settings({ dailyLimitMinutes: 60 }), holidays);
    const wed = r.cells.find((c) => c.day === '2026-12-02')!;
    const sun = r.cells.find((c) => c.day === '2026-12-06')!;
    expect(wed).toMatchObject({ status: 'WORK', holidayWorkMinutes: 8 * H, overtimeMinutes: 0, regularMinutes: 0, holiday: 'Deneme Bayramı' });
    expect(sun).toMatchObject({ status: 'WORK', restDayWorkMinutes: 5 * H, overtimeMinutes: 0, restDay: true });
    // Katsayılı: 8×2 + 5×1,5 = 23,5 saat.
    expect(r.totals.weightedMinutes).toBe(Math.round(23.5 * H));
  });

  it('izin, devamsızlık, tatil ve hafta tatili durumları', () => {
    const r = personTimesheet(
      input(
        { '2026-12-03': 4 * H },
        {
          leaveByDay: new Map([
            ['2026-12-01', 'ANNUAL'],
            ['2026-12-03', 'EXCUSE'],
          ]),
          absentDays: new Set(['2026-12-02', '2026-12-04']),
          openDays: new Set(['2026-12-03']),
          restDay: 5,
        },
      ),
      '2026-12-01',
      '2026-12-05',
      settings(),
      new Map([['2026-12-05', 'Tatil']]),
    );
    expect(r.cells.map((c) => c.status)).toEqual(['LEAVE', 'ABSENT', 'WORK', 'ABSENT', 'HOLIDAY']);
    // 4 Aralık cuma kişinin hafta tatili ama vardiyasına gelmediği için devamsız yazılır.
    expect(r.cells[3].restDay).toBe(true);
    expect(r.cells[2]).toMatchObject({ leaveType: 'EXCUSE', open: true });
    expect(r.totals).toMatchObject({ leaveDays: 1, leaveDaysByType: { ANNUAL: 1 }, absentDays: 2, holidayDays: 1, workedDays: 1, openDays: 1 });
  });

  it('hafta tatili olmayan kişi', () => {
    const r = personTimesheet(input({}, { restDay: null }), '2026-12-06', '2026-12-06', settings(), new Map());
    expect(r.cells[0].status).toBe('NONE');
  });

  it('40. aşama: ücretli/ücretsiz izin, değişken hafta tatili ve kişiye özel katsayı', () => {
    const r = personTimesheet(
      input(
        { '2026-12-07': 10 * H },
        {
          leaveByDay: new Map([
            ['2026-12-08', 'ANNUAL'],
            ['2026-12-09', 'UNPAID'],
          ]),
          restDay: 7,
          paidLeaveTypes: new Set(['ANNUAL']),
          weeklyOffMarks: new Set(['2026-12-10']),
          overtimeRatePct: 200,
        },
      ),
      '2026-12-07',
      '2026-12-13',
      settings({ dailyLimitMinutes: 8 * H }),
      new Map(),
    );
    expect(r.cells.find((c) => c.day === '2026-12-10')).toMatchObject({ status: 'REST', weeklyOffMarked: true });
    // İşaretli haftada pazar hafta tatili sayılmaz.
    expect(r.cells.find((c) => c.day === '2026-12-13')).toMatchObject({ status: 'NONE', restDay: false });
    expect(r.cells.find((c) => c.day === '2026-12-09')).toMatchObject({ leavePaid: false });
    expect(r.totals).toMatchObject({ paidLeaveDays: 1, unpaidLeaveDays: 1, overtimeMinutes: 2 * H });
    // 8 saat normal + 2 saat × 2,0.
    expect(r.totals.weightedMinutes).toBe(12 * H);
  });
});
