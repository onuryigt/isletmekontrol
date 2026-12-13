import { extractQrToken, matchesNumericCode, numericCode, QR_STEP_SEC, signQr, stepOf, verifyQr } from './kiosk-qr';
import { formatPairingCode, kioskStatus, newDeviceToken, newPairingCode, normalizePairingCode } from './kiosk.service';

const KEY = Buffer.alloc(32, 7);
const OTHER = Buffer.alloc(32, 8);
const DEVICE = '3f6c2a1e-8b4d-4c2a-9e1f-0a1b2c3d4e5f';
const T0 = Date.UTC(2026, 11, 12, 18, 0, 0);

describe('dönen QR kodu', () => {
  it('ürettiği kodu aynı pencerede ve bir sonrakinde kabul eder', () => {
    const qr = signQr(KEY, DEVICE, T0);
    expect(verifyQr(KEY, qr.token, T0)).toEqual({ ok: true, deviceId: DEVICE, step: stepOf(T0), mode: 'shift' });
    // 41. aşama: mola kipinin kodu ayrı imzalanır; giriş-çıkış kodu mola kodu yerine geçmez.
    const brk = signQr(KEY, DEVICE, T0, 'break');
    expect(brk.token.startsWith('M1.')).toBe(true);
    expect(verifyQr(KEY, brk.token, T0)).toEqual({ ok: true, deviceId: DEVICE, step: stepOf(T0), mode: 'break' });
    expect(verifyQr(KEY, `M1.${qr.token.slice(3)}`, T0)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    // Dört haneli sayısal kod: aynı pencere ve bir önceki kabul edilir, kipler birbirinin kodunu kabul etmez.
    const code = numericCode(KEY, DEVICE, stepOf(T0));
    expect(code).toMatch(/^\d{4}$/);
    expect(matchesNumericCode(KEY, DEVICE, code, T0)).toBe(true);
    expect(matchesNumericCode(KEY, DEVICE, code, T0 + QR_STEP_SEC * 1000)).toBe(true);
    expect(matchesNumericCode(KEY, DEVICE, numericCode(KEY, DEVICE, stepOf(T0), 'break'), T0, 'break')).toBe(true);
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

describe('41. aşama: mola modu, sayısal kod, onay bileti', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const qr = require('./kiosk-qr') as typeof import('./kiosk-qr');
  const key = qr.qrKeyFromEnv({ JWT_SECRET: 'test-secret-test-secret-test-secret-1234' } as NodeJS.ProcessEnv);
  const device = '11111111-2222-4333-8444-555555555555';
  const now = Date.UTC(2027, 0, 18, 9, 0, 5);

  it('mola kodu ayrı önekle imzalanır ve modu taşır', () => {
    const shift = qr.signQr(key, device, now);
    const brk = qr.signQr(key, device, now, 'break');
    expect(shift.token.startsWith('K1.')).toBe(true);
    expect(brk.token.startsWith('M1.')).toBe(true);
    expect(qr.verifyQr(key, shift.token, now)).toMatchObject({ ok: true, mode: 'shift' });
    expect(qr.verifyQr(key, brk.token, now)).toMatchObject({ ok: true, mode: 'break' });
    // Öneki değiştirmek imzayı bozar: giriş-çıkış kodu mola kodu yapılamaz.
    expect(qr.verifyQr(key, shift.token.replace(/^K1/, 'M1'), now)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(qr.extractQrToken(`https://ornek.test/m/qr#${brk.token}`)).toBe(brk.token);
  });

  it('sayısal kod dört hanelidir, pencereyle döner, bir önceki pencere de kabul edilir', () => {
    const step = qr.stepOf(now);
    const code = qr.numericCode(key, device, step);
    expect(code).toMatch(/^\d{4}$/);
    expect(qr.numericCode(key, device, step, 'break')).toMatch(/^\d{4}$/);
    expect(qr.matchesNumericCode(key, device, code, now)).toBe(true);
    expect(qr.matchesNumericCode(key, device, code, now + qr.QR_STEP_SEC * 1000)).toBe(true);
    expect(qr.matchesNumericCode(key, device, code, now + 3 * qr.QR_STEP_SEC * 1000)).toBe(false);
    // Çok sayıda pencerede kodlar tekrar etmeyecek kadar dağılır.
    const seen = new Set(Array.from({ length: 200 }, (_, i) => qr.numericCode(key, device, step + i)));
    expect(seen.size).toBeGreaterThan(150);
  });

  it('onay bileti kişiye ve kioska bağlıdır, üç dakika geçerlidir', () => {
    const ticket = qr.signConfirmTicket(key, 'uye-1', device, now);
    expect(qr.verifyConfirmTicket(key, ticket, 'uye-1', now + 60_000)).toEqual({ ok: true, deviceId: device });
    expect(qr.verifyConfirmTicket(key, ticket, 'uye-2', now)).toEqual({ ok: false });
    expect(qr.verifyConfirmTicket(key, ticket, 'uye-1', now + qr.CONFIRM_TICKET_TTL_MS + 1)).toEqual({ ok: false });
    expect(qr.verifyConfirmTicket(key, 'T1.x.y.z', 'uye-1', now)).toEqual({ ok: false });
  });
});
