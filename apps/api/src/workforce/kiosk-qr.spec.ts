import { extractQrToken, QR_STEP_SEC, signQr, stepOf, verifyQr } from './kiosk-qr';
import { formatPairingCode, kioskStatus, newDeviceToken, newPairingCode, normalizePairingCode } from './kiosk.service';

const KEY = Buffer.alloc(32, 7);
const OTHER = Buffer.alloc(32, 8);
const DEVICE = '3f6c2a1e-8b4d-4c2a-9e1f-0a1b2c3d4e5f';
const T0 = Date.UTC(2026, 11, 12, 18, 0, 0);

describe('dönen QR kodu', () => {
  it('ürettiği kodu aynı pencerede ve bir sonrakinde kabul eder', () => {
    const qr = signQr(KEY, DEVICE, T0);
    expect(verifyQr(KEY, qr.token, T0)).toEqual({ ok: true, deviceId: DEVICE, step: stepOf(T0) });
    expect(verifyQr(KEY, qr.token, T0 + QR_STEP_SEC * 1000).ok).toBe(true);
    expect(qr.refreshAt.getTime()).toBeGreaterThan(T0);
    expect(qr.expiresAt.getTime() - qr.refreshAt.getTime()).toBe(QR_STEP_SEC * 1000);
  });

  it('iki pencere geçince ve gelecekteki kodda süresi dolmuş sayar', () => {
    const qr = signQr(KEY, DEVICE, T0);
    expect(verifyQr(KEY, qr.token, T0 + 2 * QR_STEP_SEC * 1000)).toEqual({ ok: false, reason: 'EXPIRED' });
    const future = signQr(KEY, DEVICE, T0 + QR_STEP_SEC * 1000);
    expect(verifyQr(KEY, future.token, T0)).toEqual({ ok: false, reason: 'EXPIRED' });
  });

  it('başka anahtarla ya da değiştirilmiş kodu reddeder', () => {
    const qr = signQr(KEY, DEVICE, T0);
    expect(verifyQr(OTHER, qr.token, T0)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    const [v, , step, sig] = qr.token.split('.');
    const otherDevice = `${v}.11111111-2222-4333-8444-555555555555.${step}.${sig}`;
    expect(verifyQr(KEY, otherDevice, T0)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    const laterStep = `${v}.${DEVICE}.${(stepOf(T0) + 1).toString(36)}.${sig}`;
    expect(verifyQr(KEY, laterStep, T0 + QR_STEP_SEC * 1000)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(verifyQr(KEY, 'K1.x.y.z', T0)).toEqual({ ok: false, reason: 'MALFORMED' });
    expect(verifyQr(KEY, 'merhaba', T0)).toEqual({ ok: false, reason: 'MALFORMED' });
  });

  it('QR metninden kodu çıkarır', () => {
    const { token } = signQr(KEY, DEVICE, T0);
    expect(extractQrToken(token)).toBe(token);
    expect(extractQrToken(`https://ornek.test/m/qr#${token}`)).toBe(token);
    expect(extractQrToken(`https://ornek.test/m/qr?k=${encodeURIComponent(token)}`)).toBe(token);
    expect(extractQrToken('https://baska.site/')).toBeNull();
    expect(extractQrToken('x'.repeat(600))).toBeNull();
  });
});

describe('kiosk eşleştirme', () => {
  it('kod 8 karakter, karışan harfler yok; yazım farkları tolere edilir', () => {
    for (let i = 0; i < 50; i += 1) {
      const code = newPairingCode();
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
      expect(normalizePairingCode(formatPairingCode(code).toLowerCase())).toBe(code);
      expect(normalizePairingCode(` ${code.slice(0, 4)} ${code.slice(4)} `)).toBe(code);
    }
  });

  it('cihaz anahtarı önekli ve tahmin edilemez uzunlukta', () => {
    const t = newDeviceToken();
    expect(t.startsWith('ikk_')).toBe(true);
    expect(t.length).toBeGreaterThan(40);
    expect(newDeviceToken()).not.toBe(t);
  });

  it('durumu doğru söyler', () => {
    const now = Date.now();
    expect(kioskStatus({ revokedAt: new Date(), tokenHash: 'x', pairingExpiresAt: null }, now)).toBe('REVOKED');
    expect(kioskStatus({ revokedAt: null, tokenHash: 'x', pairingExpiresAt: null }, now)).toBe('PAIRED');
    expect(kioskStatus({ revokedAt: null, tokenHash: null, pairingExpiresAt: new Date(now + 1000) }, now)).toBe('PAIRING');
    expect(kioskStatus({ revokedAt: null, tokenHash: null, pairingExpiresAt: new Date(now - 1000) }, now)).toBe('NOT_PAIRED');
  });
});
