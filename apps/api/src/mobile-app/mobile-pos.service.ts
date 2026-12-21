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
import { createHash } from 'node:crypto';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../finance/finance-common';
import { OrdersService } from '../pos/delivery/orders.service';
import { settings as deliverySettings } from '../pos/delivery/settings';
import { GROUPS } from '../pos/delivery/workflow';
import type { CartLineDto } from '../pos/delivery/delivery.dto';
import type { StaffCtx } from '../pos/pos-auth.service';
import type { TicketCommandDto } from '../pos/pos.dto';
import { cartOf, checkMinimum, quote, validateCart } from '../pos/qr/cart';
import { menuToken, ticketToken, validTicketToken } from '../pos/qr/menu';
import { QrService } from '../pos/qr/qr.service';
import { reasonOptions } from '../pos/ticket-ops';
import { maskCustomer, PosTicketsService } from '../pos/tickets.service';
import { MobileAppService } from './mobile-app.service';

/** Uygulama ödemesinin adisyondaki yöntemi (var olan MOBILE türü; sağlayıcı anahtarı). */
export const APP_METHOD_PROVIDER = 'UYGULAMA';
const APP_METHOD_NAME = 'Mobil ödeme';
const APP_ACTOR = 'Mobil uygulama';
const DAY = 86_400_000;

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
    for (const o of due) {
      await this.app.notifyMembers(accountId, o.businessId, [o.memberId], { title: 'Siparişin hazır', body: `${o.branch} şubesinden alabilirsin. Sipariş no ${o.number}.`, url: '/uye' }, { kind: 'ORDER' });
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
    const prep = await this.db.run({ accountId }, async (tx) => {
      const p = await tx.mobilePayment.findUnique({ where: { id: paymentId } });
      if (!p || p.status !== 'PAID' || !p.ticketId || p.postedAt || p.postError) return null;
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
    try {
      for (let attempt = 0; ; attempt++) {
        const version = (await this.db.run({ accountId }, (tx) => tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } }))).version;
        try {
          await this.tickets.command(ctx, ticketId, { clientOpId: opId('pay:' + p.id), version, type: 'PAY', paymentMethodId: method.id, mode: 'AMOUNT', amount: p.amount } as TicketCommandDto);
          break;
        } catch (e) {
          const code = e instanceof HttpException ? (e.getResponse() as { code?: string })?.code : undefined;
          if (code === 'TICKET_VERSION' && attempt < 2) continue;
          throw e;
        }
      }
      await this.db.run({ accountId }, async (tx) => {
        const taken = (await tx.mobilePayment.findMany({ where: { ticketId, ticketPaymentId: { not: null } }, select: { ticketPaymentId: true } })).map((r) => r.ticketPaymentId!);
        const row = await tx.posTicketPayment.findFirst({ where: { ticketId, paymentMethodId: method.id, amount: p.amount, status: 'SUCCESS', id: { notIn: taken } }, orderBy: { createdAt: 'desc' } });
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
    const rows = await this.db.run({ accountId }, (tx) => tx.mobilePayment.findMany({ where: { status: 'PAID', ticketId: { not: null }, postedAt: null, postError: null, createdAt: { gt: new Date(Date.now() - 2 * DAY) } }, select: { id: true }, take: 100 }));
    let n = 0;
    for (const r of rows) if ((await this.postPayment(accountId, r.id).catch(() => 'RETRY')) === 'POSTED') n++;
    return n;
  }

  /**
   * İade/iptalden önce: ödeme adisyona işlendiyse panel kullanıcısının kendi yetkisiyle ödeme silme
   * komutu çalışır (yetki ve onay kuralları geçerli). Gel-al siparişinde paket iptal edilmiş olmalı.
   * Sağlayıcı iadesinden önce çağrılır: silinemezse para da iade edilmez.
   */
  async beforeRefund(access: Access, businessId: string, paymentId: string, why: string) {
    const prep = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const p = await tx.mobilePayment.findFirst({ where: { id: paymentId, businessId } });
      if (!p) throw new NotFoundException('Ödeme bulunamadı.');
      if (p.status !== 'PAID') return null;
      const order = await tx.mobileOrder.findFirst({ where: { paymentId: p.id } });
      if (order?.kind === 'PICKUP' && order.deliveryId) {
        const d = await tx.posDelivery.findFirst({ where: { id: order.deliveryId }, select: { status: true } });
        if (d && GROUPS[d.status] !== 'CANCELLED') throw new ConflictException('Gel-al siparişi açık: önce paket panosunda siparişi reddedin ya da iptal edin, sonra iade edin.');
        return null;
      }
      if (!p.ticketPaymentId || !p.ticketId) return null;
      const row = await tx.posTicketPayment.findUnique({ where: { id: p.ticketPaymentId }, select: { status: true } });
      if (!row || row.status !== 'SUCCESS') return null;
      const t = await tx.posTicket.findFirstOrThrow({ where: { id: p.ticketId }, select: { status: true, version: true, branchId: true } });
      if (t.status !== 'OPEN') throw new ConflictException('Adisyon kapandı: önce satış ekranında adisyonu yeniden açın ya da iadeyi adisyondan yapın.');
      const branch = await tx.branch.findFirstOrThrow({ where: { id: t.branchId }, select: branchSelect });
      const reasons = await reasonOptions(tx, branch.businessId, 'PAYMENT_VOID');
      const reason = (reasons.find((r) => /iade|müşteri/i.test(r.name)) ?? reasons[0])?.name;
      if (!reason) throw new ConflictException('Ödeme silme sebebi tanımlı değil.');
      return { t, branch, reason, ticketPaymentId: p.ticketPaymentId, ticketId: p.ticketId, staffName: (await actorName(tx, access)) || 'Panel' };
    });
    if (!prep) return;
    const ctx = ctxOf(access.accountId, prep.branch, prep.staffName, access, { membershipId: access.membershipId, userId: access.userId });
    try {
      await this.tickets.command(ctx, prep.ticketId, {
        clientOpId: opId('void:' + prep.ticketPaymentId), version: prep.t.version, type: 'PAYMENT_VOID', paymentId: prep.ticketPaymentId,
        reason: prep.reason, reasonNote: `Uygulama ödemesi geri alındı: ${why}`.slice(0, 200),
      } as TicketCommandDto);
    } finally {
      await this.tickets.unlock(ctx, prep.ticketId).catch(() => undefined);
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
