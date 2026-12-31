/** Misafirin rezervasyon sayfası ve kendi isteği için imzalı bağlantılar. Menü bağlantısının imzasıyla karışmaz. */
import { ForbiddenException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { tmsg } from '../../i18n/msg';
import { appUrl } from '../../mail/mail';

type Kind = 'sayfa' | 'istek';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function sign(kind: Kind, ids: string[]) {
  const key = process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new Error('Rezervasyon bağlantısının imzası için sunucu anahtarı gerekli.');
  return [...ids, createHmac('sha256', key).update(`pos-reservation-${kind}:${ids.join('.')}`).digest('base64url')].join('.');
}
function read(kind: Kind, raw: string, count: number): string[] {
  const ids = raw.length <= 200 ? raw.split('.').slice(0, -1) : [];
  if (ids.length === count && ids.every((id) => UUID.test(id))) {
    const expected = Buffer.from(sign(kind, ids));
    if (expected.length === Buffer.byteLength(raw) && timingSafeEqual(expected, Buffer.from(raw))) return ids;
  }
  throw new ForbiddenException({ statusCode: 403, code: 'RESERVATION_LINK_INVALID', message: tmsg('Rezervasyon bağlantısı geçersiz.') });
}

export const pageToken = (accountId: string, branchId: string) => sign('sayfa', [accountId, branchId]);
export const pageUrl = (accountId: string, branchId: string) => `${appUrl()}/rezervasyon/${pageToken(accountId, branchId)}`;
/** Kapıya asılan karekodun adresi: misafir bekleme listesine kendisi girer. */
export const queueUrl = (accountId: string, branchId: string) => `${appUrl()}/rezervasyon/sira/${pageToken(accountId, branchId)}`;
export function readPage(raw: string) {
  const [accountId, branchId] = read('sayfa', raw, 2);
  return { accountId, branchId };
}
export const requestToken = (accountId: string, reservationId: string) => sign('istek', [accountId, reservationId]);
export const requestUrl = (accountId: string, reservationId: string) => `${appUrl()}/rezervasyon/istek/${requestToken(accountId, reservationId)}`;
export function readRequest(raw: string) {
  const [accountId, reservationId] = read('istek', raw, 2);
  return { accountId, reservationId };
}
