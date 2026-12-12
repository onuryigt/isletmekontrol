import { workedMinutesWithin } from '../reports/punctuality';
import { breakMinutesWithin, fitBreaksToRecord, isLongBreak, recordDurations } from './breaks';

const d = (s: string) => new Date(s);

describe('mola hesapları', () => {
  const now = d('2026-12-10T20:00:00Z');
  const rec = {
    membershipId: 'm',
    clockInAt: d('2026-12-10T09:00:00Z'),
    clockOutAt: d('2026-12-10T17:00:00Z'),
    breaks: [
      { startedAt: d('2026-12-10T12:00:00Z'), endedAt: d('2026-12-10T12:45:00Z'), paid: false }, // yemek 45 dk
      { startedAt: d('2026-12-10T15:00:00Z'), endedAt: d('2026-12-10T15:15:00Z'), paid: true }, // çay 15 dk
    ],
  };

  it('net süre = giriş-çıkış eksi ücretsiz molalar', () => {
    expect(recordDurations(rec, now)).toEqual({ grossMinutes: 480, breakMinutes: 60, unpaidBreakMinutes: 45, netMinutes: 435, missingClockOut: false });
    expect(workedMinutesWithin(rec, d('2026-12-10T00:00:00Z'), d('2026-12-11T00:00:00Z'), now)).toBe(435);
  });

  it('aralıkla kesilen kayıtta yalnızca aralıktaki mola düşülür', () => {
    // 12:30'dan sonrası: 4,5 saat brüt, yemeğin 15 dakikası düşülür.
    expect(workedMinutesWithin(rec, d('2026-12-10T12:30:00Z'), d('2026-12-11T00:00:00Z'), now)).toBe(270 - 15);
  });

  it('molası olmayan kayıt eskisi gibi hesaplanır', () => {
    expect(workedMinutesWithin({ ...rec, breaks: undefined }, d('2026-12-10T00:00:00Z'), d('2026-12-11T00:00:00Z'), now)).toBe(480);
  });

  it('açık mola şu ana kadar sayılır; çakışan molalar bir kez', () => {
    const open = [
      { startedAt: d('2026-12-10T19:30:00Z'), endedAt: null, paid: false },
      { startedAt: d('2026-12-10T19:40:00Z'), endedAt: d('2026-12-10T19:50:00Z'), paid: false },
    ];
    expect(breakMinutesWithin(open, d('2026-12-10T00:00:00Z'), d('2026-12-11T00:00:00Z'), now)).toBe(30);
  });

  it('uzun mola sınırı', () => {
    const b = { startedAt: d('2026-12-10T19:00:00Z'), endedAt: null, limitMinutes: 30 };
    expect(isLongBreak(b, now)).toBe(true);
    expect(isLongBreak({ ...b, endedAt: d('2026-12-10T19:30:00Z') }, now)).toBe(false);
  });

  it('kayıt saatleri değişince molalar kayda sığdırılır', () => {
    const breaks = [
      { id: 'a', startedAt: d('2026-12-10T08:30:00Z'), endedAt: d('2026-12-10T09:30:00Z') }, // başı kırpılır
      { id: 'b', startedAt: d('2026-12-10T12:00:00Z'), endedAt: d('2026-12-10T12:30:00Z') }, // değişmez
      { id: 'c', startedAt: d('2026-12-10T16:30:00Z'), endedAt: null }, // açık: çıkışta biter
      { id: 'e', startedAt: d('2026-12-10T18:00:00Z'), endedAt: d('2026-12-10T18:10:00Z') }, // dışarıda: silinir
    ];
    const fit = fitBreaksToRecord(breaks, d('2026-12-10T09:00:00Z'), d('2026-12-10T17:00:00Z'));
    expect(fit.remove).toEqual(['e']);
    expect(fit.update).toEqual([
      { id: 'a', startedAt: d('2026-12-10T09:00:00Z'), endedAt: d('2026-12-10T09:30:00Z') },
      { id: 'c', startedAt: d('2026-12-10T16:30:00Z'), endedAt: d('2026-12-10T17:00:00Z') },
    ]);
  });
});
