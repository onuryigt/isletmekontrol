import { describe, expect, it } from 'vitest';
import { flightText, readBoardingPass } from './boardingPass';

const today = new Date(2026, 10, 22);
// IATA 792 sayılı kararındaki örnek kart.
const SAMPLE = 'M1DESMARAIS/LUC       EABC123 YULFRAAC 0834 326J001A0025 100';
const leg = (from: string, to: string, flight: string, day: string, seat: string) => `EABC123 ${from}${to}TK ${flight}${day}Y${seat}0025 100`.slice(1);

describe('biniş kartı', () => {
  it('karttan uçuş, şehir, gün ve koltuk okunur; yolcunun adı alınmaz', () => {
    const [pass] = readBoardingPass(SAMPLE, today);
    expect(pass).toEqual({ flight: 'AC834', from: 'YUL', to: 'FRA', date: '2026-11-22', seat: '1A' });
    expect(JSON.stringify(pass)).not.toMatch(/DESMARAIS|ABC123/);
  });

  it('aktarmalı kartta bütün uçuşlar gelir', () => {
    const two = `M2DESMARAIS/LUC       E${leg('IST', 'AYT', '2134 ', '326', '012A')}${leg('AYT', 'ESB', '0071 ', '326', '003C')}`;
    expect(readBoardingPass(two, today).map(p => p.flight)).toEqual(['TK2134', 'TK71']);
  });

  it('yılbaşında gün doğru yıla yazılır', () => {
    const at = (day: string, now: Date) => readBoardingPass(SAMPLE.replace('326J', `${day}J`), now)[0].date;
    expect(at('002', new Date(2026, 11, 31))).toBe('2027-01-02');
    expect(at('365', new Date(2027, 0, 1))).toBe('2026-12-31');
  });

  it('Türkçe klavyeli okuyucudan küçük harfle gelen kart da okunur', () => {
    expect(readBoardingPass(SAMPLE.toLowerCase().replace(/i/g, 'ı'), today)[0].flight).toBe('AC834');
  });

  it('elle uçuş numarası yazılır; anlaşılmayan yazı boş döner', () => {
    expect(readBoardingPass(' tk 2134 ', today)).toEqual([{ flight: 'TK2134' }]);
    for (const text of ['', '2134', '8690000000012', 'merhaba', 'M1KISA']) expect(readBoardingPass(text, today)).toEqual([]);
  });

  it('ekranda kısa yazılır', () => {
    expect(flightText({ flight: 'TK2134', from: 'IST', to: 'AYT', seat: '12A' })).toBe('TK2134 · IST-AYT · 12A');
    expect(flightText({ flight: 'PC12' })).toBe('PC12');
  });
});
