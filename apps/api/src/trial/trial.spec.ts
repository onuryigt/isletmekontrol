import { effectiveAccountState } from '../billing/account-state';
import { NoPhoneVerifier, phoneVerifierFromEnv } from './phone-verifier';
import { claimHash, normalizePhone, normalizeTaxId } from './trial';

describe('deneme sınırı yardımcıları', () => {
  it('telefonun farklı yazımları aynı değere iner', () => {
    const forms = ['05321234567', '0532 123 45 67', '5321234567', '+90 532 123 45 67', '905321234567', '00905321234567'];
    expect(new Set(forms.map(normalizePhone))).toEqual(new Set(['905321234567']));
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
  });

  it('vergi numarası yalnızca rakamlarla karşılaştırılır', () => {
    expect(normalizeTaxId(' 1234567890 ')).toBe('1234567890');
    expect(normalizeTaxId('123')).toBeNull();
  });

  it('özet türe göre ayrışır', () => {
    expect(claimHash('PHONE', '905321234567')).not.toBe(claimHash('TAX_ID', '905321234567'));
    expect(claimHash('PHONE', '905321234567')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('denemesiz hesap süresi dolunca TRIAL_NOT_AVAILABLE nedeniyle salt okunur', () => {
    const now = new Date('2026-12-11T12:00:00Z');
    const base = { status: 'TRIAL', trialEndsAt: now, accessEndsAt: null };
    expect(effectiveAccountState({ ...base, trialDeniedReason: 'PHONE_USED' }, now)).toEqual({ status: 'READ_ONLY', reason: 'TRIAL_NOT_AVAILABLE' });
    expect(effectiveAccountState({ ...base, trialDeniedReason: null }, now)).toEqual({ status: 'READ_ONLY', reason: 'TRIAL_ENDED' });
  });

  it('telefon doğrulama varsayılan olarak kapalı; bilinmeyen sürücü reddedilir', async () => {
    const v = phoneVerifierFromEnv('none');
    expect(v).toBeInstanceOf(NoPhoneVerifier);
    expect(v.enabled).toBe(false);
    await expect(v.assertVerified('05321234567')).resolves.toBeUndefined();
    expect(() => phoneVerifierFromEnv('sms')).toThrow(/PHONE_VERIFY_DRIVER/);
  });
});
