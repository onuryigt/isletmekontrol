/**
 * Yerel merkez imzaları (docs/pos-cevrimdisi.md §23.6). Saf fonksiyonlar;
 * kasa (C#) ve satış ekranı (WebCrypto) aynı sonucu üretmelidir.
 *
 * - Şube başına her dönemde iki ayrı 32 baytlık sır:
 *   - taşıma sırrı (`secret`): ana kasa bilir; yerel ağ isteklerinin imzası;
 *   - işlem sırrı (`opSecret`): yalnız bulutta, hiçbir cihaza gitmez.
 * - Cihaz anahtarı (taşıma): `HMAC-SHA256(secret, "dev:" + terminalId)`.
 * - İşlem anahtarı: `opKey = HMAC-SHA256(opSecret, "op:" + terminalId)`.
 *   Her cihaz yalnız kendi `opKey`'ini alır; ana kasa başka cihazın
 *   `opKey`'ini türetemez. Anahtarlar ham 32 bayttır, dağıtımda base64url;
 *   terminal kimliği küçük harfle.
 * - İşlem imzası: `base64url(HMAC-SHA256(opKey, ileti))`,
 *   ileti = `opId|ticketId|kind|membershipId|sha256hex(kanonik gövde)`
 *   (kimlikler küçük harf).
 * - Kanonik gövde: işlemin `body` nesnesinden zarf alanları
 *   (`SIG_ENVELOPE_FIELDS`, ana kasa ya da eşitleyici değiştirebilir)
 *   çıkarılır, anahtarlar her düzeyde sıralanır, boşluksuz JSON yazılır;
 *   `undefined` alan yazılmaz, dizi sırası korunur. Sunucunun `tmp-…`
 *   kalem kimliğine verdiği gerçek kimlik, imzalanırken bilinen `tmp-…`
 *   değerine geri çevrilerek hesaplanır (`origin.lines`).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Ana kasanın sabit kapısı (§23.3); ana kasa başka kapı bildirmediyse. */
export const HUB_DEFAULT_PORT = 47820;
/** İmzaya girmeyen üst düzey gövde alanları. */
export const SIG_ENVELOPE_FIELDS = ['clientOpId', 'version', 'offline', 'clientAt', 'localPrinted', 'tempNumber'] as const;
/** Geçici kalem kimliği: `tmp-<ekleme opId>` ya da `tmp-<ekleme opId>-<k>` (k: eklemenin k'ıncı kalemi; yoksa 0). */
export const TMP_LINE = /^tmp-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-(\d{1,3}))?$/i;

export const newHubSecret = () => randomBytes(32);

/** Taşıma (yerel ağ isteği) anahtarı; işlem imzası için kullanılmaz. */
export function deviceKey(secret: Buffer, terminalId: string): Buffer {
  return createHmac('sha256', secret).update('dev:' + terminalId.toLowerCase()).digest();
}

/** İşlem imzası anahtarı; `opSecret` yalnız bulutta durur. */
export function opKey(opSecret: Buffer, terminalId: string): Buffer {
  return createHmac('sha256', opSecret).update('op:' + terminalId.toLowerCase()).digest();
}

/** Anahtarları sıralı, boşluksuz JSON. */
export function canonicalJson(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return '[' + v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',') + ']';
  switch (typeof v) {
    case 'string':
    case 'boolean':
      return JSON.stringify(v);
    case 'number':
      if (!Number.isFinite(v)) throw new Error('Kanonik gövdede sonlu olmayan sayı.');
      return JSON.stringify(v);
    case 'object': {
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(o[k])).join(',') + '}';
    }
    default:
      throw new Error('Kanonik gövdede desteklenmeyen değer.');
  }
}

/** Gerçek kimlikleri imza anındaki `tmp-…` değerlerine çevirir (her düzeyde, tam eşleşme). */
export function restoreTmp(v: unknown, map: ReadonlyMap<string, string>): unknown {
  if (!map.size) return v;
  if (typeof v === 'string') return map.get(v.toLowerCase()) ?? v;
  if (Array.isArray(v)) return v.map((x) => restoreTmp(x, map));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, restoreTmp(x, map)]));
  return v;
}

export function signedBody(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body };
  for (const k of SIG_ENVELOPE_FIELDS) delete out[k];
  return out;
}

export interface OpToSign {
  opId: string;
  ticketId: string;
  kind: 'OPEN' | 'COMMAND';
  membershipId: string;
  body: Record<string, unknown>;
}

export function opMessage(op: OpToSign): string {
  const digest = createHash('sha256').update(canonicalJson(signedBody(op.body)), 'utf8').digest('hex');
  return [op.opId.toLowerCase(), op.ticketId.toLowerCase(), op.kind, op.membershipId.toLowerCase(), digest].join('|');
}

export function signOp(key: Buffer, op: OpToSign): string {
  return createHmac('sha256', key).update(opMessage(op), 'utf8').digest('base64url');
}

/** Zamanlamaya dayanıklı karşılaştırma. */
export function sigMatches(key: Buffer, op: OpToSign, sig: string): boolean {
  const want = createHmac('sha256', key).update(opMessage(op), 'utf8').digest();
  let got: Buffer;
  try {
    got = Buffer.from(sig, 'base64url');
  } catch {
    return false;
  }
  return got.length === want.length && timingSafeEqual(got, want);
}

const PRIVATE_V4 = /^(?:10\.(?:\d{1,3}\.){2}\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})$/;

/** Yalnız özel ağ IPv4 adresleri (10/8, 172.16/12, 192.168/16). */
export function isPrivateIpv4(s: string): boolean {
  return PRIVATE_V4.test(s) && s.split('.').every((p) => Number(p) <= 255 && String(Number(p)) === p);
}

export interface HubReport {
  addresses: string[];
  port: number | null;
  epoch: number | null;
}

/** Köprü `hello` yeteneğindeki `hub` alanı; yoksa ya da nesne değilse null. */
export function parseHubReport(raw: unknown): HubReport | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const list = Array.isArray(o.addresses) ? o.addresses : [];
  const addresses = [...new Set(list.filter((a): a is string => typeof a === 'string' && a.length <= 15 && isPrivateIpv4(a)))].slice(0, 8);
  const port = Number.isInteger(o.port) && (o.port as number) >= 1024 && (o.port as number) <= 65535 ? (o.port as number) : null;
  const epoch = Number.isInteger(o.epoch) && (o.epoch as number) >= 0 ? (o.epoch as number) : null;
  return { addresses, port, epoch };
}
