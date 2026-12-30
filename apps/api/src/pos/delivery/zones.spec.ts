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
  it('iki mahalle işaretinden yalnız biri listedeyse de tahmin edilmez', () => {
    const rest = { name: 'Her yer', neighborhoods: [] as string[] };
    for (const text of ['Caferağa Mah. 5 Fikirtepe Mah. 4', 'Fikirtepe Mah. Caferağa Mah.']) {
      expect(of(text)).toBe('UNKNOWN');
      expect(matchZone([near, rest], { address: text })).toEqual({ zone: null, reason: 'UNKNOWN' });
    }
    // Aynı bölgenin iki mahallesi ücreti değiştirmez; yinelenen işaret ayrı mahalle değildir.
    expect(of('Caferağa Mah. / Osmanağa Mah. sınırı')).toBe('Yakın:Caferağa');
    expect(of('Yeni Mahalle Mah. 3. Sokak')).toBe('Yakın:Yeni');
  });
  it('mahallesiz bölge öteki bütün adresleri alır; adı geçen mahalle varsa tahmin edilmez', () => {
    const rest = { name: 'Her yer', neighborhoods: [] as string[] };
    const all = (list: typeof zones, address: string, neighborhood = '') => {
      const m = matchZone(list, { address, neighborhood });
      return m.zone ? m.zone.name + ':' + m.neighborhood : m.reason;
    };
    for (const text of ['', 'Göztepe Sokak No 4', 'Fikirtepe Mah. 3', 'Mah. No 4']) expect(all([rest], text)).toBe('Her yer:null');
    const mixed = [rest, near, far];
    expect(all(mixed, 'Osmanağa Mah. 5')).toBe('Yakın:Osmanağa Mahallesi');
    expect(all(mixed, 'Fikirtepe Mah. Göztepe Sokak')).toBe('Her yer:null');
    expect(all(mixed, 'x', 'Fikirtepe')).toBe('Her yer:null');
    expect(all(mixed, 'Bağdat Caddesi No 5')).toBe('Her yer:null');
    expect(all(mixed, 'Göztepe Sokak No 4')).toBe('UNKNOWN');
    expect(all(mixed, 'Caferağa Mah. / Göztepe Mah. sınırı')).toBe('UNKNOWN');
  });

  it('aynı adlı iki mahalle ilçesiyle ayrılır; ilçe anlaşılmıyorsa sorulur', () => {
    const list = [{ name: 'Yakın', neighborhoods: ['Cumhuriyet (Şişli)', 'Bozkurt'] }, { name: 'Uzak', neighborhoods: ['Cumhuriyet Mah. (Kartal)'] }];
    const at = (address: string, neighborhood = '', zones = list) => {
      const m = matchZone(zones, { address, neighborhood });
      return m.zone ? m.zone.name + ':' + m.neighborhood : m.reason;
    };
    expect(at('Cumhuriyet Mah. Abide Sok. 4 ŞİŞLİ')).toBe('Yakın:Cumhuriyet (Şişli)');
    expect(at('Kartal, Cumhuriyet mahallesi no 3')).toBe('Uzak:Cumhuriyet Mah. (Kartal)');
    expect(at('Bozkurt Mah. 5')).toBe('Yakın:Bozkurt');
    // Listeden seçilen ya da elle yazılan mahalle.
    expect(at('', 'Cumhuriyet (Kartal)')).toBe('Uzak:Cumhuriyet Mah. (Kartal)');
    expect(at('Abide Sok. Şişli', 'Cumhuriyet')).toBe('Yakın:Cumhuriyet (Şişli)');
    expect(at('Şişli', 'Cumhuriyet (Pendik)')).toBe('OUT');
    // İlçe yok ya da ikisi de geçiyor; tek kayıt olsa da başka ilçedeki aynı adlı mahalle kabul edilmez.
    expect(at('Cumhuriyet Mah. 5')).toBe('DISTRICT');
    expect(at('', 'Cumhuriyet')).toBe('DISTRICT');
    expect(at('Cumhuriyet Mah. Şişli Kartal')).toBe('DISTRICT');
    expect(at('Cumhuriyet Mah. 5', '', [list[0], { name: 'Her yer', neighborhoods: [] }])).toBe('DISTRICT');
    // İlçesiz yazılan kayıt, ilçesi tutmayan adresi alır.
    const plain = [list[0], { name: 'Genel', neighborhoods: ['Cumhuriyet'] }];
    expect(at('Cumhuriyet Mah. Pendik', '', plain)).toBe('Genel:Cumhuriyet');
    expect(at('Cumhuriyet Mah. Şişli', '', plain)).toBe('Yakın:Cumhuriyet (Şişli)');
    expect(neighborhoodKey('Cumhuriyet Mah. (Şişli)')).toBe(neighborhoodKey('CUMHURİYET (şişli)'));
    expect(neighborhoodKey('Cumhuriyet (Şişli)')).not.toBe(neighborhoodKey('Cumhuriyet (Kartal)'));
  });
});
