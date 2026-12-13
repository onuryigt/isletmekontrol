import { addDaysStr, attendanceFigures, hoursText, mondayOf, summaryLine, taskFigures, weekChoices } from './weekly-summary';

const at = (s: string) => new Date(s);
const dayOf = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

describe('haftalık özet (saf mantık)', () => {
  it('haftanın pazartesisi ve seçilebilen haftalar', () => {
    expect(mondayOf('2026-12-13')).toBe('2026-12-07'); // pazar
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    expect(mondayOf('2027-01-01')).toBe('2026-12-28');
    expect(addDaysStr('2026-12-28', 6)).toBe('2027-01-03');
    const weeks = weekChoices('2026-12-13');
    expect(weeks).toHaveLength(12);
    expect(weeks.slice(0, 3)).toEqual(['2026-12-07', '2026-11-30', '2026-11-23']);
  });

  it('çalışma süresi molayı düşer; geç giriş, devamsızlık ve izinli gün ayrı sayılır', () => {
    const shifts = [
      { id: 's1', membershipId: 'm', startsAt: at('2026-12-07T06:00:00Z'), endsAt: at('2026-12-07T14:00:00Z') },
      { id: 's2', membershipId: 'm', startsAt: at('2026-12-08T06:00:00Z'), endsAt: at('2026-12-08T10:00:00Z') },
      { id: 's3', membershipId: 'm', startsAt: at('2026-12-09T06:00:00Z'), endsAt: at('2026-12-09T10:00:00Z') },
      { id: 's4', membershipId: 'm', startsAt: at('2026-12-10T06:00:00Z'), endsAt: at('2026-12-10T10:00:00Z') },
    ];
    const records = [
      {
        membershipId: 'm',
        clockInAt: at('2026-12-07T06:20:00Z'),
        clockOutAt: at('2026-12-07T14:00:00Z'),
        breaks: [{ startedAt: at('2026-12-07T09:00:00Z'), endedAt: at('2026-12-07T09:30:00Z'), paid: false, limitMinutes: 60 }],
      },
      { membershipId: 'm', clockInAt: at('2026-12-10T06:03:00Z'), clockOutAt: at('2026-12-10T10:00:00Z'), breaks: [] },
    ];
    const f = attendanceFigures(shifts, records, { now: at('2026-12-14T08:00:00Z'), timeZone: 'Europe/Istanbul', dayOf, onLeaveDays: new Set(['2026-12-09']) });
    expect(f).toMatchObject({
      workedMinutes: 430 + 237,
      daysWorked: 2,
      records: 2,
      missingClockOut: 0,
      lateCount: 1,
      lateMinutes: 20,
      absentCount: 1,
      onLeaveCount: 1,
      onTimeCount: 1,
      breakCount: 1,
      breakMinutes: 30,
    });
  });

  it('görev sayıları ve tamamlanma oranı', () => {
    const now = at('2026-12-14T08:00:00Z');
    const f = taskFigures(
      [
        { dueAt: at('2026-12-08T15:00:00Z'), status: 'DONE', completedAt: at('2026-12-08T14:00:00Z') },
        { dueAt: at('2026-12-09T15:00:00Z'), status: 'DONE', completedAt: at('2026-12-09T16:00:00Z') },
        { dueAt: at('2026-12-10T15:00:00Z'), status: 'OPEN', completedAt: null },
      ],
      now,
    );
    expect(f).toEqual({ assigned: 3, completed: 2, onTime: 1, overdueOpen: 1, completionRate: 66.7 });
    expect(taskFigures([], now).completionRate).toBeNull();
  });

  it('bildirim cümlesi', () => {
    expect(hoursText(2300)).toBe('38 sa 20 dk');
    expect(hoursText(120)).toBe('2 sa');
    expect(hoursText(45)).toBe('45 dk');
    expect(summaryLine({ workedMinutes: 2300, lateCount: 2, tasksCompleted: 5 })).toBe('Geçen hafta 38 sa 20 dk çalıştınız, 2 geç giriş, 5 görev tamamladınız.');
    expect(summaryLine({ workedMinutes: 0, lateCount: 0, tasksCompleted: null })).toBe('Geçen hafta 0 dk çalıştınız.');
  });
});
