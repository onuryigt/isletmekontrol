import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from 'node:crypto';

import { allowedEndpoint, encryptPayload, generatePushKeys, vapidHeader } from './web-push';

const hmac = (k: Buffer, d: Buffer) => createHmac('sha256', k).update(d).digest();

/** Tarayıcının yaptığını yapar: RFC 8291 iletisini abonelik anahtarıyla çözer. */
function decrypt(body: Buffer, ua: ReturnType<typeof createECDH>, authSecret: Buffer) {
  const salt = body.subarray(0, 16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const cipher = body.subarray(21 + idlen);
  const shared = ua.computeSecret(asPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

describe('tarayıcı bildirimi (web push)', () => {
  it('ileti abonelik anahtarıyla çözülür (RFC 8291)', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const target = { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') };
    const body = encryptPayload(target, JSON.stringify({ title: 'Hediye puan geldi', body: 'Çay bizden' }));
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(JSON.parse(decrypt(body, ua, auth))).toEqual({ title: 'Hediye puan geldi', body: 'Çay bizden' });
  });

  it('VAPID imzası hesabın açık anahtarıyla doğrulanır; hedef servisin kökü', () => {
    const keys = generatePushKeys();
    const raw = Buffer.from(keys.publicKey, 'base64url');
    expect(raw).toHaveLength(65);
    const header = vapidHeader(keys, 'https://fcm.googleapis.com/fcm/send/abc', 'mailto:x@example.com', 1_700_000_000_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(m[4]).toBe(keys.publicKey);
    const claims = JSON.parse(Buffer.from(m[2]!, 'base64url').toString());
    expect(claims).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_700_000_000 + 12 * 3600, sub: 'mailto:x@example.com' });
    const jwk = { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') };
    const ok = verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3]!, 'base64url'));
    expect(ok).toBe(true);
  });

  it('yalnız bilinen bildirim servislerine gönderilir', () => {
    expect(allowedEndpoint('https://fcm.googleapis.com/fcm/send/x')).toBe(true);
    expect(allowedEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(allowedEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(allowedEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(allowedEndpoint('https://169.254.169.254/latest')).toBe(false);
    expect(allowedEndpoint('https://evil.example.com/fcm.googleapis.com')).toBe(false);
    expect(allowedEndpoint('https://fcm.googleapis.com:8443/x')).toBe(false);
  });
});
