import { emailVerificationMail } from '../mail/templates';
import {
  buildVerificationToken,
  codeMatches,
  hashCode,
  MAX_SENDS_PER_HOUR,
  newVerificationCode,
  newVerificationSecret,
  normalizeCode,
  parseVerificationToken,
  resendWait,
} from './email-verification';

describe('e-posta doğrulama', () => {
  it('kod 6 hanelidir ve kişiye bağlı özetlenir', () => {
    const code = newVerificationCode();
    expect(code).toMatch(/^\d{6}$/);
    const stored = hashCode('kisi-1', code);
    expect(codeMatches('kisi-1', code, stored)).toBe(true);
    expect(codeMatches('kisi-2', code, stored)).toBe(false);
    expect(codeMatches('kisi-1', code === '000000' ? '111111' : '000000', stored)).toBe(false);
  });

  it('yazılan kod boşluk ve tirelerden arındırılır, 6 hane değilse geçersizdir', () => {
    expect(normalizeCode(' 123 456 ')).toBe('123456');
    expect(normalizeCode('123-456')).toBe('123456');
    expect(normalizeCode('12345')).toBeNull();
    expect(normalizeCode('12a456')).toBeNull();
  });

  it('bağlantı jetonu kayıt ve gizli değeri taşır', () => {
    const { secret } = newVerificationSecret();
    const token = buildVerificationToken('11111111-1111-4111-8111-111111111111', secret);
    expect(parseVerificationToken(token)).toEqual({ id: '11111111-1111-4111-8111-111111111111', secret });
    expect(parseVerificationToken('bozuk')).toBeNull();
  });

  it('yeni kod için 60 saniye beklenir, saatte en fazla 5 gönderim', () => {
    const now = new Date('2026-12-11T12:00:00Z');
    const ago = (s: number) => new Date(now.getTime() - s * 1000);
    expect(resendWait([], now)).toBe(0);
    expect(resendWait([ago(10)], now)).toBe(50);
    expect(resendWait([ago(61)], now)).toBe(0);
    const five = [ago(3000), ago(2400), ago(1800), ago(1200), ago(600)];
    expect(five).toHaveLength(MAX_SENDS_PER_HOUR);
    // En eski gönderim 3000 sn önce: bir saat dolana kadar 600 sn.
    expect(resendWait(five, now)).toBe(600);
    expect(resendWait([ago(3700), ...five.slice(1)], now)).toBe(0);
  });

  it('e-posta kodu konuda ve gövdede, bağlantı düğmede', () => {
    const m = emailVerificationMail({ name: 'Ayşe', code: '482913', link: 'https://ornek.test/eposta-dogrula#x', minutes: 60 });
    expect(m.subject).toBe('E-posta doğrulama kodunuz: 482913');
    expect(m.text).toContain('482913');
    expect(m.text).toContain('https://ornek.test/eposta-dogrula#x');
    expect(m.text).toContain('60 dakika');
    expect(m.html).toContain('E-postamı doğrula');
  });
});
