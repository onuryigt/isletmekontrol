import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { inWindow, parseHm } from '../../common/clock';
import { appUrl } from '../../mail/mail';
import { fontDir } from '../../pdf/pdf';
import type { WorkingDay } from '../../settings/working-hours';
import type { Scope } from '../delivery/drivers';
import { localClock } from '../promotions';

export type MenuScope = Scope & { tableId: string | null };
function sign(text: string) {
  const key = process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new Error('Menü imzası için sunucu anahtarı gerekli.');
  return createHmac('sha256', key).update('pos-menu:' + text).digest('base64url');
}
export function menuToken({ accountId, branchId, tableId }: MenuScope) {
  const payload = [accountId, branchId, tableId ?? '-'].join('.');
  return payload + '.' + sign(payload);
}
/** Basılı bağlantı sabittir. Sipariş izni adisyon değişince veya 15 dakika sonra biter. */
export function ticketToken(ticketId: string, now = Date.now()) {
  const until = now + 15 * 60000;
  return until + '.' + sign('ticket:' + ticketId + ':' + until);
}
export function validTicketToken(ticketId: string, token: string, now = Date.now()) {
  const until = Number(token.split('.')[0]);
  if (!Number.isSafeInteger(until) || until <= now) return false;
  const expected = Buffer.from(ticketToken(ticketId, until - 15 * 60000));
  return expected.length === Buffer.byteLength(token) && timingSafeEqual(expected, Buffer.from(token));
}
export function readToken(raw = ''): MenuScope {
  const invalid = () => new ForbiddenException('Menü bağlantısı geçersiz.');
  if (raw.length > 200) throw invalid();
  const [accountId, branchId, tableId] = raw.split('.');
  if (!accountId || !branchId || !tableId) throw invalid();
  const scope = { accountId, branchId, tableId: tableId === '-' ? null : tableId };
  const expected = Buffer.from(menuToken(scope));
  if (expected.length !== Buffer.byteLength(raw) || !timingSafeEqual(expected, Buffer.from(raw))) throw invalid();
  return scope;
}
export function kitchenOpen(now: Date, timezone: string, start: string, end: string, week: WorkingDay[]) {
  const { weekday, minutes } = localClock(now, timezone);
  if (start !== end && !inWindow(minutes, parseHm(start)!, parseHm(end)!)) return false;
  if (!week.length) return true;
  return week.some(d => !d.closed && (d.openMinute < d.closeMinute
    ? d.weekday === weekday - 1 && inWindow(minutes, d.openMinute, d.closeMinute)
    : (d.weekday === weekday - 1 && minutes >= d.openMinute) || ((d.weekday + 1) % 7 === weekday - 1 && minutes < d.closeMinute)));
}
export function checkLocation(branch: { latitude: number | null; longitude: number | null; geofenceRadiusM: number | null }, input: { latitude?: number; longitude?: number }) {
  if (branch.latitude == null || branch.longitude == null || !branch.geofenceRadiusM) throw new BadRequestException('Şube konumu ve yarıçapı tanımlanmalı.');
  if (input.latitude == null || input.longitude == null) throw new ForbiddenException('Masa için konum izni gerekli.');
  const rad = Math.PI / 180;
  const a = Math.sin((input.latitude - branch.latitude) * rad / 2) ** 2 + Math.cos(branch.latitude * rad) * Math.cos(input.latitude * rad) * Math.sin((input.longitude - branch.longitude) * rad / 2) ** 2;
  if (12742000 * Math.asin(Math.sqrt(a)) > branch.geofenceRadiusM) throw new ForbiddenException('Şubenin hizmet alanı dışındasınız.');
}
export function businessToken(accountId: string, businessId: string) {
  const payload = ['business', accountId, businessId].join(':');
  return payload + ':' + sign(payload);
}
export function readBusiness(raw: string) {
  if (raw.length > 200) throw new ForbiddenException('İşletme bağlantısı geçersiz.');
  const [, accountId, businessId] = raw.split(':');
  const expected = Buffer.from(businessToken(accountId, businessId));
  if (!accountId || !businessId || expected.length !== Buffer.byteLength(raw) ||
      !timingSafeEqual(expected, Buffer.from(raw))) throw new ForbiddenException('İşletme bağlantısı geçersiz.');
  return { accountId, businessId };
}

export function menuLinks(s: Scope & { businessId: string }, tables: { id: string; name: string }[]) {
  const cards = [{ id: null, name: 'Şube menüsü' }, ...tables].map(t => ({ ...t, url: appUrl() + '/menu#' + menuToken({ ...s, tableId: t.id }) }));
  return [...cards, { id: 'business', name: 'İşletme menüsü', url: appUrl() + '/menu#' + businessToken(s.accountId, s.businessId) }];
}
export async function menuPdf(cards: { name: string; url: string }[]) {
  const doc = new PDFDocument({ size: 'A4', margin: 0 });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  });
  doc.font(join(fontDir(), 'Inter-SemiBold.otf'));
  for (const [index, card] of cards.entries()) {
    const n = index % 6;
    if (index && !n) doc.addPage();
    const x = 22 + 280 * (n % 2), y = 22 + 270 * Math.floor(n / 2);
    doc.roundedRect(x, y, 270, 257, 10).stroke('#d8dedc');
    doc.image(await QRCode.toBuffer(card.url, { width: 600 }), x + 30, y + 6, { width: 210 });
    doc.fontSize(15).fillColor('#142e28').text(card.name, x + 8, y + 218, { width: 254, align: 'center', height: 34, ellipsis: true });
  }
  doc.end();
  return result;
}
