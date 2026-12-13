import { confirmForClockIn, confirmForClockOut, confirmMessage, minutesAfterShift, shiftForClockOut } from './second-confirm';

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 18, h, m));
const shift = { id: 's1', startsAt: at(9), endsAt: at(17) };
const T = { earlyCheckInMinutes: 30, lateCheckOutMinutes: 30, earlyCheckOutMinutes: 15 };

describe('ikinci onay', () => {
  it('erken giriş eşiği: 30 dk ve üzeri sorulur, altı sorulmaz', () => {
    expect(confirmForClockIn([shift], at(8, 15), T)).toMatchObject({ kind: 'EARLY_IN', minutes: 45 });
    expect(confirmForClockIn([shift], at(8, 30), T)).toMatchObject({ kind: 'EARLY_IN', minutes: 30 });
    expect(confirmForClockIn([shift], at(8, 31), T)).toBeNull();
    expect(confirmForClockIn([shift], at(9, 20), T)).toBeNull();
  });

  it('vardiyası olmayan ya da çok uzak olan kişiye sorulmaz', () => {
    expect(confirmForClockIn([], at(8), T)).toBeNull();
    expect(confirmForClockIn([shift], at(2), T)).toBeNull();
    expect(confirmForClockOut([], at(9), at(17), T)).toBeNull();
  });

  it('geç çıkış ve erken çıkış', () => {
    expect(confirmForClockOut([shift], at(9), at(17, 47), T)).toMatchObject({ kind: 'LATE_OUT', minutes: 47 });
    expect(confirmForClockOut([shift], at(9), at(17, 29), T)).toBeNull();
    expect(confirmForClockOut([shift], at(9), at(16, 20), T)).toMatchObject({ kind: 'EARLY_OUT', minutes: 40 });
    expect(confirmForClockOut([shift], at(9), at(16, 50), T)).toBeNull();
  });

  it('çıkışta en çok örtüşen vardiya seçilir', () => {
    const evening = { id: 's2', startsAt: at(18), endsAt: at(22) };
    expect(shiftForClockOut([shift, evening], at(17, 50), at(21))?.id).toBe('s2');
    expect(shiftForClockOut([shift, evening], at(8, 50), at(12))?.id).toBe('s1');
  });

  it('fazla mesai önerisi vardiya bitişinden sonrasını sayar', () => {
    expect(minutesAfterShift(shift, at(9), at(18, 10))).toBe(70);
    expect(minutesAfterShift(shift, at(17, 30), at(18))).toBe(30);
    expect(minutesAfterShift(shift, at(9), at(16))).toBe(0);
  });

  it('soru metni şubenin saatine göre yazılır', () => {
    const need = confirmForClockOut([shift], at(9), at(17, 47), T)!;
    expect(confirmMessage(need, 'Europe/Istanbul')).toBe('Vardiyanızın bitişi 20:00. 47 dk geç çıkıyorsunuz. Bu süreyi fazla mesai olarak bildirebilirsiniz.');
  });
});
