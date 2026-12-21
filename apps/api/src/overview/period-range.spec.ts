import { changePct, eachDay, freshnessOf, mondayOf, MAX_PERIOD_DAYS, resolvePeriod, trendSummary, WeekPoint } from './period-range';

describe('pano dönemi', () => {
  const today = '2026-12-10'; // perşembe

  it('hazır dönemleri ve önceki dönemi çözer', () => {
    const t = resolvePeriod('today', today);
    expect(t).toMatchObject({ from: today, to: today, days: 1, includesToday: true, previous: { from: '2026-12-09', to: '2026-12-09' } });
    expect(resolvePeriod('yesterday', today)).toMatchObject({ from: '2026-12-09', to: '2026-12-09', includesToday: false, previous: { from: '2026-12-08' } });
    expect(resolvePeriod('thisWeek', today)).toMatchObject({ from: '2026-12-07', to: today, days: 4, previous: { from: '2026-11-30', to: '2026-12-03', days: 4 } });
    expect(resolvePeriod('lastWeek', today)).toMatchObject({ from: '2026-11-30', to: '2026-12-06', days: 7, previous: { from: '2026-11-23', to: '2026-11-29' } });
    expect(resolvePeriod('thisMonth', today)).toMatchObject({ from: '2026-12-01', to: today, days: 10, previous: { from: '2026-11-01', to: '2026-11-10' } });
    expect(resolvePeriod('lastMonth', today)).toMatchObject({ from: '2026-11-01', to: '2026-11-30', previous: { from: '2026-10-01', to: '2026-10-31' } });
  });

  it('kayan son 7 ve son 30 gün, önceki eş pencereyle', () => {
    expect(resolvePeriod('last7', today)).toMatchObject({ from: '2026-12-04', to: today, days: 7, includesToday: true, label: 'Son 7 gün', previous: { from: '2026-11-27', to: '2026-12-03', days: 7 } });
    expect(resolvePeriod('last30', today)).toMatchObject({ from: '2026-11-11', to: today, days: 30, includesToday: true, label: 'Son 30 gün', previous: { from: '2026-10-12', to: '2026-11-10', days: 30 } });
    expect(resolvePeriod('last7', '2027-01-03')).toMatchObject({ from: '2026-12-28', previous: { from: '2026-12-21', to: '2026-12-27' } });
  });

  it('ay sonunda önceki ayın son gününü aşmaz', () => {
    expect(resolvePeriod('thisMonth', '2027-03-31')).toMatchObject({ previous: { from: '2027-02-01', to: '2027-02-28' } });
  });

  it('özel aralığı doğrular ve üst sınırı uygular', () => {
    expect(resolvePeriod('custom', today, { from: '2026-12-01', to: '2026-12-05' })).toMatchObject({ days: 5, previous: { from: '2026-11-26', to: '2026-11-30' } });
    expect(resolvePeriod('custom', today, { from: '2026-12-05', to: '2026-12-01' })).toEqual({ error: 'Başlangıç tarihi bitişten sonra olamaz.' });
    expect(resolvePeriod('custom', today, { from: '2026-12-01', to: '2026-12-11' })).toEqual({ error: 'Gelecekteki bir gün seçilemez.' });
    expect(resolvePeriod('custom', today, { from: '2026-01-01', to: today })).toEqual({ error: `Aralık en fazla ${MAX_PERIOD_DAYS} gün olabilir.` });
    expect(resolvePeriod('custom', today, { from: '2026-02-30', to: today })).toEqual({ error: 'Tarih geçersiz (YYYY-AA-GG).' });
    expect(resolvePeriod('custom', today)).toHaveProperty('error');
  });

  it('yardımcılar', () => {
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
    expect(eachDay('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(changePct(110, 100)).toBe(10);
    expect(changePct(5, 0)).toBeNull();
  });

  it('haftalık eğilim cümlesi', () => {
    const weeks: WeekPoint[] = [100, 120, 90, 110, 130, 140, 150, 160].map((net, i) => ({ week: `w${i}`, net, partial: false }));
    weeks.push({ week: 'now', net: 50, partial: true });
    const s = trendSummary(weeks, 12.5);
    expect(s.lastWeekRank).toBe(1);
    expect(s.best?.week).toBe('w7');
    expect(s.sentence).toContain('%12,5 yukarıda');
    expect(s.sentence).toContain('en iyisiydi');
    expect(s.sentence).toContain('güçlü');
    expect(trendSummary([{ week: 'a', net: 0, partial: false }], null).sentence).toBe('Son haftalarda satış verisi yok.');
    expect(trendSummary(weeks, -4).sentence).toContain('%4 aşağıda');
  });

  it('kasa verisi tazeliği', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    const base = { staleAfterMinutes: 60, lastSyncError: null, syncFailures: 0 };
    expect(freshnessOf({ ...base, lastDataAt: new Date('2026-12-10T11:30:00Z') }, now)).toBe('FRESH');
    expect(freshnessOf({ ...base, lastDataAt: new Date('2026-12-10T10:30:00Z') }, now)).toBe('LATE');
    expect(freshnessOf({ ...base, lastDataAt: new Date('2026-12-10T09:00:00Z') }, now)).toBe('STALE');
    expect(freshnessOf({ ...base, lastDataAt: null }, now)).toBe('NEVER');
    expect(freshnessOf({ ...base, lastDataAt: now, lastSyncError: 'x', syncFailures: 2 }, now)).toBe('ERROR');
  });
});
