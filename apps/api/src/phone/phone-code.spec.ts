import { asciiOnly, codeHash, codeMatches, codeMessage, isTurkishMobile, newPhoneCode, normalizePhoneCode, PHONE_WINDOWS, phoneHash, windowWait } from './phone-code';
import { normalizePhone } from '../trial/trial';

describe('telefon doğrulama yardımcıları', () => {
  it('kod 6 haneli ve kayda bağlı özetlenir', () => {
    for (let i = 0; i < 50; i++) expect(newPhoneCode()).toMatch(/^\d{6}$/);
    const h = codeHash('kayit-1', '123456');
    expect(codeMatches('kayit-1', '123456', h)).toBe(true);
    expect(codeMatches('kayit-1', '123457', h)).toBe(false);
    expect(codeMatches('kayit-2', '123456', h)).toBe(false);
  });

  it('yazılan kod sadeleşir; 6 hane değilse geçersiz', () => {
    expect(normalizePhoneCode(' 123 456 ')).toBe('123456');
    expect(normalizePhoneCode('123-456')).toBe('123456');
    expect(normalizePhoneCode('12345')).toBeNull();
    expect(normalizePhoneCode(undefined)).toBeNull();
  });

  it('yalnızca Türkiye cep telefonu kabul edilir', () => {
    expect(isTurkishMobile(normalizePhone('0532 123 45 67'))).toBe(true);
    expect(isTurkishMobile(normalizePhone('+90 532 123 45 67'))).toBe(true);
    expect(isTurkishMobile(normalizePhone('0212 123 45 67'))).toBe(false); // sabit hat
    expect(isTurkishMobile(normalizePhone('+44 7700 900123'))).toBe(false); // yurt dışı
    expect(isTurkishMobile(normalizePhone('+1 900 555 0100'))).toBe(false);
    expect(isTurkishMobile(null)).toBe(false);
  });

  it('numara özeti numarayı içermez ve yazımdan bağımsızdır', () => {
    const a = phoneHash(normalizePhone('0532 123 45 67')!);
    expect(a).toBe(phoneHash(normalizePhone('+905321234567')!));
    expect(a).not.toContain('5321234567');
  });

  it('gönderim sınırı: 60 sn ara, saatte 5, günde 10', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    const ago = (sec: number) => new Date(now.getTime() - sec * 1000);
    expect(windowWait([], now, PHONE_WINDOWS, 60)).toBe(0);
    expect(windowWait([ago(20)], now, PHONE_WINDOWS, 60)).toBe(40);
    expect(windowWait([ago(61)], now, PHONE_WINDOWS, 60)).toBe(0);
    // Son bir saatte 5 gönderim: en eskisi saatten düşünce açılır.
    const five = [ago(3000), ago(2400), ago(1800), ago(1200), ago(600)];
    expect(windowWait(five, now, PHONE_WINDOWS, 60)).toBe(600);
    // Günde 10.
    const ten = Array.from({ length: 10 }, (_, i) => ago(4000 + i * 3600));
    expect(windowWait(ten, now, PHONE_WINDOWS, 60)).toBe(86400 - (4000 + 9 * 3600));
  });

  it('SMS metni Türkçe karaktersiz, 160 karakterin altında ve kodu içerir', () => {
    expect(asciiOnly('İşletme Kontrol Ğüçö')).toBe('Isletme Kontrol Guco');
    const text = codeMessage('042517', 'Çok Uzun Bir Ürün Adı Şöyle Böyle Ğğğğğğğğğğğğğğğğğğğğğğğğ');
    expect(text).toContain('042517');
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).toMatch(/^[\x20-\x7E]+$/);
  });
});
