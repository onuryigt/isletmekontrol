import { habitMinutes, lateIn, settled, suggestOut, suggestShift, suggestSwapped } from './attendance-gaps';

const d = (hm: string, day = 2) => new Date(`2027-03-0${day}T${hm}:00Z`);
const till = (first: string, last: string, count = 5) => ({ first: d(first), last: d(last), count });
const limit = d('09:00', 4);
const out = (over: object) => suggestOut(d('09:00'), { shiftEnd: null, habit: null, till: null, limit, ...over });

describe('unutulan çıkışa öneri', () => {
  it('vardiya bitişini önerir; kasadaki işlem daha geçse onu', () => {
    expect(out({ shiftEnd: d('17:00') })).toEqual({ inAt: d('09:00'), outAt: d('17:00'), sure: true });
    expect(out({ shiftEnd: d('17:00'), till: till('09:10', '16:40') })).toMatchObject({ outAt: d('17:00'), sure: true });
    expect(out({ shiftEnd: d('17:00'), till: till('09:10', '17:35') })).toMatchObject({ outAt: d('17:35'), sure: true });
  });
  it('dayanaklar uzaksa ya da yalnız kasa varsa emin değildir', () => {
    expect(out({ shiftEnd: d('17:00'), till: till('09:10', '12:00') })).toMatchObject({ outAt: d('17:00'), sure: false });
    expect(out({ shiftEnd: d('17:00'), till: till('09:10', '20:00') })).toMatchObject({ outAt: d('20:00'), sure: false });
    expect(out({ till: till('09:10', '16:00') })).toMatchObject({ outAt: d('16:00'), sure: false });
  });
  it('vardiya yoksa alıştığı saat; dayanak yoksa ya da sınırı aşıyorsa öneri yok', () => {
    expect(out({ habit: d('18:00') })).toMatchObject({ outAt: d('18:00'), sure: true });
    expect(out({})).toBeNull();
    expect(out({ shiftEnd: d('08:00') })).toBeNull();
    expect(out({ shiftEnd: d('17:00'), limit: d('16:00') })).toBeNull();
    expect(out({ till: till('09:00', '09:00', 1), limit: d('09:00', 5) })).toBeNull();
    expect(habitMinutes([480, 490, 470, 900])).toBeNull();
    expect(habitMinutes([480, 490, 470, 900, 485])).toBe(485);
  });
});

describe('kaydı olmayan vardiyaya öneri', () => {
  const shift = { startsAt: d('09:00'), endsAt: d('17:00') };
  it('kasada çalıştığı görülen kişiye vardiya saatini önerir', () => {
    expect(suggestShift(shift, till('09:20', '16:50'), limit)).toEqual({ inAt: d('09:00'), outAt: d('17:00'), sure: true });
    expect(suggestShift(shift, till('08:45', '17:30'), limit)).toEqual({ inAt: d('08:45'), outAt: d('17:30'), sure: true });
    expect(suggestShift(shift, till('13:00', '16:50'), limit)).toMatchObject({ inAt: d('09:00'), sure: false });
  });
  it('işlem yoksa ya da tekse öneri yok', () => {
    expect(suggestShift(shift, null, limit)).toBeNull();
    expect(suggestShift(shift, till('12:00', '12:00', 1), limit)).toBeNull();
  });
});

describe('girişi unutup çıkarken okutan', () => {
  const shift = { startsAt: d('09:00'), endsAt: d('17:00') };
  it('okuttuğu an çıkış, giriş vardiya başı ya da daha erken ilk işlemdir', () => {
    expect(suggestSwapped(shift, d('17:04'), till('09:12', '16:50'))).toEqual({ inAt: d('09:00'), outAt: d('17:04'), sure: true });
    expect(suggestSwapped(shift, d('17:04'), till('08:40', '16:50'))).toMatchObject({ inAt: d('08:40'), sure: true });
  });
  it('kasada işlemi yoksa öneri yok; dayanaklar uzaksa emin değildir', () => {
    expect(suggestSwapped(shift, d('17:04'), null)).toBeNull();
    expect(suggestSwapped(shift, d('17:04'), till('09:12', '09:12', 1))).toBeNull();
    expect(suggestSwapped(shift, d('17:04'), till('09:12', '12:00'))).toMatchObject({ sure: false });
  });
  it('yalnız vardiyanın sonuna denk gelen giriş çıkış olabilir', () => {
    expect(lateIn(shift, d('15:30'))).toBe(true);
    expect(lateIn(shift, d('15:29'))).toBe(false);
    // Kısa vardiyada ilk yarıdaki giriş geç giriştir.
    expect(lateIn({ startsAt: d('09:00'), endsAt: d('11:00') }, d('09:50'))).toBe(false);
  });
  it('vardiya biteli bir buçuk saat olmadan öneri çıkmaz', () => {
    expect([settled(d('17:00'), d('18:29')), settled(d('17:00'), d('18:30'))]).toEqual([false, true]);
  });
});
