import { NotFoundException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { PrismaService } from '../../db/prisma.service';
import { branchModuleEnabled } from '../../modules/branch-policy';
import { appUrl } from '../../mail/mail';
import { busyNow } from '../delivery/busy';
import { settings } from '../delivery/settings';
import { deliveryReady, kitchenReady } from './ready-in';

type ReceiptScope = { accountId: string; branchId: string; ticketId: string };
/** Sipariş takibi 6 saat, dijital fiş 30 gün açılır. Anahtarları ayrıdır: takip belirteci fişi açmaz. */
const LIFETIME = { tracking: 6 * 60 * 60 * 1000, receipt: 30 * 24 * 60 * 60 * 1000 };
const LABEL = { tracking: 'pos-receipt-tracking:v1', receipt: 'pos-digital-receipt:v1' };
export type ReceiptLink = keyof typeof LIFETIME;
export const unavailable = () => new NotFoundException('Takip bağlantısı geçersiz veya süresi dolmuş.');
function key(link: ReceiptLink) {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('Sipariş takibi için sunucu anahtarı gerekli.');
  return createHmac('sha256', secret).update(LABEL[link]).digest();
}

// Kapalı belirteçte hesap, şube, adisyon ve son geçerlilik zamanı var.
// Bağlantıdaki # bölümü sunucu erişim kayıtlarına ve yönlendiren başlığına gitmez.
export function receiptTrackingUrl(s: ReceiptScope, now = Date.now(), link: ReceiptLink = 'tracking') {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(link), iv);
  // Dar 58 mm fişlerde de küçük bir QR matrisi için üç UUID'yi 48 baytta tut.
  const ids = [s.accountId, s.branchId, s.ticketId].map(id => id.replaceAll('-', '')).join('');
  if (!/^[0-9a-f]{96}$/i.test(ids)) throw new Error('Takip kimlikleri geçersiz.');
  const body = Buffer.alloc(56);
  body.write(ids, 0, 'hex');
  body.writeBigUInt64BE(BigInt(now + LIFETIME[link]), 48);
  const encrypted = Buffer.concat([iv, cipher.update(body), cipher.final(), cipher.getAuthTag()]);
  return appUrl() + '/siparis-takip#' + encrypted.toString('base64url');
}

export function readReceiptToken(token: unknown, now = Date.now(), link: ReceiptLink = 'tracking'): ReceiptScope {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{112}$/.test(token)) throw unavailable();
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.toString('base64url') !== token) throw unavailable();
  const decipher = createDecipheriv('aes-256-gcm', key(link), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(-16));
  try {
    const body = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
    const uuid = (at: number) => body.toString('hex', at, at + 16)
      .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    const expiresAt = Number(body.readBigUInt64BE(48));
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + LIFETIME[link]) throw unavailable();
    return { accountId: uuid(0), branchId: uuid(16), ticketId: uuid(32) };
  } catch { throw unavailable(); }
}

/** Dijital fişin karekodu sipariş takibini de açar. */
function readAnyToken(token: unknown): ReceiptScope {
  try { return readReceiptToken(token); } catch { return readReceiptToken(token, Date.now(), 'receipt'); }
}

type Delivery = { status: string; kitchenAt: Date | null };
export function progress(status: string, delivery: Delivery | undefined, items: string[]) {
  if (status === 'CANCELLED') return 'CANCELLED';
  if (delivery) {
    switch (delivery.status) {
      case 'REJECTED': case 'FAILED': case 'CANCELLED': return 'CANCELLED';
      case 'DELIVERED': return 'COMPLETED';
      case 'HANDOVER': case 'ARRIVED': return 'ON_WAY';
      case 'READY': case 'CALLED': return 'READY';
      case 'ACCEPTED': return delivery.kitchenAt ? 'PREPARING' : 'RECEIVED';
      default: return 'RECEIVED';
    }
  }
  const live = items.filter(i => i !== 'VOIDED');
  if (!live.length) return status === 'PAID' ? 'COMPLETED' : 'RECEIVED';
  if (live.every(i => i === 'SERVED')) return 'COMPLETED';
  if (live.every(i => i === 'READY' || i === 'SERVED')) return 'READY';
  return live.some(i => i !== 'HELD') ? 'PREPARING' : 'RECEIVED';
}

export function receiptStatus(db: PrismaService, token: unknown) {
  const { accountId, branchId, ticketId } = readAnyToken(token);
  return db.run({ accountId }, async tx => {
    if (!await branchModuleEnabled(tx, accountId, branchId, 'POS')) throw unavailable();
    const ticket = await tx.posTicket.findFirst({
      where: { accountId, branchId, id: ticketId, branch: { archivedAt: null, business: { archivedAt: null } } },
      select: { status: true, deliveries: { where: { accountId, branchId }, select: { status: true, kitchenAt: true, promisedAt: true, acceptedAt: true, timeline: true } } },
    });
    if (!ticket || ticket.status === 'MERGED') throw unavailable();
    const delivery = ticket.deliveries[0];
    const items = delivery || ticket.status === 'CANCELLED' ? [] : await tx.posKitchenItem.findMany({
      where: { accountId, branchId, ticketId }, select: { status: true, sentAt: true, menuItemId: true },
    });
    const status = progress(ticket.status, delivery, items.map(i => i.status));
    if (delivery) return { status, ...deliveryReady(delivery) };
    if (status !== 'PREPARING' || !items.some(i => i.menuItemId)) return { status };
    const cfg = await settings(tx, { accountId, branchId });
    return { status, ...await kitchenReady(tx, items, cfg.qr.products, busyNow(cfg)?.extra ?? 0) };
  });
}
