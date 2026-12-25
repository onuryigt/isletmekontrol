import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { tableText, validatedAreas } from './table-intake';

describe('Yazıdan masa taslağı', () => {
  const one = (text: string, name: string, count: number) => validatedAreas(text, { areas: [{ name, count }] })[0];

  it.each([['Bahçede 8, salonda 12', 'bahçe', 8], ['на террасе 12', 'терраса', 12], ['وللحديقة 12', 'الحديقة', 12], ['وللحديقة ١٢', 'الحديقة', 12], ['Sokağa 4 masa', 'sokak', 4],
    ['INDOOR 10', 'indoor', 10], ['MAIN DINING 10', 'Main Dining', 10], ['iç  salonda 8', 'iç salon', 8], ['İÇ SALON 8', 'iç salon', 8], ['barda 3', 'bar', 3]])(
    'ek, büyük harf ve dil farkı emin olunan satırı bozmaz: %s', (text, name, count) => expect(one(text, name, count)).toEqual({ name, count, check: false }));

  it.each([['Bahçede 8, salonda 12', 'bahçe', 12], ['2. kat on iki', 'kat', 2], ['İç salonda on iki masa', 'iç salon', 12], ['Bahçede 8', 'teras', 8], ['Bahçede 8', 'ah', 8], ['bahçe 8 salon 12', 'salon', 12]] as const)(
    'yazıyla kesin eşleşmeyen satır kontrol için işaretlenir: %s → %s %i', (text, name, count) => expect(one(text, name, count).check).toBe(true));

  it('tek sayı iki bölüme yazıldıysa ikisi de işaretlenir', () =>
    expect(validatedAreas('Salon ve bahçede 8', { areas: [{ name: 'salon', count: 8 }, { name: 'bahçe', count: 8 }] }).map((x) => x.check)).toEqual([true, true]));

  it('bozuk satır atlanır, yinelenen ad işaretlenir; geriye satır kalmazsa reddedilir', () => {
    expect(validatedAreas('Bahçede 8', { areas: [null, { name: 'x<b>', count: 3 }, { name: 'bahçe', count: 8 }, { name: 'Bahçe', count: 2 }, { name: 'salon', count: 201 }, { name: 'teras', count: '4' }] }))
      .toEqual([{ name: 'bahçe', count: 8, check: true }]);
    for (const value of [null, {}, { areas: [] }, { areas: [{ name: 'bahçe', count: 0 }] }, { areas: Array(21).fill({ name: 'bahçe', count: 8 }) }]) expect(() => validatedAreas('Bahçede 8', value)).toThrow(BadGatewayException);
  });

  it.each(['Salon 10 - 12 teras', '8 12 10 6 masa: salon, teras, bar, kat', 'Bahçe.salon 8', 'kodak: 8'])('olağan masa yazısı geçer: %s', (text) => expect(tableText(text)).toBe(text));
  it.each(['', 'a@example.org', '0544 123 45 67', '+90 (544) 123 45 67', 'www.site', 'roof.com', 'PIN: 985', '<b>', 'a '.repeat(250)])('kişisel veri ve bağlantı reddedilir (%#)', (text) => expect(() => tableText(text)).toThrow(BadRequestException));
});
