import { mapUrl } from './loyalty-location';

describe('cüzdan kartında harita bağlantısı (u-sadakat-qr 15)', () => {
  const base = { name: 'Moda', address: null, latitude: null, longitude: null };
  it('koordinat varsa koordinatla, yoksa adresle, ikisi de yoksa bağlantısız', () => {
    expect(mapUrl({ ...base, latitude: 40.9853, longitude: 29.0264 })).toBe('https://www.google.com/maps/search/?api=1&query=40.985300%2C29.026400');
    expect(mapUrl({ ...base, address: 'Moda Cd. 1, Kadıköy' })).toBe('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Moda, Moda Cd. 1, Kadıköy'));
    expect(mapUrl(base)).toBeNull();
    expect(mapUrl({ ...base, address: '   ' })).toBeNull();
    expect(mapUrl(null)).toBeNull();
  });
  it('geçersiz ya da sıfır koordinat adrese düşer', () => {
    expect(mapUrl({ ...base, latitude: 0, longitude: 0 })).toBeNull();
    expect(mapUrl({ ...base, latitude: 95, longitude: 10, address: 'Adres' })).toContain(encodeURIComponent('Moda, Adres'));
  });
});
