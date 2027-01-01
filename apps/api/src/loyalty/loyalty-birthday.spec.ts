import { isBirthdayToday } from './birthday-today';
import { birthdayText } from './loyalty-birthday.service';

describe('üye doğum günü kutlaması (birim)', () => {
  it('bugün mü: 29 Şubat doğumlu artık yıl olmayan yılda 28 Şubat’ta kutlanır', () => {
    expect(isBirthdayToday(12, 21, { year: 2026, month: 12, day: 21 })).toBe(true);
    expect(isBirthdayToday(12, 22, { year: 2026, month: 12, day: 21 })).toBe(false);
    expect(isBirthdayToday(null, null, { year: 2026, month: 12, day: 21 })).toBe(false);
    expect(isBirthdayToday(2, 29, { year: 2027, month: 2, day: 28 })).toBe(true);
    expect(isBirthdayToday(2, 29, { year: 2028, month: 2, day: 28 })).toBe(false);
    expect(isBirthdayToday(2, 29, { year: 2028, month: 2, day: 29 })).toBe(true);
  });

  it('SMS metni Türkçe karaktersiz, 160 karakteri aşmaz; kod ve puan eki kesilmez', () => {
    expect(birthdayText(null, { name: 'Şule Öztürk', business: 'Çınar Kafe', bonus: 0, bonusUnit: 'puan' })).toBe('Iyi ki dogdun Sule! Cinar Kafe olarak dogum gununu kutlariz.');
    expect(birthdayText('Mutlu yıllar {ad}', { name: 'Ece', business: 'K', bonus: 3, bonusUnit: 'damga', giftName: 'Tatlı', giftCode: '012345' })).toBe(
      'Mutlu yillar Ece Kartina 3 damga ekledik. Hediye (Tatli) kodun: 012345, kasada soyle.',
    );
    const long = birthdayText('x'.repeat(300), { name: 'A', business: 'B', bonus: 250, bonusUnit: 'puan', giftName: 'Tatlı', giftCode: '999999' });
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith('Kartina 250 puan ekledik. Hediye (Tatli) kodun: 999999, kasada soyle.')).toBe(true);
  });
});
