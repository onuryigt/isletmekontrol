import { backlogOf, historyUnknown, leaveLeft, ratioFrom, suggestWindows, type Away, type Backlog, type PlanPerson } from './leave-backlog';
import { addDays, DayCalendar, DEFAULT_LEAVE_POLICY, eachDay, leaveBalance } from './leave-terms';

const today = '2027-01-01';
const balance = (hiredOn: string | null, leaves: { startDate: string; workDays: number; status?: 'PENDING' | 'APPROVED' }[] = [], maxCarryDays: number | null = null) =>
  leaveBalance({ hiredOn, birthDate: null, today, policy: { ...DEFAULT_LEAVE_POLICY, maxCarryDays }, conditions: [], adjustments: [], leaves: leaves.map((l) => ({ status: 'APPROVED' as const, ...l })) });
const cal: DayCalendar = { offWeekdays: [7], weeklyOffMarks: new Set(), holidays: new Map(), excludeHolidays: true };
const person = (id: string, roleId = 'garson', branchIds = ['s1'], calendar = cal): PlanPerson => ({ id, roleId, branchIds, calendar });
const need = (over: Partial<Backlog> = {}): Backlog => ({ kind: 'OLD', left: 20, old: 6, lost: 0, renewsOn: '2027-08-01', ...over });
const plan = (asks: { id: string; backlog: Backlog }[], people: PlanPerson[], away: Away[] = [], salesRatio: Parameters<typeof suggestWindows>[0]['salesRatio'] = () => null) =>
  suggestWindows({ today, asks, people: new Map(people.map((p) => [p.id, p])), away, salesRatio });

describe('birikmiş izin', () => {
  it('önceki yıldan kalan günü ayırır; işe girişi bilinmeyene bir şey söylemez', () => {
    // 2024 ağustos girişi: 2025 ve 2026 ağustosta 14'er gün doğdu, 6 gün kullanıldı.
    const b = backlogOf(balance('2024-08-01', [{ startDate: '2026-02-02', workDays: 6 }]), today, null)!;
    expect(b).toEqual({ kind: 'OLD', left: 22, old: 8, lost: 0, renewsOn: '2027-08-01' });
    expect(backlogOf(balance(null), today, null)).toBeNull();
  });
  it('yalnız bu yılın hakkı duruyorsa yenilenmeye 90 gün kala söyler', () => {
    const used = [{ startDate: '2026-04-06', workDays: 14 }];
    expect(backlogOf(balance('2025-03-01'), today, null)).toMatchObject({ kind: 'SOON', left: 14, renewsOn: '2027-03-01' });
    expect(backlogOf(balance('2025-08-01'), today, null)).toBeNull();
    expect(backlogOf(balance('2025-03-01', used), today, null)).toBeNull();
  });
  it('devir sınırını aşan gün yanacak sayılır, onay bekleyen izin düşülür', () => {
    expect(backlogOf(balance('2025-03-01', [], 5), today, 5)).toMatchObject({ kind: 'LOST', left: 14, lost: 9 });
    expect(backlogOf(balance('2025-03-01', [{ startDate: '2027-02-01', workDays: 9, status: 'PENDING' }], 5), today, 5)).toMatchObject({ kind: 'SOON', left: 5, lost: 0 });
  });
  it('sonraki izin yılına yazılmış izin birikimden düşer ama yanacak günü kurtarmaz', () => {
    const b = balance('2025-03-01', [{ startDate: '2027-03-08', workDays: 10 }], 5);
    expect(leaveLeft(b)).toEqual({ raw: 14, free: 4 });
    expect(backlogOf(b, today, 5)).toMatchObject({ kind: 'LOST', lost: 9 });
    expect(backlogOf(b, today, null)).toBeNull();
  });
  it('uygulamadan önceki izin yılı boşsa birikim bilinmez; düzeltme ya da izin kaydı varsa bilinir', () => {
    const b = balance('2024-08-01');
    expect(historyUnknown(b, '2026-12-01', false)).toBe(true);
    expect(historyUnknown(b, '2026-12-01', true)).toBe(false);
    expect(historyUnknown(b, '2025-08-20', false)).toBe(false);
    expect(historyUnknown(balance('2024-08-01', [{ startDate: '2025-09-01', workDays: 5 }, { startDate: '2026-09-01', workDays: 5 }]), '2026-12-01', false)).toBe(false);
    expect(historyUnknown(balance('2026-03-01'), '2026-12-01', false)).toBe(false);
  });
  it('eksi bakiye birikim değildir', () => {
    expect(leaveLeft(balance('2026-06-01', [{ startDate: '2026-12-01', workDays: 3 }]))).toEqual({ raw: -3, free: -3 });
    expect(backlogOf(balance('2026-06-01', [{ startDate: '2026-12-01', workDays: 3 }]), today, null)).toBeNull();
  });
});

describe('izin tarihi önerisi', () => {
  it('iki hafta sonraki ilk pazartesiden on iş günü; kendi izniyle çakışmaz', () => {
    expect(plan([{ id: 'a', backlog: need() }], [person('a')]).get('a')).toEqual({ from: '2027-01-18', to: '2027-01-28', workDays: 10, away: 0, awaySameRole: 0, sales: null });
    const own = [{ membershipId: 'a', from: '2027-01-27', to: '2027-01-27' }];
    expect(plan([{ id: 'a', backlog: need() }], [person('a')], own).get('a')!.from).toBe('2027-02-01');
  });
  it('kalan azsa o kadar; pazartesi tatili olan kişi salı başlar', () => {
    const monday = { ...cal, offWeekdays: [1] };
    expect(plan([{ id: 'a', backlog: need({ left: 5.5 }) }], [person('a', 'x', ['s1'], monday)]).get('a')).toMatchObject({ from: '2027-01-19', to: '2027-01-23', workDays: 5 });
  });
  it('önce aynı görevden, sonra şubeden izinlisi olmayan hafta; başka şube sayılmaz', () => {
    const people = [person('a'), person('b'), person('c', 'asci'), person('d', 'garson', ['s2'])];
    const away = [
      { membershipId: 'b', from: '2027-01-18', to: '2027-01-31' },
      { membershipId: 'c', from: '2027-02-01', to: '2027-02-14' },
      { membershipId: 'd', from: '2027-02-15', to: '2027-03-15' },
    ];
    expect(plan([{ id: 'a', backlog: need() }], people, away).get('a')).toMatchObject({ from: '2027-02-15', away: 0 });
  });
  it('iki kişiye aynı tarih önerilmez; önerilen kişi izinli diye yazılmaz', () => {
    const out = plan([{ id: 'a', backlog: need() }, { id: 'b', backlog: need() }], [person('a'), person('b')]);
    expect(out.get('a')!.from).toBe('2027-01-18');
    expect(out.get('b')).toMatchObject({ from: '2027-02-01', away: 0 });
  });
  it('geçen yıl sakin geçen tarih öne geçer', () => {
    const out = plan([{ id: 'a', backlog: need() }], [person('a')], [], (_b, from) => (from === '2027-03-01' ? 0.7 : 1.02));
    expect(out.get('a')).toMatchObject({ from: '2027-03-01', sales: 0.7 });
  });
  it('yanacak izin yeni yıldan önce başlar ve yanan günün tamamını kapsar; yer yoksa öneri yoktur', () => {
    const lost = need({ kind: 'LOST', left: 30, lost: 15, renewsOn: '2027-01-12' });
    expect(plan([{ id: 'a', backlog: lost }], [person('a')]).get('a')).toMatchObject({ from: '2027-01-04', workDays: 15 });
    expect(plan([{ id: 'a', backlog: { ...lost, renewsOn: '2027-01-04' } }], [person('a')]).get('a')).toBeNull();
  });
  it('ciro oranı: satışsız günü çok olan dönem bilinmez', () => {
    const all = eachDay('2026-01-01', '2026-01-10');
    const daily = new Map(all.map((d, i) => [d, i < 5 ? 50 : 150]));
    expect(ratioFrom(daily, all.slice(0, 5), all)).toBe(0.5);
    expect(ratioFrom(new Map([[all[0], 10]]), all.slice(0, 5), all)).toBeNull();
    expect(addDays(all[0], 9)).toBe(all[9]);
  });
});
