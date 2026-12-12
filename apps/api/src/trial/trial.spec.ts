import { effectiveAccountState } from '../billing/account-state';
import { DisabledSmsSender, smsSenderFromEnv } from '../phone/sms';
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

  it('telefon doğrulama varsayılan olarak kapalı; bilinmeyen sürücü reddedilir', () => {
    const v = smsSenderFromEnv({});
    expect(v).toBeInstanceOf(DisabledSmsSender);
    expect(v.enabled).toBe(false);
    // 4. aşamadaki eski ad hâlâ okunur.
    expect(smsSenderFromEnv({ PHONE_VERIFY_DRIVER: 'none' }).enabled).toBe(false);
    expect(() => smsSenderFromEnv({ SMS_DRIVER: 'sms' })).toThrow(/SMS_DRIVER/);
  });
});
