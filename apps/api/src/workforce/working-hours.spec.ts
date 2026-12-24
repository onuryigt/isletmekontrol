import { hoursByDepartment, intersect, sumDepartments, sumWorkingHours, workingHoursOf } from './working-hours';

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 11, h, m));
const span = (a: [number, number], b: [number, number]) => ({ start: at(...a), end: at(...b) });

describe('çalışma saatleri raporu (altı sütun)', () => {
  it('vardiyasına tam uyan gün: fark sıfır', () => {
    expect(workingHoursOf([span([9, 0], [17, 0])], [{ ...span([9, 0], [17, 0]), breaks: [] }])).toEqual({
      plannedMinutes: 480, presenceMinutes: 480, breakMinutes: 0, activeMinutes: 480, limitedMinutes: 480, differenceMinutes: 0,
    });
  });

  it('erken giriş ve geç çıkış vardiyayla sınırlı süreye sayılmaz; mola düşülür', () => {
    const r = workingHoursOf([span([9, 0], [17, 0])], [{ ...span([8, 30], [18, 0]), breaks: [span([12, 0], [12, 30])] }]);
    expect(r).toEqual({ plannedMinutes: 480, presenceMinutes: 570, breakMinutes: 30, activeMinutes: 540, limitedMinutes: 450, differenceMinutes: -30 });
  });

  it('geç gelen ve erken çıkan eksik çalışmış görünür', () => {
    const r = workingHoursOf([span([9, 0], [17, 0])], [{ ...span([9, 20], [16, 0]), breaks: [] }]);
    expect(r.limitedMinutes).toBe(400);
    expect(r.differenceMinutes).toBe(-80);
  });

  it('vardiya dışındaki mola sınırlı süreden düşülmez; vardiyasız çalışma sınırlı süreye girmez', () => {
    const r = workingHoursOf([span([9, 0], [13, 0])], [{ ...span([9, 0], [16, 0]), breaks: [span([14, 0], [14, 20])] }]);
    expect(r).toMatchObject({ breakMinutes: 20, activeMinutes: 400, limitedMinutes: 240, differenceMinutes: 0 });
    expect(workingHoursOf([], [{ ...span([9, 0], [12, 0]), breaks: [] }])).toMatchObject({ plannedMinutes: 0, presenceMinutes: 180, limitedMinutes: 0, differenceMinutes: 0 });
  });

  it('gelinmeyen vardiya tümüyle eksik sayılır; bölünmüş vardiya ve iki kayıt toplanır', () => {
    expect(workingHoursOf([span([9, 0], [17, 0])], [])).toMatchObject({ plannedMinutes: 480, limitedMinutes: 0, differenceMinutes: -480 });
    const split = workingHoursOf(
      [span([8, 0], [12, 0]), span([16, 0], [20, 0])],
      [{ ...span([8, 0], [12, 0]), breaks: [] }, { ...span([16, 30], [20, 0]), breaks: [] }],
    );
    expect(split).toMatchObject({ plannedMinutes: 480, presenceMinutes: 450, limitedMinutes: 450, differenceMinutes: -30 });
  });

  it('kesişim ve toplam', () => {
    expect(intersect(span([9, 0], [10, 0]), span([10, 0], [11, 0]))).toBeNull();
    const a = workingHoursOf([span([9, 0], [17, 0])], [{ ...span([9, 0], [17, 0]), breaks: [] }]);
    const b = workingHoursOf([span([9, 0], [17, 0])], []);
    expect(sumWorkingHours([a, b])).toMatchObject({ plannedMinutes: 960, limitedMinutes: 480, differenceMinutes: -480 });
    expect(sumWorkingHours([]).plannedMinutes).toBe(0);
  });
});

describe('bölüme göre çalışma saati', () => {
  const d = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 4, h, m));
  const rec = (departmentId: string | null, from: Date, to: Date, breaks: { start: Date; end: Date }[] = []) => ({ departmentId, start: from, end: to, breaks });
  const names = new Map([['m', 'Mutfak'], ['s', 'Servis']]);

  it('kayıtlar kendi bölümüne yazılır, molası düşülür, bölümsüz en sonda durur', () => {
    const mine = hoursByDepartment([rec(null, d(6), d(7)), rec('s', d(8), d(12), [{ start: d(9), end: d(9, 30) }]), rec('m', d(13), d(15)), rec('s', d(16), d(17))], names);
    expect(mine).toEqual([
      { departmentId: 'm', departmentName: 'Mutfak', recordCount: 1, presenceMinutes: 120, breakMinutes: 0, activeMinutes: 120 },
      { departmentId: 's', departmentName: 'Servis', recordCount: 2, presenceMinutes: 300, breakMinutes: 30, activeMinutes: 270 },
      { departmentId: null, departmentName: null, recordCount: 1, presenceMinutes: 60, breakMinutes: 0, activeMinutes: 60 },
    ]);
    const total = sumDepartments([mine, hoursByDepartment([rec('s', d(8), d(9))], names)]);
    expect(total.map((x) => [x.departmentName, x.people, x.activeMinutes])).toEqual([['Mutfak', 1, 120], ['Servis', 2, 330], [null, 1, 60]]);
  });

  it('saniyeli kayıtlarda bölümlerin toplamı kişinin toplamıyla dakikası dakikasına tutar', () => {
    const t = (h: number, m: number, sec: number) => new Date(Date.UTC(2027, 0, 4, h, m, sec));
    for (const sec of [20, 30, 40]) {
      const list = [
        rec('s', t(8, 0, 0), t(9, 0, sec), [{ start: t(8, 10, 0), end: t(8, 20, sec) }]),
        rec('m', t(10, 0, 0), t(11, 0, sec), [{ start: t(10, 10, 0), end: t(10, 20, sec) }]),
        rec(null, t(12, 0, 0), t(13, 0, sec)),
      ];
      const all = workingHoursOf([], list);
      const sum = hoursByDepartment(list, names).reduce((a, x) => ({ p: a.p + x.presenceMinutes, b: a.b + x.breakMinutes, w: a.w + x.activeMinutes }), { p: 0, b: 0, w: 0 });
      expect(sum).toEqual({ p: all.presenceMinutes, b: all.breakMinutes, w: all.activeMinutes });
    }
  });
});
