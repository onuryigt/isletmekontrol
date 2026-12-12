import { base32Decode, base32Encode, hotp, openSecret, otpauthUri, sealSecret, totpCode, verifyTotp } from './totp';

// RFC 6238 ek B: SHA-1 anahtarı "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP', () => {
  it('base32 gidip gelir', () => {
    const buf = Buffer.from('merhaba dünya');
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
    expect(base32Encode(Buffer.from('12345678901234567890'))).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('RFC 4226 HOTP test değerleri', () => {
    const secret = Buffer.from('12345678901234567890');
    expect(['755224', '287082', '359152', '969429', '338314'].map((_, i) => hotp(secret, i))).toEqual([
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
    ]);
  });

  it('RFC 6238 TOTP test değerleri (son 6 hane)', () => {
    expect(totpCode(RFC_SECRET, new Date(59 * 1000))).toBe('287082');
    expect(totpCode(RFC_SECRET, new Date(1111111109 * 1000))).toBe('081804');
    expect(totpCode(RFC_SECRET, new Date(1234567890 * 1000))).toBe('005924');
    expect(totpCode(RFC_SECRET, new Date(2000000000 * 1000))).toBe('279037');
  });

  it('bir adım kaymayı kabul eder, daha fazlasını etmez; aynı kodu ikinci kez kabul etmez', () => {
    const now = new Date(1_800_000_000_000);
    const prev = totpCode(RFC_SECRET, new Date(now.getTime() - 30_000));
    const old = totpCode(RFC_SECRET, new Date(now.getTime() - 90_000));
    expect(verifyTotp(RFC_SECRET, prev, { now })).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, old, { now })).toBeNull();
    const step = verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now), { now });
    expect(step).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now), { now, lastStep: step })).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abc123', { now })).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', { now })).toBeNull();
  });

  it('anahtar şifreli saklanır ve açılır; başka anahtarla açılmaz', () => {
    const env = { JWT_SECRET: 'x'.repeat(40) } as NodeJS.ProcessEnv;
    const sealed = sealSecret(RFC_SECRET, env);
    expect(sealed).not.toContain(RFC_SECRET);
    expect(openSecret(sealed, env)).toBe(RFC_SECRET);
    expect(() => openSecret(sealed, { JWT_SECRET: 'y'.repeat(40) } as NodeJS.ProcessEnv)).toThrow();
    expect(() => sealSecret('a', { PLATFORM_2FA_KEY: 'kisa' } as NodeJS.ProcessEnv)).toThrow(/32/);
  });

  it('doğrulayıcı uygulama adresi', () => {
    expect(otpauthUri('ABC', 'onur@ornek.test', 'İşletme Kontrol')).toBe(
      'otpauth://totp/%C4%B0%C5%9Fletme%20Kontrol:onur%40ornek.test?secret=ABC&issuer=%C4%B0%C5%9Fletme%20Kontrol&algorithm=SHA1&digits=6&period=30',
    );
  });
});
