/**
 * Tarayıcı bildirimi (Web Push) gönderimi; dış hesap ve dış paket yok.
 *
 * - Anahtarlar (VAPID, P-256) hesap başına sunucuda üretilir ve saklanır.
 * - İleti RFC 8291 (aes128gcm) ile tarayıcının aboneliğindeki anahtara
 *   şifrelenir; kimlik RFC 8292 (VAPID, ES256 imzalı JWT) ile verilir.
 * - Gönderim tarayıcının bildirim servisine (Google, Mozilla, Apple, Microsoft)
 *   doğrudan HTTPS isteğidir. Abonelik adresi bu servislerin dışındaysa
 *   reddedilir (sunucunun keyfi adrese istek atmaması için).
 */
import { type ECDH, createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

export const MOBILE_PUSH_SENDER = Symbol('MOBILE_PUSH_SENDER');

export interface PushKeys {
  /** Ham açık anahtar (65 bayt, 0x04 ile başlar), base64url. */
  publicKey: string;
  /** PKCS#8 DER, base64url. */
  privateKey: string;
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushResult {
  ok: boolean;
  /** Servis aboneliği bilmiyor (404/410): abonelik kapatılmalı. */
  gone?: boolean;
  status?: number;
  error?: string;
}

export interface PushSender {
  readonly driver: string;
  send(keys: PushKeys, target: PushTarget, payload: string): Promise<PushResult>;
}

const b64u = (b: Buffer) => b.toString('base64url');
const fromB64u = (s: string) => Buffer.from(s, 'base64url');

export function generatePushKeys(): PushKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), fromB64u(jwk.x!), fromB64u(jwk.y!)]);
  return { publicKey: b64u(raw), privateKey: b64u(privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer) };
}

/** Bildirim servisleri: abonelik adresi bunlardan birinde olmalı. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/, /^android\.googleapis\.com$/];

export function allowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

/** VAPID başlığı: `vapid t=<jwt>, k=<açık anahtar>`. */
export function vapidHeader(keys: PushKeys, endpoint: string, subject: string, now = Date.now()): string {
  const aud = new URL(endpoint).origin;
  const header = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = createPrivateKey({ key: fromB64u(keys.privateKey), format: 'der', type: 'pkcs8' });
  const signature = sign('sha256', Buffer.from(header + '.' + claims), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${keys.publicKey}`;
}

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();

/** RFC 8291: iletiyi aboneliğin anahtarına şifreler (tek kayıt, aes128gcm). */
export function encryptPayload(target: Pick<PushTarget, 'p256dh' | 'auth'>, payload: string, salt = randomBytes(16), given?: ECDH) {
  const uaPublic = fromB64u(target.p256dh);
  const authSecret = fromB64u(target.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length < 16) throw new Error('Abonelik anahtarı geçersiz.');
  const ecdh = given ?? createECDH('prime256v1');
  if (!given) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload, 'utf8'), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** Gerçek gönderim: bildirim servisine HTTPS isteği. */
export class HttpPushSender implements PushSender {
  readonly driver = 'http';
  constructor(private readonly subject = process.env.MOBILE_PUSH_SUBJECT || 'mailto:bildirim@isletmekontrol.local') {}

  async send(keys: PushKeys, target: PushTarget, payload: string): Promise<PushResult> {
    if (!allowedEndpoint(target.endpoint)) return { ok: false, gone: true, error: 'Bildirim servisi tanınmıyor.' };
    try {
      const res = await fetch(target.endpoint, {
        method: 'POST',
        headers: {
          Authorization: vapidHeader(keys, target.endpoint, this.subject),
          TTL: '86400',
          Urgency: 'normal',
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
        },
        body: new Uint8Array(encryptPayload(target, payload)),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404 || res.status === 410) return { ok: false, gone: true, status: res.status, error: 'Abonelik sona ermiş.' };
      return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: `Servis ${res.status} döndü.` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Gönderilemedi.' };
    }
  }
}

/** Testler: şifreli iletiyi üretir, ağa çıkmaz; gönderilenleri bellekte tutar. */
export class MemoryPushSender implements PushSender {
  readonly driver = 'memory';
  readonly sent: { target: PushTarget; payload: string; body: Buffer; authorization: string }[] = [];
  /** Bu adreslere gönderim "abonelik bitti" döner. */
  readonly gone = new Set<string>();

  async send(keys: PushKeys, target: PushTarget, payload: string): Promise<PushResult> {
    if (this.gone.has(target.endpoint)) return { ok: false, gone: true, status: 410, error: 'Abonelik sona ermiş.' };
    this.sent.push({ target, payload, body: encryptPayload(target, payload), authorization: vapidHeader(keys, target.endpoint, 'mailto:test@example.com') });
    return { ok: true, status: 201 };
  }
}

export function pushSenderFromEnv(env: NodeJS.ProcessEnv = process.env): PushSender {
  return env.MOBILE_PUSH_DRIVER === 'memory' || (env.NODE_ENV === 'test' && env.MOBILE_PUSH_DRIVER !== 'http') ? new MemoryPushSender() : new HttpPushSender();
}
