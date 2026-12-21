import { workHoursAlerts, workHoursLimitText } from './work-hours-alert';

describe('çalışma saati farkı uyarısı (kapatma turu, 51)', () => {
  const row = (personName: string, planned: number, limited: number) => ({ personName, branchNames: ['Merkez'], plannedMinutes: planned, limitedMinutes: limited, differenceMinutes: limited - planned });

  it('eşik boşsa uyarı yok', () => {
    expect(workHoursAlerts([row('Ayşe', 480, 0)], null)).toEqual([]);
  });

  it('farkı eşiği aşanlar, büyük farktan küçüğe; vardiyasız kişi sayılmaz', () => {
    const out = workHoursAlerts([row('Ayşe', 480, 120), row('Burak', 480, 450), row('Cem', 480, 600), row('Deniz', 0, 300)], 60);
    expect(out.map((a) => a.staff)).toEqual(['Ayşe', 'Cem']);
    expect(out[0]).toMatchObject({ kind: 'Çalışma saati farkı', branch: 'Merkez', detail: 'Planlanan 8 sa, gerçekleşen 2 sa: 6 sa eksik (eşik 1 sa)' });
    expect(out[1].detail).toContain('2 sa fazla');
  });

  it('eşik metni', () => {
    expect(workHoursLimitText(90)).toBe('çalışma saati farkı en çok 1 sa 30 dk');
    expect(workHoursLimitText(45)).toBe('çalışma saati farkı en çok 45 dk');
  });
});
