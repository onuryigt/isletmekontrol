import { slotMinutes } from './online-slots';

const open = (from: number, to: number) => ({ closed: false, openMinute: from * 60, closeMinute: to * 60 });
const shut = { closed: true, openMinute: 540, closeMinute: 1380 };

describe('çevrim içi rezervasyon saatleri', () => {
  it('açılıştan başlar, kapanıştan önceki son oturma saatinde biter', () => {
    expect(slotMinutes(open(18, 22), shut, 30, 60)).toEqual([1080, 1110, 1140, 1170, 1200, 1230, 1260]);
  });
  it('açılış buçuklu değilse sıradaki yuvarlak saatten başlar', () => {
    expect(slotMinutes({ closed: false, openMinute: 1090, closeMinute: 1200 }, shut, 30, 0)).toEqual([1110, 1140, 1170]);
  });
  it('kapanış saatinin kendisi önerilmez', () => {
    expect(slotMinutes(open(18, 19), shut, 60, 0)).toEqual([1080]);
  });
  it('gece yarısını geçen şubede gece saatleri ertesi günün saatidir', () => {
    const late = open(22, 2);
    expect(slotMinutes(late, shut, 60, 60)).toEqual([1320, 1380]);
    expect(slotMinutes(shut, late, 60, 60)).toEqual([0, 60]);
  });
  it('kapalı günde saat yoktur; her gün açık şubede bütün gün vardır', () => {
    expect(slotMinutes(shut, shut, 30, 60)).toEqual([]);
    const all = { closed: false, openMinute: 0, closeMinute: 0 };
    expect(slotMinutes(all, all, 60, 0)).toHaveLength(24);
    // Hiç kapanmayan şubede gece yarısı öncesi kesilmez: önceki ve sonraki gün bitişiktir.
    expect(slotMinutes(all, all, 60, 60)).toHaveLength(24);
  });
});
