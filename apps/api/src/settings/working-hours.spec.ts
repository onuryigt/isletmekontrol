import { defaultWeek, suggestedCutoffHour, targetHoursFromWeek } from './working-hours';

describe('çalışma saatleri', () => {
  it('varsayılan hafta ciro hedefinden gelir', () => {
    expect(defaultWeek({ openHour: 10, closeHour: 24 })[0]).toEqual({ weekday: 0, closed: false, openMinute: 600, closeMinute: 0 });
    expect(defaultWeek(null)).toHaveLength(7);
  });

  it('ciro hedefi saati en sık düzenden, kapanış yukarı yuvarlanır', () => {
    const week = defaultWeek(null).map((d) => ({ ...d, openMinute: 570, closeMinute: 1350 }));
    week[5] = { weekday: 5, closed: false, openMinute: 600, closeMinute: 120 };
    week[6] = { weekday: 6, closed: true, openMinute: 0, closeMinute: 0 };
    expect(targetHoursFromWeek(week)).toEqual({ openHour: 9, closeHour: 23 });
    expect(targetHoursFromWeek(week.map((d) => ({ ...d, closed: true })))).toBeNull();
    expect(targetHoursFromWeek([{ weekday: 0, closed: false, openMinute: 1080, closeMinute: 0 }])).toEqual({ openHour: 18, closeHour: 24 });
  });

  it('gece yarısını geçen kapanış kesim saati önerir', () => {
    const week = defaultWeek(null);
    expect(suggestedCutoffHour(week)).toBeNull();
    week[4] = { weekday: 4, closed: false, openMinute: 1080, closeMinute: 150 };
    expect(suggestedCutoffHour(week)).toBe(3);
  });
});
