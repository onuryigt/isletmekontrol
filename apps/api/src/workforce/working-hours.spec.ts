import { intersect, sumWorkingHours, workingHoursOf } from './working-hours';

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
