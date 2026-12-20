/**
 * Yerel GMP3 yazar kasa (Hugin, Ingenico) · sunucu tarafı (docs/pos-yazarkasa.md §6).
 *
 * Cihaz sunucuya gelmez; şubedeki Windows kasa uygulaması cihaza kablo ya da
 * yerel ağla bağlanır. Sunucu tam tahsil edilmiş adisyon için Cloud Link'teki
 * gibi bir emir açar (`pos_fiscal_orders`); emri cihazın bağlı olduğu kasanın
 * köprüsü çeker (`POST /pos/bridge/fiscal/poll`), cihaza uygular ve sonucu
 * yazar (`POST /pos/bridge/fiscal/orders/{no}/result`).
 *
 * Emir, sonuç, süre aşımı ve belirsiz durum Cloud Link'tekiyle aynı
 * kavramlardır; değişen yalnız taşıyıcıdır. Para kuruş tamsayısıdır.
 * Gerçek cihazla sınanmadı: kasadaki üretici kütüphanesi takılı değil.
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import type { PosFiscalDevice, PosFiscalOrder } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { Tx } from '../../db/prisma.service';
import { onCommit } from '../../db/request-context';
import { PosEventsService, PosEventType } from '../events.service';
import { PosBridgeRegistry } from '../printing/bridge-registry';
import { FiscalLine, Tender, sum } from './drivers';
import { json, Ticket } from './documents';
import { OPEN, tl, vatRate } from './hugin-cloud';

export const GMP3_LOCAL = 'GMP3_LOCAL';
export const GMP3_BRANDS = ['Hugin', 'Ingenico'];
export const GMP3_CONNECTIONS = ['USB', 'ETHERNET'];
/** Kasanın bildirdiği cihaz durumları. */
export const GMP3_STATES = ['NOT_INSTALLED', 'DISCONNECTED', 'CONNECTED', 'ERROR', 'UNSUPPORTED'] as const;

/** Üretimde açıkça açılmadıkça kapalı: gerçek cihaz kütüphanesi takılı değil. */
export function gmp3Enabled(env: NodeJS.ProcessEnv = process.env) {
  return (env.FISCAL_GMP3_LOCAL ?? (env.NODE_ENV === 'production' ? 'off' : 'on')) === 'on';
}
/** Emrin kasadan sonuç beklediği süre. Kasa sırada tek fiş basar; süre sıra beklemeyi de kapsar. */
export function gmp3TimeoutMs(env: NodeJS.ProcessEnv = process.env) {
  const n = Number(env.GMP3_ORDER_TIMEOUT_MS ?? 180_000);
  return Number.isFinite(n) && n > 0 ? n : 180_000;
}

/**
 * Ödeme türü → ortak ödeme tipi. Cihazdaki ödeme tipine çeviri kasadaki
 * üretici sürücüsünde yapılır. Nakit dışı eşleme doğrulanmadı.
 */
export const GMP3_PAYMENT: Readonly<Record<string, 'CASH' | 'CARD' | 'OTHER'>> = {
  CASH: 'CASH',
  CARD: 'CARD',
  MEAL_CARD: 'OTHER',
  MEAL_CARD_APP: 'OTHER',
  MOBILE: 'OTHER',
  BANK_QR: 'OTHER',
};

export type Gmp3OrderInput = { number: string; title: string; device: Pick<PosFiscalDevice, 'id' | 'brand' | 'serial'>; lines: FiscalLine[]; payments: Tender[] };
export type Gmp3Built = { ok: true; payload: Record<string, unknown>; amount: number } | { ok: false; reason: string };

/**
 * Adisyonu kasaya giden emre çevirir. Bütün tutarlar kuruş tamsayısı, KDV tam
 * yüzde, miktar binde bir adet (1000 = 1 adet). Satır tutarları indirimden
 * sonraki net tutardır; ayrı indirim satırı gönderilmez.
 */
export function gmp3Order(o: Gmp3OrderInput): Gmp3Built {
  if (!o.lines.length) return { ok: false, reason: 'Fişe yazılacak satır yok.' };
  const bad = o.lines.find(l => vatRate(l.rateBp) === null);
  if (bad) return { ok: false, reason: bad.name + ' için KDV oranı yazar kasaya gönderilemiyor (%' + (bad.rateBp / 100).toString().replace('.', ',') + ').' };
  if (o.lines.some(l => !Number.isSafeInteger(l.amount) || l.amount < 0)) return { ok: false, reason: 'Satır tutarı geçersiz.' };
  const unmapped = [...new Set(o.payments.filter(p => !GMP3_PAYMENT[p.kind]).map(p => p.kind))];
  if (unmapped.length) return { ok: false, reason: 'Ödeme türü yazar kasaya eşlenmedi: ' + unmapped.join(', ') + '.' };
  const amount = sum(o.lines);
  if (amount !== sum(o.payments)) return { ok: false, reason: 'Ödemeler fiş toplamını tutmuyor.' };
  return {
    ok: true,
    amount,
    payload: {
      version: 1,
      orderId: o.number,
      title: o.title,
      deviceId: o.device.id,
      brand: o.device.brand,
      serial: o.device.serial,
      amount,
      lines: o.lines.map(l => ({ name: l.name.slice(0, 60), quantity: 1000, unitPrice: l.amount, amount: l.amount, vatRate: vatRate(l.rateBp), department: l.department })),
      discounts: [],
      payments: o.payments.map(p => ({ type: GMP3_PAYMENT[p.kind], amount: p.amount })),
    },
  };
}

type Where = { accountId: string; branchId: string };
type Actor = Where & { membershipId?: string; terminalId?: string | null };
export type Bridge = Where & { terminalId: string };
export type Gmp3Result = { status: 'DONE' | 'FAILED' | 'UNKNOWN'; receiptNo?: string; zNo?: string; amount?: number; code?: string; message?: string; recovered?: boolean };
export type Gmp3DeviceState = { id: string; state: string; message?: string | null };

const text = (v: unknown, max = 200) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

@Injectable()
export class Gmp3Local {
  constructor(private readonly events: PosEventsService, private readonly bridges: PosBridgeRegistry) {}

  private async state(tx: Tx, s: Where, ticketId: string, data: Record<string, unknown>) {
    const { accountId, branchId } = s;
    await tx.posFiscalTicket.upsert({ where: { ticketId }, create: { accountId, branchId, ticketId }, update: {} });
    await tx.posFiscalTicket.update({ where: { ticketId, branchId }, data });
  }

  private async log(tx: Tx, s: Actor, type: string, order: Pick<PosFiscalOrder, 'ticketId' | 'deviceId' | 'number'>, error: string | null, result: unknown = {}, bridge?: string | null) {
    const now = new Date();
    const row = await tx.posDeviceCommand.create({ data: { accountId: s.accountId, branchId: s.branchId, type: 'FISCAL_GMP3_' + type,
      ticketId: order.ticketId, requestedByMembershipId: s.membershipId ?? null, requestedTerminalId: s.terminalId || null, bridgeTerminalId: bridge ?? null,
      status: error ? 'FAILED' : 'OK', sentAt: now, respondedAt: now, payload: { deviceId: order.deviceId, order: order.number, protocol: GMP3_LOCAL },
      error, result: json(result) } });
    onCommit(() => this.events.publish(s.branchId, { type: 'pos_device_command' as PosEventType, requestId: row.id, state: type, ticketId: order.ticketId }));
  }

  /** Tam ödenmiş adisyondan emir açar. Açık emir varsa onu döndürür. Eşlenemeyen adisyon "eşleme bekliyor"a düşer. */
  async order(tx: Tx, c: Actor, t: Ticket, d: PosFiscalDevice, lines: FiscalLine[]) {
    const open = await tx.posFiscalOrder.findFirst({ where: { branchId: c.branchId, ticketId: t.id, status: { in: OPEN } } });
    if (open) return open;
    const payments: Tender[] = t.payments.map(p => ({ id: p.id, kind: p.kind, amount: p.amount, method: p.paymentMethodId, source: p.source }));
    const number = randomBytes(6).toString('hex').toUpperCase();
    const built = gmp3Order({ number, title: 'Adisyon ' + t.number, device: d, lines, payments });
    if (!built.ok) {
      await this.state(tx, c, t.id, { state: 'UNMATCHED', deviceId: d.id, owner: d.name, number: null, reason: built.reason });
      await this.log(tx, c, 'ORDER', { ticketId: t.id, deviceId: d.id, number: '' }, built.reason);
      return null;
    }
    const order = await tx.posFiscalOrder.create({ data: { accountId: c.accountId, branchId: c.branchId, deviceId: d.id, ticketId: t.id,
      number, amount: built.amount, ticketVersion: t.version, payload: json(built.payload), source: json({ lines, payments }),
      expiresAt: new Date(Date.now() + gmp3TimeoutMs()) } });
    await this.state(tx, c, t.id, { state: 'BUSY', deviceId: d.id, owner: d.name, number, reason: null });
    await this.log(tx, c, 'ORDER', order, null, { amount: order.amount });
    // Canlı akış açıksa kasa hemen çeker; değilse kendi yoklamasında alır.
    const bridge = d.terminalId;
    if (bridge) onCommit(() => { this.bridges.push(bridge, 'fiscal', { order: number }); });
    return order;
  }

  /**
   * Kasanın yoklaması: kasanın bildirdiği cihaz durumlarını yazar, bu kasaya
   * bağlı cihazları ve açık emirlerini döndürür. Alınan emir FETCHED olur ve
   * süresi yeniden başlar. Bayrak kapalıyken emir verilmez.
   */
  async poll(tx: Tx, b: Bridge, reported: Gmp3DeviceState[], expire: (tx: Tx, s: Where) => Promise<unknown>) {
    const enabled = gmp3Enabled();
    const devices = await tx.posFiscalDevice.findMany({ where: { branchId: b.branchId, terminalId: b.terminalId, protocol: GMP3_LOCAL } });
    const now = new Date();
    for (const d of devices) {
      const r = reported.find(x => x.id === d.id);
      if (!r) continue;
      const error = r.state === 'CONNECTED' ? null : (text(r.message, 300) ?? 'Yazar kasa durumu: ' + r.state);
      await tx.posFiscalDevice.updateMany({ where: { id: d.id, branchId: b.branchId }, data: { lastSeenAt: now, error } });
    }
    if (!enabled || !devices.length) return { enabled, devices: enabled ? devices.map(view) : [], orders: [] };
    await expire(tx, b);
    const rows = await tx.posFiscalOrder.findMany({ where: { branchId: b.branchId, deviceId: { in: devices.map(d => d.id) }, status: { in: OPEN } },
      orderBy: { createdAt: 'asc' }, take: 50 });
    const expiresAt = new Date(now.getTime() + gmp3TimeoutMs());
    for (const o of rows) if (o.status === 'PENDING')
      await tx.posFiscalOrder.updateMany({ where: { id: o.id, branchId: b.branchId, status: 'PENDING' }, data: { status: 'FETCHED', fetchedAt: now, expiresAt } });
    return { enabled, devices: devices.map(view), orders: rows.map(o => ({ number: o.number, deviceId: o.deviceId, payload: o.payload })) };
  }

  private async lock(tx: Tx, b: Bridge, number: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT o.id FROM pos_fiscal_orders o JOIN pos_fiscal_devices d ON d.id = o.device_id
      WHERE o.account_id=${b.accountId}::uuid AND o.branch_id=${b.branchId}::uuid AND o.number=${number}
        AND d.terminal_id=${b.terminalId}::uuid AND d.protocol=${GMP3_LOCAL} FOR UPDATE OF o`;
    return rows.length ? tx.posFiscalOrder.findFirst({ where: { id: rows[0].id, branchId: b.branchId } }) : null;
  }

  /**
   * Kasanın bildirdiği sonuç. Aynı sonuç ikinci kez gelirse değişiklik yapılmaz.
   * Belirsiz (UNKNOWN) emir sonradan DONE ya da FAILED ile kapanabilir; tamamlanmış
   * emre gelen sonuç yok sayılır. Kesilen fiş, bayrak sonradan kapansa da kaydedilir.
   */
  async result(tx: Tx, b: Bridge, number: string, r: Gmp3Result) {
    const o = await this.lock(tx, b, number);
    if (!o) throw new NotFoundException({ statusCode: 404, code: 'FISCAL_ORDER_NOT_FOUND', message: 'Emir bulunamadı.' });
    if (['DONE', 'FAILED', 'CANCELLED'].includes(o.status)) return { status: o.status, duplicate: true };
    const now = new Date();
    const actor = { ...b, terminalId: b.terminalId };
    const detail = (r.code ? r.code + ': ' : '') + (text(r.message) ?? '');
    if (r.status === 'FAILED') {
      const reason = 'Yazar kasa fişi kesmedi' + (detail ? ' · ' + detail : '.');
      await tx.posFiscalOrder.update({ where: { id: o.id }, data: { status: 'FAILED', error: reason, result: json(r), resultAt: now } });
      await tx.posFiscalTicket.updateMany({ where: { ticketId: o.ticketId, branchId: b.branchId, state: { in: ['BUSY', 'UNMATCHED'] }, number: o.number },
        data: { state: 'UNMATCHED', reason } });
      await this.log(tx, actor, 'FAILED', o, reason, r, b.terminalId);
      return { status: 'FAILED' };
    }
    if (r.status === 'UNKNOWN') {
      if (o.status === 'UNKNOWN') return { status: 'UNKNOWN', duplicate: true };
      const reason = 'Yazar kasa yanıt vermedi. Fiş durumu belirsiz: cihazdaki son fişi denetleyip eşleyin.' + (detail ? ' · ' + detail : '');
      await tx.posFiscalOrder.update({ where: { id: o.id }, data: { status: 'UNKNOWN', error: reason, result: json(r) } });
      await tx.posFiscalTicket.updateMany({ where: { ticketId: o.ticketId, branchId: b.branchId, state: 'BUSY', number: o.number }, data: { state: 'UNMATCHED', reason } });
      await this.log(tx, actor, 'UNKNOWN', o, reason, r, b.terminalId);
      return { status: 'UNKNOWN' };
    }
    const receiptNo = text(r.receiptNo, 40) ?? o.number;
    const zNo = text(r.zNo, 40);
    const amount = Number.isSafeInteger(r.amount) ? r.amount! : null;
    const key = 'gmp3:' + o.id;
    const source = o.source as { lines: FiscalLine[]; payments: Tender[] };
    const other = await tx.posFiscalDocument.count({ where: { branchId: b.branchId, ticketId: o.ticketId, kind: 'RECEIPT', status: 'OK' } });
    const problem = amount !== o.amount ? 'Yazar kasa tutarı adisyonla uyuşmuyor (' + (amount === null ? 'tutar yok' : tl(amount)) + ' / ' + tl(o.amount) + ').'
      : other ? 'Adisyon için ikinci mali fiş geldi. Fazla fişi cihazdan iptal edin.' : null;
    await tx.posFiscalDocument.create({ data: { accountId: b.accountId, branchId: b.branchId, deviceId: o.deviceId, ticketId: o.ticketId, key,
      kind: 'RECEIPT', status: problem ? 'UNMATCHED' : 'OK', number: receiptNo, amount: amount ?? o.amount, error: problem,
      payload: json({ lines: source.lines, payments: source.payments, order: o.number, zNo, recovered: !!r.recovered, ...(problem ? { reason: problem } : {}) }) } });
    await tx.posFiscalOrder.update({ where: { id: o.id }, data: { status: 'DONE', error: problem, receiptNo, zNo, result: json(r), resultAt: now } });
    const later = await tx.posFiscalOrder.findMany({ where: { branchId: b.branchId, ticketId: o.ticketId, status: 'PENDING', id: { not: o.id } } });
    for (const x of later) await tx.posFiscalOrder.update({ where: { id: x.id }, data: { status: 'CANCELLED', error: 'Önceki emrin fişi geldi.' } });
    const fetched = await tx.posFiscalOrder.count({ where: { branchId: b.branchId, ticketId: o.ticketId, status: 'FETCHED', id: { not: o.id } } });
    if (!fetched) await this.state(tx, b, o.ticketId, problem ? { state: 'UNMATCHED', reason: problem, deviceId: o.deviceId }
      : { state: 'ISSUED', number: receiptNo, deviceId: o.deviceId, reason: null });
    await tx.posFiscalDevice.updateMany({ where: { id: o.deviceId, branchId: b.branchId }, data: { lastReceipt: receiptNo, lastActionAt: now, ...(zNo ? { lastZ: zNo } : {}) } });
    await this.log(tx, actor, 'DONE', o, problem, { number: receiptNo, zNo, amount, recovered: !!r.recovered }, b.terminalId);
    return { status: 'DONE', problem };
  }
}

/** Kasaya giden cihaz ayarları. PIN ve gizli alan gitmez. */
function view(d: PosFiscalDevice) {
  return { id: d.id, name: d.name, brand: d.brand, model: d.deviceModel, serial: d.serial, registration: d.registration,
    connection: d.connection, host: d.host, port: d.port, mode: d.mode };
}
