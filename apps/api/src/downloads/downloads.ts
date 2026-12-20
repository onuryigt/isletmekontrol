/**
 * İndirme merkezi: saf yardımcılar (veritabanına ve diske dokunmaz).
 *
 * Firma panelindeki "İndirme merkezi" sayfası, platform yöneticisinin
 * yayımladığı istemci sürümlerini (Windows kasa kurulumu, Android
 * uygulamaları) listeler. Bir sürüm bir market ürününe (modül ya da
 * entegrasyon anahtarı) bağlanabilir; o ürünün gerektirdiği modüller
 * hesapta çalışmıyorsa sürüm kilitli görünür ve indirme 403 döner.
 *
 * İndirme, oturum başlığı taşıyamayan tarayıcı bağlantısıyla yapılır. Bu
 * yüzden oturum açmış kişi önce kısa ömürlü, imzalı bir bağlantı ister
 * (`POST /downloads/:id/link`); bağlantı yalnız o kişiye, o hesaba ve o
 * sürüme aittir ve `LINK_TTL_SEC` saniye geçerlidir. Dosyanın kendisine
 * kimliksiz kalıcı bağlantı yoktur.
 */
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

import { marketRequirements, MARKET_INTEGRATIONS } from '../modules/market';
import { getModule, isModuleKey, type ModuleKey } from '../modules/modules';

export const DOWNLOAD_PLATFORMS = ['windows', 'android', 'ios', 'linux', 'macos'] as const;
export type DownloadPlatform = (typeof DOWNLOAD_PLATFORMS)[number];

export const PRODUCT_KEY_RE = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;
export const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$/;

/**
 * Bilinen istemciler: yönetim ekranında hazır seçenek olarak çıkar. Liste
 * kapalı değildir; yönetici yeni ürün anahtarı da girebilir.
 */
export const KNOWN_PRODUCTS: readonly { key: string; platform: DownloadPlatform; name: string; requiredSku: string | null }[] = [
  { key: 'windows-kasa', platform: 'windows', name: 'Windows kasa kurulumu', requiredSku: 'POS' },
  { key: 'android-kasa-telefonu', platform: 'android', name: 'Kasa telefonu (arayan numara)', requiredSku: 'ANDROID_CALLER_ID' },
  { key: 'android-personel', platform: 'android', name: 'Personel uygulaması', requiredSku: null },
];

/** Gereken ürün anahtarı geçerli mi (modül ya da market entegrasyonu). */
export function isKnownSku(sku: string): boolean {
  return marketRequirements(sku) !== null;
}

/** Ürünün görünen adı ("Bu uygulama X modülüyle gelir" metni için). */
export function skuLabel(sku: string): string {
  return getModule(sku)?.label ?? MARKET_INTEGRATIONS.find((i) => i.key === sku)?.label ?? sku;
}

/**
 * Hesapta gereken ürünün bütün modülleri çalışıyor mu? `null` = gereksinim yok.
 * Entegrasyonlar şube bazında kurulur; indirme için hesabın o entegrasyonun
 * modüllerine sahip olması yeter.
 */
export function skuAllowed(sku: string | null, moduleEnabled: (m: ModuleKey) => boolean): boolean {
  if (!sku) return true;
  const required = marketRequirements(sku);
  if (!required) return false;
  return required.every((m) => isModuleKey(m) && moduleEnabled(m));
}

// ---------------------------------------------------------------------------
// Dosya türü ve adı
// ---------------------------------------------------------------------------

export const DOWNLOAD_EXTENSIONS = {
  zip: 'application/zip',
  apk: 'application/vnd.android.package-archive',
  exe: 'application/vnd.microsoft.portable-executable',
  msi: 'application/x-msi',
} as const;
export type DownloadExt = keyof typeof DOWNLOAD_EXTENSIONS;

const MB = 1024 * 1024;
/** En büyük dosya: varsayılan 200 MB; `DOWNLOAD_MAX_MB` ile 1–1024 arası değişir. */
export function maxDownloadBytes(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.DOWNLOAD_MAX_MB ?? '');
  return Number.isFinite(n) && n >= 1 && n <= 1024 ? Math.round(n * MB) : 200 * MB;
}

/**
 * Yönetici verdiği dosya adını yalnızca indirme adı olarak kullanır; diskte
 * hiç kullanılmaz. Yol ayırıcı, denetim karakteri ve tırnak atılır; uzantı
 * izinli listede olmalı.
 */
export function safeFileName(input: string): { name: string; ext: DownloadExt } | null {
  const base = String(input ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base.normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '').replace(/\s+/g, '-').replace(/^[.-]+/, '').slice(-120);
  const m = /\.([A-Za-z0-9]+)$/.exec(cleaned);
  const ext = m?.[1].toLowerCase();
  if (!ext || !(ext in DOWNLOAD_EXTENSIONS) || cleaned.length <= ext.length + 1) return null;
  return { name: cleaned, ext: ext as DownloadExt };
}

/** Dosyanın ilk baytları uzantısıyla uyuşuyor mu. */
export function magicMatches(ext: DownloadExt, head: Buffer): boolean {
  if (ext === 'zip' || ext === 'apk') return head.length >= 4 && head.readUInt32BE(0) === 0x504b0304;
  if (ext === 'exe') return head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a;
  return head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
}

/** İndirme başlığı: ASCII yedek ad ve UTF-8 adı birlikte. */
export function contentDisposition(name: string): string {
  const ascii = name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\;]/g, '') || 'indirme';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// ---------------------------------------------------------------------------
// Kısa ömürlü indirme bağlantısı
// ---------------------------------------------------------------------------

/** İndirme bağlantısının ömrü (saniye). */
export const LINK_TTL_SEC = 120;
const LINK_VERSION = 'D1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `JWT_SECRET`'tan türetilen ayrı anahtar; oturum jetonlarıyla karışmaz. */
export function linkKeyFromEnv(env: NodeJS.ProcessEnv = process.env): Buffer {
  const base = env.JWT_SECRET;
  if (!base || base.length < 32) throw new Error('JWT_SECRET en az 32 karakter olmalı.');
  return Buffer.from(hkdfSync('sha256', base, 'isletme-indirme', 'download-link', 32));
}

export interface DownloadLinkClaims {
  releaseId: string;
  accountId: string;
  userId: string;
  /** Bitiş anı (saniye, Unix). */
  exp: number;
}

function sig(key: Buffer, payload: string): string {
  return createHmac('sha256', key).update(payload).digest().subarray(0, 18).toString('base64url');
}

export function signDownloadLink(key: Buffer, c: DownloadLinkClaims): string {
  const payload = `${LINK_VERSION}.${c.releaseId}.${c.accountId}.${c.userId}.${c.exp.toString(36)}`;
  return `${payload}.${sig(key, payload)}`;
}

export type LinkVerify = { ok: true; claims: DownloadLinkClaims } | { ok: false; reason: 'MALFORMED' | 'BAD_SIGNATURE' | 'EXPIRED' };

export function verifyDownloadLink(key: Buffer, token: string, nowMs: number): LinkVerify {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 6 || parts[0] !== LINK_VERSION) return { ok: false, reason: 'MALFORMED' };
  const [, releaseId, accountId, userId, exp36, given] = parts;
  if (![releaseId, accountId, userId].every((id) => UUID.test(id)) || !/^[0-9a-z]{1,10}$/.test(exp36)) return { ok: false, reason: 'MALFORMED' };
  const expected = Buffer.from(sig(key, parts.slice(0, 5).join('.')));
  const actual = Buffer.from(given);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return { ok: false, reason: 'BAD_SIGNATURE' };
  const exp = parseInt(exp36, 36);
  if (!(exp * 1000 > nowMs)) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, claims: { releaseId, accountId, userId, exp } };
}
