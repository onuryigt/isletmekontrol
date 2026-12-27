/**
 * Dış programdan müşteri, paket siparişi ve adisyon (docs/sozlesme/dis-siparis.md).
 *
 * Kendi kuralı yoktur: sipariş `OrdersService`, adisyon `PosTicketsService`
 * üzerinden yazılır; fiyat, stok, mutfak, kasa ve gün kuralları satış ekranıyla
 * aynıdır. Her yazma `Idempotency-Key` ister. İş ile isteğin kaydı aynı
 * işlemdedir: ya ikisi de yazılır ya hiçbiri. Reddedilen istek kaydedilmez,
 * neden giderilince aynı kimlikle yeniden gönderilebilir.
 */
import { ConflictException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

import { audit } from '../audit/audit';
import type { RateLimiter } from '../common/rate-limit';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { foldTr } from '../db/tr-search';
import { tmsg } from '../i18n/msg';
import { appAccess, branchSelect, ctxOf } from '../mobile-app/mobile-pos.service';
import { opId } from '../mobile-app/mobile-refund';
import { branchBlocks } from '../modules/branch-policy';
import { moduleDisabled } from '../modules/errors';
import { isModuleEnabled } from '../modules/module-state';
import { MAX_BODY_DEPTH, validateBody } from '../pos-hub/source-events';
import type { CartLineDto } from '../pos/delivery/delivery.dto';
import { phoneOf, saveCustomers } from '../pos/delivery/customers';
import { OrdersService } from '../pos/delivery/orders.service';
import { settings } from '../pos/delivery/settings';
import { PosEventsService } from '../pos/events.service';
import { toMinor } from '../pos/external-catalog';
import { runKitchenHook } from '../pos/kitchen/kitchen-hook';
import type { StaffCtx } from '../pos/pos-auth.service';
import type { TicketCommandDto } from '../pos/pos.dto';
import { PromoRightLost } from '../pos/promo-rights';
import { ApprovalNeeded, reasonOptions } from '../pos/ticket-ops';
import { PosTicketsService, shortName, type TicketView } from '../pos/tickets.service';
import { phoneRefHash } from '../sales/customer-ref';
import { API_RATE_LIMITER, ApiKeyContext, assertBranchInScope } from './api-key.guard';
import { AddItemsDto, BranchBodyDto, CancelTicketDto, CloseTicketDto, FindCustomerDto, LockTicketDto, OpenExternalTicketDto, TicketNoteDto, WriteCustomerDto, WriteOrderDto } from './order-write.dto';
import { tl } from './v1.service';
import { rememberRequest, replayOf } from './write-request';
import { ensurePaymentMethods } from '../pos/payment-methods.service';

const TIMEOUT_MS = 30_000;
const NEEDS = ['API_ACCESS', 'SALES', 'POS'] as const;
/** Dışarıdan alınabilen ödeme türleri: para doğrulaması, bakiye ya da cihaz istemeyenler. */
export const EXTERNAL_PAYMENT_KINDS = ['CASH', 'CARD'];
/** Müşteri uçlarının anahtar başına sınırı: dakikada ve günde. */
const CUSTOMER_LIMITS = [[30, 60_000], [1000, 86_400_000]] as const;
const NOTE_MAX = 300;
const HOLD_SECONDS = 60;
/** Yolun kendi satış ekranı yetkisi; ötekiler yetkisiz çalışır. */
const ROUTE_PERMISSIONS: Record<string, string[]> = { 'tickets/close': ['POS_TAKE_PAYMENT'], 'tickets/cancel': ['POS_TICKET_CANCEL'] };
const PRICE_FIELD = /price|total|amount|discount|tax|vat|fiyat|tutar|indirim|kdv/i;

type Json = Prisma.InputJsonObject;
type Target = { branchId: string } | { ticketId: string };
interface Job {
  tx: Tx;
  ctx: StaffCtx;
  /** İsteğin satış ekranındaki işlem kimliği. */
  op: string;
}

/** Dış programa olduğu gibi giden ret; öteki retlerin ek alanları (adisyon, müşteri adı, kuruş) düşer. */
class Refused extends HttpException {
  constructor(status: number, code: string, message: string, extra: object = {}) {
    super({ statusCode: status, code, message, ...extra }, status);
  }
}
const locked = () => new Refused(409, 'TICKET_LOCKED', 'Adisyon şu anda kasada düzenleniyor; biraz sonra yeniden deneyin.');
const noTicket = () => new Refused(404, 'NOT_FOUND', 'Adisyon bulunamadı.');

function plain(e: unknown): unknown {
  if (!(e instanceof HttpException) || e instanceof Refused) return e;
  const body = e.getResponse();
  if (!body || typeof body !== 'object') return e;
  const { code, message } = body as { code?: string; message?: string };
  return new HttpException({ statusCode: e.getStatus(), ...(code ? { code } : {}), message }, e.getStatus());
}

/** Dışarıdan gelen fiyat sessizce atlanmaz. Aşırı iç içe gövdeyi `validateBody` reddeder. */
function refusePrices(value: unknown, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > MAX_BODY_DEPTH) return;
  if (Array.isArray(value)) return value.forEach((v) => refusePrices(v, depth + 1));
  for (const [name, v] of Object.entries(value)) {
    if (name !== 'expectedTotal' && PRICE_FIELD.test(name)) {
      throw new Refused(400, 'PRICE_NOT_ALLOWED', tmsg('Fiyat, vergi ve indirim gönderilemez; sunucudaki değerler geçerlidir ({alan}).', { alan: name.slice(0, 40) }));
    }
    refusePrices(v, depth + 1);
  }
}

const out = (t: TicketView) => ({
  ticketId: t.id, number: t.number, status: t.status, orderType: t.orderType, table: t.tableName,
  total: tl(t.total), paid: tl(t.paidTotal), remaining: tl(t.status === 'OPEN' ? t.remaining : 0),
});

@Injectable()
export class OrderWriteService {
  constructor(
    private readonly db: PrismaService,
    private readonly tickets: PosTicketsService,
    private readonly deliveries: OrdersService,
    private readonly events: PosEventsService,
    @Inject(API_RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  // ---- Müşteri ----

  async customer(key: ApiKeyContext, body: unknown, requestId?: string) {
    this.limitCustomers(key);
    const dto = await validateBody(WriteCustomerDto, body);
    const phoneHash = phoneRefHash(phoneOf(dto.phone));
    return this.write(key, 'customers', { branchId: dto.branchId }, body, requestId, async ({ tx, ctx }) => {
      // Aynı numara iki istekte birden gelirse ikincisi ilkinin kartını görür.
      await settings(tx, ctx, true);
      const where = { branchId: ctx.branchId, phoneHash };
      const known = await tx.posCustomer.findFirst({ where, select: { id: true, name: true } });
      const addressOf = (customerId: string) => (dto.address ? tx.posAddress.findFirst({ where: { branchId: ctx.branchId, customerId, address: dto.address, expiresAt: { gt: new Date() } }, select: { id: true } }) : null);
      // Kayıtlı adres olduğu gibi kullanılır: notu silinmez, süren siparişin adresi değişmez.
      const kept = known && await addressOf(known.id);
      if (!known || (dto.address && !kept)) {
        await saveCustomers(tx, ctx, [{
          name: dto.name, phone: dto.phone, kind: 'Müşteri', onNameConflict: 'KEEP',
          ...(kept ? {} : { address: dto.address, note: dto.addressNote, neighborhood: dto.neighborhood }),
        }], { accountId: ctx.accountId, userId: null }, false);
      }
      const saved = known ?? await tx.posCustomer.findFirstOrThrow({ where, select: { id: true, name: true } });
      return { customerId: saved.id, addressId: (kept ?? await addressOf(saved.id))?.id ?? null, created: !known, nameMatches: foldTr(saved.name) === foldTr(dto.name) };
    });
  }

  async findCustomer(key: ApiKeyContext, body: unknown) {
    this.limitCustomers(key);
    const dto = await validateBody(FindCustomerDto, body);
    const phoneHash = phoneRefHash(phoneOf(dto.phone));
    return this.read(key, dto.branchId, async (tx, branchId) => {
      const c = await tx.posCustomer.findFirst({ where: { branchId, phoneHash }, select: { id: true, name: true } });
      if (!c) throw new Refused(404, 'NOT_FOUND', 'Bu numarayla kayıtlı müşteri yok.');
      return { customerId: c.id, name: shortName(c.name) };
    });
  }

  private limitCustomers(key: ApiKeyContext) {
    for (const [limit, windowMs] of CUSTOMER_LIMITS) {
      const hit = this.limiter.hit(`api-customer:${windowMs}:${key.rootKeyId}`, limit, windowMs);
      if (!hit.allowed) throw new Refused(429, 'RATE_LIMIT', tmsg('Müşteri uçları için istek sınırı doldu. {saniye} saniye sonra yeniden deneyin.', { saniye: hit.retryAfterSec }), { retryAfterSec: hit.retryAfterSec });
    }
  }

  // ---- Paket siparişi ----

  async order(key: ApiKeyContext, body: unknown, requestId?: string) {
    refusePrices(body);
    const dto = await validateBody(WriteOrderDto, body);
    return this.write(key, 'orders', { branchId: dto.branchId }, body, requestId, async ({ tx, ctx, op }) => {
      const r = await this.deliveries.create(tx, ctx, {
        clientOpId: op, orderType: dto.orderType, paymentChannel: dto.paymentOnDelivery, items: dto.items, note: dto.note,
        customerId: dto.customerId, addressId: dto.addressId, promisedLocal: dto.promisedLocal,
      });
      if (r.duplicate || !('ticketId' in r) || !r.ticketId) throw new ConflictException('Sipariş açılamadı.');
      this.sameTotal(dto.expectedTotal, r.total!);
      const t = await tx.posTicket.findUniqueOrThrow({ where: { id: r.ticketId }, select: { number: true } });
      return { orderId: r.id, ticketId: r.ticketId, number: t.number, status: 'PENDING', total: tl(r.total), deliveryFee: tl(r.deliveryFee ?? 0) };
    });
  }

  private sameTotal(expected: number | undefined, total: number, field: 'total' | 'remaining' = 'total') {
    if (expected !== undefined && toMinor(expected) !== total) {
      throw new Refused(409, 'TOTAL_CHANGED', 'Tutar sunucudakiyle aynı değil; güncel tutarla yeniden gönderin.', { [field]: tl(total) });
    }
  }

  // ---- Adisyon ----

  async options(key: ApiKeyContext, query: object) {
    const { branchId } = await validateBody(BranchBodyDto, query);
    return this.read(key, branchId, async (tx, id, businessId) => {
      const tables = await tx.posTable.findMany({
        where: { branchId: id, archivedAt: null, area: { archivedAt: null } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, area: { select: { name: true } } },
      });
      await ensurePaymentMethods(tx, key.accountId, businessId);
      const paymentMethods = await tx.posPaymentMethod.findMany({
        where: { businessId, archivedAt: null, OR: [{ kind: 'CASH' }, { kind: 'CARD', allowCloseWithoutIntegration: true }] },
        orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, kind: true },
      });
      const cancelReasons = (await reasonOptions(tx, businessId, 'CANCEL')).map(({ name, needsNote }) => ({ name, needsNote }));
      return { tables: tables.map(({ area, ...t }) => ({ ...t, area: area.name })), paymentMethods, cancelReasons };
    });
  }

  async openTickets(key: ApiKeyContext, query: object) {
    const { branchId } = await validateBody(BranchBodyDto, query);
    return this.read(key, branchId, async (tx, id) => {
      const rows = await tx.posTicket.findMany({
        where: { branchId: id, status: 'OPEN', deliveries: { none: {} }, OR: [{ channel: null }, { channel: 'QR_ORDER' }] },
        orderBy: { openedAt: 'desc' }, take: 500,
        select: { id: true, number: true, status: true, orderType: true, total: true, paidTotal: true, pendingTotal: true, openedAt: true, table: { select: { name: true } } },
      });
      return {
        tickets: rows.map((t) => ({
          ticketId: t.id, number: t.number, status: t.status, orderType: t.orderType, table: t.table?.name ?? null, openedAt: t.openedAt,
          total: tl(t.total), paid: tl(t.paidTotal), remaining: tl(Math.max(0, t.total - t.paidTotal - t.pendingTotal)),
        })),
      };
    });
  }

  ticket(key: ApiKeyContext, id: string) {
    return this.db.run({ accountId: key.accountId }, async (tx) => {
      const ctx = await this.context(tx, key, await this.branchOf(tx, key, { ticketId: id }));
      const t = await this.tickets.viewIn(tx, ctx, id);
      return { ...out(t), lines: t.lines.map((l) => ({ lineId: l.id, menuItemId: l.menuItemId, name: l.name, quantity: Number(l.quantity), total: tl(l.total) })) };
    }, { snapshot: true });
  }

  async open(key: ApiKeyContext, body: unknown, requestId?: string) {
    refusePrices(body);
    const dto = await validateBody(OpenExternalTicketDto, body);
    return this.write(key, 'tickets', { branchId: dto.branchId }, body, requestId, async ({ tx, ctx, op }) => {
      const { ticket } = await this.tickets.openIn(tx, ctx, { clientOpId: op, tableId: dto.tableId, guestCount: dto.guestCount });
      onCommit(() => this.events.publish(ctx.branchId, { type: 'ticket', ticketId: ticket.id, tableId: ticket.tableId, version: ticket.version }));
      return out(dto.items ? await this.addLines(tx, ctx, ticket, dto.items, opId(op + ':items')) : ticket);
    });
  }

  async addItems(key: ApiKeyContext, id: string, body: unknown, requestId?: string) {
    refusePrices(body);
    const dto = await validateBody(AddItemsDto, body);
    return this.write(key, 'tickets/items', { ticketId: id }, body, requestId, async ({ tx, ctx, op }) => {
      const t = await this.lockFree(tx, ctx, key, id);
      if (!t.lock) return out(await this.addLines(tx, ctx, t, dto.items, op));
      // Kalemler kira boşken eklenir; satır kilitli olduğundan araya kimse giremez.
      const until = t.lock.expiresAt;
      await this.tickets.holdIn(tx, ctx, t, key.rootKeyId, null);
      return out(await this.tickets.holdIn(tx, ctx, await this.addLines(tx, ctx, t, dto.items, op), key.rootKeyId, until));
    });
  }

  /** Eklenenler hemen kayda geçer ve mutfağa gider; kasanın taslağına dokunulmaz. */
  private async addLines(tx: Tx, ctx: StaffCtx, t: TicketView, items: CartLineDto[], op: string) {
    const r = await this.tickets.orderLines(tx, ctx, t.orderType, t.orderType, items, null, t.id, { addedBy: op });
    await runKitchenHook({ tx, ctx, ticketId: t.id, type: 'UNLOCK', payload: { lineIds: r.lineIds } });
    return this.tickets.viewIn(tx, ctx, t.id);
  }

  async note(key: ApiKeyContext, id: string, body: unknown, requestId?: string) {
    const dto = await validateBody(TicketNoteDto, body);
    return this.write(key, 'tickets/note', { ticketId: id }, body, requestId, async ({ tx, ctx, op }) => {
      const t = await this.lock(tx, ctx, id);
      // Kasanın yazdığı not silinmez, sonuna eklenir.
      const ticketNote = [t.ticketNote, dto.note].filter(Boolean).join(' · ');
      if (ticketNote.length > NOTE_MAX) throw new Refused(409, 'NOTE_FULL', 'Adisyonun notu dolu; yeni not eklenemedi.');
      return out(await this.command(tx, ctx, t, { clientOpId: op, type: 'SET_TICKET_NOTE', ticketNote }));
    });
  }

  /**
   * Adisyonu dış program adına tutar: kasa salt okunur açar, başka program yazamaz. Süre kendiliğinden
   * biter; aynı anahtar yeniden isteyince uzar. Kasada düzenlenen adisyon alınamaz.
   */
  async hold(key: ApiKeyContext, id: string, body: unknown, requestId?: string) {
    const dto = await validateBody(LockTicketDto, body ?? {});
    return this.write(key, 'tickets/lock', { ticketId: id }, body, requestId, async ({ tx, ctx }) => {
      const t = await this.lockFree(tx, ctx, key, id);
      const until = new Date(Date.now() + (dto.seconds ?? HOLD_SECONDS) * 1000);
      return { ...out(await this.tickets.holdIn(tx, ctx, t, key.rootKeyId, until)), lockedUntil: until.toISOString() };
    });
  }

  /** Yalnız kendi tuttuğunu bırakır; süresi dolmuş ya da kasanın devraldığı adisyona dokunmaz. */
  async release(key: ApiKeyContext, id: string, body: unknown, requestId?: string) {
    if (body && Object.keys(body).length) throw new Refused(400, 'VALIDATION', 'Bu istek gövdede alan almaz.');
    return this.write(key, 'tickets/unlock', { ticketId: id }, body, requestId, async ({ tx, ctx }) => {
      const t = await this.lock(tx, ctx, id);
      const released = t.lock?.membershipId === key.rootKeyId;
      return { ...out(released ? await this.tickets.holdIn(tx, ctx, t, key.rootKeyId, null) : t), released };
    });
  }

  /** Kasadaki iptalin aynısı: sebep listeden, ödemesi alınmış adisyon iptal edilmez, stok ve sayaç geri döner. Onay isteyen iptal kasada yapılır. */
  async cancel(key: ApiKeyContext, id: string, body: unknown, requestId?: string) {
    refusePrices(body);
    const dto = await validateBody(CancelTicketDto, body);
    return this.write(key, 'tickets/cancel', { ticketId: id }, body, requestId, async ({ tx, ctx, op }) => {
      const t = await this.lockFree(tx, ctx, key, id);
      this.sameTotal(dto.expectedTotal, t.total);
      try {
        return out(await this.command(tx, ctx, t, { clientOpId: op, type: 'CANCEL_TICKET', reason: dto.reason, reasonNote: dto.note }));
      } catch (e) {
        if (e instanceof ApprovalNeeded) throw new Refused(409, 'APPROVAL_REQUIRED', 'Bu iptal yönetici onayı ister; kasadan yapılmalı.');
        throw e;
      }
    });
  }

  /** Kalanın tamamını tek ödemeyle alır ve kapatır. Kasa, gün, nakit sınırı ve sadakat kuralı ödeme servisindedir. */
  async close(key: ApiKeyContext, id: string, body: unknown, requestId?: string) {
    refusePrices(body);
    const dto = await validateBody(CloseTicketDto, body);
    let failed: { ctx: StaffCtx; dto: TicketCommandDto } | null = null;
    try {
      return await this.write(key, 'tickets/close', { ticketId: id }, body, requestId, async ({ tx, ctx, op }) => {
        let t = await this.lockFree(tx, ctx, key, id);
        if (await tx.posFiscalConfig.count({ where: { branchId: ctx.branchId, integration: { not: 'NONE' } } })) {
          throw new Refused(409, 'FISCAL_DEVICE_REQUIRED', 'Şubede yazarkasa bağlı; adisyon kasadan kapatılmalı.');
        }
        const method = await tx.posPaymentMethod.findFirst({ where: { id: dto.paymentMethodId, businessId: ctx.businessId, archivedAt: null }, select: { kind: true } });
        if (!method || !EXTERNAL_PAYMENT_KINDS.includes(method.kind)) throw new Refused(400, 'PAYMENT_METHOD_NOT_ALLOWED', 'Bu ödeme yöntemi dışarıdan kullanılamaz.');
        if (dto.tendered !== undefined && method.kind !== 'CASH') throw new Refused(400, 'VALIDATION', 'Alınan tutar yalnız nakitte gönderilir.');
        if (t.payments.some((p) => p.status === 'PENDING' || p.status === 'PENDING_DEVICE_VOID')) throw new Refused(409, 'PAYMENT_PENDING', 'Adisyonda sonucu beklenen ödeme var.');
        this.sameTotal(dto.expectedRemaining, t.remaining, 'remaining');
        if (dto.tendered !== undefined && toMinor(dto.tendered) < t.remaining) throw new Refused(400, 'TENDERED_SHORT', 'Alınan nakit kalan tutardan az.');
        let change = 0;
        if (t.remaining > 0 || !t.paidTotal) {
          const pay = { clientOpId: op, version: t.version, type: 'PAY', paymentMethodId: dto.paymentMethodId, mode: 'FULL', ...(dto.tendered !== undefined ? { tendered: toMinor(dto.tendered) } : {}) } as TicketCommandDto;
          failed = { ctx, dto: pay };
          const before = t.changeGiven;
          t = await this.tickets.commandIn(tx, ctx, id, pay);
          change = t.changeGiven - before;
        }
        if (t.status === 'OPEN') t = await this.command(tx, ctx, t, { clientOpId: opId(op + ':close'), type: 'CLOSE' });
        return { ...out(t), change: tl(change) };
      });
    } catch (e) {
      // Kampanya hakkı bu sırada başka kasada bitti: adisyon yeni tutarıyla kaydedilir, ödeme alınmaz.
      const f = failed as { ctx: StaffCtx; dto: TicketCommandDto } | null;
      if (e instanceof PromoRightLost && f) throw plain(await this.tickets.repriceLost(f.ctx, id, f.dto, e));
      throw plain(e);
    }
  }

  private command(tx: Tx, ctx: StaffCtx, t: TicketView, dto: object) {
    return this.tickets.commandIn(tx, ctx, t.id, { version: t.version, ...dto } as TicketCommandDto);
  }

  /** Satırı kilitler; kapanmış ve paket adisyonu reddeder. */
  private async lock(tx: Tx, ctx: StaffCtx, id: string): Promise<TicketView> {
    await tx.$queryRaw`SELECT id FROM pos_tickets WHERE account_id = ${ctx.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const t = await this.tickets.viewIn(tx, ctx, id);
    if (t.status !== 'OPEN') throw new Refused(409, 'TICKET_CLOSED', 'Bu adisyon kapanmış.');
    if (await tx.posDelivery.count({ where: { branchId: ctx.branchId, ticketId: id } })) throw new Refused(409, 'TICKET_DELIVERY', 'Bu adisyon paket siparişidir; paket panosundan yönetilir.');
    return t;
  }

  /** Satırı kilitler; kasanın ya da başka bir programın tuttuğu adisyonu reddeder. */
  private async lockFree(tx: Tx, ctx: StaffCtx, key: ApiKeyContext, id: string): Promise<TicketView> {
    const t = await this.lock(tx, ctx, id);
    if (t.lock && t.lock.membershipId !== key.rootKeyId) throw locked();
    return t;
  }

  // ---- Ortak ----

  private async write<T extends Json>(key: ApiKeyContext, route: string, target: Target, body: unknown, requestId: string | undefined, fn: (job: Job) => Promise<T>): Promise<T & { replayed: boolean }> {
    if (requestId === undefined) throw new Refused(400, 'IDEMPOTENCY_REQUIRED', 'Idempotency-Key başlığı zorunlu; her yeni işlem için yeni değer gönderin.');
    if (!/^[\x21-\x7e]{1,200}$/.test(requestId)) throw new Refused(400, 'VALIDATION', 'Idempotency-Key en çok 200 karakter, boşluksuz ASCII olmalı.');
    const hash = createHash('sha256').update(JSON.stringify([route, target, body])).digest('hex');
    const op = opId(`dis:${key.rootKeyId}:${requestId}`);
    try {
      return await this.db.run({ accountId: key.accountId }, async (tx) => {
        const ctx = await this.context(tx, key, await this.branchOf(tx, key, target), ROUTE_PERMISSIONS[route]);
        const old = await replayOf<T>(tx, key, requestId, hash);
        if (old) return { ...old, replayed: true };
        // İsteğin kaydı 30 günde silinir; işlem kimliği sipariş ve adisyonda kalır, ikinci kayıt yine açılmaz.
        if (await tx.posTicketEvent.count({ where: { accountId: key.accountId, clientOpId: op } }) || await tx.posDelivery.count({ where: { accountId: key.accountId, clientOpId: op } })) {
          throw new Refused(409, 'IDEMPOTENCY_EXPIRED', 'Bu Idempotency-Key daha önce kullanıldı ve yanıtı artık saklanmıyor; yeni istek için yeni değer gönderin.');
        }
        const result = await fn({ tx, ctx, op });
        await rememberRequest(tx, key, requestId, hash, result);
        const { ticketId, orderId, customerId, number } = result as { ticketId?: string; orderId?: string; customerId?: string; number?: number };
        await audit(tx, { accountId: key.accountId, userId: null }, {
          action: 'api.order_written', entityType: ticketId ? 'PosTicket' : 'PosCustomer', entityId: ticketId ?? customerId,
          meta: { via: 'API', keyPrefix: key.prefix, keyName: ctx.staffName, route, branchId: ctx.branchId, ...(number ? { number } : {}), ...(orderId ? { orderId } : {}) },
        });
        return { ...result, replayed: false };
      }, { timeoutMs: TIMEOUT_MS });
    } catch (e) {
      throw e instanceof PromoRightLost ? e : plain(e);
    }
  }

  private read<T>(key: ApiKeyContext, branchId: string, fn: (tx: Tx, branchId: string, businessId: string) => Promise<T>) {
    return this.db.run({ accountId: key.accountId }, async (tx) => {
      const b = await this.branch(tx, key, await this.branchOf(tx, key, { branchId }));
      return fn(tx, b.id, b.businessId);
    });
  }

  /** İstenen şube kapsam dışıysa 403; kapsam dışındaki ya da başka hesaptaki adisyon yok sayılır. */
  private async branchOf(tx: Tx, key: ApiKeyContext, target: Target): Promise<string> {
    if ('branchId' in target) {
      const id = target.branchId.toLowerCase();
      assertBranchInScope(key, id);
      return id;
    }
    const t = await tx.posTicket.findFirst({ where: { id: target.ticketId, accountId: key.accountId }, select: { branchId: true } });
    if (!t || (key.branchIds.length && !key.branchIds.includes(t.branchId))) throw noTicket();
    return t.branchId;
  }

  private async branch(tx: Tx, key: ApiKeyContext, branchId: string) {
    const b = await tx.branch.findFirst({ where: { id: branchId, accountId: key.accountId, archivedAt: null, business: { archivedAt: null } }, select: branchSelect });
    if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'Şube bulunamadı.' });
    const off = (await branchBlocks(tx, key.accountId)).find((x) => x.branchId === branchId)?.blocked ?? [];
    for (const m of NEEDS) if (off.includes(m) || !(await isModuleEnabled(tx, m))) throw moduleDisabled(m);
    return b;
  }

  /** Terminali ve üyeliği olmayan bağlam; işlem yapan anahtarın adıyla görünür. */
  private async context(tx: Tx, key: ApiKeyContext, branchId: string, permissions: string[] = []): Promise<StaffCtx> {
    const b = await this.branch(tx, key, branchId);
    const { name } = await tx.apiKey.findUniqueOrThrow({ where: { id: key.keyId }, select: { name: true } });
    return { ...ctxOf(key.accountId, b, `Dış program: ${name}`, appAccess(key.accountId, permissions)), terminalName: 'Dış program' };
  }
}
