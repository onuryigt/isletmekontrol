import { maskIban, maskTail, openField, sealField, tryOpenField } from './field-crypto';
import { ageOn, documentStatus, isValidIban, isValidTckn, nationalIdError, normalizeIban, seniority, seniorityText } from './validators';

const ENV = { PERSONNEL_DATA_KEY: 'test-personnel-key-test-personnel-key-1234' } as NodeJS.ProcessEnv;
const REF = { accountId: 'a1', ownerId: 'm1', field: 'nationalId' };

describe('özlük alanı şifreleme', () => {
  it('şifreler, açar; şifreli metinde değer geçmez', () => {
    const sealed = sealField(REF, '10000000146', ENV);
    expect(sealed.startsWith('e1.')).toBe(true);
    expect(sealed).not.toContain('10000000146');
    expect(openField(REF, sealed, ENV)).toBe('10000000146');
  });

  it('aynı değer her seferinde farklı şifrelenir', () => {
    expect(sealField(REF, 'x', ENV)).not.toBe(sealField(REF, 'x', ENV));
  });

  it('başka kişinin, başka alanın ya da başka anahtarın satırında açılmaz', () => {
    const sealed = sealField(REF, 'TR330006100519786457841326', ENV);
    expect(() => openField({ ...REF, ownerId: 'm2' }, sealed, ENV)).toThrow();
    expect(() => openField({ ...REF, field: 'iban' }, sealed, ENV)).toThrow();
    expect(() => openField({ ...REF, accountId: 'a2' }, sealed, ENV)).toThrow();
    expect(() => openField(REF, sealed, { PERSONNEL_DATA_KEY: 'baska-bir-anahtar-baska-bir-anahtar-0000' } as NodeJS.ProcessEnv)).toThrow();
    expect(tryOpenField({ ...REF, ownerId: 'm2' }, sealed, ENV)).toBeNull();
    expect(tryOpenField(REF, null, ENV)).toBeNull();
  });

  it('anahtar yoksa JWT_SECRET ayrı bağlamla kullanılır; kısa anahtar reddedilir', () => {
    const env = { JWT_SECRET: 'jwt-secret-jwt-secret-jwt-secret-1234' } as NodeJS.ProcessEnv;
    expect(openField(REF, sealField(REF, 'abc', env), env)).toBe('abc');
    expect(() => sealField(REF, 'abc', { PERSONNEL_DATA_KEY: 'kisa' } as NodeJS.ProcessEnv)).toThrow(/32/);
    expect(() => sealField(REF, 'abc', {} as NodeJS.ProcessEnv)).toThrow();
  });

  it('maskeler', () => {
    expect(maskTail('10000000146', 2)).toBe('•••••••••46');
    expect(maskTail(null, 2)).toBeNull();
    expect(maskIban('TR330006100519786457841326')).toBe('TR•• •••• •••• •••• •••• ••13 26');
    expect(maskIban('')).toBeNull();
  });
});

describe('kimlik numarası ve IBAN doğrulama', () => {
  it('T.C. kimlik numarası denetim haneleri', () => {
    expect(isValidTckn('10000000146')).toBe(true);
    expect(isValidTckn('10000000147')).toBe(false);
    expect(isValidTckn('00000000000')).toBe(false);
    expect(isValidTckn('1234567890')).toBe(false);
  });

  it('uyruğa göre kimlik numarası', () => {
    expect(nationalIdError('10000000146', 'TR')).toBeNull();
    expect(nationalIdError('10000000147', 'TR')).toMatch(/T\.C\./);
    expect(nationalIdError('10000000147', null)).toMatch(/T\.C\./);
    expect(nationalIdError('C01X00T47', 'DE')).toBeNull();
    expect(nationalIdError('ab', 'DE')).toMatch(/5-20/);
  });

  it('IBAN mod 97', () => {
    expect(isValidIban('TR33 0006 1005 1978 6457 8413 26')).toBe(true);
    expect(normalizeIban('tr33 0006 1005 1978 6457 8413 26')).toBe('TR330006100519786457841326');
    expect(isValidIban('TR330006100519786457841327')).toBe(false);
    expect(isValidIban('TR3300061005197864578413')).toBe(false);
    expect(isValidIban('DE89370400440532013000')).toBe(true);
    expect(isValidIban('merhaba')).toBe(false);
  });
});

describe('kıdem ve belge durumu', () => {
  it('kıdem yıl, ay, gün', () => {
    expect(seniority('2024-01-15', '2027-01-15')).toMatchObject({ years: 3, months: 0, days: 0 });
    expect(seniority('2026-11-30', '2027-01-15')).toMatchObject({ years: 0, months: 1, days: 16 });
    expect(seniority('2027-01-10', '2027-01-15')).toMatchObject({ years: 0, months: 0, days: 5, totalDays: 5 });
    expect(seniority('2027-02-01', '2027-01-15')).toBeNull();
    expect(seniorityText(seniority('2024-01-15', '2027-03-20'))).toBe('3 yıl 2 ay');
    expect(seniorityText(seniority('2027-01-10', '2027-01-15'))).toBe('5 gün');
    expect(seniorityText(seniority('2027-01-15', '2027-01-15'))).toBe('0 gün');
    expect(seniorityText(seniority('2026-10-15', '2027-01-15'))).toBe('3 ay');
  });

  it('yaş', () => {
    expect(ageOn('2000-06-01', '2027-05-31')).toBe(26);
    expect(ageOn('2000-06-01', '2027-06-01')).toBe(27);
  });

  it('belge durumu', () => {
    expect(documentStatus(null, 30, '2027-01-15')).toEqual({ status: 'NO_EXPIRY', daysLeft: null });
    expect(documentStatus('2027-06-01', 30, '2027-01-15').status).toBe('VALID');
    expect(documentStatus('2027-02-14', 30, '2027-01-15')).toEqual({ status: 'EXPIRING', daysLeft: 30 });
    expect(documentStatus('2027-01-15', 30, '2027-01-15')).toEqual({ status: 'EXPIRING', daysLeft: 0 });
    expect(documentStatus('2027-01-14', 30, '2027-01-15')).toEqual({ status: 'EXPIRED', daysLeft: -1 });
  });
});
