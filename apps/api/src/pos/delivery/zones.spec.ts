import { matchZone, neighborhoodKey } from './zones';

const near = { name: 'Yakın', neighborhoods: ['Caferağa', 'Osmanağa Mahallesi', 'Yeni'] };
const far = { name: 'Uzak', neighborhoods: ['19 Mayıs', 'Göztepe', 'Büyük Yeni'] };
const zones = [near, far];
const of = (address: string, neighborhood = '') => {
  const m = matchZone(zones, { address, neighborhood });
  return m.zone ? m.zone.name + ':' + m.neighborhood : m.reason;
};

describe('teslimat bölgesi eşleme', () => {
  it('yazım farkı mahalleyi değiştirmez', () => {
    for (const s of ['Caferağa', 'CAFERAĞA MAH.', ' caferaga  mahallesi ', 'Caferağa mh']) expect(neighborhoodKey(s)).toBe('caferaga');
    // Adı "Mahalle" olan yer boş anahtara düşmez.
    expect(neighborhoodKey('Mahalle')).toBe('mahalle');
    expect(neighborhoodKey(' . ')).toBe('');
  });
  it('mahalle alanı doluysa açık adrese bakılmaz', () => {
    expect(of('Göztepe Mah. No 1', 'caferaga mah.')).toBe('Yakın:Caferağa');
    expect(of('Caferağa Mah. No 1', 'Fikirtepe')).toBe('OUT');
  });
  it('açık adreste "… Mah." yazımından okunur', () => {
    expect(of('Osmanağa Mah. Söğütlüçeşme Cad. 5')).toBe('Yakın:Osmanağa Mahallesi');
    expect(of('Kadıköy, 19 MAYIS MAHALLESİ, No: 4')).toBe('Uzak:19 Mayıs');
    // Uzun ad kısa adı yener.
    expect(of('Büyük Yeni Mh. 3. Sokak')).toBe('Uzak:Büyük Yeni');
    expect(of('Yeni Mh. 3. Sokak')).toBe('Yakın:Yeni');
  });
  it('mahalle adı yalnız sokakta geçiyorsa sayılmaz', () => {
    expect(of('Göztepe Sokak No 4')).toBe('UNKNOWN');
    expect(of('Fikirtepe Mah. Göztepe Sokak No 4')).toBe('OUT');
    expect(of('Mah. No 4')).toBe('UNKNOWN');
    expect(of('')).toBe('UNKNOWN');
  });
  it('iki ayrı bölgeye uyan adres tahmin edilmez', () => {
    expect(of('Caferağa Mah. / Göztepe Mah. sınırı')).toBe('UNKNOWN');
  });
});
