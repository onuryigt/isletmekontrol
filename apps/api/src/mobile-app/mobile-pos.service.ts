/**
 * Müşteri uygulamasının satış ekranıyla bağı (k-mobil üçüncü geçiş):
 * - gel-al siparişi: masa istemez; var olan paket sipariş altyapısıyla (`OrdersService.create`,
 *   TAKEAWAY → kurye PICKUP) açılır, paket panosunda onaylanır; hazır olunca üyeye bildirim gider;
 * - "Uygulamadan öde": masa siparişinde tutar adisyona var olan ödeme komutuyla (PAY) "Mobil ödeme"
 *   yöntemiyle işlenir; iade/iptalde ödeme silme komutuyla (PAYMENT_VOID) geri alınır;
 * - hediye teslim kodu satış ekranında: kod doğrulanınca hediye ürünü adisyona eklenir ve ikram
 *   edilir (sıfır tutar), kod kullanıldı sayılır.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { actorName } from '../finance/finance-common';
import { OrdersService } from '../pos/delivery/orders.service';
import { settings as deliverySettings } from '../pos/delivery/settings';
import { GROUPS } from '../pos/delivery/workflow';
import type { CartLineDto } from '../pos/delivery/delivery.dto';
import { verifyPin } from '../pos/pin-check';
import type { StaffCtx } from '../pos/pos-auth.service';
import type { ApprovalPinDto, TicketCommandDto } from '../pos/pos.dto';
import { cartOf, checkMinimum, quote, validateCart } from '../pos/qr/cart';
import { menuToken, ticketToken, validTicketToken } from '../pos/qr/menu';
import { QrService } from '../pos/qr/qr.service';
import { quoteRefund, refundablePayments } from '../pos/refund-quote';
import { returnablePayments } from '../pos/payments';
import { REFUND_LOCK_MS } from '../pos/refund-rule';
import { gateAppRefund, reasonOptions } from '../pos/ticket-ops';
import { maskCustomer, PosTicketsService } from '../pos/tickets.service';
import { APP_METHOD_PROVIDER, MOBILE_PAYMENT_UNAVAILABLE, requireMobilePay } from './mobile-pay';
import { MobileAppService } from './mobile-app.service';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { accountLanguage } from '../i18n/language';

/** Uygulama ödemesinin adisyondaki yöntemi (var olan MOBILE türü; sağlayıcı anahtarı). */
export { APP_METHOD_PROVIDER } from './mobile-pay';
const APP_METHOD_NAME = 'Mobil ödeme';
const APP_ACTOR = 'Mobil uygulama';
const DAY = 86_400_000;
const round3 = (q: number) => Math.round(q * 1000) / 1000;

/** Aynı girdiden hep aynı işlem kimliği: komut tekrarlanırsa motor ikinci kez uygulamaz. */
export function opId(seed: string) {
  const h = createHash('sha256').update('k-mobil:' + seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Paket siparişinin durumu misafir izleme diline. */
export function pickupStage(status: string | null | undefined) {
  if (!status) return 'PENDING';
  if (status === 'PENDING') return 'PENDING';
  if (status === 'READY') return 'READY';
  if (status === 'DELIVERED') return 'SERVED';
  if (GROUPS[status] === 'CANCELLED') return 'REJECTED';
  return 'PREPARING';
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

type Branch = { id: string; name: string; businessId: string; timezone: string | null; business: { name: string; timezone: string; currency: string } };

function ctxOf(accountId: string, b: Branch, staffName: string, access: Access, who: { membershipId?: string | null; userId?: string | null } = {}): StaffCtx {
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
function appAccess(accountId: string, permissions: string[]) {
  const absent = null as unknown as string;
  return new Access({
    accountId, userId: absent, membershipId: absent, roleId: absent, isOwner: false,
    permissions: permissions.map((permission) => ({ permission, scope: 'ACCOUNT' as const })), unitBusinessIds: [], unitBranches: [],
  });
}

const branchSelect = { id: true, name: true, businessId: true, timezone: true, business: { select: { name: true, timezone: true, currency: true } } } as const;

@Injectable()
export class MobilePosService {
  constructor(
    private readonly db: PrismaService,
    private readonly app: MobileAppService,
    private readonly tickets: PosTicketsService,
    private readonly orders: OrdersService,
    private readonly qr: QrService,
  ) {}

  // ---------- Gel-al ----------

  private async pickupScope(tx: Tx, member: { accountId: string; businessId: string }, branchId: string) {
    const branch = await tx.branch.findFirst({ where: { id: branchId, accountId: member.accountId, businessId: member.businessId, archivedAt: null }, select: branchSelect });
    if (!branch) throw new NotFoundException('Şube bulunamadı.');
    const cfg = await deliverySettings(tx, { accountId: member.accountId, branchId });
    if (!cfg.branch.phone || !cfg.qr.published) throw new ForbiddenException('Bu şube uygulamadan gel-al siparişi almıyor.');
    return { branch, cfg };
  }

  /** Gel-al menüsü: şubenin QR menüsü; sipariş masa yerine paket altyapısına gider. */
  async pickupMenu(raw: string | undefined, branchId: string) {
    const member = await this.app.member(raw, async (tx, { member }) => {
      await this.pickupScope(tx, member, branchId);
      return member;
    });
    const m = await this.qr.menu(menuToken({ accountId: member.accountId, branchId, tableId: null })) as Record<string, unknown> & { style: Record<string, unknown> };
    return {
      ...m, table: 'Gel-al', ticketToken: ticketToken(`pickup:${member.id}:${branchId}`),
      style: { ...m.style, orders: true, direct: true, gps: false, calls: false, validateProductRequest: false },
    };
  }

  private async prepareCart(tx: Tx, member: { id: string; accountId: string; businessId: string }, branchId: string, dto: { lines?: CartLineDto[]; line?: CartLineDto; ticketToken?: string }) {
    const { branch, cfg } = await this.pickupScope(tx, member, branchId);
    if (!dto.ticketToken || !validTicketToken(`pickup:${member.id}:${branchId}`, dto.ticketToken)) throw new ForbiddenException('Oturum değişti. Menüyü yenileyin.');
    const lines = cartOf(dto as never) as CartLineDto[];
    const ctx = ctxOf(member.accountId, branch, APP_ACTOR, appAccess(member.accountId, []));
    const cart = await validateCart(tx, ctx, cfg.qr, lines, 'QR');
    const price = await quote(tx, ctx, cart);
    return { branch, cfg, lines, price };
  }

  async pickupQuote(raw: string | undefined, branchId: string, dto: { lines?: CartLineDto[]; line?: CartLineDto; ticketToken?: string }) {
    return this.app.member(raw, async (tx, { member }) => {
      const { cfg, price } = await this.prepareCart(tx, member, branchId, dto);
      return cfg.qr.showRequestPrice ? price : { total: null };
    });
  }

  /**
   * Gel-al siparişi. İstek kimliği paket siparişinin işlem kimliğidir: aynı istek ikinci kez
   * gelirse ikinci sipariş ve ikinci tahsilat olmaz. "Uygulamadan öde" seçilirse tutar sahte
   * sağlayıcıyla önce alınır, sipariş "çevrimiçi ödendi" olarak açılır; sipariş açılamazsa iade edilir.
   */
  async pickupOrder(raw: string | undefined, branchId: string, dto: { requestId: string; lines?: CartLineDto[]; line?: CartLineDto; ticketToken?: string; payMode?: 'CASHIER' | 'APP' }) {
    if (dto.payMode === 'APP') requireMobilePay(this.app.pay);
    if (!/^[0-9a-f-]{36}$/i.test(dto.requestId ?? '')) throw new BadRequestException('İstek kimliği geçersiz.');
    const prep = await this.app.member(raw, async (tx, { member }) => {
      const prev = await tx.mobileOrder.findFirst({ where: { accountId: member.accountId, clientOpId: dto.requestId } });
      if (prev) {
        if (prev.memberId !== member.id) throw new ConflictException('Bu istek başka bir karta ait.');
        return { prev, member };
      }
      const { branch, cfg, lines, price } = await this.prepareCart(tx, member, branchId, dto);
      checkMinimum(price.total, cfg.branch.minimum);
      return { prev: null, member, branch, lines, total: price.total };
    });
    if (prep.prev) return this.pickupView(prep.member.accountId, prep.prev.id);
    const { member, branch, lines, total } = prep as Required<typeof prep>;
    const app = dto.payMode === 'APP';
    let paymentId: string | null = null;
    if (app) {
      if (total < 100) throw new BadRequestException('Bu tutar uygulamadan ödenemez; kasada ödeyin.');
      paymentId = (await this.app.payNow(raw, { amount: total, note: 'Gel-al siparişi' })).id;
    }
    try {
      const id = await this.db.run({ accountId: member.accountId }, async (tx) => {
        const ctx = ctxOf(member.accountId, branch, APP_ACTOR, appAccess(member.accountId, []));
        const note = `Uygulama · ${firstName(member.name)} · ${maskCustomer(member.code) ?? ''}`.slice(0, 300);
        const created = await this.orders.create(tx, ctx, {
          clientOpId: dto.requestId, orderType: 'TAKEAWAY', paymentChannel: app ? 'ONLINE' : 'CASH',
          ...(app ? { confirmedOnlineKurus: total } : {}), items: lines, note,
        });
        if (!('ticketId' in created) || !created.ticketId) throw new ConflictException('Sipariş açılamadı. Menüyü yenileyin.');
        const r = await tx.posTicket.updateMany({ where: { id: created.ticketId, status: 'OPEN', customerRef: null }, data: { customerRef: `c:${member.code}`, customerLabel: `${firstName(member.name)} · ${maskCustomer(member.code) ?? ''}`.trim() } });
        const order = await tx.mobileOrder.create({ data: {
          accountId: member.accountId, businessId: member.businessId, branchId: branch.id, memberId: member.id, kind: 'PICKUP',
          ticketId: created.ticketId, deliveryId: created.id, clientOpId: dto.requestId, payMode: app ? 'APP' : 'CASHIER', paymentId, cardLinked: r.count > 0,
        } });
        // Tahsilat paket akışında "çevrimiçi ödendi" olarak teslimde adisyona yazılır; ayrıca işlenmez.
        if (paymentId) await tx.mobilePayment.update({ where: { id: paymentId }, data: { ticketId: created.ticketId, postedAt: new Date(), note: 'Gel-al siparişi (paket panosunda çevrimiçi ödendi)' } });
        return order.id;
      }, { timeoutMs: 30000 });
      return this.pickupView(member.accountId, id);
    } catch (e) {
      if (paymentId) await this.cancelUnused(member.accountId, paymentId);
      throw e;
    }
  }

  /** Sipariş açılamadıysa alınan tutar iade edilir. */
  private async cancelUnused(accountId: string, paymentId: string) {
    const p = await this.db.run({ accountId }, (tx) => tx.mobilePayment.findUnique({ where: { id: paymentId } }));
    if (!p || p.status !== 'PAID') return;
    requireMobilePay(this.app.pay, p.provider);
    const r = await this.app.pay.refund({ reference: p.providerRef ?? p.id, amount: p.amount });
    await this.db.run({ accountId }, (tx) => tx.mobilePayment.updateMany({ where: { id: paymentId, status: 'PAID' }, data: r.ok
      ? { status: 'CANCELLED', closedAt: new Date(), closedByName: APP_ACTOR, closeReason: 'Sipariş açılamadı; tutar iade edildi.' }
      : { postError: 'Sipariş açılamadı ve iade yapılamadı; panelden iade edin.' } }));
  }

  private async pickupView(accountId: string, id: string) {
    return this.db.run({ accountId }, async (tx) => {
      const o = await tx.mobileOrder.findUniqueOrThrow({ where: { id } });
      const d = o.deliveryId ? await tx.posDelivery.findFirst({ where: { id: o.deliveryId }, select: { status: true } }) : null;
      const t = await tx.posTicket.findFirst({ where: { id: o.ticketId }, select: { number: true, callNumber: true } });
      return { id: o.id, status: pickupStage(d?.status), number: t ? t.callNumber || String(t.number) : '' };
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

  /** Saat: paket panosunda "hazır" olan gel-al siparişi için üyeye bir kez bildirim. */
  async notifyReady(accountId: string) {
    const due = await this.db.run({ accountId }, async (tx) => {
      const rows = await tx.mobileOrder.findMany({ where: { kind: 'PICKUP', readyNotifiedAt: null, createdAt: { gt: new Date(Date.now() - 2 * DAY) } }, take: 200 });
      const out: { id: string; businessId: string; memberId: string; branch: string; number: string }[] = [];
      for (const o of rows) {
        const d = o.deliveryId ? await tx.posDelivery.findFirst({ where: { id: o.deliveryId }, select: { status: true } }) : null;
        if (!d) continue;
        if (d.status === 'READY') {
          const claimed = await tx.mobileOrder.updateMany({ where: { id: o.id, readyNotifiedAt: null }, data: { readyNotifiedAt: new Date() } });
          if (!claimed.count) continue;
          const t = await tx.posTicket.findFirst({ where: { id: o.ticketId }, select: { number: true, callNumber: true } });
          const b = await tx.branch.findFirst({ where: { id: o.branchId }, select: { name: true } });
          out.push({ id: o.id, businessId: o.businessId, memberId: o.memberId, branch: b?.name ?? '', number: t ? t.callNumber || String(t.number) : '' });
        } else if (['DONE', 'CANCELLED', 'ROAD'].includes(GROUPS[d.status] ?? '')) {
          // Hazır adımı atlanıp teslim ya da iptal edildiyse bildirim beklenmez.
          await tx.mobileOrder.updateMany({ where: { id: o.id, readyNotifiedAt: null }, data: { readyNotifiedAt: new Date() } });
        }
      }
      return out;
    });
    // Üyeye giden ileti: işletmenin varsayılan dili.
    const lang = due.length ? await this.db.run({ accountId }, (tx) => accountLanguage(tx, accountId)) : 'tr';
    for (const o of due) {
      const body = t(lang, '{sube} şubesinden alabilirsin. Sipariş no {no}.', { sube: o.branch, no: o.number });
      await this.app.notifyMembers(accountId, o.businessId, [o.memberId], { title: t(lang, 'Siparişin hazır'), body, url: '/uye' }, { kind: 'ORDER' });
    }
    return due.length;
  }

  // ---------- Uygulama ödemesi → adisyon ----------

  /** İşletmenin "Mobil ödeme" yöntemi (MOBILE türü); yoksa bir kez açılır. */
  private async appMethod(tx: Tx, accountId: string, businessId: string) {
    const found = await tx.posPaymentMethod.findFirst({ where: { accountId, businessId, kind: 'MOBILE', provider: APP_METHOD_PROVIDER, archivedAt: null } });
    if (found) return found;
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
      if (p.refundLockAt && Date.now() - p.refundLockAt.getTime() < REFUND_LOCK_MS) return null;
      if (p.amount - p.refundedAmount <= 0) return null;
      const t = await tx.posTicket.findFirst({ where: { id: p.ticketId }, select: { id: true, status: true, branchId: true } });
      if (!t || t.status !== 'OPEN') {
        await tx.mobilePayment.update({ where: { id: p.id }, data: { postError: 'Adisyon ödeme işlenmeden kapandı; tutarı kasada "Mobil ödeme" ile elle işleyin.' } });
        return 'FAILED' as const;
      }
      const branch = await tx.branch.findFirstOrThrow({ where: { id: t.branchId }, select: branchSelect });
      const method = await this.appMethod(tx, accountId, branch.businessId);
      const m = await tx.loyaltyMember.findUnique({ where: { id: p.memberId }, select: { name: true, code: true } });
      return { p, branch, method, who: m ? `${firstName(m.name)} · ${maskCustomer(m.code) ?? ''}` : '' };
    });
    if (!prep) return 'SKIPPED';
    if (prep === 'FAILED') return 'FAILED';
    const { p, branch, method, who } = prep;
    const ctx = ctxOf(accountId, branch, APP_ACTOR, appAccess(accountId, ['POS_TAKE_PAYMENT']));
    const ticketId = p.ticketId!;
    const due = p.amount - p.refundedAmount;
    try {
      for (let attempt = 0; ; attempt++) {
        const version = (await this.db.run({ accountId }, (tx) => tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } }))).version;
        try {
          await this.tickets.command(ctx, ticketId, { clientOpId: opId('pay:' + p.id + (p.refundedAmount ? ':' + p.refundedAmount : '')), version, type: 'PAY', paymentMethodId: method.id, mode: 'AMOUNT', amount: due } as TicketCommandDto);
          break;
        } catch (e) {
          const code = e instanceof HttpException ? (e.getResponse() as { code?: string })?.code : undefined;
          if (code === 'TICKET_VERSION' && attempt < 2) continue;
          throw e;
        }
      }
      await this.db.run({ accountId }, async (tx) => {
        const taken = (await tx.mobilePayment.findMany({ where: { ticketId, ticketPaymentId: { not: null } }, select: { ticketPaymentId: true } })).map((r) => r.ticketPaymentId!);
        const row = await tx.posTicketPayment.findFirst({ where: { ticketId, paymentMethodId: method.id, amount: due, status: 'SUCCESS', id: { notIn: taken } }, orderBy: { createdAt: 'desc' } });
        if (!row) throw new ConflictException('Adisyon ödemesi bulunamadı.');
        await tx.posTicketPayment.update({ where: { id: row.id }, data: { note: `Uygulamadan ödendi · ${who}`.slice(0, 200) } });
        await tx.mobilePayment.update({ where: { id: p.id }, data: { ticketPaymentId: row.id, postedAt: new Date(), postError: null } });
      });
      return 'POSTED';
    } catch (e) {
      const status = e instanceof HttpException ? e.getStatus() : 500;
      // Kilit ve sürüm çakışması geçicidir: saat bir dakika sonra yeniden dener.
      if (status === 409 || status >= 500) return 'RETRY';
      await this.db.run({ accountId }, (tx) => tx.mobilePayment.update({ where: { id: p.id }, data: { postError: `Adisyona işlenemedi: ${(e as Error).message}`.slice(0, 300) } }));
      return 'FAILED';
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
   * Sağlayıcı iadesinden önce çağrılır: silinemezse para da iade edilmez. Ödemeyi iadeye kilitler;
   * kilit `closePayment`e verilir.
   */
  async beforeRefund(access: Access, businessId: string, paymentId: string, why: string, approval?: ApprovalPinDto) {
    requireMobilePay(this.app.pay);
    const staff = await this.refundStaff(access, businessId, paymentId, approval);
    const prep = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const found = await tx.mobilePayment.findFirst({ where: { id: paymentId, businessId } });
      if (!found) throw new NotFoundException('Ödeme bulunamadı.');
      requireMobilePay(this.app.pay, found.provider);
      if (found.status !== 'PAID') return null;
      const held = await this.app.claimRefund(tx, paymentId);
      // Kilidi beklerken biten kısmi iade ödemenin adisyondaki karşılığını değiştirmiş olabilir.
      const p = await tx.mobilePayment.findUniqueOrThrow({ where: { id: paymentId } });
      const gate = async (returned = false) => staff ? gateAppRefund(tx, staff.ctx, { ticketId: staff.ticketId, paymentId: p.id, amount: p.amount - p.refundedAmount, approver: staff.approver, requestedAt: approval?.requestedAt, returned }) : null;
      const order = await tx.mobileOrder.findFirst({ where: { paymentId: p.id } });
      if (order?.kind === 'PICKUP' && order.deliveryId) {
        const d = await tx.posDelivery.findFirst({ where: { id: order.deliveryId }, select: { status: true } });
        if (d && GROUPS[d.status] !== 'CANCELLED') throw new ConflictException('Gel-al siparişi açık: önce paket panosunda siparişi reddedin ya da iptal edin, sonra iade edin.');
        await gate();
        return { held };
      }
      if (!p.ticketPaymentId || !p.ticketId) {
        await gate();
        return { held };
      }
      const row = await tx.posTicketPayment.findUnique({ where: { id: p.ticketPaymentId }, select: { status: true } });
      if (!row || row.status !== 'SUCCESS') {
        await gate();
        return { held };
      }
      const t = await tx.posTicket.findFirstOrThrow({ where: { id: p.ticketId }, select: { status: true, version: true, branchId: true } });
      if (t.status !== 'OPEN') throw new ConflictException('Adisyon kapandı: önce satış ekranında adisyonu yeniden açın ya da iadeyi adisyondan yapın.');
      // Kasası sayılmış ya da günü kapanmış ödeme silinmez, adisyonda iade edilir.
      const returned = (await returnablePayments(tx, p.ticketId)).includes(p.ticketPaymentId);
      const approvalId = await gate(returned);
      const branch = await tx.branch.findFirstOrThrow({ where: { id: t.branchId }, select: branchSelect });
      const reasons = await reasonOptions(tx, branch.businessId, returned ? 'REFUND' : 'PAYMENT_VOID');
      const reason = (reasons.find((r) => /iade|müşteri/i.test(r.name)) ?? reasons[0])?.name;
      if (!reason) throw new ConflictException('Ödeme silme sebebi tanımlı değil.');
      return { held, open: { t, branch, reason, returned, approvalId, ticketPaymentId: p.ticketPaymentId, ticketId: p.ticketId, staffName: (await actorName(tx, access)) || 'Panel' } };
    });
    if (!prep?.open) return prep?.held ?? null;
    const { held, open } = prep;
    const ctx = ctxOf(access.accountId, open.branch, open.staffName, access, { membershipId: access.membershipId, userId: access.userId });
    try {
      await this.tickets.command(ctx, open.ticketId, {
        clientOpId: opId('void:' + open.ticketPaymentId), version: open.t.version, type: open.returned ? 'PAYMENT_RETURN' : 'PAYMENT_VOID', paymentId: open.ticketPaymentId,
        reason: open.reason, reasonNote: `Uygulama ödemesi geri alındı: ${why}`.slice(0, 200), ...(approval && !open.returned ? { approval } : {}),
      } as TicketCommandDto, null, { paymentId, approvalId: open.approvalId });
      return held;
    } catch (e) {
      await this.app.releaseRefund(access, paymentId, held);
      throw e;
    } finally {
      await this.tickets.unlock(ctx, open.ticketId).catch(() => undefined);
    }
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
      await this.app.business(tx, access, businessId);
      const p = await tx.mobilePayment.findFirst({ where: { id: paymentId, businessId } });
      if (!p) throw new NotFoundException('Ödeme bulunamadı.');
      const view = await this.refundView(tx, p);
      const refunds = await tx.mobilePaymentRefund.findMany({ where: { paymentId: p.id }, orderBy: { createdAt: 'desc' } });
      return {
        id: p.id, amount: p.amount, refundedAmount: p.refundedAmount, remaining: p.status === 'PAID' ? p.amount - p.refundedAmount : 0, status: p.status,
        ticket: view.ticket ? { number: view.ticket.number, status: view.ticket.status } : null,
        modes: this.app.pay.driver === 'NONE' || p.provider !== this.app.pay.driver
          ? { amount: MOBILE_PAYMENT_UNAVAILABLE, lines: MOBILE_PAYMENT_UNAVAILABLE } : view.modes,
        lines: view.lines,
        refunds: refunds.map((r) => ({ id: r.id, amount: r.amount, lines: r.lines, reason: r.reason, byName: r.byName, ticketAction: r.ticketAction, createdAt: r.createdAt })),
      };
    });
  }

  /** Hangi biçimde iade yapılabileceği; yapılamıyorsa neden. */
  private async refundView(tx: Tx, p: { id: string; ticketId: string | null; ticketPaymentId: string | null; postedAt: Date | null; status: string }) {
    const order = await tx.mobileOrder.findFirst({ where: { paymentId: p.id }, select: { kind: true } });
    const blocked = p.status !== 'PAID' ? tmsg('Yalnız alınmış ödemede iade yapılır.')
      : order?.kind === 'PICKUP' ? tmsg('Gel-al siparişinde kısmi iade yapılmaz: siparişi paket panosunda iptal edip tam iade yapın.') : null;
    const ticket = p.ticketId ? await tx.posTicket.findFirst({ where: { id: p.ticketId }, select: { id: true, number: true, status: true } }) : null;
    const posted = !!(ticket && p.ticketPaymentId && p.postedAt && (await tx.posTicketPayment.findUnique({ where: { id: p.ticketPaymentId }, select: { status: true } }))?.status === 'SUCCESS');
    const raw = ticket ? await tx.posTicketLine.findMany({
      where: { ticketId: ticket.id, parentLineId: null, removedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, quantity: true, total: true, refundedQuantity: true, treat: true },
    }) : [];
    // Açık adisyondaki (ya da adisyona işlenmemiş) kısmi iadelerin kalemleri; kapalı adisyon iadesi kalemin kendi sayacında.
    const own = new Map<string, number>();
    for (const r of await tx.mobilePaymentRefund.findMany({ where: { paymentId: p.id, ticketAction: { not: 'TICKET_REFUND' } }, select: { lines: true } })) {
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
   * Kısmi iade. Ödeme kilitlenir (eşzamanlı iade sıraya girmez, beklemeden reddedilir), adisyon
   * düzeltilir, sahte sağlayıcıdan iade alınır, sonra birikim koşullu güncellemeyle yazılır
   * (veritabanı kısıtı da toplamı ödenen tutarla sınırlar).
   * Adisyon: açıksa uygulama ödemesi silinir ve kalan tutar yeniden işlenir; kapandıysa adisyonun
   * kendi iade komutu (kalem seçimiyle, uygulama ödemesinden) çalışır. İkisi de panel kullanıcısının
   * yetkisi, onay kuralları ve kasa denetimleriyle.
   */
  async partialRefund(access: Access, businessId: string, paymentId: string, dto: { amount?: number; lines?: { lineId: string; quantity: number }[]; reason: string; approval?: ApprovalPinDto }) {
    requireMobilePay(this.app.pay);
    const reason = dto.reason.trim().slice(0, 200);
    if (reason.length < 2) throw new BadRequestException('İade nedenini yazın.');
    if (!!dto.amount === !!dto.lines?.length) throw new BadRequestException('Tutar ya da kalem seçin (ikisi birden değil).');
    const { approval } = dto;
    const staff = await this.refundStaff(access, businessId, paymentId, approval);
    const prep = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const p = await tx.mobilePayment.findFirst({ where: { id: paymentId, businessId } });
      if (!p) throw new NotFoundException('Ödeme bulunamadı.');
      requireMobilePay(this.app.pay, p.provider);
      const view = await this.refundView(tx, p);
      const block = dto.amount ? view.modes.amount : view.modes.lines;
      if (block) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_MODE', message: block });
      const remaining = p.amount - p.refundedAmount;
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
      await this.app.claimRefund(tx, p.id);
      const branch = view.ticket ? await tx.branch.findFirstOrThrow({ where: { id: (await tx.posTicket.findUniqueOrThrow({ where: { id: view.ticket.id }, select: { branchId: true } })).branchId }, select: branchSelect }) : null;
      const kind = view.posted ? (view.closed ? 'REFUND' as const : 'PAYMENT_VOID' as const) : null;
      const returned = kind === 'PAYMENT_VOID' && (await returnablePayments(tx, view.ticket!.id)).includes(p.ticketPaymentId!);
      // Kapalı adisyonda aynı kuralı adisyonun iade komutu uygular.
      const approvalId = kind !== 'REFUND' && staff ? await gateAppRefund(tx, staff.ctx, { ticketId: staff.ticketId, paymentId: p.id, amount, approver: staff.approver, requestedAt: approval?.requestedAt, returned }) : null;
      const reasons = kind ? await reasonOptions(tx, businessId, returned ? 'REFUND' : kind) : [];
      const ticketReason = kind ? (reasons.find((r) => /iade|müşteri/i.test(r.name)) ?? reasons[0])?.name : undefined;
      return { p, view, lines, amount, branch, kind, returned, approvalId, ticketReason, staffName: (await actorName(tx, access)) || 'Panel' };
    });
    const { p, view, lines, branch, kind, returned, approvalId, ticketReason, staffName } = prep;
    let amount = prep.amount;
    let ticketRef: string | null = null;
    let done = false;
    let voided = false;
    try {
      if (kind) {
        if (!ticketReason) throw new ConflictException(kind === 'REFUND' || returned ? 'İade sebebi tanımlı değil.' : 'Ödeme silme sebebi tanımlı değil.');
        const ctx = ctxOf(access.accountId, branch!, staffName, access, { membershipId: access.membershipId, userId: access.userId });
        const ticketId = view.ticket!.id;
        const version = (await this.db.run(access, (tx) => tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } }))).version;
        const note = `Uygulama ödemesi kısmi iade: ${reason}`.slice(0, 200);
        try {
          if (kind === 'REFUND') {
            await this.tickets.command(ctx, ticketId, {
              clientOpId: opId(`part-refund:${p.id}:${p.refundedAmount}`), version, type: 'REFUND', reason: ticketReason, reasonNote: note, restock: false, ...(approval ? { approval } : {}),
              lines: lines!.map((l) => ({ lineId: l.lineId, quantity: l.quantity })),
            } as TicketCommandDto, null, { paymentId: p.id });
            // Kalem tutarları indirim ve servis payıyla sunucuda yeniden hesaplanır; iade edilen tutar budur.
            const doc = await this.db.run(access, (tx) => tx.posRefund.findFirst({ where: { ticketId }, orderBy: { seq: 'desc' }, select: { id: true, amount: true, payments: true } }));
            const parts = (doc?.payments as { paymentId: string; amount: number }[] | undefined) ?? [];
            if (!doc || parts.some((x) => x.paymentId !== p.ticketPaymentId)) throw new ConflictException('Adisyon iadesi uygulama ödemesinden yapılamadı; adisyonu kontrol edin.');
            amount = doc.amount;
            ticketRef = doc.id;
          } else {
            await this.tickets.command(ctx, ticketId, {
              clientOpId: opId(`part-void:${p.ticketPaymentId}`), version, type: returned ? 'PAYMENT_RETURN' : 'PAYMENT_VOID', paymentId: p.ticketPaymentId!, reason: ticketReason, reasonNote: note, ...(approval && !returned ? { approval } : {}),
            } as TicketCommandDto, null, { paymentId: p.id, approvalId });
            ticketRef = p.ticketPaymentId;
            voided = true;
          }
        } finally {
          await this.tickets.unlock(ctx, ticketId).catch(() => undefined);
        }
      }
      const r = await this.app.pay.refund({ reference: p.providerRef ?? p.id, amount });
      if (!r.ok) {
        throw new ConflictException({ statusCode: 409, code: 'REFUND_FAILED', message: r.error ?? tmsg('İade yapılamadı.') });
      }
      const saved = await this.db.run(access, async (tx) => {
        const n = await tx.$executeRaw`
          UPDATE mobile_payments SET refunded_amount = refunded_amount + ${amount}, refund_lock_at = NULL,
            status = CASE WHEN refunded_amount + ${amount} = amount THEN 'REFUNDED' ELSE status END,
            closed_at = CASE WHEN refunded_amount + ${amount} = amount THEN now() ELSE closed_at END,
            closed_by_name = CASE WHEN refunded_amount + ${amount} = amount THEN ${staffName} ELSE closed_by_name END,
            close_reason = CASE WHEN refunded_amount + ${amount} = amount THEN ${reason} ELSE close_reason END
            ${kind === 'PAYMENT_VOID' ? Prisma.sql`, ticket_payment_id = NULL, posted_at = NULL` : Prisma.empty}
          WHERE id = ${p.id}::uuid AND status = 'PAID' AND refunded_amount + ${amount} <= amount`;
        if (!n) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_EXCEEDS', message: 'İade toplamı ödenen tutarı aşıyor.' });
        const row = await tx.mobilePaymentRefund.create({ data: {
          accountId: access.accountId, businessId, paymentId: p.id, amount, reason, byName: staffName, byMembershipId: access.membershipId ?? null,
          ...(lines ? { lines: lines as unknown as Prisma.InputJsonValue } : {}),
          ticketAction: kind === 'REFUND' ? 'TICKET_REFUND' : kind === 'PAYMENT_VOID' ? 'REPOST' : 'NONE', ticketRef,
        } });
        await audit(tx, access, { action: 'mobile.payment_partially_refunded', entityType: 'MOBILE_PAYMENT', entityId: p.id, meta: { amount, refundId: row.id, lines: lines?.length ?? 0, ticketAction: row.ticketAction } });
        return row;
      });
      done = true;
      // Açık adisyon: kalan tutar uygulama ödemesi olarak yeniden işlenir (olmazsa saat yeniden dener).
      const repost = kind === 'PAYMENT_VOID' ? await this.postPayment(access.accountId, p.id).catch(() => 'RETRY' as const) : null;
      const after = await this.db.run(access, (tx) => tx.mobilePayment.findUniqueOrThrow({ where: { id: p.id } }));
      return { refund: { id: saved.id, amount, ticketAction: saved.ticketAction }, payment: after, ...(repost ? { repost } : {}) };
    } finally {
      // Ödeme adisyondan silindiyse ve iade yazılamadıysa saat tutarın tamamını yeniden işler.
      if (!done) await this.db.run(access, (tx) => tx.mobilePayment.updateMany({ where: { id: p.id }, data: { refundLockAt: null, ...(voided ? { ticketPaymentId: null, postedAt: null } : {}) } })).catch(() => undefined);
    }
  }

  // ---------- Hediye teslim kodu satış ekranında ----------

  /**
   * Kasiyer adisyon menüsünde 6 haneli kodu yazar. Kod önce kullanıldı olarak ayrılır (aynı kod
   * iki adisyona eklenemez), sonra kasiyerin kendi yetkisiyle ürün eklenir ve ikram edilir.
   * Ekleme ya da ikram düşerse kod yeniden açılır ve eklenen kalem kaldırılır.
   */
  async redeemAtPos(ctx: StaffCtx, ticketId: string, rawCode: string) {
    const code = String(rawCode ?? '').replace(/\D/g, '');
    if (code.length !== 6) throw new BadRequestException('6 haneli teslim kodunu girin.');
    const prep = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await tx.posTicket.findFirst({ where: { id: ticketId, branchId: ctx.branchId }, select: { id: true, status: true, version: true } });
      if (!t) throw new NotFoundException('Adisyon bulunamadı.');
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
