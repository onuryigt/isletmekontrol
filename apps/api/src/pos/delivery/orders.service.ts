import { createHash } from 'node:crypto';
import { clearReceipts, verifyReceipts } from './marketplace-receipts';
import { cancellationReason, cancelledIds, rememberCancellations, wasCancelled, afterCancellation } from './marketplace-cancellations';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, PosDelivery } from '@prisma/client';
import { mobilePayFromEnv, requireMobilePay } from '../../mobile-app/mobile-pay';
import { billLeft, tipLeft } from '../../mobile-app/mobile-refund';
import { PrismaService, Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { PosCatalogService } from '../catalog.service';
import { runKitchenHook } from '../kitchen/kitchen-hook';
import type { MemberAccess } from '../members';
import { verifyPin } from '../pin-check';
import type { StaffCtx } from '../pos-auth.service';
import { tillExpired } from '../drawer/session-day';
import { receiveCourierCash } from '../drawer/transfers';
import { droppedNotesOf, PosTicketsService } from '../tickets.service';
import { orderLinks } from './customer-card';
import { ActionDto, OrderDto, PullDto } from './delivery.dto';
import { assertSameOrder, bridgeMode, bridgeReasons, marketplaces } from './bridge';
import { DeliveryDrivers, localReasons, RemoteOrder } from './drivers';
import { vatOf } from '../money';
import { checkZoneMinimum, resolveZone } from './zones';
import { busyMinutes, busyNow } from './busy';
import { cancelCourier, lastCourierReceipt, requestCourier, type CourierReceipt } from './courier';
import { dispatch } from './dispatch';
import { COMMISSION_PLATFORMS, orderCommission } from './commission';
import { requirePosAddon } from '../branch-availability';
import { json, settings, Settings, staffList, BranchScope } from './settings';
import { carrier, GROUPS, kitchenTime, nextActions, preparation, promisedAt, transitions } from './workflow';

export type PollResult = {
  imported: number;
  duplicates: number;
  cancellations?: number;
  approvalId?: string;
  skipped?: true;
};

// Preserve line order, but ignore JSON object key order. Persist no extra customer data.
// A manual retry keeps its operation ID. A repeated platform pull can have a new
// operation ID and must be compared after the platform's product mapping.
function intentHash(branchId: string, dto: OrderDto, externalId?: string) {
  const payload = { branchId, ...dto, ...(externalId ? { clientOpId: undefined, externalId } : {}) };
  const canonical = JSON.stringify(payload, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  return createHash('sha256').update(canonical).digest('hex');
}

function orderConflict(deliveryId: string) {
  return new ConflictException({ statusCode: 409, code: 'DELIVERY_ORDER_CONFLICT', deliveryId,
    message: 'Bu işlem için kayıtlı bir sipariş var. Değişiklikler uygulanmadı. Yeni sipariş açmadan önce kaydı kontrol edin.' });
}

const missing = () => new NotFoundException('Sipariş bulunamadı.');
export const event = (ctx: StaffCtx, action: string, at: Date) => ({ action, at: at.toISOString(), by: ctx.staffName });
export function allowedReasons(drivers: DeliveryDrivers, s: BranchScope, cfg: Settings, d: PosDelivery) {
  const provider = cfg.platforms[d.channel];
  if (provider?.driver === 'bridge') return bridgeReasons;
  if (bridgeMode()) return localReasons;
  return provider ? drivers.platform(s, provider).reasons() : localReasons;
}
export const manager = (ctx: StaffCtx) => ctx.access.coversBranch('POS_MANAGE', { id: ctx.branchId, businessId: ctx.businessId });

@Injectable()
export class OrdersService {
  constructor(private db: PrismaService, private tickets: PosTicketsService, private catalog: PosCatalogService, private drivers: DeliveryDrivers) { }

  async watch(tx: Tx, ctx: StaffCtx, platform: string): Promise<PollResult> {
    if (!bridgeMode() || !marketplaces.includes(platform)) throw new BadRequestException('Platform köprüsü etkin değil.');
    const skipped: PollResult = { imported: 0, duplicates: 0, skipped: true };
    const { accountId, branchId } = ctx;
    // Never queue all tills behind a slow remote GET. The claim and import
    // commit together, so a failed poll cannot hide work from the next till.
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${'pos-watch:' + branchId + ':' + platform}, 0)) AS acquired`;
    if (!lock.acquired) return skipped;
    const claimed = await tx.$executeRaw`
      INSERT INTO pos_marketplace_watch(account_id, branch_id, platform, next_poll_at)
      VALUES (${accountId}::uuid, ${branchId}::uuid, ${platform}, clock_timestamp() + interval '15 seconds')
      ON CONFLICT (account_id, branch_id, platform) DO UPDATE SET next_poll_at = EXCLUDED.next_poll_at
      WHERE pos_marketplace_watch.next_poll_at <= clock_timestamp()`;
    if (!claimed) return skipped;
    const result = await this.sync(tx, ctx, platform);
    // Cancellations defer the order batch until the immediate follow-up.
    if (result.cancellations) await tx.$executeRaw`
      DELETE FROM pos_marketplace_watch
      WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid AND platform = ${platform}`;
    return result;
  }

  async sync(tx: Tx, ctx: StaffCtx, platform: string) {
    if (!bridgeMode() || !marketplaces.includes(platform)) throw new BadRequestException('Platform köprüsü etkin değil.');
    await requirePosAddon(tx, ctx.accountId, ctx.branchId, 'CHANNELS');
    const cfg = (await settings(tx, ctx)).platforms[platform];
    if (!cfg?.enabled || cfg.driver !== 'bridge') throw new ConflictException('Platform bu şubede kapalı.');
    const provider = this.drivers.platform(ctx, cfg);
    if (!provider.pullBatch) throw new ConflictException('Platform bildirimleri okunamıyor.');
    const incoming = await provider.pullBatch();
    // Avoid holding the branch write lock over the network read. Reject stale credentials/mappings.
    const current = (await settings(tx, ctx, true)).platforms[platform];
    if (JSON.stringify(current) !== JSON.stringify(cfg)) throw new ConflictException('Platform ayarları değişti. Yeniden alın.');
    // Commit new cancellation notices first. An unrelated malformed product or
    // pricing mismatch must not roll back a stop already received from the bridge.
    const cancellations = await rememberCancellations(tx, ctx, platform, current.remoteBranch, incoming.cancellations);
    if (cancellations) return { imported: 0, duplicates: 0, cancellations };
    const stopped = await cancelledIds(tx, ctx, platform, current.remoteBranch, incoming.orders.map(r=>r.externalId));
    const orders = incoming.orders.filter(o=>!stopped.has(o.externalId));
    const known = await tx.posExternalOrder.findMany({
      where: { accountId: ctx.accountId, branchId: ctx.branchId, platform, externalId: { in: orders.map(r => r.externalId) } },
      select: { externalId: true, raw: true },
    });
    const fresh = orders.filter(o => {
      const duplicate = known.find(row => row.externalId === o.externalId);
      if (!duplicate) return true;
      assertSameOrder(duplicate.raw, o.raw);
      return false;
    });
    // A terminal must still honor earlier server observations after watch is disabled.
    await verifyReceipts(tx, ctx, platform, current.remoteBranch, fresh);
    // Commit the ticket before any remote action. Only its first importer may
    // attempt automatic approval. A repeated poll must never retry approval.
    const batch = current.autoAccept ? fresh.slice(0, 1) : fresh;
    let imported = 0;
    let approvalId: string | undefined;
    for (const remote of batch) {
      const result = await this.create(tx, ctx, remote.order, remote);
      if (result.duplicate) continue;
      imported++;
      if (current.autoAccept) approvalId = result.id;
    }
    // Automatic approval imports only the first new order. Preserve the rest.
    await clearReceipts(tx, ctx, platform, current.remoteBranch, [
      ...known.map(row => row.externalId), ...batch.map(order => order.externalId),
    ]);
    return { imported, duplicates: stopped.size + known.length + batch.length - imported, approvalId };
  }

  async approveImported(tx: Tx, ctx: StaffCtx, platform: string, id: string) {
    const cfg = (await settings(tx, ctx, true)).platforms[platform];
    if (!bridgeMode() || cfg?.driver !== 'bridge' || !cfg.enabled || !cfg.autoAccept) return;
    const pending = await tx.posDelivery.findFirst({
      where: { id, branchId: ctx.branchId, channel: platform, status: 'PENDING' }, select: { id: true, externalOrders:{select:{raw:true}} },
    });
    if (pending && !pending.externalOrders.some(row=>wasCancelled(row.raw))) await this.act(tx, ctx, id, { action: 'approve' }, undefined, cfg.minutes);
  }

  async create(tx: Tx, ctx: StaffCtx, input: OrderDto | PullDto, received?: RemoteOrder, opts: { staffForm?: boolean; priceChannel?: string; /** Uygulamadan sipariş veren üye. */ member?: { ref: string; label: string } } = {}) {
    const { accountId, branchId, businessId } = ctx;
    const cfg = await settings(tx, ctx, true);
    const now = new Date();
    const platform = 'platform' in input ? input.platform : null;
    const connection = platform ? cfg.platforms[platform] : null;
    let dto: OrderDto = input;
    let external: { platform: string; externalId: string; raw: Prisma.InputJsonValue } | null = null;
    if ('platform' in input) {
      if (COMMISSION_PLATFORMS.includes(input.platform)) await requirePosAddon(tx, accountId, branchId, 'CHANNELS');
      if (!connection?.enabled) throw new ConflictException('Platform bu şubede kapalı.');
      const remote = received ?? (await this.drivers.platform(ctx, connection).pullOrders(input))[0];
      if (!remote?.externalId) throw new BadRequestException('Dış sipariş numarası gerekli.');
      dto = { ...remote.order, courier: remote.courier, paymentChannel: remote.paymentChannel };
      const prev = await tx.posExternalOrder.findFirst({
        where: { branchId, platform: input.platform, externalId: remote.externalId },
        select: { deliveryId: true, raw: true, delivery: { select: { orderIntentHash: true } } },
      });
      if (prev) {
        if (received) assertSameOrder(prev.raw, received.raw);
        else if (prev.delivery.orderIntentHash !== intentHash(branchId, dto, remote.externalId)) throw orderConflict(prev.deliveryId);
        return { id: prev.deliveryId, duplicate: true };
      }
      external = { platform: input.platform, externalId: remote.externalId, raw: json(remote.raw) };
    } else {
      if (!cfg.branch.phone) throw new ForbiddenException('Telefon siparişi kapalı.');
      if (input.courier === 'PLATFORM') throw new BadRequestException('Platform kuryesi seçilemez.');
    }
    const orderIntentHash = received ? null : intentHash(branchId, dto, external?.externalId);
    const prev = await tx.posDelivery.findFirst({ where: { branchId, clientOpId: dto.clientOpId }, select: { id: true, orderIntentHash: true } });
    if (prev && received) throw new ConflictException('Platform siparişi işlem kimliği başka bir siparişte kullanılmış.');
    // A null digest predates this check. Ask the cashier to reconcile instead of guessing.
    if (prev && (external || !prev.orderIntentHash || prev.orderIntentHash !== orderIntentHash)) throw orderConflict(prev.id);
    if (prev) return { id: prev.id, duplicate: true, ...(received ? {} : await this.droppedOf(tx, prev.id)) };
    const customer = dto.customerId ? await tx.posCustomer.findFirst({ where: { id: dto.customerId, branchId } }) : null;
    if (dto.customerId && !customer) throw new NotFoundException('Müşteri bulunamadı.');
    // Kart üyeden önce tutulur: üye silme de bu sırayla kilitler, sipariş yazılırken karta sonradan dönülmez.
    if (customer) await tx.$queryRaw`SELECT id FROM pos_customers WHERE id = ${customer.id}::uuid FOR KEY SHARE`;
    // Uygulamadan sipariş verenin kimliği üyeliğidir: yazdığı telefon başkasının olabilir, o kartın carisi ve puanı kullanılmaz.
    const links = customer && !opts.member ? await orderLinks(tx, ctx, customer) : null;
    const address = dto.addressId && customer ? await tx.posAddress.findFirst({ where: { id: dto.addressId, branchId, customerId: customer.id, expiresAt: { gt: now } } }) : null;
    if (dto.addressId && !address) throw new NotFoundException('Adres bulunamadı.');
    const courier = dto.orderType === 'TAKEAWAY' ? 'PICKUP' : dto.courier ?? 'OWN';
    if (courier !== 'PICKUP' && courier !== 'PLATFORM' && !dto.addressId) throw new BadRequestException('Paket için adres seçin.');
    if (carrier(courier) && !cfg.platforms[courier]?.enabled) throw new ConflictException('Kurye bağlantısı kapalı.');
    const channel = platform ?? dto.orderType;
    if (!platform && dto.promisedLocal && !cfg.branch.scheduledOrders) throw new ForbiddenException('İleri tarihli sipariş kapalı.');
    const promised = promisedAt(dto.promisedLocal, ctx.timezone, now);
    // Etkin bölgesi olmayan şubede `area` boştur ve hiçbir şey değişmez.
    const area = !platform && address && courier !== 'PICKUP' ? await resolveZone(tx, ctx, address) : null;
    const zone = area?.zone ?? null;
    // k4-sadakat 4: kapsam dışı hazır not yalnız personelin doldurduğu formda ayıklanır; platform ve uygulama siparişinin notu müşterinindir.
    const ticket = await this.tickets.orderLines(tx, ctx, dto.orderType, channel, dto.items, links?.customerRef ?? opts.member?.ref ?? null, undefined, { customerLabel: links ? undefined : opts.member?.label, scopeNotes: !!opts.staffForm && !platform, saleAt: opts.staffForm && !platform ? promised ?? now : undefined, priceChannel: opts.priceChannel, typeName: platform ? null : dto.typeName?.trim(), partyId: links?.partyId, customerId: customer?.id, fee: zone && { amount: zone.fee, taxRateBp: zone.taxRateBp } });
    const deliveryFee = zone?.fee ?? 0;
    if (!platform && dto.paymentChannel === 'ONLINE' && dto.confirmedOnlineKurus !== ticket.total) {
      throw new ConflictException({ statusCode: 409, code: 'DELIVERY_ONLINE_CONFIRMATION',
        message: 'Bu siparişin çevrimiçi tahsilatı doğrulanmadı. Güncel sepet tutarını ve ödemeyi kontrol edin.',
        ...(deliveryFee ? { total: ticket.total, deliveryFee } : {}) });
    }
    if (received && ticket.total !== received.total) throw new ConflictException('Platform ile kasa toplamı farklı. Kanal fiyatlarını ve indirimleri kontrol edin.');
    const cart = ticket.total - deliveryFee;
    if (zone) checkZoneMinimum(zone, cart);
    if ((zone?.minimum ?? null) === null && cart < cfg.branch.minimum) throw new BadRequestException('Sepet şubenin alt sınırının altında.');
    const cost = await this.catalog.deliveryCost(tx, businessId, ticket.id);
    const d = await tx.posDelivery.create({
      data: {
        accountId, branchId, channel, courier, ticketId: ticket.id, clientOpId: dto.clientOpId, orderIntentHash, customerId: customer?.id, addressId: dto.addressId,
        paymentChannel: dto.paymentChannel, collected: dto.paymentChannel === 'ONLINE', items: json(dto.items), note: dto.note ?? '',
        timeline: json([event(ctx, 'create', now)]), ...(await orderCommission(tx, ctx, platform, connection, now)), cost, promisedAt: promised, createdAt: now,
        zoneId: zone?.id, zoneName: zone?.name, deliveryFee, deliveryFeeTax: zone ? vatOf(deliveryFee, zone.taxRateBp) : 0,
      }
    });
    if (external) await tx.posExternalOrder.create({ data: { ...external, accountId, branchId, deliveryId: d.id } });
    if (!received && connection?.autoAccept) await this.act(tx, ctx, d.id, { action: 'approve' }, undefined, connection.minutes);
    await this.drivers.notify(tx, ctx, 'ORDER', d.id);
    // k5-kapanis (9): ayıklanan kapsam dışı not yanıtta bildirilir (yalnız varsa).
    return { id: d.id, ticketId: d.ticketId, total: ticket.total, duplicate: false, ...(links && (links.view.party || links.view.member || links.view.hasTax) ? { customer: links.view } : {}), ...(zone ? { zoneName: zone.name, deliveryFee } : {}), ...(ticket.droppedNotes ? { droppedNotes: ticket.droppedNotes } : {}) };
  }

  /** k5-kapanis (9): tekrar gelen (ör. çevrimdışı kuyruktan) siparişte ayıklanan notlar sipariş olayından okunur. */
  private async droppedOf(tx: Tx, deliveryId: string) {
    const d = await tx.posDelivery.findUnique({ where: { id: deliveryId }, select: { ticketId: true } });
    const ev = d ? await tx.posTicketEvent.findFirst({ where: { ticketId: d.ticketId, type: 'DELIVERY_ORDER' }, select: { payload: true }, orderBy: { createdAt: 'asc' } }) : null;
    return ev ? droppedNotesOf(ev.payload) : {};
  }

  async checkPin(ctx: StaffCtx, id: string, dto: ActionDto) {
    if (!dto.approval) return null;
    if (dto.approval.membershipId === ctx.membershipId) throw new ForbiddenException('Kendi işleminizi onaylayamazsınız.');
    const d = await this.db.run({ accountId: ctx.accountId }, tx => tx.posDelivery.findFirst({ where: { branchId: ctx.branchId, id }, select: { ticket: { select: { number: true, id: true } } } }));
    if (!d) throw missing();
    return verifyPin(this.db, ctx, dto.approval.membershipId, dto.approval.pin, 'CANCEL_TICKET', d.ticket);
  }

  /**
   * Seçilen paketler aynı kuryeye verilir ya da birlikte yola çıkar. Hepsi önce denetlenir: biri artık uygun
   * değilse ya da kuryenin sınırına sığmıyorsa hiçbiri değişmez.
   */
  async actTogether(tx: Tx, ctx: StaffCtx, id: string, dto: ActionDto, approver: MemberAccess | null = null) {
    const ids = [...new Set(dto.together ?? [])].filter(other => other !== id).sort();
    if (!ids.length) return this.act(tx, ctx, id, dto, approver);
    const { branchId } = ctx;
    if (!['call', 'handover'].includes(dto.action)) throw new BadRequestException('Bu adım birden çok pakete uygulanamaz.');
    const cfg = await settings(tx, ctx, true);
    const rows = await tx.posDelivery.findMany({ where: { branchId, id: { in: [id, ...ids] } }, include: { externalOrders: true, ticket: { select: { number: true } } } });
    const main = rows.find(d => d.id === id);
    if (!main || rows.length !== ids.length + 1) throw missing();
    const wanted = dto.action === 'call' ? 'READY' : 'CALLED';
    const changed = rows.filter(d => d.status !== wanted || d.courier !== 'OWN' || !cfg.branch.assign || (dto.action === 'handover' && d.shiftId !== main.shiftId) || d.externalOrders.some(row => wasCancelled(row.raw)));
    if (changed.length) throw new ConflictException({ statusCode: 409, code: 'DELIVERY_TOGETHER_CHANGED', message: tmsg('#{n} artık birlikte gönderilemez. Hiçbir paket değişmedi. Güncel listeden yeniden seçin.', { n: changed[0].ticket.number }), numbers: changed.map(d => d.ticket.number) });
    const { together: _, ...one } = dto;
    if (dto.action === 'call') Object.assign(one, { shiftId: await this.assignCourier(tx, ctx, cfg, dto, rows.length), auto: undefined });
    const result = await this.act(tx, ctx, id, one, approver);
    for (const other of ids) await this.act(tx, ctx, other, one, approver);
    return { ...result, together: ids };
  }

  async act(tx: Tx, ctx: StaffCtx, id: string, dto: ActionDto, approver: MemberAccess | null = null, /** Otomatik kabulde bağlantının süresi. */ autoMinutes?: number) {
    const { branchId, accountId } = ctx;
    const { action } = dto;
    const cfg = await settings(tx, ctx, true);
    const now = new Date();
    await tx.$queryRaw`SELECT id FROM pos_deliveries WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND id=${id}::uuid FOR UPDATE`;
    const read = () => tx.posDelivery.findFirst({ where: { id, branchId }, include: { externalOrders: true, ticket: { include: { lines: true } }, shift: true } });
    let d = await read();
    if (!d) throw missing();
    const previous = carrier(d.courier) ? lastCourierReceipt(d.timeline) : undefined;
    if ((action === 'call' && previous?.status === 'ACCEPTED') ||
        (action === 'cancel' && d.status === 'CANCELLED' && carrier(d.courier))) {
      return { id, status: d.status, courierReceipt: previous, duplicate: true };
    }
    const remoteCancelled = d.externalOrders.some(row=>wasCancelled(row.raw));
    const actions = nextActions(d, cfg.branch.assign);
    if (!(remoteCancelled ? afterCancellation(actions,manager(ctx)) : actions).includes(action)) throw new ConflictException('Bu adım artık uygulanamaz. Panoyu yenileyin.');
    // Kart cihazı, fiş ve kurye çağrıları geri alınamaz: hesap önce kilitlenir. Başka kasada kapandıysa
    // ya da kısmen ödendiyse hiçbiri başlamaz; tutarı değiştiyse kilitten sonraki tutar tahsil edilir.
    if (action === 'deliver') {
      await this.tickets.lockForDelivery(tx, ctx, d.ticketId);
      d = await read();
      if (!d) throw missing();
    }
    /** Üyenin uygulamada hesapla birlikte ödediği bahşiş. */
    let tip = 0;
    // Bir deneme veritabanı taşındığında eski gel-al siparişindeki "ödendi"
    // bayrağı tek başına yeterli değildir. İptal ve ret yolu açık kalır.
    if (['TAKEAWAY', 'DELIVERY'].includes(d.channel) && d.paymentChannel === 'ONLINE' && ['approve', 'prepared', 'handover', 'deliver'].includes(action)) {
      const order = await tx.mobileOrder.findFirst({
        where: { accountId, branchId, deliveryId: id, kind: 'PICKUP', payMode: 'APP' },
        select: { paymentId: true, memberId: true },
      });
      if (order) {
        const pay = mobilePayFromEnv();
        requireMobilePay(pay);
        const payment = order.paymentId && await tx.mobilePayment.findFirst({
          where: { id: order.paymentId, accountId, businessId: ctx.businessId, memberId: order.memberId, ticketId: d.ticketId },
          select: { provider: true, status: true, amount: true, tip: true, refundedAmount: true },
        });
        if (!payment || payment.status !== 'PAID' || billLeft(payment) !== d.ticket.total) {
          throw new ConflictException('Uygulama tahsilatı doğrulanmadı. Siparişi kontrol edin.');
        }
        requireMobilePay(pay, payment.provider);
        tip = tipLeft(payment);
      }
    }
    const status = transitions[action];
    const change: Prisma.PosDeliveryUncheckedUpdateInput = { status };
    const carrierConfig = carrier(d.courier) ? cfg.platforms[d.courier] : null;
    const courier = carrierConfig ? this.drivers.courier(ctx, carrierConfig) : null;
    if (carrier(d.courier) && !courier) throw new ConflictException('Kurye bağlantısı bulunamadı.');
    let courierReceipt: CourierReceipt | undefined;
    const timeline = (step: string) => json([...(d.timeline as Prisma.JsonArray), {
      ...event(ctx, step, now), courierReceipt,
      // Keep explicit delivery times distinct from the operational deadline, even when they coincide.
      ...(step === 'approve' ? { timeSource: d.promisedAt ? 'CHOSEN' : 'ESTIMATED' } : {}),
    }]);
    if (action === 'call' && courier) {
      const result = await requestCourier(d, courier, !!carrierConfig?.enabled, dto.retryOf);
      courierReceipt = result.receipt;
      if (result.duplicate || courierReceipt.status !== 'ACCEPTED') {
        if (!result.duplicate) await tx.posDelivery.update({
          where: { branchId, id },
          data: { timeline: timeline(courierReceipt.status === 'PENDING' ? 'courierPending' : 'courierRejected') },
        });
        return { id, status: d.status, courierReceipt, duplicate: result.duplicate };
      }
    }
    const reason = dto.reason?.trim() ?? '';
    const connection = cfg.platforms[d.channel];
    const platform = connection && !remoteCancelled ? this.drivers.platform(ctx, connection) : null;
    const externalId = d.externalOrders[0]?.externalId ?? id;
    if (['cancel', 'reject', 'fail'].includes(action)) {
      if (!reason || (remoteCancelled && reason!==cancellationReason && !bridgeReasons.includes(reason)) || (platform && !platform.reasons().includes(reason))) throw new BadRequestException('Geçerli bir sebep gerekli.');
      Object.assign(change, { reason, completedAt: now, kitchenDue: null });
      await this.tickets.finishDelivery(tx, ctx, d.ticketId, action, reason, approver);
      if (d.kitchenAt) await runKitchenHook({
        tx, ctx, ticketId: d.ticketId, type: 'CANCEL_TICKET',
        // Cancellation follows the VOID switch and routing, independent of acceptance printing.
        dto: { clientOpId: id + ':cancel' },
      });
      if (action === 'cancel' && courier && previous?.status === 'ACCEPTED') {
        courierReceipt = await cancelCourier(d, courier, previous.reference);
      }
    }
    let minutes = action === 'approve' ? preparation(dto.minutes ?? autoMinutes, d.courier, cfg.branch.requireMinutes, connection?.minutes ?? 15) : null;
    // Yoğunken yalnız kişinin elle seçmediği süre uzar.
    if (minutes !== null && dto.minutes === undefined) minutes = busyMinutes(busyNow(cfg, now), minutes, d.courier === 'MAXIJETT' ? 'MAXIJETT' : platform ? 'PLATFORM' : null);
    if (minutes !== null) {
      const due = kitchenTime(d.promisedAt, minutes, now);
      Object.assign(change, { acceptedAt: now, kitchenDue: due, promisedAt: d.promisedAt ?? new Date(+now + minutes * 60000) });
    }
    if (action === 'call' && !courier) {
      change.shiftId = await this.assignCourier(tx, ctx, cfg, dto);
    } else if (!courierReceipt && (d.status === 'CALLED' || GROUPS[d.status] === 'ROAD')) await courier?.updateStatus(id, action);
    if (action === 'deliver') {
      if (platform) {
        const lines = d.ticket.lines.filter(l => l.asSaleLine && !l.removedAt).map(l => ({ taxRateBp: l.taxRateBp, total: l.total }));
        if (!await this.drivers.fiscal.issue(id, lines)) {
          if (bridgeMode()) throw new ConflictException('Mali fiş doğrulanmadı. ÖKC bağlantısını kontrol edin.');
          throw new ConflictException({ statusCode: 409, code: 'POS_DELIVERY_RECEIPT', message: 'Deneme fişi hazırlanamadı. Ürünlerin KDV bilgilerini kontrol edin.' });
        }
      }
      const ok = await this.drivers.payment.collect(tx, { accountId, branchId, ticketId: d.ticketId, paymentChannel: d.paymentChannel, amount: d.ticket.total, alreadyPaid: d.collected });
      if (!ok) throw new ConflictException('Tahsilat doğrulanmadı.');
      Object.assign(change, { collected: true, completedAt: now });
      if (d.shiftId && d.paymentChannel === 'CASH') await tx.posCourierShift.update({ where: { id: d.shiftId, branchId, closedAt: null }, data: { cash: { increment: d.ticket.total } } });
      await this.tickets.finishDelivery(tx, ctx, d.ticketId, action, '', null, { channel: d.paymentChannel, amount: d.ticket.total, tip });
    }
    change.timeline = timeline(action);
    await tx.posDelivery.update({ where: { branchId, id }, data: change });
    if (action === 'approve') await dispatch(tx, ctx, id, now, this.drivers, ctx);
    // No remote transition before local validations, kitchen dispatch and fiscal checks.
    if (minutes !== null) await platform?.accept(externalId, minutes);
    else if (action === 'reject') await platform?.reject(externalId, reason);
    else await platform?.updateStatus(externalId, action, reason);
    return { id, status, courierReceipt };
  }

  /**
   * Şube kilidi `act` başında alındı: iki kasa aynı anda atasa da ikincisi birincinin paketini sayar.
   * Seçilen kurye doluysa 409; `auto` ise dolu kurye atlanır, en az paketi olana (eşitse vardiyası önce açılana) verilir.
   */
  private async assignCourier(tx: Tx, ctx: StaffCtx, cfg: Settings, dto: ActionDto, /** Birlikte verilecek paket sayısı. */ packages = 1) {
    const { branchId } = ctx;
    const auto = dto.auto && !dto.shiftId;
    const shifts = dto.shiftId || auto
      ? await tx.posCourierShift.findMany({ where: { branchId, closedAt: null, ...(dto.shiftId ? { id: dto.shiftId } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : [];
    const staff = shifts.length ? await staffList(tx, ctx) : [];
    const open = shifts.filter(s => cfg.branch.couriers.includes(s.membershipId) && staff.some(m => m.membershipId === s.membershipId));
    if (!open.length) throw new BadRequestException('Açık bir kurye vardiyası seçin.');
    const limit = cfg.branch.courierLimit || Infinity;
    if (!auto && limit === Infinity) return open[0].id;
    const counts = await tx.posDelivery.groupBy({ by: ['shiftId'], where: { branchId, shiftId: { in: open.map(s => s.id) }, completedAt: null }, _count: true });
    const active = (id: string) => counts.find(c => c.shiftId === id)?._count ?? 0;
    const free = open.filter(s => active(s.id) + packages <= limit).sort((a, b) => active(a.id) - active(b.id));
    if (free.length) return free[0].id;
    if (packages > 1) throw new ConflictException({ statusCode: 409, code: 'DELIVERY_TOGETHER_LIMIT', message: tmsg('{n} paket kuryenin sınırını aşıyor. Daha az paket ya da başka kurye seçin.', { n: packages }), limit });
    throw new ConflictException(auto
      ? { statusCode: 409, code: 'DELIVERY_COURIER_NONE_FREE', message: tmsg('Bütün kuryeler paket sınırında. Bir teslimat bitince yeniden deneyin.'), limit }
      : { statusCode: 409, code: 'DELIVERY_COURIER_FULL', message: tmsg('Kurye paket sınırına ulaştı. Başka kurye seçin.'), limit, active: active(open[0].id) });
  }

  async shift(tx: Tx, ctx: StaffCtx, membershipId: string, close: boolean, seen: { shiftId?: string; expectedCash?: number } = {}) {
    const { branchId, accountId } = ctx;
    if (!manager(ctx) && membershipId !== ctx.membershipId) throw new ForbiddenException('Yalnız kendi vardiyanızı yönetebilirsiniz.');
    const cfg = await settings(tx, ctx, true);
    const open = await tx.posCourierShift.findFirst({ where: { branchId, membershipId, closedAt: null } });
    if (close) {
      // Kasiyer yalnız ekranda gördüğü vardiyayı ve tutarı devralır. Yanıtı kaybolan istek yinelenirse aynı
      // kapanış döner; kuryenin sonradan açılan vardiyasına dokunulmaz. Kilit yukarıda alındı.
      const { shiftId, expectedCash } = seen;
      const target = shiftId && shiftId !== open?.id
        ? await tx.posCourierShift.findFirst({ where: { id: shiftId, branchId, membershipId, closedAt: { not: null } } })
        : open;
      if ((shiftId && !target) || (target && expectedCash !== undefined && target.cash !== expectedCash)) {
        throw new ConflictException({ statusCode: 409, code: 'POS_COURIER_SHIFT_CHANGED', message: 'Vardiya ya da tutar değişti. Güncel tutarı görüp yeniden onaylayın.' });
      }
      if (target?.closedAt) return { ...target, alreadyClosed: true };
      const active = open ? await tx.posDelivery.count({ where: { branchId, shiftId: open.id, completedAt: null } }) : 0;
      // Süresi dolan kasada teslim yazılamaz ama gün sonu kurye nakdini bekler. Toplanan nakit devredilir,
      // yoldaki paketler kuryenin yeni vardiyasına geçer ve teslim edildikleri güne yazılır (docs/pos-8.md).
      if (!open || (active && !(open.cash > 0 && await tillExpired(tx, accountId, branchId)))) throw new ConflictException('Açık vardiya bulunamadı veya teslimat sürüyor.');
      const receivedBy = await receiveCourierCash(tx, ctx, open);
      const closed = { ...await tx.posCourierShift.update({ where: { id: open.id, branchId }, data: { closedAt: new Date() } }), ...(receivedBy ? { receivedBy } : {}) };
      if (!active) return closed;
      const next = await tx.posCourierShift.create({ data: { branchId, accountId, membershipId, name: open.name } });
      const moved = await tx.posDelivery.updateMany({ where: { branchId, shiftId: open.id, completedAt: null }, data: { shiftId: next.id } });
      return { ...closed, movedDeliveries: moved.count };
    }
    if (open) return open;
    const staff = (await staffList(tx, ctx)).find(m => m.membershipId === membershipId);
    if (!staff || !cfg.branch.assign || !cfg.branch.couriers.includes(membershipId)) throw new ForbiddenException('Bu şubeye atanmış kurye gerekli.');
    return tx.posCourierShift.create({ data: { branchId, accountId, membershipId, name: staff.name } });
  }
}
