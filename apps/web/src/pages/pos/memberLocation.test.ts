import { describe, expect, it } from 'vitest';

import { distanceKm, formatDistance, orderBranches } from './memberLocation';

const b = (id: string, name: string, latitude: number | null, longitude: number | null) => ({ id, name, latitude, longitude });
// Kadıköy (Moda), Levent, Beşiktaş; Ankara Kızılay; koordinatsız şube.
const moda = b('moda', 'Moda', 40.9853, 29.0264);
const levent = b('levent', 'Levent', 41.0813, 29.0107);
const besiktas = b('besiktas', 'Beşiktaş', 41.0422, 29.0067);
const ankara = b('ankara', 'Ankara', 39.9208, 32.8541);
const blind = b('blind', 'Adres yok', null, null);
const zero = b('zero', 'Sıfır', 0, 0);

describe('kartta konum · mesafe ve sıralama', () => {
  it('haversine: bilinen mesafeler', () => {
    expect(distanceKm({ lat: 41.0082, lng: 28.9784 }, { lat: 39.9334, lng: 32.8597 })).toBeCloseTo(349.4, 0);
    expect(distanceKm({ lat: 40.9853, lng: 29.0264 }, { lat: 40.9853, lng: 29.0264 })).toBe(0);
    expect(distanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 180 })).toBeCloseTo(20015, -1);
  });

  it('konum varsa en yakın üstte, koordinatsız ve geçersiz koordinatlı şubeler sonda ada göre', () => {
    const here = { lat: 40.99, lng: 29.03 }; // Moda'ya çok yakın
    const out = orderBranches([ankara, blind, levent, zero, moda, besiktas], here, 'levent');
    expect(out.map((x) => x.id)).toEqual(['moda', 'besiktas', 'levent', 'ankara', 'blind', 'zero']);
    expect(out[0]!.distance).toBeLessThan(1);
    expect(out.find((x) => x.id === 'blind')!.distance).toBeNull();
    expect(out.find((x) => x.id === 'zero')!.distance).toBeNull();
  });

  it('konum yoksa kartın şubesi üstte, kalanı Türkçe ada göre; mesafe yok', () => {
    const out = orderBranches([moda, levent, besiktas, ankara], null, 'levent');
    expect(out.map((x) => x.id)).toEqual(['levent', 'ankara', 'besiktas', 'moda']);
    expect(out.every((x) => x.distance === null)).toBe(true);
    expect(orderBranches([moda, besiktas], null, null).map((x) => x.id)).toEqual(['besiktas', 'moda']);
    expect(orderBranches([moda, besiktas], null, 'yok').map((x) => x.id)).toEqual(['besiktas', 'moda']);
  });

  it('girdiyi değiştirmez', () => {
    const items = [moda, besiktas];
    orderBranches(items, null, null);
    expect(items.map((x) => x.id)).toEqual(['moda', 'besiktas']);
  });

  it('mesafe metni', () => {
    expect(formatDistance(0.004)).toBe('10 m');
    expect(formatDistance(0.456)).toBe('460 m');
    expect(formatDistance(1.25)).toBe('1,3 km');
    expect(formatDistance(12.34)).toBe('12,3 km');
    expect(formatDistance(350)).toBe('350 km');
    expect(formatDistance(1.25, 'en-GB')).toBe('1.3 km');
  });
});
