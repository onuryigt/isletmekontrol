import { backupCodesLeft, codeKind, deviceTokenHash, generateBackupCodes, matchBackupCode, newDeviceToken, normalizeBackupCode } from './two-factor';

describe('iki adımlı doğrulama yardımcıları (G10)', () => {
  it('yedek kodlar: 10 farklı kod, yalnız özet saklanır, karışan harf yok', () => {
    const { codes, stored } = generateBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}$/);
    expect(JSON.stringify(stored)).not.toContain(normalizeBackupCode(codes[0]));
    expect(backupCodesLeft(stored)).toBe(10);
  });

  it('eşleşme büyük harf, boşluk ve tireden bağımsız; kullanılmış kod geçmez', () => {
    const { codes, stored } = generateBackupCodes(3);
    const i = matchBackupCode(stored, ` ${codes[1].toUpperCase().replace('-', ' ')} `);
    expect(i).toBe(1);
    stored[1].usedAt = new Date().toISOString();
    expect(matchBackupCode(stored, codes[1])).toBe(-1);
    expect(backupCodesLeft(stored)).toBe(2);
    expect(matchBackupCode(stored, 'yanlis-kod')).toBe(-1);
    expect(matchBackupCode(null, codes[0])).toBe(-1);
  });

  it('kod türü: 6 rakam TOTP, 8 harf-rakam yedek kod', () => {
    expect(codeKind('123 456')).toBe('TOTP');
    expect(codeKind('abcd-ef23')).toBe('BACKUP');
    expect(codeKind('12345')).toBeNull();
    expect(codeKind('')).toBeNull();
  });

  it('cihaz jetonu rastgele, saklanan özetle eşleşir', () => {
    const a = newDeviceToken();
    const b = newDeviceToken();
    expect(a.token).not.toBe(b.token);
    expect(a.token).toMatch(/^tdv_/);
    expect(deviceTokenHash(a.token)).toBe(a.hash);
    expect(a.hash).not.toContain(a.token.slice(4));
  });
});
