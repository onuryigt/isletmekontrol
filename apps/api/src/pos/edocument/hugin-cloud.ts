/**
 * Hugin Cloud Link (docs/pos-yazarkasa.md).
 *
 * Yazar kasa bizim HTTPS sunucumuza bağlanır: bekleyen satış emirlerini çeker
 * (`GET /hugin/v1/orders`, `GET /hugin/v1/orders/{id}`), hatayı bildirir
 * (`POST /hugin/v1/orders/{id}/result`) ve tamamlanan satışı gönderir
 * (`POST /hugin/v1/sales`). Kimlik `X-ApiKey` başlığındaki cihaz anahtarıdır.
 *
 * Sözleşme huginsdk/cls-demo örneğinden okunmuştur. Gerçek cihazla
 * doğrulanmamış alanlar belgede ayrı listelenir; burada da "doğrulanmadı"
 * diye işaretlidir.
 */
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PosFiscalDevice, PosFiscalOrder } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { Tx } from '../../db/prisma.service';
import { onCommit } from '../../db/request-context';
import { PosEventsService, PosEventType } from '../events.service';
import { FiscalLine, Tender, sum } from './drivers';
import { json, Ticket } from './documents';

export const CLOUD_LINK = 'CLOUD_LINK';
export const CLOUD_KEY_PREFIX = 'hck_';
export const OPEN = ['PENDING', 'FETCHED'];

export const hashCloudKey = (raw: string) => createHash('sha256').update(raw).digest('hex');
export function newCloudKey() {
  const key = CLOUD_KEY_PREFIX + randomBytes(32).toString('base64url');
  return { key, prefix: key.slice(0, 10), hash: hashCloudKey(key) };
}

/** Üretimde açıkça açılmadıkça kapalı: sözleşme gerçek cihazda sınanmadı. */
export function cloudLinkEnabled(env: NodeJS.ProcessEnv = process.env) {
  return (env.HUGIN_CLOUD_LINK ?? (env.NODE_ENV === 'production' ? 'off' : 'on')) === 'on';
}
/** Emrin cihazdan sonuç beklediği süre. Cihazın yoklama aralığı doğrulanmadı. */
export function orderTimeoutMs(env: NodeJS.ProcessEnv = process.env) {
  const n = Number(env.HUGIN_ORDER_TIMEOUT_MS ?? 180_000);
  return Number.isFinite(n) && n > 0 ? n : 180_000;
}

/** Ödeme türü → Hugin `allowedPaymentTypes` değeri. Kart ve QR eşlemesi doğrulanmadı. */
export const HUGIN_PAYMENT: Readonly<Record<string, string>> = {
  CASH: 'CASH',
  CARD: 'EFT_POS.ICC',
  MEAL_CARD: 'EFT_POS.ICC',
  MEAL_CARD_APP: 'EFT_POS.ICC',
  MOBILE: 'EFT_POS.QR',
  BANK_QR: 'EFT_POS.QR',
};

/** Kuruş → "12.50". */
export function tl(kurus: number) {
  const sign = kurus < 0 ? '-' : '';
  const n = Math.abs(Math.trunc(kurus));
  return sign + Math.floor(n / 100) + '.' + String(n % 100).padStart(2, '0');
}
/** "12.50" ya da 12.5 → 1250. Biçim tanınmazsa null. */
export function kurus(v: unknown): number | null {
  const s = typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : typeof v === 'string' ? v.trim() : '';
  const m = /^(-?)(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const n = Number(m[2]) * 100 + Number((m[3] ?? '0').padEnd(2, '0'));
  return m[1] ? -n : n;
}
/** KDV baz puanı → Hugin `vatRate` (tam sayı yüzde). Kesirli oran gönderilemez. */
export function vatRate(rateBp: number): number | null {
  return Number.isInteger(rateBp) && rateBp >= 0 && rateBp <= 10_000 && rateBp % 100 === 0 ? rateBp / 100 : null;
}
/** Türkiye saatiyle YYYYMMDD. */
export const documentDate = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');

export type HuginOrderInput = { number: string; title: string; at: Date; lines: FiscalLine[]; payments: Tender[] };
export type Built = { ok: true; payload: Record<string, unknown>; amount: number } | { ok: false; reason: string };

/** Adisyonu Hugin sipariş gövdesine çevirir (cls-demo `order-{id}.json` biçimi). */
export function huginOrder(o: HuginOrderInput): Built {
  if (!o.lines.length) return { ok: false, reason: 'Fişe yazılacak satır yok.' };
  const bad = o.lines.find(l => vatRate(l.rateBp) === null);
  if (bad) return { ok: false, reason: bad.name + ' için KDV oranı yazar kasaya gönderilemiyor (%' + (bad.rateBp / 100).toString().replace('.', ',') + ').' };
  const unmapped = [...new Set(o.payments.filter(p => !HUGIN_PAYMENT[p.kind]).map(p => p.kind))];
  if (unmapped.length) return { ok: false, reason: 'Ödeme türü yazar kasaya eşlenmedi: ' + unmapped.join(', ') + '.' };
  const amount = sum(o.lines);
  if (amount !== sum(o.payments)) return { ok: false, reason: 'Ödemeler fiş toplamını tutmuyor.' };
  return {
    ok: true,
    amount,
    payload: {
      orderName: o.title,
      // Doğrulanmadı: örnekte yalnız E_INVOICE var. Bilgi fişi değeri Hugin'den teyit edilmeli.
      documentType: process.env.HUGIN_DOCUMENT_TYPE ?? 'RECEIPT',
      documentTitle: o.number,
      documentDate: documentDate(o.at),
      isWaybill: 'false',
      items: o.lines.map(l => ({
        name: l.name, amount: tl(l.amount), vatRate: vatRate(l.rateBp), barcode: '', referenceCode: '',
        discount: { rate: 0, code: '', note: '' }, salesPerson: 0, itemNotes: [],
      })),
      allowedPaymentTypes: [...new Set(o.payments.map(p => HUGIN_PAYMENT[p.kind]))],
      checkDiscountOnPaymentAttempt: [],
      totals: { documentTotal: tl(amount) },
      footerNotes: [],
    },
  };
}

type Where = { accountId: string; branchId: string };
export type Device = { accountId: string; branchId: string; deviceId: string; keyId: string };
type Actor = Where & { membershipId?: string; terminalId?: string | null };
const text = (v: unknown, max = 200) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

@Injectable()
export class HuginCloud {
  constructor(private readonly events: PosEventsService) {}

  private async state(tx: Tx, s: Where, ticketId: string, data: Record<string, unknown>) {
    const { accountId, branchId } = s;
    await tx.posFiscalTicket.upsert({ where: { ticketId }, create: { accountId, branchId, ticketId }, update: {} });
    await tx.posFiscalTicket.update({ where: { ticketId, branchId }, data });
  }

  private async log(tx: Tx, s: Where & { membershipId?: string; terminalId?: string | null }, type: string, order: Pick<PosFiscalOrder, 'id' | 'ticketId' | 'deviceId' | 'number'>, error: string | null, result: unknown = {}) {
    const now = new Date();
    const row = await tx.posDeviceCommand.create({ data: { accountId: s.accountId, branchId: s.branchId, type: 'FISCAL_CLOUD_' + type,
      ticketId: order.ticketId, requestedByMembershipId: s.membershipId ?? null, requestedTerminalId: s.terminalId || null,
      status: error ? 'FAILED' : 'OK', sentAt: now, respondedAt: now, payload: { deviceId: order.deviceId, order: order.number, protocol: CLOUD_LINK },
      error, result: json(result) } });
    onCommit(() => this.events.publish(s.branchId, { type: 'pos_device_command' as PosEventType, requestId: row.id, state: type, ticketId: order.ticketId }));
  }

  /** Tam ödenmiş adisyondan emir açar. Açık emir varsa onu döndürür. Eşlenemeyen adisyon "eşleme bekliyor"a düşer. */
  async order(tx: Tx, c: Actor, t: Ticket, d: PosFiscalDevice, lines: FiscalLine[]) {
    const open = await tx.posFiscalOrder.findFirst({ where: { branchId: c.branchId, ticketId: t.id, status: { in: OPEN } } });
    if (open) return open;
    const payments: Tender[] = t.payments.map(p => ({ id: p.id, kind: p.kind, amount: p.amount, method: p.paymentMethodId, source: p.source }));
    const number = randomBytes(6).toString('hex').toUpperCase();
    const built = huginOrder({ number, title: 'Adisyon ' + t.number, at: new Date(), lines, payments });
    if (!built.ok) {
      await this.state(tx, c, t.id, { state: 'UNMATCHED', deviceId: d.id, owner: d.name, number: null, reason: built.reason });
      await this.log(tx, c, 'ORDER', { id: '', ticketId: t.id, deviceId: d.id, number: '' }, built.reason);
      return null;
    }
    const order = await tx.posFiscalOrder.create({ data: { accountId: c.accountId, branchId: c.branchId, deviceId: d.id, ticketId: t.id,
      number, amount: built.amount, ticketVersion: t.version, payload: json(built.payload), source: json({ lines, payments }),
      expiresAt: new Date(Date.now() + orderTimeoutMs()) } });
    await this.state(tx, c, t.id, { state: 'BUSY', deviceId: d.id, owner: d.name, number, reason: null });
    await this.log(tx, c, 'ORDER', order, null, { amount: order.amount });
    return order;
  }

  /** Süresi dolan emirleri kapatır. Hiç alınmamış emir EXPIRED, alınıp yanıtsız kalan UNKNOWN olur. */
  async expire(tx: Tx, s: Where, now = new Date()) {
    const due = await tx.posFiscalOrder.findMany({ where: { branchId: s.branchId, status: { in: OPEN }, expiresAt: { lt: now } } });
    for (const o of due) {
      const status = o.status === 'PENDING' ? 'EXPIRED' : 'UNKNOWN';
      const reason = status === 'EXPIRED' ? 'Yazar kasa emri almadı. Fiş kesilmedi, yeniden gönderin.'
        : 'Yazar kasa yanıt vermedi. Fiş durumu belirsiz: cihazdaki son fişi denetleyip eşleyin.';
      if (!(await tx.posFiscalOrder.updateMany({ where: { id: o.id, branchId: s.branchId, status: o.status }, data: { status, error: reason } })).count) continue;
      await tx.posFiscalTicket.updateMany({ where: { ticketId: o.ticketId, branchId: s.branchId, state: 'BUSY', number: o.number }, data: { state: 'UNMATCHED', reason } });
      await this.log(tx, s, status, o, reason);
    }
    return due.length;
  }

  private async lock(tx: Tx, dev: Device, number: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM pos_fiscal_orders WHERE account_id=${dev.accountId}::uuid AND branch_id=${dev.branchId}::uuid
      AND device_id=${dev.deviceId}::uuid AND number=${number} FOR UPDATE`;
    return rows.length ? tx.posFiscalOrder.findFirst({ where: { id: rows[0].id, branchId: dev.branchId, deviceId: dev.deviceId } }) : null;
  }

  async touch(tx: Tx, dev: Device) {
    const now = new Date();
    await tx.posFiscalCloudKey.updateMany({ where: { id: dev.keyId, deviceId: dev.deviceId }, data: { lastUsedAt: now } });
    await tx.posFiscalDevice.updateMany({ where: { id: dev.deviceId, branchId: dev.branchId }, data: { lastSeenAt: now, error: null } });
  }

  /** Cihazın göreceği açık emirler: yalnız kendi şubesi ve kendi cihazı. */
  async list(tx: Tx, dev: Device) {
    await this.expire(tx, dev);
    const rows = await tx.posFiscalOrder.findMany({ where: { branchId: dev.branchId, deviceId: dev.deviceId, status: { in: OPEN } }, orderBy: { createdAt: 'asc' } });
    return rows.map(o => ({ orderId: o.number, orderTitle: (o.payload as { orderName?: string }).orderName ?? o.number, amount: tl(o.amount) }));
  }

  async detail(tx: Tx, dev: Device, number: string) {
    await this.expire(tx, dev);
    const o = await this.lock(tx, dev, number);
    if (!o || !OPEN.includes(o.status)) return null;
    if (o.status === 'PENDING') await tx.posFiscalOrder.update({ where: { id: o.id }, data: { status: 'FETCHED', fetchedAt: new Date() } });
    return o.payload;
  }

  /** Cihazın hata bildirimi. Aynı bildirim ikinci kez gelirse değişiklik yapılmaz. */
  async result(tx: Tx, dev: Device, number: string, body: Record<string, unknown>) {
    const o = await this.lock(tx, dev, number);
    if (!o) return null;
    if (o.status === 'DONE' || o.status === 'FAILED' || o.status === 'CANCELLED') return o;
    const title = text(body.title) ?? text(body.code) ?? 'Bilinmeyen hata';
    const reason = 'Yazar kasa fişi kesmedi: ' + title + (text(body.description) ? ' · ' + text(body.description) : '');
    await tx.posFiscalOrder.update({ where: { id: o.id }, data: { status: 'FAILED', error: reason, result: json(body), resultAt: new Date() } });
    await tx.posFiscalTicket.updateMany({ where: { ticketId: o.ticketId, branchId: dev.branchId, state: { in: ['BUSY', 'UNMATCHED'] }, number: o.number },
      data: { state: 'UNMATCHED', reason } });
    await this.log(tx, dev, 'FAILED', o, reason, body);
    return o;
  }

  /**
   * Tamamlanan satış. Emre `orderId` ya da emrin `documentTitle` değeriyle bağlanır
   * (bağlantı alanı doğrulanmadı). Emre bağlanmayan satış "eşleme bekliyor" belgesi olur.
   * Aynı satış ikinci kez gelirse aynı onay kodu döner.
   */
  async sale(tx: Tx, dev: Device, body: Record<string, unknown>): Promise<{ confirmationCode: string } | null> {
    const title = text(body.documentTitle, 80);
    const ref = text(body.orderId, 80) ?? title;
    if (!ref) return null;
    const amount = kurus((body.totals as Record<string, unknown> | undefined)?.netTotal ?? (body.totals as Record<string, unknown> | undefined)?.documentTotal);
    // Doğrulanmadı: fiş ve Z numarası alan adları. Gövde olduğu gibi saklanır.
    const receiptNo = text(body.receiptNo, 40) ?? text(body.fiscalReceiptNo, 40) ?? title;
    const zNo = text(body.zNo, 40) ?? text(body.zReportNo, 40);
    const o = await this.lock(tx, dev, ref);
    const key = o ? 'hugin:' + o.id : 'hugin-sale:' + dev.deviceId + ':' + ref;
    const prior = await tx.posFiscalDocument.findUnique({ where: { accountId_key: { accountId: dev.accountId, key } } });
    if (prior) return { confirmationCode: prior.id };
    const now = new Date();
    if (!o) {
      const doc = await tx.posFiscalDocument.create({ data: { accountId: dev.accountId, branchId: dev.branchId, deviceId: dev.deviceId, key,
        kind: 'DEVICE_SALE', status: 'UNMATCHED', number: receiptNo, amount: amount ?? 0,
        payload: json({ reason: 'Cihazdan başlatılan satış adisyonla eşlenmedi.', sale: body, zNo }) } });
      onCommit(() => this.events.publish(dev.branchId, { type: 'pos_device_command' as PosEventType, requestId: doc.id, state: 'DEVICE_SALE' }));
      return { confirmationCode: doc.id };
    }
    const source = o.source as { lines: FiscalLine[]; payments: Tender[] };
    const other = await tx.posFiscalDocument.count({ where: { branchId: dev.branchId, ticketId: o.ticketId, kind: 'RECEIPT', status: 'OK' } });
    const problem = amount !== o.amount ? 'Yazar kasa tutarı adisyonla uyuşmuyor (' + (amount === null ? 'tutar yok' : tl(amount)) + ' / ' + tl(o.amount) + ').'
      : other ? 'Adisyon için ikinci mali fiş geldi. Fazla fişi cihazdan iptal edin.' : null;
    const doc = await tx.posFiscalDocument.create({ data: { accountId: dev.accountId, branchId: dev.branchId, deviceId: dev.deviceId, ticketId: o.ticketId, key,
      kind: 'RECEIPT', status: problem ? 'UNMATCHED' : 'OK', number: receiptNo, amount: amount ?? o.amount, error: problem,
      payload: json({ lines: source.lines, payments: source.payments, order: o.number, zNo, sale: body, ...(problem ? { reason: problem } : {}) }) } });
    await tx.posFiscalOrder.update({ where: { id: o.id }, data: { status: 'DONE', error: problem, receiptNo, zNo, result: json(body), resultAt: now } });
    // Belirsiz emirden sonra yeniden gönderilmiş, henüz alınmamış emir artık gereksiz.
    const later = await tx.posFiscalOrder.findMany({ where: { branchId: dev.branchId, ticketId: o.ticketId, status: 'PENDING', id: { not: o.id } } });
    for (const x of later) await tx.posFiscalOrder.update({ where: { id: x.id }, data: { status: 'CANCELLED', error: 'Önceki emrin fişi geldi.' } });
    const fetched = await tx.posFiscalOrder.count({ where: { branchId: dev.branchId, ticketId: o.ticketId, status: 'FETCHED', id: { not: o.id } } });
    if (!fetched) await this.state(tx, dev, o.ticketId, problem ? { state: 'UNMATCHED', reason: problem, deviceId: dev.deviceId }
      : { state: 'ISSUED', number: receiptNo, deviceId: dev.deviceId, reason: null });
    await tx.posFiscalDevice.updateMany({ where: { id: dev.deviceId, branchId: dev.branchId }, data: { lastReceipt: receiptNo, lastActionAt: now, ...(zNo ? { lastZ: zNo } : {}) } });
    await this.log(tx, dev, 'DONE', o, problem, { number: receiptNo, zNo, amount });
    return { confirmationCode: doc.id };
  }

  /** Kasadaki "Kontrol et": süreyi işler ve emrin durumunu döndürür. */
  async check(tx: Tx, s: Where, ticketId: string) {
    await this.expire(tx, s);
    const order = await tx.posFiscalOrder.findFirst({ where: { branchId: s.branchId, ticketId }, orderBy: { createdAt: 'desc' },
      select: { number: true, status: true, error: true, receiptNo: true, zNo: true, expiresAt: true } });
    const state = await tx.posFiscalTicket.findFirst({ where: { branchId: s.branchId, ticketId }, select: { state: true, number: true, reason: true } });
    return { state: state?.state ?? 'READY', number: state?.number, reason: state?.reason, order };
  }

  async createKey(tx: Tx, s: Actor, deviceId: string) {
    const d = await tx.posFiscalDevice.findFirst({ where: { id: deviceId, branchId: s.branchId } });
    if (!d) throw new NotFoundException('Kayıt bulunamadı.');
    if (d.protocol !== CLOUD_LINK) throw new ConflictException('Anahtar yalnız Hugin Cloud Link cihazına verilir.');
    // Tek geçerli anahtar: yenisi eskisini hemen geçersiz kılar.
    await tx.posFiscalCloudKey.updateMany({ where: { deviceId, branchId: s.branchId, revokedAt: null }, data: { revokedAt: new Date() } });
    const k = newCloudKey();
    const row = await tx.posFiscalCloudKey.create({ data: { accountId: s.accountId, branchId: s.branchId, deviceId, keyHash: k.hash, prefix: k.prefix,
      createdByMembershipId: s.membershipId ?? null } });
    return { id: row.id, prefix: k.prefix, key: k.key, createdAt: row.createdAt };
  }

  async revokeKey(tx: Tx, s: Where, deviceId: string, id: string) {
    const n = await tx.posFiscalCloudKey.updateMany({ where: { id, deviceId, branchId: s.branchId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!n.count) throw new NotFoundException('Kayıt bulunamadı.');
    return { revoked: true };
  }

  keys(tx: Tx, s: Where) {
    return tx.posFiscalCloudKey.findMany({ where: { branchId: s.branchId }, orderBy: { createdAt: 'desc' },
      select: { id: true, deviceId: true, prefix: true, createdAt: true, lastUsedAt: true, revokedAt: true } });
  }

  orders(tx: Tx, s: Where, ticketId?: string) {
    return tx.posFiscalOrder.findMany({ where: { branchId: s.branchId, ...(ticketId ? { ticketId } : { status: { in: [...OPEN, 'FAILED', 'EXPIRED', 'UNKNOWN'] } }) },
      orderBy: { createdAt: 'desc' }, take: 150,
      select: { id: true, ticketId: true, deviceId: true, number: true, status: true, amount: true, error: true, receiptNo: true, zNo: true,
        createdAt: true, fetchedAt: true, resultAt: true, expiresAt: true } });
  }
}
