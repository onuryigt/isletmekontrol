import { buildResetToken, hashSecret, newResetSecret, parseResetToken, secretMatches } from './reset-token';

describe('parola sıfırlama jetonu', () => {
  it('oluşturulan jeton geri okunur ve gizli değer özetle eşleşir', () => {
    const { secret, secretHash } = newResetSecret();
    const id = '0b6d8a52-4c8e-4a0e-9a57-8a8b2b6f1c11';
    const parsed = parseResetToken(buildResetToken(id, secret));
    expect(parsed).toEqual({ id, secret });
    expect(secretMatches(secret, secretHash)).toBe(true);
    expect(secretMatches(secret, hashSecret('baska'))).toBe(false);
  });

  it('bozuk jetonu reddeder', () => {
    expect(parseResetToken('')).toBeNull();
    expect(parseResetToken('abc.def')).toBeNull();
    expect(parseResetToken('0b6d8a52-4c8e-4a0e-9a57-8a8b2b6f1c11.kisa')).toBeNull();
  });
});
