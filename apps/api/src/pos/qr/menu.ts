import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { inWindow, parseHm } from '../../common/clock';
import { appUrl } from '../../mail/mail';
import { hasArabic, PrintablePdf } from '../../pdf/pdf';
import type { WorkingDay } from '../../settings/working-hours';
import type { Scope } from '../delivery/drivers';
import { localClock } from '../promotions';
import { buildZip } from '../../pos-hub/zip';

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
  return Number(token.split('.')[0]) > now && ticketTokenOf(ticketId, token);
}
/** Belge bu adisyonun mu? Süresi geçmiş olabilir: hesabını soran misafirin sayfası yemek boyunca açık kalır. */
export function ticketTokenOf(ticketId: string, token: string) {
  const until = Number(token.split('.')[0]);
  if (!Number.isSafeInteger(until)) return false;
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
  const doc = new PrintablePdf({ size: 'A4', margin: 0 }, cards.some(card => hasArabic(card.name)));
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  });
  doc.font('B');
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

const xmlEscape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

/**
 * u-sadakat-qr 22: basımevi için vektör masa kodu. Karekodun altında masa
 * adı; boyut 60 mm genişlik (vektör olduğu için istenen boyuta büyütülür).
 */
export async function menuSvg(card: { name: string; url: string }) {
  const raw = await QRCode.toString(card.url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
  const n = Number(/viewBox="0 0 (\d+) \d+"/.exec(raw)?.[1]);
  const inner = raw.slice(raw.indexOf('>') + 1, raw.lastIndexOf('</svg>'));
  if (!n || !inner) throw new Error('Karekod üretilemedi.');
  const label = 6, height = n + label, name = xmlEscape(card.name.slice(0, 80));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="${(60 * height / n).toFixed(2)}mm" viewBox="0 0 ${n} ${height}" shape-rendering="crispEdges">`
    + `<title>${name}</title><rect width="${n}" height="${height}" fill="#ffffff"/>${inner}`
    + `<text x="${n / 2}" y="${n + 3.2}" font-family="Inter, Arial, sans-serif" font-size="2.6" font-weight="600" text-anchor="middle" fill="#142e28">${name}</text></svg>\n`;
}

/** Zip içindeki dosya adı: işletim sistemlerinin yasakladığı karakterler atılır, aynı ad numaralanır. */
export function svgFileNames(names: string[]) {
  const used = new Set<string>();
  return names.map((raw) => {
    const base = raw.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 60) || 'masa';
    let name = base, i = 2;
    while (used.has(name.toLocaleLowerCase('tr'))) name = `${base} (${i++})`;
    used.add(name.toLocaleLowerCase('tr'));
    return name + '.svg';
  });
}

/** Bütün masa kodları tek dosyada: sıkıştırmasız zip (yeni bağımlılık yok). */
export async function menuSvgZip(cards: { name: string; url: string }[]) {
  const names = svgFileNames(cards.map((c) => c.name));
  const entries = [];
  for (const [i, card] of cards.entries()) entries.push({ name: 'masa-kodlari/' + names[i], data: Buffer.from(await menuSvg(card), 'utf8') });
  return buildZip(entries);
}
