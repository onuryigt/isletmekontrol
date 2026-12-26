import { usagePeriods } from './stock-reports.service';

const d = (day: string) => new Date(`${day}T00:00:00Z`);

describe('kullanım dosyasının dönem sütunları', () => {
  it('hareketi olmayan dönem de yazılır; anahtar sorgudaki dönem başıyla aynıdır', () => {
    expect(usagePeriods(d('2027-02-27'), d('2027-03-01'), 'day').map((p) => p.key)).toEqual(['2027-02-27', '2027-02-28', '2027-03-01']);
    expect(usagePeriods(d('2027-03-03'), d('2027-03-09'), 'week')).toEqual([{ key: '2027-03-01', label: '2027-03-03 / 2027-03-07' }, { key: '2027-03-08', label: '2027-03-08 / 2027-03-09' }]);
    expect(usagePeriods(d('2026-12-15'), d('2027-01-02'), 'month')).toEqual([{ key: '2026-12-01', label: '2026-12' }, { key: '2027-01-01', label: '2027-01' }]);
    expect(usagePeriods(d('2026-12-15'), d('2027-01-02'), 'year')).toEqual([{ key: '2026-01-01', label: '2026' }, { key: '2027-01-01', label: '2027' }]);
  });
});
