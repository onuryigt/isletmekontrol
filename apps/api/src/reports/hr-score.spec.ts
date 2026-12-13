import { DEFAULT_HR_WEIGHTS, HrInputs, normalizeWeights, overallScore, scoreMetrics } from './hr-score';

const empty: HrInputs = {
  onTime: 0,
  late: 0,
  absent: 0,
  breaks: 0,
  overrunBreaks: 0,
  tasksDue: 0,
  tasksOnTime: 0,
  ratings: [],
  inspections: [],
  warnings: 0,
  reprimands: 0,
  commendations: 0,
};

describe('İK karnesi puanı', () => {
  it('veri yoksa ölçüt yok, genel puan yok', () => {
    const m = scoreMetrics(empty);
    expect(m.punctuality).toBeNull();
    expect(m.records).toBe(5);
    expect(overallScore(m, DEFAULT_HR_WEIGHTS)).toBeNull();
  });

  it('ölçütler 0-5 arası hesaplanır', () => {
    const m = scoreMetrics({
      ...empty,
      onTime: 8,
      late: 2,
      absent: 1,
      breaks: 10,
      overrunBreaks: 2,
      tasksDue: 4,
      tasksOnTime: 3,
      ratings: [5, 4],
      inspections: [
        { scorePct: 90, minutes: 300 },
        { scorePct: 60, minutes: 100 },
        { scorePct: 10, minutes: 0 },
      ],
      warnings: 1,
      commendations: 1,
    });
    expect(m).toEqual({ punctuality: 4, attendance: 4.3, breaks: 4, tasks: 3.8, taskRating: 4.5, inspection: 4.1, records: 4.5 });
    const all = overallScore(m, DEFAULT_HR_WEIGHTS)!;
    expect(all).toBeGreaterThan(3.9);
    expect(all).toBeLessThan(4.3);
  });

  it('devamsızlık çoksa sıfıra iner; ihtar puanı düşürür', () => {
    const m = scoreMetrics({ ...empty, onTime: 1, absent: 3, reprimands: 3 });
    expect(m.attendance).toBe(0);
    expect(m.records).toBe(0);
  });

  it('ağırlık sıfırsa ölçüt genel puana girmez; geçersiz ağırlık varsayılana döner', () => {
    const m = scoreMetrics({ ...empty, onTime: 1, late: 1, absent: 0 });
    const w = normalizeWeights({ punctuality: 100, attendance: 0, records: 0, breaks: -3, tasks: 'x' });
    expect(w.breaks).toBe(DEFAULT_HR_WEIGHTS.breaks);
    expect(overallScore(m, w)).toBe(2.5);
  });
});
