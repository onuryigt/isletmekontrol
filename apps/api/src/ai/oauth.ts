/**
 * Dış asistan bağlayıcıları için OAuth 2.1 yardımcıları (saf, veritabanısız).
 *
 *  - Dinamik istemci kaydı (RFC 7591) durumsuzdur: istemci kimliği, istemci
 *    adı ve izinli dönüş adreslerinin sunucu anahtarıyla imzalanmış halidir.
 *    Tablo tutulmaz; imzası tutmayan kimlik reddedilir.
 *  - Yetkilendirme kodu da imzalı ve 5 dakika geçerlidir; tek kullanımlığı
 *    bağlantı satırındaki `oauth_pending` bayrağıyla sağlanır.
 *  - Yalnız PKCE S256 kabul edilir; istemci gizlisi yoktur (public client).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const OAUTH_CLIENT_PREFIX = 'ikc_';
export const OAUTH_CODE_PREFIX = 'ikac_';
export const OAUTH_CODE_TTL_MS = 5 * 60_000;
export const MAX_REDIRECT_URIS = 5;
export const MAX_CLIENT_NAME = 80;

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url').toString('utf8');

/** İmza anahtarı: sunucu gizlisinden türetilir, başka işte kullanılmaz. */
export function oauthKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const secret = env.AI_OAUTH_SECRET || env.JWT_SECRET;
  if (!secret) throw new Error('AI_OAUTH_SECRET ya da JWT_SECRET tanımlı değil.');
  return createHash('sha256').update(`isletmekontrol:ai-oauth:v1:${secret}`).digest();
}

const sign = (key: Buffer, body: string) => b64(createHmac('sha256', key).update(body).digest());

function verifySig(key: Buffer, body: string, sig: string): boolean {
  const want = Buffer.from(sign(key, body));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Dönüş adresi: https ya da yerel makinede http; parçasız ve kullanıcı bilgisiz. */
export function redirectUriError(uri: unknown): string | null {
  if (typeof uri !== 'string' || !uri || uri.length > 500) return 'Dönüş adresi geçersiz.';
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return 'Dönüş adresi geçerli bir adres değil.';
  }
  if (u.hash) return 'Dönüş adresi parça (#) içeremez.';
  if (u.username || u.password) return 'Dönüş adresi kullanıcı bilgisi içeremez.';
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return null;
  return 'Dönüş adresi https olmalı (yalnız yerel makinede http kabul edilir).';
}

export function cleanClientName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim() : '';
  return (s || 'Adsız asistan').slice(0, MAX_CLIENT_NAME);
}

export interface OAuthClient {
  name: string;
  redirectUris: string[];
  issuedAt: number;
}

export function issueClientId(key: Buffer, client: OAuthClient): string {
  const body = b64(JSON.stringify({ n: client.name, r: client.redirectUris, t: client.issuedAt }));
  return `${OAUTH_CLIENT_PREFIX}${body}.${sign(key, `client:${body}`)}`;
}

export function readClientId(key: Buffer, clientId: unknown): OAuthClient | null {
  if (typeof clientId !== 'string' || !clientId.startsWith(OAUTH_CLIENT_PREFIX) || clientId.length > 4000) return null;
  const [body, sig] = clientId.slice(OAUTH_CLIENT_PREFIX.length).split('.');
  if (!body || !sig || !verifySig(key, `client:${body}`, sig)) return null;
  try {
    const v = JSON.parse(unb64(body)) as { n?: unknown; r?: unknown; t?: unknown };
    if (typeof v.n !== 'string' || !Array.isArray(v.r) || !v.r.every((x) => typeof x === 'string') || typeof v.t !== 'number') return null;
    return { name: v.n, redirectUris: v.r as string[], issuedAt: v.t };
  } catch {
    return null;
  }
}

export interface AuthCode {
  connectionId: string;
  accountId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  expiresAt: number;
}

const clientDigest = (clientId: string) => createHash('sha256').update(clientId).digest('base64url').slice(0, 22);

export function issueCode(key: Buffer, c: AuthCode): string {
  const body = b64(JSON.stringify({ c: c.connectionId, a: c.accountId, k: clientDigest(c.clientId), r: c.redirectUri, p: c.codeChallenge, e: c.expiresAt, n: randomBytes(8).toString('base64url') }));
  return `${OAUTH_CODE_PREFIX}${body}.${sign(key, `code:${body}`)}`;
}

export type CodeCheck = { ok: true; connectionId: string; accountId: string; codeChallenge: string } | { ok: false; reason: string };

export function readCode(key: Buffer, code: unknown, clientId: string, redirectUri: string, now: number): CodeCheck {
  if (typeof code !== 'string' || !code.startsWith(OAUTH_CODE_PREFIX) || code.length > 2000) return { ok: false, reason: 'Kod geçersiz.' };
  const [body, sig] = code.slice(OAUTH_CODE_PREFIX.length).split('.');
  if (!body || !sig || !verifySig(key, `code:${body}`, sig)) return { ok: false, reason: 'Kod geçersiz.' };
  let v: { c?: unknown; a?: unknown; k?: unknown; r?: unknown; p?: unknown; e?: unknown };
  try {
    v = JSON.parse(unb64(body));
  } catch {
    return { ok: false, reason: 'Kod geçersiz.' };
  }
  if (typeof v.e !== 'number' || v.e <= now) return { ok: false, reason: 'Kodun süresi doldu.' };
  if (v.k !== clientDigest(clientId)) return { ok: false, reason: 'Kod bu istemciye verilmedi.' };
  if (v.r !== redirectUri) return { ok: false, reason: 'Dönüş adresi kodla eşleşmiyor.' };
  if (typeof v.c !== 'string' || typeof v.a !== 'string' || typeof v.p !== 'string') return { ok: false, reason: 'Kod geçersiz.' };
  return { ok: true, connectionId: v.c, accountId: v.a, codeChallenge: v.p };
}

/** RFC 7636: S256 doğrulayıcı 43–128 karakter, yalnız izinli karakterler. */
export function pkceMatches(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const want = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const got = Buffer.from(challenge);
  return want.length === got.length && timingSafeEqual(want, got);
}

export const isChallenge = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);

/** Yönlendirme adresine sorgu parametreleri ekler (var olanları korur). */
export function withParams(uri: string, params: Record<string, string | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}
