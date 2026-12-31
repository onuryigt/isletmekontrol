/**
 * Müşteri uygulamasının satış ekranıyla bağı (k-mobil üçüncü geçiş):
 * - gel-al ve eve servis siparişi: masa istemez; var olan paket sipariş altyapısıyla (`OrdersService.create`,
 *   TAKEAWAY → kurye PICKUP, DELIVERY → işletmenin kuryesi) açılır, paket panosunda onaylanır; hazır olunca
 *   ya da yola çıkınca üyeye bildirim gider. İkisinin `mobile_orders.kind` değeri de PICKUP'tır (paket panosuna
 *   bağlı sipariş); hangisi olduğu paket kaydının kanalındadır;
 * - "Uygulamadan öde": masa siparişinde tutar adisyona var olan ödeme komutuyla (PAY) "Mobil ödeme"
 *   yöntemiyle işlenir; iade/iptalde ödeme silme komutuyla (PAYMENT_VOID) geri alınır;
 * - hediye teslim kodu satış ekranında: kod doğrulanınca hediye ürünü adisyona eklenir ve ikram
 *   edilir (sıfır tutar), kod kullanıldı sayılır.
 */
import { basketEarn } from './basket-earn';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { MobilePayment, MobilePaymentRefund } from '@prisma/client';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { actorName } from '../finance/finance-common';
import { OrdersService } from '../pos/delivery/orders.service';
import { checkNotStopped } from '../pos/delivery/busy';
import { settings as deliverySettings } from '../pos/delivery/settings';
import { GROUPS } from '../pos/delivery/workflow';
import type { CartLineDto } from '../pos/delivery/delivery.dto';
import { verifyPin } from '../pos/pin-check';
import type { StaffCtx } from '../pos/pos-auth.service';
import type { ApprovalPinDto, TicketCommandDto } from '../pos/pos.dto';
import { cartOf, checkMinimum, quote, validateCart } from '../pos/qr/cart';
import { checkAppDelivery, checkAppPickup } from '../pos/qr/app-settings';
import { checkOrderRules } from '../pos/qr/menu-rules';
import { appTipOptions, checkAppTip, tipOff } from '../pos/qr/mobile-tips';
import { appChannelOf } from '../pos/qr/app-discount';
import { priceSourceOf } from '../pos/qr/price-source';
import { menuToken, ticketToken, validTicketToken } from '../pos/qr/menu';
import { QrService } from '../pos/qr/qr.service';
import { returnablePayments } from '../pos/payments';
import { openLines, quoteRefund, refundablePayments } from '../pos/refund-quote';
import { gateAppRefund, reasonOptions } from '../pos/ticket-ops';
import { deliveryReady } from '../pos/qr/ready-in';
import { assertTicketsVisible } from '../pos/ticket-visibility';
import { maskCustomer, PosTicketsService } from '../pos/tickets.service';
import { billLeft, CloseAction, leftOf, lockFree, onTicketRefund, opId, postingOp, PreparedRefund, RefundIntent, RefundLine, reserveRefund, settleRefund, tipKept, tipLeft, withRefundIntent } from './mobile-refund';
import { lockRequest, requestReused } from './mobile-repeat';
import { APP_METHOD_PROVIDER, MOBILE_PAYMENT_UNAVAILABLE, requireMobilePay } from './mobile-pay';
import { holdMember } from '../loyalty/loyalty-pool';
import { memberGone, MobileAppService } from './mobile-app.service';
import type { AppDeliveryDto } from './mobile-app.dto';
import { checkDelivery, deliveryForm, forgetExpired, holdDelivery } from './mobile-delivery';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { accountLanguage } from '../i18n/language';
import { ensurePaymentMethods } from '../pos/payment-methods.service';

/** Uygulama ödemesinin adisyondaki yöntemi (var olan MOBILE türü; sağlayıcı anahtarı). */
export { APP_METHOD_PROVIDER } from './mobile-pay';
const APP_METHOD_NAME = 'Mobil ödeme';
const APP_ACTOR = 'Mobil uygulama';
const DAY = 86_400_000;
const round3 = (q: number) => Math.round(q * 1000) / 1000;

/** Paket siparişinin durumu misafir izleme diline. */
export function pickupStage(d: { status: string; channel: string } | null | undefined) {
  if (!d || d.status === 'PENDING') return 'PENDING';
  // Kurye bekleyen paket misafir için hâlâ hazırlanıyordur; "hazır" yazısı onu şubeye çağırır.
  if (d.status === 'READY' && !toAddress(d)) return 'READY';
  if (d.status === 'DELIVERED') return 'SERVED';
  if (GROUPS[d.status] === 'CANCELLED') return 'REJECTED';
  return GROUPS[d.status] === 'ROAD' ? 'ON_WAY' : 'PREPARING';
}
/** Sipariş adrese mi gidiyor (gel-al değil). */
export const toAddress = (d: { channel: string } | null | undefined) => d?.channel === 'DELIVERY';
const STAGE = { status: true, channel: true } as const;
const READY = { promisedAt: true, acceptedAt: true, timeline: true } as const;

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** Hesabın kalanıyla birlikte üyeye dönecek bahşiş. Kasası sayılmış ödemenin bahşişi personelde kalır. */
async function tipDue(tx: Tx, p: MobilePayment): Promise<number> {
  if (!tipLeft(p) || (await tipKept(tx, p))) return 0;
  if (!p.ticketId || !p.ticketPaymentId || !(await returnablePayments(tx, p.ticketId)).includes(p.ticketPaymentId)) return tipLeft(p);
  const row = await tx.posTicketPayment.findUnique({ where: { id: p.ticketPaymentId }, select: { tip: true } });
  return row?.tip ? 0 : tipLeft(p);
}

/** Uygulamadan sipariş veren üyenin adisyondaki kimliği. */
export const ticketMember = (m: { code: string; name: string }) => ({ ref: `c:${m.code}`, label: `${firstName(m.name)} · ${maskCustomer(m.code) ?? ''}`.trim() });

type Branch = { id: string; name: string; businessId: string; timezone: string | null; business: { name: string; timezone: string; currency: string } };

export function ctxOf(accountId: string, b: Branch, staffName: string, access: Access, who: { membershipId?: string | null; userId?: string | null } = {}): StaffCtx {
  const absent = null as unknown as string;
  currentRequestMeta().branchId = b.id;
  return {
    accountId, businessId: b.businessId, branchId: b.id, branchName: b.name, businessName: b.business.name,
    timezone: b.timezone ?? b.business.timezone, currency: b.business.currency,
    terminalId: absent, terminalName: APP_ACTOR, membershipId: (who.membershipId ?? absent) as string, userId: (who.userId ?? absent) as string,
    staffName, access,
  };
}

/** Üyenin uygulamada yaptığı tahsilatı adisyona yazan dar yetkili aktör (yalnız ödeme alma). */
export function appAccess(accountId: string, permissions: string[]) {
  const absent = null as unknown as string;
  return new Access({
    accountId, userId: absent, membershipId: absent, roleId: absent, isOwner: false,
    permissions: permissions.map((permission) => ({ permission, scope: 'ACCOUNT' as const })), unitBusinessIds: [], unitBranches: [],
  });
}

export const branchSelect = { id: true, name: true, businessId: true, timezone: true, business: { select: { name: true, timezone: true, currency: true } } } as const;

/** Menü açıkken fiyat ya da teslimat ücreti değiştiyse üye yeni tutarı görmeden sipariş açılmaz, para alınmaz. */
function checkSeen(seen: number | undefined, total: number) {
  if (seen !== undefined && seen !== total) throw new ConflictException({ statusCode: 409, code: 'APP_TOTAL_CHANGED', total, message: tmsg('Tutar değişti, siparişiniz gönderilmedi. Yeni tutarı görüp yeniden gönderin.') });
}

type PickupCart = { lines?: CartLineDto[]; line?: CartLineDto; ticketToken?: string; delivery?: AppDeliveryDto };

@Injectable()
export class MobilePosService {
  constructor(
    private readonly db: PrismaService,
    private readonly app: MobileAppService,
    private readonly tickets: PosTicketsService,
    private readonly orders: OrdersService,
    private readonly qr: QrService,
  ) {
    // Satış ekranında iade edilen uygulama ödemesi: komut bitince sağlayıcıya gider.
    onTicketRefund((accountId, refundId) => settleRefund(db, app.pay, accountId, refundId));
  }

  // ---------- Gel-al ----------

  private async pickupScope(tx: Tx, member: { accountId: string; businessId: string }, branchId: string, home = false) {
    const branch = await tx.branch.findFirst({ where: { id: branchId, accountId: member.accountId, businessId: member.businessId, archivedAt: null }, select: branchSelect });
    if (!branch) throw new NotFoundException('Şube bulunamadı.');
    const cfg = await deliverySettings(tx, { accountId: member.accountId, branchId });
    (home ? checkAppDelivery : checkAppPickup)(cfg);
    return { branch, cfg };
  }

  /** Eve servis penceresi: kayıtlı adresler ve mahalleler yalnız üyenin kendisine gider. */
  deliveryForm(raw: string | undefined, branchId: string) {
    return this.app.member(raw, async (tx, { member }) => {
      const { branch } = await this.pickupScope(tx, member, branchId, true);
      return { currency: branch.business.currency, ...(await deliveryForm(tx, { accountId: member.accountId, branchId }, member)) };
    });
  }

  deliveryCheck(raw: string | undefined, branchId: string, dto: AppDeliveryDto) {
    return this.app.member(raw, async (tx, { member }) => {
      await this.pickupScope(tx, member, branchId, true);
      const { fee, minimum } = await checkDelivery(tx, { accountId: member.accountId, branchId }, member, dto);
      return { fee, minimum };
    });
  }

  /** Gel-al ve eve servis menüsü: şubenin QR menüsü; sipariş masa yerine paket altyapısına gider. */
  async pickupMenu(raw: string | undefined, branchId: string, home = false) {
    const member = await this.app.member(raw, async (tx, { member }) => {
      await this.pickupScope(tx, member, branchId, home);
      return member;
    });
    const m = await this.qr.menu(menuToken({ accountId: member.accountId, branchId, tableId: null }), undefined, null, home ? 'DELIVERY' : 'PICKUP') as Record<string, unknown> & { style: Record<string, unknown> };
    return {
      ...m, table: home ? 'Eve servis' : 'Gel-al', ticketToken: ticketToken(`pickup:${member.id}:${branchId}`),
      style: { ...m.style, orders: true, direct: true, gps: false, calls: false, validateProductRequest: false },
    };
  }


  private async prepareCart(tx: Tx, member: { id: string; accountId: string; businessId: string; code: string; name: string; phone: string | null }, branchId: string, dto: PickupCart) {
    const home = !!dto.delivery;
    const { branch, cfg } = await this.pickupScope(tx, member, branchId, home);
    if (!dto.ticketToken || !validTicketToken(`pickup:${member.id}:${branchId}`, dto.ticketToken)) throw new ForbiddenException('Oturum değişti. Menüyü yenileyin.');
    // Menüde "kapalı" görünen mutfak ve saati dışındaki ürün ödeme alınmadan reddedilir.
    const { open, timezone, busy } = await this.qr.context(tx, { accountId: member.accountId, branchId, tableId: null });
    if (!open) throw new ForbiddenException('Mutfak siparişe kapalı.');
    checkNotStopped(busy);
    const lines = cartOf(dto as never) as CartLineDto[];
    await checkOrderRules(tx, { businessId: member.businessId, timezone }, cfg.qr, lines, null, 'APP');
    const ctx = ctxOf(member.accountId, branch, APP_ACTOR, appAccess(member.accountId, []));
    // Uygulama indirimi gel-al içindir; eve servis yalnız seçilen fiyat kaynağıyla satılır.
    const priceSource = home ? priceSourceOf(cfg, 'APP') : appChannelOf(cfg);
    const cart = await validateCart(tx, ctx, cfg.qr, lines, 'APP', priceSource);
    const price = await quote(tx, ctx, cart, undefined, `c:${member.code}`, home ? 'DELIVERY' : 'TAKEAWAY', cfg.qr.suggestions !== false);
    const delivery = dto.delivery ? await checkDelivery(tx, ctx, member, dto.delivery) : null;
    // En az tutar sepetle karşılaştırılır; teslimat ücreti sepet değildir.
    const minimum = delivery?.minimum ?? cfg.branch.minimum;
    return { branch, cfg, lines, price, priceSource, delivery, minimum, total: price.total + (delivery?.fee ?? 0) };
  }

  async pickupQuote(raw: string | undefined, branchId: string, dto: PickupCart) {
    return this.app.member(raw, async (tx, { member }) => {
      const { cfg, lines, price, delivery, minimum, total } = await this.prepareCart(tx, member, branchId, dto);
      if (!cfg.qr.showRequestPrice) return { total: null };
      const missing = minimum - price.total;
      const earn = await basketEarn(tx, member, branchId, lines.map((l, i) => ({ menuItemId: l.menuItemId, quantity: l.quantity, net: price.amounts[i] })), price.total);
      return { ...price, total, /** Siparişte görülen tutar (`seenTotal`) gönderilebilir. */ acceptsSeenTotal: true, ...(delivery ? { deliveryFee: delivery.fee } : {}), ...(earn ? { earn } : {}), ...await appTipOptions(tx, member, price.total), ...(missing > 0 ? { minimum, missing } : {}) };
    });
  }

  /** Masadaki açık adisyona üyenin kartını yazar; adisyon satırı ve üye kilitlidir. */
  linkMember(tx: Tx, member: { accountId: string; code: string; name: string }, branch: Branch, ticketId: string) {
    return this.tickets.linkMember(tx, ctxOf(member.accountId, branch, APP_ACTOR, appAccess(member.accountId, [])), ticketId, ticketMember(member));
  }

  /**
   * Gel-al ya da (`delivery` varsa) eve servis siparişi. İstek kimliği paket siparişinin ve ödemesinin işlem kimliğidir: aynı istek aynı anda
   * ya da sonradan yinelenirse ikinci sipariş ve ikinci tahsilat olmaz. "Uygulamadan öde" seçilirse tutar
   * önce alınır, sipariş "çevrimiçi ödendi" olarak açılır; sipariş açılamazsa iade edilir.
   */
  async pickupOrder(raw: string | undefined, branchId: string, dto: PickupCart & { requestId: string; payMode?: 'CASHIER' | 'APP'; seenTotal?: number; tip?: number }) {
    if (dto.payMode === 'APP') requireMobilePay(this.app.pay);
    if (!/^[0-9a-f-]{36}$/i.test(dto.requestId ?? '')) throw new BadRequestException('İstek kimliği geçersiz.');
    const app = dto.payMode === 'APP';
    const tip = dto.tip ?? 0;
    if (tip && !app) throw tipOff();
    const prevOrder = async (tx: Tx, member: { id: string; accountId: string }) => {
      const prev = await tx.mobileOrder.findFirst({ where: { accountId: member.accountId, clientOpId: dto.requestId } });
      if (prev && prev.memberId !== member.id) throw new ConflictException('Bu istek başka bir karta ait.');
      return prev;
    };
    const prep = await this.app.member(raw, async (tx, { member }) => {
      await lockRequest(tx, dto.requestId);
      const prev = await prevOrder(tx, member);
      if (prev) return { prev, member };
      const { cfg, price, minimum, total, ...rest } = await this.prepareCart(tx, member, branchId, dto);
      checkMinimum(price, minimum, cfg.qr.showRequestPrice);
      if (!app) {
        checkSeen(dto.seenTotal, total);
        return { prev: null, member, ...rest, payment: null, first: false };
      }
      if (total < 100) throw new BadRequestException('Bu tutar uygulamadan ödenemez; kasada ödeyin.');
      // Aynı siparişin alınmış ya da sonucu beklenen ödemesi varsa yeniden tahsil edilmez.
      const live = await tx.mobilePayment.findFirst({ where: { requestId: dto.requestId, status: { in: ['PENDING', 'PAID'] } } });
      if (live && live.memberId !== member.id) throw new ConflictException('Bu istek başka bir karta ait.');
      // Parası alınmış siparişin yinelenen isteği tutara takılmaz.
      if (!live) {
        checkSeen(dto.seenTotal, total);
        await checkAppTip(tx, member, tip, total);
      }
      const payment = live ?? (await this.app.openPayment(tx, member, { amount: total + tip, tip, note: rest.delivery ? 'Eve servis siparişi' : 'Gel-al siparişi', requestId: dto.requestId }));
      return { prev: null, member, ...rest, payment, first: !live };
    });
    if (prep.prev) return this.pickupView(prep.member.accountId, prep.prev.id);
    const { member, branch, lines, priceSource, delivery } = prep;
    const payment = prep.payment ? await this.app.finishPayment(prep.payment, prep.first) : null;
    if (payment?.status === 'FAILED') throw this.app.declined(payment);
    try {
      const id = await this.db.run({ accountId: member.accountId }, async (tx) => {
        await lockRequest(tx, dto.requestId);
        // Aynı isteğin öbür kopyası siparişi bu arada açmış olabilir.
        const prev = await prevOrder(tx, member);
        if (prev) return prev.id;
        if (payment) {
          await tx.$queryRaw`SELECT 1 FROM mobile_payments WHERE id = ${payment.id}::uuid FOR UPDATE`;
          const p = await tx.mobilePayment.findUniqueOrThrow({ where: { id: payment.id } });
          if (p.status !== 'PAID' || p.refundedAmount || p.ticketId) throw new ConflictException('Ödeme iade edildi; sipariş açılmadı. Yeniden deneyin.');
        }
        const ctx = ctxOf(member.accountId, branch, APP_ACTOR, appAccess(member.accountId, []));
        const place = delivery && await holdDelivery(tx, ctx, member, delivery);
        const note = [`Uygulama · ${firstName(member.name)} · ${maskCustomer(member.code) ?? ''}`, place?.note].filter(Boolean).join(' · ').slice(0, 300);
        const created = await this.orders.create(tx, ctx, {
          clientOpId: dto.requestId, orderType: place ? 'DELIVERY' : 'TAKEAWAY', ...(place ? { customerId: place.customerId, addressId: place.addressId } : {}), paymentChannel: payment ? 'ONLINE' : 'CASH',
          ...(payment ? { confirmedOnlineKurus: billLeft(payment) } : {}), items: lines, note,
        }, undefined, { priceChannel: priceSource, member: ticketMember(member) });
        if (!('ticketId' in created) || !created.ticketId) throw new ConflictException('Sipariş açılamadı. Menüyü yenileyin.');
        // Yeni adisyon bizde kilitli; üye bu arada silindiyse sipariş açılmaz, ödeme iade edilir.
        if ((await holdMember(tx, member.businessId, { id: member.id }))?.deletedAt !== null) throw memberGone();
        const orderId = randomUUID();
        const order = await tx.mobileOrder.create({ data: {
          id: orderId, ...place?.trace(orderId), accountId: member.accountId, businessId: member.businessId, branchId: branch.id, memberId: member.id, kind: 'PICKUP',
          ticketId: created.ticketId, deliveryId: created.id, clientOpId: dto.requestId, payMode: app ? 'APP' : 'CASHIER', paymentId: payment?.id ?? null, cardLinked: true,
        } });
        // Tahsilat paket akışında "çevrimiçi ödendi" olarak teslimde adisyona yazılır; ayrıca işlenmez.
        if (payment) await tx.mobilePayment.update({ where: { id: payment.id }, data: { ticketId: created.ticketId, postedAt: new Date(), note: `${delivery ? 'Eve servis' : 'Gel-al'} siparişi (paket panosunda çevrimiçi ödendi)` } });
        return order.id;
      }, { timeoutMs: 30000 });
      return this.pickupView(member.accountId, id);
    } catch (e) {
      // Siparişe bağlanmadıysa tutar iade edilir; iade yarıda kalırsa saat tamamlar.
      if (payment) await this.app.returnUnused(member.accountId, payment.id).catch(() => Logger.warn('Siparişi açılamayan ödemenin iadesi yeniden denenecek.'));
      throw e;
    }
  }

  private async pickupView(accountId: string, id: string) {
    return this.db.run({ accountId }, async (tx) => {
      const o = await tx.mobileOrder.findUniqueOrThrow({ where: { id } });
      const d = o.deliveryId ? await tx.posDelivery.findFirst({ where: { id: o.deliveryId }, select: { ...STAGE, ...READY } }) : null;
      const t = await tx.posTicket.findFirst({ where: { id: o.ticketId }, select: { number: true, callNumber: true } });
      return { id: o.id, status: pickupStage(d), ...(d ? deliveryReady(d) : {}), ...(toAddress(d) ? { delivery: true } : {}), number: t ? t.callNumber || String(t.number) : '' };
    });
  }

  async pickupTrack(raw: string | undefined, id: string) {
    const accountId = await this.app.member(raw, async (tx, { member }) => {
      const o = await tx.mobileOrder.findFirst({ where: { id, memberId: member.id, kind: 'PICKUP' } });
      if (!o) throw new NotFoundException('Sipariş bulunamadı.');
      return member.accountId;
    });
    return this.pickupView(accountId, id);
  }

  /** Saat: saklama süresi dolan eve servis adresleri silinir. */
  forgetAddresses(accountId: string, now: Date) {
    return this.db.run({ accountId }, (tx) => forgetExpired(tx, now));
  }

  /** Saat: paket panosunda "hazır" olan gel-al ve yola çıkan eve servis siparişi için üyeye bir kez bildirim. */
  async notifyReady(accountId: string) {
    const due = await this.db.run({ accountId }, async (tx) => {
      const rows = await tx.mobileOrder.findMany({ where: { kind: 'PICKUP', readyNotifiedAt: null, createdAt: { gt: new Date(Date.now() - 2 * DAY) } }, take: 200 });
      const out: { id: string; businessId: string; memberId: string; branch: string; number: string; home: boolean }[] = [];
      for (const o of rows) {
        const d = o.deliveryId ? await tx.posDelivery.findFirst({ where: { id: o.deliveryId }, select: STAGE }) : null;
        if (!d) continue;
        const home = toAddress(d), group = GROUPS[d.status] ?? '';
        if (home ? group === 'ROAD' : d.status === 'READY') {
          const claimed = await tx.mobileOrder.updateMany({ where: { id: o.id, readyNotifiedAt: null }, data: { readyNotifiedAt: new Date() } });
          if (!claimed.count) continue;
          const t = await tx.posTicket.findFirst({ where: { id: o.ticketId }, select: { number: true, callNumber: true } });
          const b = await tx.branch.findFirst({ where: { id: o.branchId }, select: { name: true } });
          out.push({ id: o.id, businessId: o.businessId, memberId: o.memberId, branch: b?.name ?? '', number: t ? t.callNumber || String(t.number) : '', home });
        } else if (['DONE', 'CANCELLED', 'ROAD'].includes(group)) {
          // Hazır adımı atlanıp teslim ya da iptal edildiyse bildirim beklenmez.
          await tx.mobileOrder.updateMany({ where: { id: o.id, readyNotifiedAt: null }, data: { readyNotifiedAt: new Date() } });
        }
      }
      return out;
    });
    // Üyeye giden ileti: işletmenin varsayılan dili.
    const lang = due.length ? await this.db.run({ accountId }, (tx) => accountLanguage(tx, accountId)) : 'tr';
    for (const o of due) {
      const title = o.home ? t(lang, 'Siparişin yola çıktı') : t(lang, 'Siparişin hazır');
      const body = o.home ? t(lang, '{sube} kuryesi adresine geliyor. Sipariş no {no}.', { sube: o.branch, no: o.number }) : t(lang, '{sube} şubesinden alabilirsin. Sipariş no {no}.', { sube: o.branch, no: o.number });
      await this.app.notifyMembers(accountId, o.businessId, [o.memberId], { title, body, url: '/uye' }, { kind: 'ORDER' });
    }
    return due.length;
  }

  // ---------- Uygulama ödemesi → adisyon ----------

  /** İşletmenin "Mobil ödeme" yöntemi (MOBILE türü); yoksa bir kez açılır. */
  private async appMethod(tx: Tx, accountId: string, businessId: string) {
    const found = await tx.posPaymentMethod.findFirst({ where: { accountId, businessId, kind: 'MOBILE', provider: APP_METHOD_PROVIDER, archivedAt: null } });
    if (found) return found;
    // Önce hazırlar açılır: işletmenin ilk yöntemi bu olursa nakit ve kart hiç açılmaz.
    await ensurePaymentMethods(tx, accountId, businessId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'mobil-odeme-yontemi:' + businessId},0))`;
    return (await tx.posPaymentMethod.findFirst({ where: { accountId, businessId, kind: 'MOBILE', provider: APP_METHOD_PROVIDER, archivedAt: null } }))
      ?? tx.posPaymentMethod.create({ data: { accountId, businessId, kind: 'MOBILE', name: APP_METHOD_NAME, provider: APP_METHOD_PROVIDER, terminalType: 'NONE', allowCloseWithoutIntegration: true, sortOrder: 90 } });
  }

  /**
   * Alınmış uygulama ödemesini adisyona "Mobil ödeme" satırı olarak işler. Tekrar çağrılırsa
   * (saat yeniden denerse) aynı işlem kimliği kullanılır: motor ikinci ödemeyi yazmaz; ödeme satırı
   * `ticket_payment_id` ile tekil bağlanır. Adisyon kapanmışsa kalıcı hata yazılır, kasada elle işlenir.
   */
  async postPayment(accountId: string, paymentId: string): Promise<'POSTED' | 'SKIPPED' | 'RETRY' | 'FAILED'> {
    if (this.app.pay.driver === 'NONE') return 'SKIPPED';
    const prep = await this.db.run({ accountId }, async (tx) => {
      const p = await tx.mobilePayment.findUnique({ where: { id: paymentId } });
      if (!p || p.provider !== this.app.pay.driver || p.status !== 'PAID' || !p.ticketId || p.postedAt || p.postError) return null;
      // k4-sadakat 6: süren kısmi iade bitince işlenir; iade edilen kısım adisyona yazılmaz.
      if (p.amount - p.refundedAmount <= 0) return null;
      const claimed = await tx.mobilePayment.updateMany({ where: { id: p.id, status: 'PAID', postedAt: null, refundedAmount: p.refundedAmount, ...lockFree() }, data: { refundLockAt: new Date() } });
      if (!claimed.count) return null;
      const op = await postingOp(tx, p);
      // Önceki deneme işledi ama bağı yazamadan kesildi: adisyon kapanmış olsa da ödeme oradadır.
      const earlier = await tx.posTicketPayment.findFirst({ where: { ticketId: p.ticketId, clientOpId: op, status: 'SUCCESS' }, select: { id: true } });
      if (earlier) {
        await tx.mobilePayment.update({ where: { id: p.id }, data: { ticketPaymentId: earlier.id, postedAt: new Date(), refundLockAt: null } });
        return 'POSTED' as const;
      }
      const t = await tx.posTicket.findFirst({ where: { id: p.ticketId }, select: { id: true, status: true, branchId: true } });
      if (!t || t.status !== 'OPEN') {
        await tx.mobilePayment.update({ where: { id: p.id }, data: { refundLockAt: null, postError: 'Adisyon ödeme işlenmeden kapandı; tutarı kasada "Mobil ödeme" ile elle işleyin.' } });
        return 'FAILED' as const;
      }
      const branch = await tx.branch.findFirstOrThrow({ where: { id: t.branchId }, select: branchSelect });
      const method = await this.appMethod(tx, accountId, branch.businessId);
      const m = await tx.loyaltyMember.findUnique({ where: { id: p.memberId }, select: { name: true, code: true } });
      return { p, op, branch, method, tip: (await tipKept(tx, p)) ? 0 : tipLeft(p), who: m ? `${firstName(m.name)} · ${maskCustomer(m.code) ?? ''}` : '' };
    });
    if (!prep) return 'SKIPPED';
    if (typeof prep === 'string') return prep;
    const { p, op, branch, method, tip, who } = prep;
    const ctx = ctxOf(accountId, branch, APP_ACTOR, appAccess(accountId, ['POS_TAKE_PAYMENT']));
    const ticketId = p.ticketId!;
    const due = billLeft(p);
    try {
      for (let attempt = 0; ; attempt++) {
        const version = (await this.db.run({ accountId }, (tx) => tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } }))).version;
        try {
          await this.tickets.command(ctx, ticketId, { clientOpId: op, version, type: 'PAY', paymentMethodId: method.id, mode: 'AMOUNT', amount: due, ...(tip ? { tip } : {}) } as TicketCommandDto);
          break;
        } catch (e) {
          const code = e instanceof HttpException ? (e.getResponse() as { code?: string })?.code : undefined;
          if (code === 'TICKET_VERSION' && attempt < 2) continue;
          throw e;
        }
      }
      await this.db.run({ accountId }, async (tx) => {
        const row = await tx.posTicketPayment.findFirst({ where: { ticketId, clientOpId: op, status: 'SUCCESS' } });
        if (!row) throw new ConflictException('Adisyon ödemesi bulunamadı.');
        await tx.posTicketPayment.update({ where: { id: row.id }, data: { note: `Uygulamadan ödendi · ${who}`.slice(0, 200) } });
        await tx.mobilePayment.update({ where: { id: p.id }, data: { ticketPaymentId: row.id, postedAt: new Date(), postError: null, refundLockAt: null } });
      });
      return 'POSTED';
    } catch (e) {
      const status = e instanceof HttpException ? e.getStatus() : 500;
      // Kilit ve sürüm çakışması geçicidir: saat bir dakika sonra yeniden dener.
      const retry = status === 409 || status >= 500;
      await this.db.run({ accountId }, (tx) => tx.mobilePayment.update({ where: { id: p.id }, data: retry ? { refundLockAt: null } : { refundLockAt: null, postError: `Adisyona işlenemedi: ${(e as Error).message}`.slice(0, 300) } }));
      return retry ? 'RETRY' : 'FAILED';
    } finally {
      await this.tickets.unlock(ctx, ticketId).catch(() => undefined);
    }
  }

  /** Saat: işlenmemiş uygulama ödemeleri. */
  async postPending(accountId: string) {
    if (this.app.pay.driver === 'NONE') return 0;
    const rows = await this.db.run({ accountId }, (tx) => tx.mobilePayment.findMany({ where: { status: 'PAID', provider: this.app.pay.driver, ticketId: { not: null }, postedAt: null, postError: null, createdAt: { gt: new Date(Date.now() - 2 * DAY) } }, select: { id: true }, take: 100 }));
    let n = 0;
    for (const r of rows) if ((await this.postPayment(accountId, r.id).catch(() => 'RETRY')) === 'POSTED') n++;
    return n;
  }

  /**
   * İade/iptalden önce: ödeme adisyona işlendiyse panel kullanıcısının kendi yetkisiyle ödeme silme
   * komutu çalışır (yetki ve onay kuralları geçerli). Gel-al siparişinde paket iptal edilmiş olmalı.
   * Sağlayıcı iadesinden önce çağrılır: silinemezse para da iade edilmez. İade edilecek tutar silme
   * komutuyla aynı işlemde ayrılır; dönen kimlik o iadenindir (`closePayment` sonuca bağlar). İade kuralı
   * tutarın ayrıldığı işlemde bir kez tartılır: adisyondaki ödemede komut, ötekinde `closePayment` sorar.
   */
  async beforeRefund(access: Access, businessId: string, paymentId: string, why: string, action: CloseAction = 'REFUND', clientRequestId?: string | null, approval?: ApprovalPinDto): Promise<PreparedRefund> {
    requireMobilePay(this.app.pay);
    const staff = await this.refundStaff(access, businessId, paymentId, approval);
    const prepared: PreparedRefund = staff ? { gate: (tx, amount) => gateAppRefund(tx, staff.ctx, { ticketId: staff.ticketId, amount, approver: staff.approver, requestedAt: approval?.requestedAt }) } : {};
    const key = clientRequestId?.toLowerCase();
    const repeated = async (tx: Tx) => !!key && !!(await tx.mobilePaymentRefund.findFirst({ where: { clientRequestId: key }, select: { id: true } }));
    const prep = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['MOBILE_PAYMENT']);
      const p = await tx.mobilePayment.findFirst({ where: { id: paymentId, businessId } });
      if (!p) throw new NotFoundException('Ödeme bulunamadı.');
      requireMobilePay(this.app.pay, p.provider);
      if (p.status !== 'PAID' || leftOf(p) <= 0 || (await repeated(tx))) return null;
      const order = await tx.mobileOrder.findFirst({ where: { paymentId: p.id } });
      if (order?.kind === 'PICKUP' && order.deliveryId) {
        const d = await tx.posDelivery.findFirst({ where: { id: order.deliveryId }, select: { status: true } });
        if (d && GROUPS[d.status] !== 'CANCELLED') throw new ConflictException('Uygulama siparişi açık: önce paket panosunda siparişi reddedin ya da iptal edin, sonra iade edin.');
        return null;
      }
      if (!p.ticketPaymentId || !p.ticketId) return null;
      const row = await tx.posTicketPayment.findUnique({ where: { id: p.ticketPaymentId }, select: { status: true } });
      if (!row || row.status !== 'SUCCESS') return null;
      const t = await tx.posTicket.findFirstOrThrow({ where: { id: p.ticketId }, select: { status: true, version: true, branchId: true } });
      if (t.status !== 'OPEN') throw new ConflictException('Adisyon kapandı: önce satış ekranında adisyonu yeniden açın ya da iadeyi adisyondan yapın.');
      const branch = await tx.branch.findFirstOrThrow({ where: { id: t.branchId }, select: branchSelect });
      // Kasası sayılmış ya da günü kapanmış ödeme silinmez, adisyonda iade edilir.
      const returned = (await returnablePayments(tx, p.ticketId)).includes(p.ticketPaymentId);
      const reasons = await reasonOptions(tx, branch.businessId, returned ? 'REFUND' : 'PAYMENT_VOID');
      const reason = (reasons.find((r) => /iade|müşteri/i.test(r.name)) ?? reasons[0])?.name;
      if (!reason) throw new ConflictException('Ödeme silme sebebi tanımlı değil.');
      return { t, branch, reason, returned, amount: billLeft(p) + (await tipDue(tx, p)), ticketPaymentId: p.ticketPaymentId, ticketId: p.ticketId, staffName: (await actorName(tx, access)) || 'Panel' };
    });
    if (!prep) return prepared;
    const ctx = ctxOf(access.accountId, prep.branch, prep.staffName, access, { membershipId: access.membershipId, userId: access.userId });
    const intent: RefundIntent = { paymentId, reason: why.trim(), closeAction: action, clientRequestId: key };
    withRefundIntent(ctx, intent);
    try {
      await this.tickets.command(ctx, prep.ticketId, {
        clientOpId: opId('void:' + prep.ticketPaymentId), version: prep.t.version, type: prep.returned ? 'PAYMENT_RETURN' : 'PAYMENT_VOID', paymentId: prep.ticketPaymentId,
        reason: prep.reason, reasonNote: `Uygulama ödemesi geri alındı: ${why}`.slice(0, 200), ...(approval ? { approval } : {}),
      } as TicketCommandDto, null, { amount: prep.amount, approver: staff?.approver });
    } finally {
      await this.tickets.unlock(ctx, prep.ticketId).catch(() => undefined);
    }
    if (intent.refundId || (await this.db.run(access, repeated))) return { refundId: intent.refundId };
    throw new ConflictException('Bu ödemenin iadesi zaten sürüyor ya da tamamlandı.');
  }

  /** İadenin bağlı olduğu satış, işlemi yapan ve (verildiyse) PIN'i doğrulanmış onaylayan. Adisyona bağlı olmayan ödemede null. */
  private async refundStaff(access: Access, businessId: string, paymentId: string, approval?: ApprovalPinDto) {
    const at = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const p = await tx.mobilePayment.findFirst({ where: { id: paymentId, businessId }, select: { ticketId: true } });
      const t = p?.ticketId ? await tx.posTicket.findFirst({ where: { id: p.ticketId }, select: { id: true, number: true, branchId: true } }) : null;
      if (!t) return null;
      return { t, branch: await tx.branch.findFirstOrThrow({ where: { id: t.branchId }, select: branchSelect }), staffName: (await actorName(tx, access)) || 'Panel' };
    });
    if (!at) return null;
    const ctx = ctxOf(access.accountId, at.branch, at.staffName, access, { membershipId: access.membershipId, userId: access.userId });
    if (approval && approval.membershipId === access.membershipId) throw new BadRequestException({ statusCode: 400, code: 'POS_APPROVER_SELF', message: tmsg('Kendi işleminizi onaylayamazsınız; başka bir yetkili PIN girmeli.') });
    const approver = approval ? await verifyPin(this.db, ctx, approval.membershipId, approval.pin, 'REFUND', at.t) : null;
    return { ctx, ticketId: at.t.id, approver };
  }

  // ---------- k4-sadakat 6: kısmi iade ----------

  /** İade penceresi: kalan iade edilebilir tutar, seçilebilen adisyon kalemleri, geçmiş iadeler. */
  async refundInfo(access: Access, businessId: string, paymentId: string) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['MOBILE_PAYMENT']);
      const p = await tx.mobilePayment.findFirst({ where: { id: paymentId, businessId } });
      if (!p) throw new NotFoundException('Ödeme bulunamadı.');
      const view = await this.refundView(tx, p);
      // Kapalı adisyonda kalemin puanla ödenen payı: pencere bunu gösterir, o kalemin iadesi kasadan yapılır.
      const points = new Map<string, number>();
      if (view.posted && view.closed) {
        const t = await tx.posTicket.findUniqueOrThrow({ where: { id: view.ticket!.id }, include: { lines: true, payments: true, refunds: true } });
        for (const l of openLines(t, t.refunds).lines) points.set(l.line.id, l.points + l.servicePointsFor(l.open));
      }
      const refunds = await tx.mobilePaymentRefund.findMany({ where: { paymentId: p.id, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'desc' } });
      return {
        id: p.id, amount: p.amount, refundedAmount: p.refundedAmount, remaining: p.status === 'PAID' ? billLeft(p) : 0, /** Hesabın kalanı da iade edilirse geri verilecek bahşiş; kapanmış adisyonda ve sayılmış kasada personelde kalır. */ tip: p.status === 'PAID' && !(view.posted && view.closed) ? await tipDue(tx, p) : 0, status: p.status,
        ticket: view.ticket ? { number: view.ticket.number, status: view.ticket.status } : null,
        modes: this.app.pay.driver === 'NONE' || p.provider !== this.app.pay.driver
          ? { amount: MOBILE_PAYMENT_UNAVAILABLE, lines: MOBILE_PAYMENT_UNAVAILABLE } : view.modes,
        lines: view.lines.map((l) => ({ ...l, points: points.get(l.id) ?? 0 })),
        refunds: refunds.map((r) => ({ id: r.id, amount: r.amount, lines: r.lines, reason: r.reason, byName: r.byName, ticketAction: r.ticketAction, status: r.status, error: r.error, createdAt: r.createdAt })),
        acceptsRequestId: true,
      };
    });
  }

  /** Hangi biçimde iade yapılabileceği; yapılamıyorsa neden. */
  private async refundView(tx: Tx, p: { id: string; ticketId: string | null; ticketPaymentId: string | null; postedAt: Date | null; status: string }) {
    const order = await tx.mobileOrder.findFirst({ where: { paymentId: p.id }, select: { kind: true } });
    const blocked = p.status !== 'PAID' ? tmsg('Yalnız alınmış ödemede iade yapılır.')
      : order?.kind === 'PICKUP' ? tmsg('Uygulama siparişinde kısmi iade yapılmaz: siparişi paket panosunda iptal edip tam iade yapın.') : null;
    const ticket = p.ticketId ? await tx.posTicket.findFirst({ where: { id: p.ticketId }, select: { id: true, number: true, status: true } }) : null;
    const posted = !!(ticket && p.ticketPaymentId && p.postedAt && (await tx.posTicketPayment.findUnique({ where: { id: p.ticketPaymentId }, select: { status: true } }))?.status === 'SUCCESS');
    const raw = ticket ? await tx.posTicketLine.findMany({
      where: { ticketId: ticket.id, parentLineId: null, removedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, quantity: true, total: true, refundedQuantity: true, treat: true },
    }) : [];
    // Açık adisyondaki (ya da adisyona işlenmemiş) kısmi iadelerin kalemleri; kapalı adisyon iadesi kalemin kendi sayacında.
    const own = new Map<string, number>();
    for (const r of await tx.mobilePaymentRefund.findMany({ where: { paymentId: p.id, ticketAction: { not: 'TICKET_REFUND' }, status: { not: 'CANCELLED' } }, select: { lines: true } })) {
      for (const l of (r.lines as { lineId: string; quantity: number }[] | null) ?? []) own.set(l.lineId, round3((own.get(l.lineId) ?? 0) + l.quantity));
    }
    const lines = raw.filter((l) => !l.treat && l.total > 0).map((l) => {
      const quantity = Number(l.quantity);
      return { id: l.id, name: l.name, quantity, total: l.total, refundable: Math.max(0, round3(quantity - Number(l.refundedQuantity) - (own.get(l.id) ?? 0))) };
    });
    const closed = !!ticket && ticket.status !== 'OPEN';
    const modes = {
      amount: blocked ?? (posted && closed ? tmsg('Adisyon kapandı: kapalı adisyonda tutarla iade yapılmaz; kalem seçin.') : null),
      lines: blocked ?? (!ticket ? tmsg('Ödeme bir adisyona bağlı değil; tutarla iade yapın.') : posted && closed && ticket.status !== 'PAID' ? tmsg('Adisyon iptal edilmiş; kalemle iade yapılamaz.') : null),
    };
    return { ticket, posted, closed, lines, modes };
  }

  /**
   * Kısmi iade. Ödeme kilitlenir (eşzamanlı iade sıraya girmez, beklemeden reddedilir), adisyon düzeltilir
   * ve tutar aynı işlemde ayrılır, sonra sağlayıcıdan iade istenir (bkz. mobile-refund). `clientRequestId`
   * ile yinelenen istek ilk iadeyi döndürür.
   * Adisyon: açıksa uygulama ödemesi silinir ve kalan tutar yeniden işlenir; kapandıysa adisyonun
   * kendi iade komutu (kalem seçimiyle, uygulama ödemesinden) çalışır. İkisi de panel kullanıcısının
   * yetkisi, onay kuralları ve kasa denetimleriyle.
   */
  async partialRefund(access: Access, businessId: string, paymentId: string, dto: { amount?: number; lines?: { lineId: string; quantity: number }[]; reason: string; clientRequestId?: string | null; approval?: ApprovalPinDto }) {
    requireMobilePay(this.app.pay);
    const reason = dto.reason.trim().slice(0, 200);
    if (reason.length < 2) throw new BadRequestException('İade nedenini yazın.');
    if (!!dto.amount === !!dto.lines?.length) throw new BadRequestException('Tutar ya da kalem seçin (ikisi birden değil).');
    const { approval } = dto;
    const staff = await this.refundStaff(access, businessId, paymentId, approval);
    const prep = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['MOBILE_PAYMENT']);
      const p = await tx.mobilePayment.findFirst({ where: { id: paymentId, businessId } });
      if (!p) throw new NotFoundException('Ödeme bulunamadı.');
      requireMobilePay(this.app.pay, p.provider);
      const key = await lockRequest(tx, dto.clientRequestId);
      const prev = key && (await tx.mobilePaymentRefund.findFirst({ where: { clientRequestId: key } }));
      if (prev) {
        const cart = (rows: { lineId: string; quantity: number }[] | null | undefined) => {
          const sum = new Map<string, number>();
          for (const x of rows ?? []) sum.set(x.lineId, round3((sum.get(x.lineId) ?? 0) + x.quantity));
          return JSON.stringify([...sum].sort());
        };
        if (prev.paymentId !== p.id || prev.closeAction || prev.reason !== reason || (dto.amount && dto.amount !== prev.amount && dto.amount + p.tip !== prev.amount) || cart(dto.lines) !== cart(prev.lines as RefundLine[] | null)) requestReused();
        return { prev };
      }
      const view = await this.refundView(tx, p);
      const block = dto.amount ? view.modes.amount : view.modes.lines;
      if (block) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_MODE', message: block });
      const remaining = billLeft(p);
      // Kapanmış adisyonda tutarı adisyonun iade hesabı verir (indirim ve servis payı dahil): sınır denetimi iade edilecek tutarla yapılır.
      const closedTicket = view.posted && view.closed ? await tx.posTicket.findUniqueOrThrow({ where: { id: view.ticket!.id }, include: { lines: true, payments: true, refunds: true } }) : null;
      let lines: { lineId: string; name: string; quantity: number; amount: number }[] | null = null;
      let amount = dto.amount ?? 0;
      let outside = false;
      if (dto.lines?.length) {
        const want = new Map<string, number>();
        for (const x of dto.lines) want.set(x.lineId, round3((want.get(x.lineId) ?? 0) + x.quantity));
        lines = [...want].map(([lineId, quantity]) => {
          const l = view.lines.find((y) => y.id === lineId);
          if (!l) throw new BadRequestException('İade edilecek kalem bu adisyonda bulunamadı.');
          if (quantity > l.refundable + 1e-9) throw new BadRequestException(tmsg('{ad}: en çok {adet} adet iade edilebilir.', { ad: l.name, adet: l.refundable }));
          return { lineId, name: l.name, quantity, amount: Math.round((l.total * quantity) / l.quantity) };
        });
        if (closedTicket) {
          const quote = quoteRefund(closedTicket, closedTicket.refunds, lines);
          outside = quote.parts.some((x) => x.id !== p.ticketPaymentId);
          lines = quote.lines.map((l) => ({ lineId: l.lineId, name: l.name, quantity: l.quantity, amount: l.amount + (l.service ?? 0) }));
        }
        amount = lines.reduce((a, l) => a + l.amount, 0);
      }
      if (amount <= 0) throw new BadRequestException('İade tutarı sıfır.');
      if (amount > remaining) {
        throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_EXCEEDS', message: tmsg('Bu ödemede en çok {tutar} iade edilebilir.', { tutar: (remaining / 100).toFixed(2) }), remaining });
      }
      // Hesaptan geriye bir şey kalmıyorsa bahşiş de döner.
      if (!closedTicket && amount === remaining) amount += await tipDue(tx, p);
      let ticketPaymentAvailable = 0;
      if (closedTicket) {
        // Adisyon iadesi ödemeleri sondan başa dağıtır: tutarın tamamı uygulama ödemesine düşmeli.
        const { collectible } = refundablePayments(closedTicket);
        const last = collectible.at(-1);
        if (last?.id !== p.ticketPaymentId) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_MIXED', message: 'Adisyonda uygulama ödemesinden sonra başka ödemeler var: iadeyi satış ekranında adisyondan yapın.' });
        ticketPaymentAvailable = last.amount - last.refundedAmount;
        if (amount > ticketPaymentAvailable) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_EXCEEDS', message: 'Seçilen kalemler adisyondaki uygulama ödemesinin kalanını aşıyor.', remaining: ticketPaymentAvailable });
        // Kalemin bir kısmı puanla ödenmişse o pay puan olarak döner; uygulamadan tek başına yapılamaz.
        if (outside) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_MIXED', message: 'Adisyonda uygulama ödemesinden sonra başka ödemeler var: iadeyi satış ekranında adisyondan yapın.' });
      }
      // Adisyondan geçmeyen iadenin onayı burada, ötekilerinki adisyon komutunda tartılır. Adisyon ödemeden önce kilitlenir.
      if (!view.posted && staff) await gateAppRefund(tx, staff.ctx, { ticketId: staff.ticketId, amount, approver: staff.approver, requestedAt: approval?.requestedAt });
      const now = new Date();
      const lock = await tx.mobilePayment.updateMany({
        // Karar okunan hâle göredir: ödeme bu arada adisyona işlendiyse ya da iade edildiyse istek yinelenmeli.
        where: { id: p.id, status: 'PAID', refundedAmount: p.refundedAmount, ticketPaymentId: p.ticketPaymentId, postedAt: p.postedAt, ...lockFree(now.getTime()) },
        data: { refundLockAt: now },
      });
      if (!lock.count) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_BUSY', message: 'Bu ödemede başka bir iade sürüyor; biraz sonra yeniden deneyin.' });
      const branch = view.ticket ? await tx.branch.findFirstOrThrow({ where: { id: (await tx.posTicket.findUniqueOrThrow({ where: { id: view.ticket.id }, select: { branchId: true } })).branchId }, select: branchSelect }) : null;
      const kind = view.posted ? (view.closed ? 'REFUND' as const : 'PAYMENT_VOID' as const) : null;
      const returned = kind === 'PAYMENT_VOID' && (await returnablePayments(tx, view.ticket!.id)).includes(p.ticketPaymentId!);
      const reasons = kind ? await reasonOptions(tx, businessId, returned ? 'REFUND' : kind) : [];
      const ticketReason = kind ? (reasons.find((r) => /iade|müşteri/i.test(r.name)) ?? reasons[0])?.name : undefined;
      const staffName = (await actorName(tx, access)) || 'Panel';
      const intent: RefundIntent = { paymentId: p.id, reason, lines, clientRequestId: key, ...(kind === 'REFUND' ? {} : { amount }) };
      if (!kind) {
        // Adisyona işlenmemiş ödeme: tutar burada ayrılır.
        const row = await reserveRefund(tx, p, { amount, reason, lines, byName: staffName, byMembershipId: access.membershipId, ticketAction: 'NONE', clientRequestId: key });
        if (!row) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_EXCEEDS', message: 'İade toplamı ödenen tutarı aşıyor.' });
        intent.refundId = row.id;
      }
      return { p, view, lines, branch, kind, returned, ticketReason, staffName, intent };
    });
    const answer = async (row: MobilePaymentRefund, extra: object = {}) => ({
      refund: { id: row.id, amount: row.amount, ticketAction: row.ticketAction, status: row.status },
      payment: await this.db.run(access, (tx) => tx.mobilePayment.findUniqueOrThrow({ where: { id: paymentId } })), ...extra,
    });
    if ('prev' in prep) {
      const row = this.settled(await settleRefund(this.db, this.app.pay, access.accountId, prep.prev!.id));
      return answer(row, { duplicate: true });
    }
    const { p, view, lines, branch, kind, returned, ticketReason, staffName, intent } = prep;
    const unlock = () => this.db.run(access, (tx) => tx.mobilePayment.updateMany({ where: { id: p.id }, data: { refundLockAt: null } }));
    let row: MobilePaymentRefund;
    try {
      if (kind) {
        if (!ticketReason) throw new ConflictException(kind === 'REFUND' || returned ? 'İade sebebi tanımlı değil.' : 'Ödeme silme sebebi tanımlı değil.');
        const ctx = ctxOf(access.accountId, branch!, staffName, access, { membershipId: access.membershipId, userId: access.userId });
        withRefundIntent(ctx, intent);
        const ticketId = view.ticket!.id;
        const version = (await this.db.run(access, (tx) => tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } }))).version;
        const note = `Uygulama ödemesi kısmi iade: ${reason}`.slice(0, 200);
        try {
          await this.tickets.command(ctx, ticketId, { ...(approval ? { approval } : {}), ...(kind === 'REFUND' ? {
            clientOpId: opId(`part-refund:${p.id}:${p.refundedAmount}`), version, type: 'REFUND', reason: ticketReason, reasonNote: note, restock: false,
            lines: lines!.map((l) => ({ lineId: l.lineId, quantity: l.quantity })),
          } : {
            clientOpId: opId(`part-void:${p.ticketPaymentId}`), version, type: returned ? 'PAYMENT_RETURN' : 'PAYMENT_VOID', paymentId: p.ticketPaymentId!, reason: ticketReason, reasonNote: note,
          }) } as TicketCommandDto, null, { amount: intent.amount, approver: staff?.approver });
        } finally {
          await this.tickets.unlock(ctx, ticketId).catch(() => undefined);
        }
        if (!intent.refundId) throw new ConflictException('Adisyon iadesi uygulama ödemesinden yapılamadı; adisyonu kontrol edin.');
      }
      row = await settleRefund(this.db, this.app.pay, access.accountId, intent.refundId!, { release: kind !== 'REFUND' });
      if (row.status !== 'CANCELLED') {
        await this.db.run(access, (tx) => audit(tx, access, { action: 'mobile.payment_partially_refunded', entityType: 'MOBILE_PAYMENT', entityId: p.id, meta: { amount: row.amount, refundId: row.id, lines: lines?.length ?? 0, ticketAction: row.ticketAction } }));
      }
    } finally {
      await unlock().catch(() => undefined);
    }
    // Açık adisyon: kalan tutar (iade reddedildiyse tamamı) uygulama ödemesi olarak yeniden işlenir; olmazsa saat yeniden dener.
    const repost = kind === 'PAYMENT_VOID' ? await this.postPayment(access.accountId, p.id).catch(() => 'RETRY' as const) : null;
    return answer(this.settled(row), repost ? { repost } : {});
  }

  /** Sağlayıcının reddettiği iade hatadır; adisyonda iade edilmişse tutar üyeye borç kalır. */
  private settled(row: MobilePaymentRefund) {
    if (row.status === 'CANCELLED') throw new ConflictException({ statusCode: 409, code: 'REFUND_FAILED', message: row.error ?? tmsg('İade yapılamadı.') });
    if (row.status === 'FAILED') {
      throw new ConflictException({ statusCode: 409, code: 'REFUND_OWED', refundId: row.id, message: tmsg('Adisyonda iade edildi ama ödeme kuruluşu tutarı geri vermedi: {neden} Kalemi yeniden iade etmeyin; bu iadeyi yeniden deneyin.', { neden: row.error ?? '' }) });
    }
    return row;
  }

  /** Adisyonda iade edilmiş, sağlayıcının reddettiği tutarı yeniden geri vermeyi dener. */
  async retryRefund(access: Access, businessId: string, paymentId: string, refundId: string) {
    requireMobilePay(this.app.pay);
    const before = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['MOBILE_PAYMENT']);
      const row = await tx.mobilePaymentRefund.findFirst({ where: { id: refundId, paymentId, businessId, status: { not: 'CANCELLED' } } });
      if (!row) throw new NotFoundException('İade bulunamadı.');
      return row;
    });
    const row = before.status === 'DONE' ? before : await settleRefund(this.db, this.app.pay, access.accountId, refundId, { retry: true });
    if (before.status === 'FAILED') {
      await this.db.run(access, (tx) => audit(tx, access, { action: 'mobile.payment_refund_retried', entityType: 'MOBILE_PAYMENT', entityId: paymentId, meta: { refundId, amount: row.amount, status: row.status } }));
    }
    this.settled(row);
    const payment = await this.db.run(access, (tx) => tx.mobilePayment.findUniqueOrThrow({ where: { id: paymentId } }));
    return { refund: { id: row.id, amount: row.amount, status: row.status }, payment };
  }

  // ---------- Hediye teslim kodu satış ekranında ----------

  /**
   * Kasiyer adisyon menüsünde 6 haneli kodu yazar. Kod önce kullanıldı olarak ayrılır (aynı kod
   * iki adisyona eklenemez), sonra kasiyerin kendi yetkisiyle ürün eklenir ve ikram edilir.
   * Ekleme ya da ikram düşerse kod yeniden açılır ve eklenen kalem kaldırılır.
   */
  async redeemAtPos(ctx: StaffCtx, ticketId: string, rawCode: string, repeatable = false) {
    const code = String(rawCode ?? '').replace(/\D/g, '');
    if (code.length !== 6) throw new BadRequestException('6 haneli teslim kodunu girin.');
    const prep = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await tx.posTicket.findFirst({ where: { id: ticketId, branchId: ctx.branchId }, select: { id: true, status: true, version: true } });
      if (!t) throw new NotFoundException('Adisyon bulunamadı.');
      await assertTicketsVisible(tx, ctx, [ticketId]);
      // Yanıtı kaybolan teslimin tekrarı: kod bu adisyonda kullanılmış ve kalemi eklenmiş.
      const past = repeatable && (await tx.mobileGiftRedemption.findFirst({ where: { businessId: ctx.businessId, code, ticketId, status: 'REDEEMED', ticketLineId: { not: null } }, orderBy: { closedAt: 'desc' } }));
      if (past) {
        const m = await tx.loyaltyMember.findUnique({ where: { id: past.memberId }, select: { name: true, code: true } });
        return { past, memberName: m ? `${firstName(m.name)} · ${maskCustomer(m.code) ?? ''}` : '' };
      }
      if (t.status !== 'OPEN') throw new ConflictException('Hediye yalnız açık adisyona eklenir.');
      const r = await tx.mobileGiftRedemption.findFirst({ where: { businessId: ctx.businessId, code, status: 'ISSUED' } });
      if (!r) throw new NotFoundException('Bu kodla açık hediye yok.');
      if (r.expiresAt < new Date()) throw new ConflictException('Kodun süresi dolmuş; puan üyeye kendiliğinden iade edilir.');
      const product = await tx.mobileGiftProduct.findFirst({ where: { id: r.productId } });
      if (!product?.menuItemId) throw new ConflictException('Bu hediyeye satış ekranı ürünü bağlanmamış. Panelde hediyeyi düzenleyip ürün seçin ya da kodu panelden teslim edin.');
      const held = await tx.mobileGiftRedemption.updateMany({ where: { id: r.id, status: 'ISSUED' }, data: { status: 'REDEEMED', closedAt: new Date(), closedByName: ctx.staffName, branchId: ctx.branchId, ticketId } });
      if (!held.count) throw new ConflictException('Kod bu arada kullanıldı.');
      const before = (await tx.posTicketLine.findMany({ where: { ticketId }, select: { id: true } })).map((l) => l.id);
      const reasons = await reasonOptions(tx, ctx.businessId, 'TREAT');
      const reason = (reasons.find((x) => /hediye|sadakat|promosyon|kampanya/i.test(x.name)) ?? reasons[0])?.name;
      const m = await tx.loyaltyMember.findUnique({ where: { id: r.memberId }, select: { name: true, code: true } });
      return { t, r, product, before, reason, memberName: m ? `${firstName(m.name)} · ${maskCustomer(m.code) ?? ''}` : '' };
    });
    if ('past' in prep) return { productName: prep.past!.productName, memberName: prep.memberName, lineId: prep.past!.ticketLineId, ticket: await this.tickets.get(ctx, ticketId), duplicate: true };
    const { r, product, before, reason } = prep;
    let lineId: string | null = null;
    try {
      await this.tickets.command(ctx, ticketId, { clientOpId: opId(`gift-add:${r.id}:${Date.now()}`), version: prep.t.version, type: 'ADD_ITEM', menuItemId: product.menuItemId!, quantity: 1, note: 'Uygulama hediyesi' } as TicketCommandDto);
      const fresh = await this.db.run({ accountId: ctx.accountId }, async (tx) => ({
        line: await tx.posTicketLine.findFirst({ where: { ticketId, id: { notIn: before }, parentLineId: null, menuItemId: product.menuItemId!, removedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } }),
        version: (await tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } })).version,
      }));
      if (!fresh.line) throw new ConflictException('Hediye ürünü adisyona eklenemedi.');
      lineId = fresh.line.id;
      if (!reason) throw new ConflictException('İkram sebebi tanımlı değil.');
      await this.tickets.command(ctx, ticketId, { clientOpId: opId(`gift-treat:${r.id}:${Date.now()}`), version: fresh.version, type: 'TREAT', lineId, reason, reasonNote: `Uygulama hediyesi · ${r.productName} · kod ••${r.code.slice(-2)}` } as TicketCommandDto);
    } catch (e) {
      await this.undoGift(ctx, ticketId, r.id, lineId);
      throw e;
    }
    await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.mobileGiftRedemption.update({ where: { id: r.id }, data: { ticketLineId: lineId } });
      await audit(tx, ctx.access, { action: 'mobile.gift_redeemed', entityType: 'MOBILE_GIFT_REDEMPTION', entityId: r.id, meta: { product: r.productName, points: r.points, ticketId, pos: true } });
    });
    return { productName: r.productName, memberName: prep.memberName, lineId, ticket: await this.tickets.get(ctx, ticketId) };
  }

  private async undoGift(ctx: StaffCtx, ticketId: string, redemptionId: string, lineId: string | null) {
    if (lineId) {
      try {
        const version = (await this.db.run({ accountId: ctx.accountId }, (tx) => tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } }))).version;
        await this.tickets.command(ctx, ticketId, { clientOpId: opId(`gift-undo:${redemptionId}:${Date.now()}`), version, type: 'REMOVE_LINE', lineId } as TicketCommandDto);
      } catch {
        Logger.warn('Hediye kalemi geri alınamadı; kasiyer kalemi elle kaldırmalı.');
      }
    }
    await this.db.run({ accountId: ctx.accountId }, (tx) => tx.mobileGiftRedemption.updateMany({ where: { id: redemptionId, status: 'REDEEMED', ticketLineId: null }, data: { status: 'ISSUED', closedAt: null, closedByName: null, branchId: null, ticketId: null } }));
  }
}
