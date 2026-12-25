import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { tableText, validatedAreas } from './table-intake';

describe('Yazıdan masa taslağı', () => {
  const one = (text: string, name: string, count: number) => validatedAreas(text, { areas: [{ name, count }] })[0];

  it.each([['Bahçede 8, salonda 12', 'bahçe', 8], ['на террасе 12', 'терраса', 12], ['وللحديقة 12', 'الحديقة', 12], ['وللحديقة ١٢', 'الحديقة', 12], ['Sokağa 4 masa', 'sokak', 4],
    ['INDOOR 10', 'indoor', 10], ['MAIN DINING 10', 'Main Dining', 10], ['iç  salonda 8', 'iç salon', 8], ['İÇ SALON 8', 'iç salon', 8], ['barda 3', 'bar', 3], ['Bahçe 6 adet masa', 'bahçe', 6], ['8 tables in the garden', 'garden', 8]])(
    'ek, büyük harf ve dil farkı emin olunan satırı bozmaz: %s', (text, name, count) => expect(one(text, name, count)).toEqual({ name, count, check: false }));

  it.each([['Bahçede 8, salonda 12', 'bahçe', 12], ['2. kat on iki', 'kat', 2], ['İç salonda on iki masa', 'iç salon', 12], ['Bahçede 8', 'teras', 8], ['Bahçede 8', 'ah', 8], ['bahçe 8 salon 12', 'salon', 12], ['Salonda 12 sandalye', 'salon', 12], ['Bahçede 4 kişilik masalar', 'bahçe', 4], ['Salonda 4 kişilik on iki masa', 'salon', 4],
    ['bahçe 8 ve salonda on iki', 'salon', 8], ['Zemin kat ve teras 8', 'teras', 8], ['Barbekü alanı 8', 'bar', 8], ['Üst salon 8, alt salon 10', 'salon', 8], ['Salon 2', 'salon 2', 2], ['toplam 8 masa', 'masa', 8], ['toplam 8 masa', 'toplam', 8], ['Salonsuz 8', 'salon', 8], ['Barış 8', 'bar', 8], ['Balkon 8', 'bal', 8], ['Bahçelievler 8', 'bahçe', 8], ['Salon ~8', 'salon', 8], ['Salon 8?', 'salon', 8], ['-8 salon', 'salon', 8], ['Salon %8', 'salon', 8]] as const)(
    'yazıyla kesin eşleşmeyen satır kontrol için işaretlenir: %s → %s %i', (text, name, count) => expect(one(text, name, count).check).toBe(true));

  it('tek sayı iki bölüme yazıldıysa ikisi de işaretlenir', () =>
    expect(validatedAreas('Salon ve bahçede 8', { areas: [{ name: 'salon', count: 8 }, { name: 'bahçe', count: 8 }] }).map((x) => x.check)).toEqual([true, true]));

  it('bozuk satır atlanır, yinelenen ad işaretlenir; geriye satır kalmazsa reddedilir', () => {
    expect(validatedAreas('Bahçede 8', { areas: [null, { name: 'x<b>', count: 3 }, { name: 'bahçe', count: 8 }, { name: 'Bahçe', count: 2 }, { name: 'salon', count: 201 }, { name: 'teras', count: '4' }] }))
      .toEqual([{ name: 'bahçe', count: 8, check: true }]);
    for (const value of [null, {}, { areas: [] }, { areas: [{ name: 'bahçe', count: 0 }] }, { areas: Array(21).fill({ name: 'bahçe', count: 8 }) }]) expect(() => validatedAreas('Bahçede 8', value)).toThrow(BadGatewayException);
  });

  it.each(['Salon 10 - 12 teras', '8 12 10 6 masa: salon, teras, bar, kat', 'Bahçe.salon 8', 'kodak: 8', '10 12 14 16 18', 'Pinokyo: 8', 'Bahçe 01-08, 09-16', '101 102 103 104 bahçe', '100 100 100', 'bahçe.de 8', 'Bar kod 5 masa', '2024 salonu 5', 'Masalar 1 2 3 4 5 6 7 salon', 'Masalar 1-50, 51-100', 'Salon 10, 20, 120', 'Salon 10.Cafe 12', 'Bahçe.Cafe 8'])('olağan masa yazısı geçer: %s', (text) => expect(tableText(text)).toBe(text));
  it.each(['', 'a@example.org', '0544 123 45 67', '+90 (544) 123 45 67', 'www.site', 'roof.com', 'PIN: 985', '321 45 67', '0532/123/45/67', '0532,123,45,67', '0532_123_45_67', '05 32 12 34 56', 'bit.ly/abc', 'wa.me/905', 'kafe.biz', 'instagram.de/x', 'PİN: 1234', 'ŞİFRE: gizli', 'pin 1234', 'şifre 482', 'kod: 1234', 'password: abc', '90 54 41 23 45 67', '5 4 4 1 2 3 4 5 6 7', 'roof.shop', 'roof.cafe', 'roof . com', 'şifre gizli123', 'wifi şifresi gizli', 'pin no 985', 'contraseña: abc', 'mot de passe : abc', 'pass: abc', 'код: 123', 'كلمة السر: abc', 'kod 1234', 'pass 1234', 'wifi 1234', '0532 1234', '532 123 456', 'instagram.de', '<b>', 'a '.repeat(250)])('kişisel veri ve bağlantı reddedilir (%#)', (text) => expect(() => tableText(text)).toThrow(BadRequestException));
});
