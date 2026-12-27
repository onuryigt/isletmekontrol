/**
 * POS-5: personel puanı uçları (Kardo "Personel İndirimleri" D·P10,
 * "Personel Ürün Puanları" D·P11, personel QR alımı K kod/F:89, Y-20).
 *
 * Satış ekranı: adisyonda puanla alınabilen kalemler, QR isteği (5 dk),
 * isteğin durumu, iptali ve onaylanınca ödemeye çevrilmesi (PAY STAFF_POINTS,
 * ITEMS). Personel telefonu (`/me/staff-points`, `/m/puanim`): kalan ve
 * günlük puan, puanla alınabilir ürünler ve "kaç puan eksik", son hareketler,
 * QR isteğinin onayı. Panel: ürün puanları (kategori süzgeci, kategoriye
 * uygula + önizleme, şube puanı), puan değişikliği geçmişi, personel
 * cüzdanları (günlük puan, puan verme/düzeltme).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import QRCode from 'qrcode';


import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed, changeRows, rowsOf } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, requestKey, seenRequest } from '../db/request-repeat';
import { actorName } from '../stock/stock-common';
import { dayIn } from '../workforce/dates';
import { ticketPricing } from './loyalty-pay';
import { membersWithAccess } from './members';
import type { TicketCommandDto } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { assertTicketsVisible } from './ticket-visibility';
import type { ApplyCategoryDto, GrantPointsDto, PutStaffItemDto, PutWalletDto, StaffItemsQueryDto, StaffPurchaseDto } from './pos5-extras.dto';
import { lineShare } from './split';
import { freeItemsToday, drinkPlan, effectivePoints, monthlyLimitState, staffItems, StaffItem, staffMonthUsed, walletToday } from './staff-points';
import { PosTicketsService } from './tickets.service';
import { tmsg } from '../i18n/msg';
import { customerUrl } from '../platform/portal';
import { trContains } from '../db/tr-search';

export const STAFF_PURCHASE_TTL_MS = 5 * 60_000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const roundQty = (q: number) => Math.round(q * 1000) / 1000;

/** Kalemin ödenmemiş net payından `qty` adedin tutarı (ITEMS kuralı: son adet kalan kuruşu alır). */
export function unpaidShare(unpaidNet: number, unpaidQty: number, qty: number): number {
  if (unpaidQty <= 0 || unpaidNet <= 0) return 0;
  if (qty >= unpaidQty - 0.0005) return unpaidNet;
  return lineShare(unpaidNet, unpaidQty, qty);
}

const purchaseStatus = (p: { status: string; expiresAt: Date; paymentId: string | null }, now = Date.now()) =>
  !p.paymentId && ['PENDING', 'CONFIRMED'].includes(p.status) && p.expiresAt.getTime() <= now ? 'EXPIRED' : p.paymentId && p.status === 'CONFIRMED' ? 'COMPLETED' : p.status;

@Injectable()
export class PosStaffPointsService {
  constructor(
    private readonly db: PrismaService,
    private readonly tickets: PosTicketsService,
  ) {}

  private run<T>(ctx: StaffCtx, fn: (tx: Tx) => Promise<T>) {
    return this.db.run({ accountId: ctx.accountId }, fn);
  }

  private requirePay(ctx: StaffCtx) {
    if (!ctx.access.coversBranch('POS_TAKE_PAYMENT', { id: ctx.branchId, businessId: ctx.businessId })) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_PAYMENT_NOT_ALLOWED', message: 'Ödeme almaya yetkiniz yok.' });
    }
  }

  private async policy(tx: Tx, businessId: string) {
    const p = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { branchStaffPoints: true, staffNoFreeExtras: true } });
    return { branchStaffPoints: !!p?.branchStaffPoints, staffNoFreeExtras: !!p?.staffNoFreeExtras };
  }

  private async method(tx: Tx, businessId: string) {
    return tx.posPaymentMethod.findFirst({ where: { businessId, kind: 'STAFF_POINTS', archivedAt: null }, orderBy: { sortOrder: 'asc' } });
  }

  // -------------------------------------------------------------------------
  // Satış ekranı
  // -------------------------------------------------------------------------

  /** Adisyonun ödenmemiş kalemlerinden puanla alınabilenler, puanları ve tutarları. */
  eligible(ctx: StaffCtx, ticketId: string) {
    return this.run(ctx, async (tx) => {
      await assertTicketsVisible(tx, ctx, [ticketId]);
      const { ticket, live, pricing } = await ticketPricing(tx, ticketId);
      if (ticket.branchId !== ctx.branchId) throw new NotFoundException('Adisyon bulunamadı.');
      const policy = await this.policy(tx, ticket.businessId);
      const tops = live.filter((l) => !l.parentLineId && l.menuItemId);
      const itemIds = [...new Set(tops.map((l) => l.menuItemId as string))];
      const [items, prices] = await Promise.all([
        tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, staffAllowed: true, staffPoints: true } }),
        tx.posMenuItemPrice.findMany({ where: { itemId: { in: itemIds }, branchId: ctx.branchId }, select: { itemId: true, staffPoints: true } }),
      ]);
      const itemOf = new Map(items.map((i) => [i.id, i]));
      const branchPts = new Map(prices.map((p) => [p.itemId, p.staffPoints]));
      const lines = tops.map((l) => {
        const it = itemOf.get(l.menuItemId as string);
        const pointsEach = it ? effectivePoints(it, branchPts.get(it.id), policy.branchStaffPoints) : null;
        const qty = Number(l.quantity);
        const unpaidQuantity = roundQty(qty - Number(l.paidQuantity));
        const unpaidAmount = Math.max(0, (pricing.tops.get(l.id)?.net ?? 0) - l.paidAmount);
        const extras = live.filter((c) => c.parentLineId === l.id && c.unitPrice > 0).length > 0;
        const blocked = pointsEach === null ? 'NOT_ALLOWED' : policy.staffNoFreeExtras && extras ? 'EXTRAS' : unpaidQuantity <= 0 ? 'PAID' : null;
        return {
          lineId: l.id,
          menuItemId: l.menuItemId,
          name: l.name,
          quantity: qty,
          unpaidQuantity,
          unpaidAmount,
          pointsEach,
          points: pointsEach === null ? null : Math.ceil(unpaidQuantity * pointsEach),
          hasPaidExtras: extras,
          eligible: !blocked,
          blockedReason: blocked,
        };
      });
      return { ticketId, staffNoFreeExtras: policy.staffNoFreeExtras, methodAvailable: !!(await this.method(tx, ticket.businessId)), lines };
    });
  }

  /** İstenen kalemleri puanlar (QR isteği). */
  private async itemsFor(tx: Tx, ctx: StaffCtx, ticketId: string, req: { lineId: string; quantity?: number }[]): Promise<{ items: StaffItem[]; ticket: { id: string; number: number; businessId: string; branchId: string } }> {
    const { ticket, live, pricing } = await ticketPricing(tx, ticketId);
    if (ticket.branchId !== ctx.branchId) throw new NotFoundException('Adisyon bulunamadı.');
    if (ticket.status !== 'OPEN') throw new ConflictException({ statusCode: 409, code: 'POS_TICKET_CLOSED', message: 'Adisyon açık değil.' });
    const rows = req.map((r) => {
      const l = live.find((x) => x.id === r.lineId && !x.parentLineId);
      if (!l) throw new BadRequestException({ statusCode: 400, code: 'POS_LINE_NOT_FOUND', message: 'Kalem bulunamadı.' });
      const unpaidQty = roundQty(Number(l.quantity) - Number(l.paidQuantity));
      const qty = r.quantity ?? unpaidQty;
      if (qty <= 0 || qty > unpaidQty + 0.0005) throw new BadRequestException({ statusCode: 400, code: 'POS_ITEMS_INVALID', message: tmsg('"{name}" için en çok {unpaidQty} adet seçilebilir.', { name: l.name, unpaidQty }) });
      const unpaidNet = Math.max(0, (pricing.tops.get(l.id)?.net ?? 0) - l.paidAmount);
      return { lineId: l.id, quantity: qty, amount: unpaidShare(unpaidNet, unpaidQty, qty) };
    });
    if (new Set(rows.map((r) => r.lineId)).size !== rows.length) throw new BadRequestException({ statusCode: 400, code: 'POS_ITEMS_INVALID', message: 'Aynı kalem iki kez seçildi.' });
    const items = await staffItems(tx, ticket.businessId, ticket.branchId, rows);
    return { items, ticket };
  }

  /** QR isteği: personel telefonundan okutup puanıyla onaylar (5 dk geçerli). */
  createPurchase(ctx: StaffCtx, ticketId: string, dto: StaffPurchaseDto) {
    this.requirePay(ctx);
    return this.run(ctx, async (tx) => {
      await assertTicketsVisible(tx, ctx, [ticketId]);
      const { items, ticket } = await this.itemsFor(tx, ctx, ticketId, dto.lines);
      if (!(await this.method(tx, ticket.businessId))) {
        throw new ConflictException({ statusCode: 409, code: 'STAFF_POINTS_METHOD_MISSING', message: 'İşletmede "Personel puanı" ödeme yöntemi tanımlı değil.' });
      }
      // Aynı adisyonun bekleyen eski istekleri düşer.
      await tx.$queryRawUnsafe('SELECT id FROM pos_tickets WHERE account_id=$1::uuid AND id=$2::uuid FOR UPDATE', ctx.accountId, ticketId);
      await tx.posStaffPurchase.updateMany({ where: { ticketId, paymentId: null, status: { in: ['PENDING', 'CONFIRMED'] } }, data: { status: 'CANCELLED', decidedAt: new Date() } });
      const token = randomBytes(24).toString('base64url');
      const points = items.reduce((a, x) => a + x.points, 0);
      const amount = items.reduce((a, x) => a + x.amount, 0);
      const row = await tx.posStaffPurchase.create({
        data: {
          accountId: ctx.accountId,
          businessId: ticket.businessId,
          branchId: ticket.branchId,
          ticketId,
          terminalId: ctx.terminalId,
          tokenHash: sha256(token),
          items: items as unknown as Prisma.InputJsonValue,
          points,
          amount,
          requestedByName: ctx.staffName,
          expiresAt: new Date(Date.now() + STAFF_PURCHASE_TTL_MS),
        },
      });
      const url = `/m/puanim/onay/${token}`;
      // QR tam adresi taşır (telefon kamerasıyla açılır).
      const full = `${customerUrl()}${url}`;
      const svg = await QRCode.toString(full, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      return { id: row.id, token, url, qrText: full, svg, expiresAt: row.expiresAt, points, amount, items };
    });
  }

  private view(p: Prisma.PosStaffPurchaseGetPayload<object>) {
    return {
      id: p.id,
      ticketId: p.ticketId,
      status: purchaseStatus(p),
      points: p.approvedPoints ?? p.points,
      amount: p.amount,
      items: p.items,
      membershipId: p.membershipId,
      staffName: p.staffName,
      paymentId: p.paymentId,
      requestedByName: p.requestedByName,
      expiresAt: p.expiresAt,
      decidedAt: p.decidedAt,
      createdAt: p.createdAt,
    };
  }

  private async purchaseOf(tx: Tx, ctx: StaffCtx, id: string) {
    const p = await tx.posStaffPurchase.findUnique({ where: { id } });
    if (!p || p.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'STAFF_PURCHASE_NOT_FOUND', message: 'Personel alım isteği bulunamadı.' });
    return p;
  }

  /** Satış ekranının yoklaması: PENDING, CONFIRMED (tamamlanmayı bekliyor), COMPLETED, CANCELLED, EXPIRED. */
  purchase(ctx: StaffCtx, id: string) {
    return this.run(ctx, async (tx) => this.view(await this.purchaseOf(tx, ctx, id)));
  }

  cancel(ctx: StaffCtx, id: string) {
    this.requirePay(ctx);
    return this.run(ctx, async (tx) => {
      await tx.$queryRawUnsafe('SELECT id FROM pos_staff_purchases WHERE account_id=$1::uuid AND id=$2::uuid FOR UPDATE', ctx.accountId, id);
      const p = await this.purchaseOf(tx, ctx, id);
      if (p.paymentId) throw new ConflictException({ statusCode: 409, code: 'STAFF_PURCHASE_DONE', message: 'İstek ödemeye dönüştü; ödemeyi silin.' });
      if (p.status === 'PENDING' || p.status === 'CONFIRMED') {
        return this.view(await tx.posStaffPurchase.update({ where: { id }, data: { status: 'CANCELLED', decidedAt: new Date() } }));
      }
      return this.view(p);
    });
  }

  /** Onaylanmış isteği ödemeye çevirir: PAY (STAFF_POINTS, ITEMS) motor üzerinden; istek kimliği işlem anahtarıdır. */
  async complete(ctx: StaffCtx, id: string) {
    this.requirePay(ctx);
    const prep = await this.run(ctx, async (tx) => {
      const p = await this.purchaseOf(tx, ctx, id);
      const status = purchaseStatus(p);
      if (status !== 'CONFIRMED' && status !== 'COMPLETED') {
        throw new ConflictException({ statusCode: 409, code: 'STAFF_PURCHASE_NOT_CONFIRMED', message: status === 'PENDING' ? 'Personel henüz onaylamadı.' : 'İstek geçerli değil.', status });
      }
      const method = await this.method(tx, p.businessId);
      if (!method) throw new ConflictException({ statusCode: 409, code: 'STAFF_POINTS_METHOD_MISSING', message: 'İşletmede "Personel puanı" ödeme yöntemi tanımlı değil.' });
      const t = await tx.posTicket.findUnique({ where: { id: p.ticketId }, select: { version: true } });
      return { p, method, version: t?.version ?? 1 };
    });
    const lines = (prep.p.items as unknown as { lineId: string; quantity: number }[]).map((x) => ({ lineId: x.lineId, quantity: x.quantity }));
    const dto = { clientOpId: prep.p.id, version: prep.version, type: 'PAY', mode: 'ITEMS', paymentMethodId: prep.method.id, lines } as unknown as TicketCommandDto;
    return this.tickets.command(ctx, prep.p.ticketId, dto);
  }

  // -------------------------------------------------------------------------
  // Personel telefonu
  // -------------------------------------------------------------------------

  private async myBusinesses(tx: Tx, access: Access) {
    const wallets = await tx.posStaffPoints.findMany({ where: { membershipId: access.membershipId }, select: { businessId: true } });
    const branches = await tx.branch.findMany({ where: { archivedAt: null, business: { archivedAt: null } }, select: { id: true, businessId: true, business: { select: { name: true } } } });
    const ids = new Set(wallets.map((w) => w.businessId));
    for (const b of branches) if (access.coversBranch('POS_SELL', { id: b.id, businessId: b.businessId })) ids.add(b.businessId);
    const names = new Map(branches.map((b) => [b.businessId, b.business.name]));
    const missing = [...ids].filter((id) => !names.has(id));
    if (missing.length) for (const b of await tx.business.findMany({ where: { id: { in: missing } }, select: { id: true, name: true } })) names.set(b.id, b.name);
    return [...ids].map((id) => ({ id, name: names.get(id) ?? '' })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  private async businessTz(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { timezone: true } });
    return b?.timezone ?? 'Europe/Istanbul';
  }

  /** Kalan puan, günlük puan, puanla alınabilir ürünler (kaç puan eksik) ve son hareketler. */
  my(access: Access, businessId?: string) {
    return this.db.run(access, async (tx) => {
      const businesses = await this.myBusinesses(tx, access);
      const current = businessId ? businesses.find((b) => b.id === businessId) : businesses[0];
      if (!current) {
        if (businessId) throw new NotFoundException('İşletme bulunamadı.');
        return { business: null, businesses, balance: 0, dailyPoints: 0, dailyUsed: 0, dailyLeft: 0, available: 0, items: [], transactions: [] };
      }
      const wallet = await tx.posStaffPoints.findUnique({ where: { businessId_membershipId: { businessId: current.id, membershipId: access.membershipId } } });
      const today = dayIn(new Date(), await this.businessTz(tx, current.id));
      const w = walletToday(wallet, today);
      const month = monthlyLimitState(wallet?.monthlyLimit, wallet?.monthlyLimit != null ? await staffMonthUsed(tx, current.id, access.membershipId, today.slice(0, 7), await this.businessTz(tx, current.id)) : 0);
      const items = await tx.posMenuItem.findMany({
        where: { businessId: current.id, staffAllowed: true, staffPoints: { not: null }, active: true, archivedAt: null },
        select: { id: true, name: true, price: true, staffPoints: true, menuCategory: { select: { name: true } } },
        orderBy: [{ staffPoints: 'asc' }, { name: 'asc' }],
        take: 500,
      });
      const txs = await tx.posStaffPointTx.findMany({ where: { businessId: current.id, membershipId: access.membershipId }, orderBy: { createdAt: 'desc' }, take: 30 });
      return {
        business: current,
        businesses,
        ...w,
        ...month,
        drinkItemId: wallet?.drinkItemId, ...freeItemsToday(wallet, today),
        items: items.map((i) => ({ menuItemId: i.id, name: i.name, categoryName: i.menuCategory?.name ?? null, price: i.price, points: i.staffPoints as number, affordable: w.available >= (i.staffPoints as number), missing: Math.max(0, (i.staffPoints as number) - w.available) })),
        transactions: txs.map((t) => ({ id: t.id, kind: t.kind, points: t.points, dailyPoints: t.dailyPoints, ticketNumber: t.ticketNumber, items: t.items, amount: t.amount, note: t.note, byName: t.byName, reversed: !!t.reversedAt, createdAt: t.createdAt })),
      };
    });
  }

  private async byToken(tx: Tx, token: string) {
    const p = token.length >= 16 && token.length <= 100 ? await tx.posStaffPurchase.findUnique({ where: { tokenHash: sha256(token) } }) : null;
    if (!p) throw new NotFoundException({ statusCode: 404, code: 'STAFF_PURCHASE_NOT_FOUND', message: 'İstek bulunamadı. QR\'ı yeniden okutun.' });
    return p;
  }

  private async purchaseForMe(tx: Tx, access: Access, p: Prisma.PosStaffPurchaseGetPayload<object>) {
    const [branch, ticket, wallet] = await Promise.all([
      tx.branch.findUnique({ where: { id: p.branchId }, select: { name: true, timezone: true, business: { select: { name: true, timezone: true } } } }),
      tx.posTicket.findUnique({ where: { id: p.ticketId }, select: { number: true } }),
      tx.posStaffPoints.findUnique({ where: { businessId_membershipId: { businessId: p.businessId, membershipId: access.membershipId } } }),
    ]);
    const today = dayIn(new Date(), branch?.timezone ?? branch?.business.timezone ?? 'Europe/Istanbul');
    if (p.membershipId && p.membershipId !== access.membershipId) throw new NotFoundException('İstek bulunamadı.');
    const w = walletToday(wallet, today);
    const plan = drinkPlan(wallet, today, p.items as unknown as StaffItem[]);
    const required = p.approvedPoints ?? plan.required;
    return {
      ...this.view(p),
      businessName: branch?.business.name ?? '',
      branchName: branch?.name ?? '',
      ticketNumber: ticket?.number ?? null,
      wallet: { balance: w.balance, dailyLeft: w.dailyLeft, available: w.available },
      required, drinkSaving: p.points - required,
      short: Math.max(0, required - w.available),
      mine: p.membershipId === access.membershipId,
    };
  }

  /** QR isteğinin ayrıntısı: ürünler, gereken / mevcut / eksik puan. */
  myPurchase(access: Access, token: string) {
    return this.db.run(access, async (tx) => this.purchaseForMe(tx, access, await this.byToken(tx, token)));
  }

  /** Personel puanıyla onaylar; satış ekranı yoklamada görüp ödemeyi tamamlar. */
  confirm(access: Access, token: string, reject = false) {
    return this.db.run(access, async (tx) => {
      await tx.$queryRawUnsafe('SELECT id FROM pos_staff_purchases WHERE account_id=$1::uuid AND token_hash=$2 FOR UPDATE', access.accountId, sha256(token));
      const p = await this.byToken(tx, token);
      const status = purchaseStatus(p);
      if (status === 'EXPIRED') {
        await tx.posStaffPurchase.update({ where: { id: p.id }, data: { status: 'EXPIRED' } });
        throw new ConflictException({ statusCode: 409, code: 'STAFF_PURCHASE_EXPIRED', message: 'İsteğin süresi doldu. Kasadan yeni QR isteyin.' });
      }
      if (status !== 'PENDING') {
        if (!reject && p.status === 'CONFIRMED' && p.membershipId === access.membershipId) return this.purchaseForMe(tx, access, p);
        throw new ConflictException({ statusCode: 409, code: 'STAFF_PURCHASE_CLOSED', message: 'Bu istek artık onaylanamaz.', status });
      }
      const view = await this.purchaseForMe(tx, access, p);
      if (!reject && view.short > 0) {
        throw new UnprocessableEntityException({ statusCode: 422, code: 'STAFF_POINTS_SHORT', message: 'Yetersiz puan.', required: view.required, available: view.wallet.available });
      }
      const name = await actorName(tx, access);
      const updated = await tx.posStaffPurchase.update({ where: { id: p.id }, data: {
        status: reject ? 'REJECTED' : 'CONFIRMED', approvedPoints: reject ? null : view.required,
        membershipId: access.membershipId, staffName: name, decidedAt: new Date(),
      } });
      return this.purchaseForMe(tx, access, updated);
    });
  }

  // -------------------------------------------------------------------------
  // Panel
  // -------------------------------------------------------------------------

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness('POS_MANAGE', businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu yönetme yetkiniz yok.');
  }

  private async assertBranch(tx: Tx, access: Access, businessId: string, branchId: string) {
    const b = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true } });
    if (!b || b.businessId !== businessId) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch('POS_MANAGE', b)) throw new ForbiddenException('Bu şubenin satış kataloğunu yönetme yetkiniz yok.');
    return b;
  }

  /** Ürün puanları listesi: ürün, kategori, personel alabilir mi, puan, (şube verilirse) şube puanı. */
  items(access: Access, q: StaffItemsQueryDto) {
    return this.db.run(access, async (tx) => {
      if (q.branchId) {
        const b = await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true, businessId: true } });
        if (!b || b.businessId !== q.businessId || !access.coversBranch('POS_MANAGE', b)) throw new ForbiddenException('Bu şubenin satış kataloğunu yönetme yetkiniz yok.');
      } else this.assertBusiness(access, q.businessId);
      const policy = await this.policy(tx, q.businessId);
      const term = q.q?.trim();
      const items = await tx.posMenuItem.findMany({
        where: { businessId: q.businessId, archivedAt: null, ...(q.categoryId ? { menuCategoryId: q.categoryId } : {}), ...(term ? trContains('name', term) : {}) },
        select: { id: true, name: true, price: true, active: true, staffAllowed: true, staffPoints: true, updatedByName: true, menuCategoryId: true, menuCategory: { select: { name: true } } },
        orderBy: [{ name: 'asc' }],
        take: 2000,
      });
      const prices = q.branchId ? await tx.posMenuItemPrice.findMany({ where: { branchId: q.branchId, itemId: { in: items.map((i) => i.id) } }, select: { itemId: true, staffPoints: true } }) : [];
      const branchPts = new Map(prices.map((p) => [p.itemId, p.staffPoints]));
      const categories = await tx.posMenuCategory.findMany({ where: { businessId: q.businessId, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
      return {
        branchStaffPoints: policy.branchStaffPoints,
        staffNoFreeExtras: policy.staffNoFreeExtras,
        categories,
        items: items.map((i) => ({
          id: i.id,
          name: i.name,
          price: i.price,
          active: i.active,
          categoryId: i.menuCategoryId,
          categoryName: i.menuCategory?.name ?? null,
          staffAllowed: i.staffAllowed,
          staffPoints: i.staffPoints,
          branchPoints: q.branchId ? (branchPts.get(i.id) ?? null) : null,
          effectivePoints: effectivePoints(i, q.branchId ? branchPts.get(i.id) : null, policy.branchStaffPoints),
        })),
      };
    });
  }

  private async log(tx: Tx, access: Access, by: string, row: { businessId: string; branchId?: string | null; menuItemId: string; itemName: string; fromPoints: number | null; toPoints: number | null; fromAllowed: boolean | null; toAllowed: boolean | null }) {
    if (row.fromPoints === row.toPoints && row.fromAllowed === row.toAllowed) return;
    await tx.posStaffPointLog.create({ data: { accountId: access.accountId, businessId: row.businessId, branchId: row.branchId ?? null, menuItemId: row.menuItemId, itemName: row.itemName, fromPoints: row.fromPoints, toPoints: row.toPoints, fromAllowed: row.fromAllowed, toAllowed: row.toAllowed, byName: by } });
  }

  /** Ürünün personel ayarı; `branchId` ile şube puanı (işletme ayarı açık olmalı). */
  putItem(access: Access, id: string, dto: PutStaffItemDto) {
    return this.db.run(access, async (tx) => {
      const item = await tx.posMenuItem.findUnique({ where: { id } });
      if (!item || item.archivedAt) throw new NotFoundException('Ürün bulunamadı.');
      const by = await actorName(tx, access);
      if (dto.branchId) {
        await this.assertBranch(tx, access, item.businessId, dto.branchId);
        const policy = await this.policy(tx, item.businessId);
        if (!policy.branchStaffPoints) throw new ConflictException({ statusCode: 409, code: 'BRANCH_STAFF_POINTS_DISABLED', message: 'Şubelerin personel puanı belirlemesi işletme ayarında kapalı.' });
        if (dto.staffAllowed !== undefined) throw new BadRequestException('Personelin alıp alamayacağı işletme düzeyinde belirlenir.');
        const cur = await tx.posMenuItemPrice.findUnique({ where: { itemId_branchId: { itemId: id, branchId: dto.branchId } } });
        const to = dto.staffPoints ?? null;
        await tx.posMenuItemPrice.upsert({ where: { itemId_branchId: { itemId: id, branchId: dto.branchId } }, create: { accountId: access.accountId, itemId: id, branchId: dto.branchId, staffPoints: to, updatedByName: by }, update: { staffPoints: to, updatedByName: by } });
        await this.log(tx, access, by, { businessId: item.businessId, branchId: dto.branchId, menuItemId: id, itemName: item.name, fromPoints: cur?.staffPoints ?? null, toPoints: to, fromAllowed: item.staffAllowed, toAllowed: item.staffAllowed });
        return { id, staffAllowed: item.staffAllowed, staffPoints: item.staffPoints, branchId: dto.branchId, branchPoints: to };
      }
      this.assertBusiness(access, item.businessId);
      const toAllowed = dto.staffAllowed ?? item.staffAllowed;
      const toPoints = dto.staffPoints !== undefined ? dto.staffPoints : item.staffPoints;
      if (toAllowed && toPoints === null) throw new BadRequestException({ statusCode: 400, code: 'STAFF_POINTS_REQUIRED', message: 'Personelin alabildiği ürüne puan girin.' });
      await tx.posMenuItem.update({ where: { id }, data: { staffAllowed: toAllowed, staffPoints: toPoints, updatedByName: by } });
      await this.log(tx, access, by, { businessId: item.businessId, menuItemId: id, itemName: item.name, fromPoints: item.staffPoints, toPoints, fromAllowed: item.staffAllowed, toAllowed });
      await audit(tx, access, { action: 'pos.item_updated', entityType: 'PosMenuItem', entityId: id, meta: { staffPointsChanged: true, name: item.name, staffAllowed: toAllowed, staffPoints: toPoints, ...changed(item, { staffAllowed: toAllowed, staffPoints: toPoints }) } });
      return { id, staffAllowed: toAllowed, staffPoints: toPoints };
    });
  }

  /** Kategoriye uygula: önizlemede etkilenecek ürünler, değilse hepsine yazar (geçmişe iz). */
  applyCategory(access: Access, dto: ApplyCategoryDto) {
    return this.db.run(access, async (tx) => {
      this.assertBusiness(access, dto.businessId);
      if (dto.staffAllowed === undefined && dto.staffPoints === undefined) throw new BadRequestException('Değiştirilecek alanı seçin (personel alabilir mi, puan).');
      const cat = await tx.posMenuCategory.findUnique({ where: { id: dto.categoryId }, select: { id: true, businessId: true, name: true } });
      if (!cat || cat.businessId !== dto.businessId) throw new NotFoundException('Kategori bulunamadı.');
      const items = await tx.posMenuItem.findMany({ where: { businessId: dto.businessId, menuCategoryId: dto.categoryId, archivedAt: null }, orderBy: { name: 'asc' } });
      const changes = items
        .map((i) => ({ i, toAllowed: dto.staffAllowed ?? i.staffAllowed, toPoints: dto.staffPoints !== undefined ? dto.staffPoints : i.staffPoints }))
        .filter((c) => c.toAllowed !== c.i.staffAllowed || c.toPoints !== c.i.staffPoints);
      const bad = changes.filter((c) => c.toAllowed && c.toPoints === null);
      if (bad.length) throw new BadRequestException({ statusCode: 400, code: 'STAFF_POINTS_REQUIRED', message: tmsg('Puanı olmayan {length} ürün personel alabilir yapılamaz; puan da girin.', { length: bad.length }) });
      const list = changes.map((c) => ({ id: c.i.id, name: c.i.name, fromAllowed: c.i.staffAllowed, toAllowed: c.toAllowed, fromPoints: c.i.staffPoints, toPoints: c.toPoints }));
      if (dto.preview) return { categoryName: cat.name, count: list.length, total: items.length, items: list };
      const by = await actorName(tx, access);
      for (const c of changes) {
        await tx.posMenuItem.update({ where: { id: c.i.id }, data: { staffAllowed: c.toAllowed, staffPoints: c.toPoints, updatedByName: by } });
        await this.log(tx, access, by, { businessId: dto.businessId, menuItemId: c.i.id, itemName: c.i.name, fromPoints: c.i.staffPoints, toPoints: c.toPoints, fromAllowed: c.i.staffAllowed, toAllowed: c.toAllowed });
      }
      await audit(tx, access, { action: 'pos.menu_category_updated', entityType: 'PosMenuCategory', entityId: cat.id, meta: { staffPointsApplied: true, name: cat.name, count: list.length, staffAllowed: dto.staffAllowed ?? null, staffPoints: dto.staffPoints ?? null, ...changeRows(changes.flatMap((c) => rowsOf({ item: c.i.name }, c.i, { staffAllowed: c.toAllowed, staffPoints: c.toPoints }))) } });
      return { categoryName: cat.name, count: list.length, total: items.length, items: list, updated: list.length };
    });
  }

  /** Puan değişikliği geçmişi (kim, ne zaman, eski → yeni). */
  logs(access: Access, businessId: string, menuItemId?: string) {
    return this.db.run(access, async (tx) => {
      this.assertBusiness(access, businessId);
      const rows = await tx.posStaffPointLog.findMany({ where: { businessId, ...(menuItemId ? { menuItemId } : {}) }, orderBy: { createdAt: 'desc' }, take: 500 });
      const branches = await tx.branch.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
      const bn = new Map(branches.map((b) => [b.id, b.name]));
      return { items: rows.map((r) => ({ id: r.id, menuItemId: r.menuItemId, itemName: r.itemName, branchId: r.branchId, branchName: r.branchId ? (bn.get(r.branchId) ?? null) : null, fromPoints: r.fromPoints, toPoints: r.toPoints, fromAllowed: r.fromAllowed, toAllowed: r.toAllowed, byName: r.byName, createdAt: r.createdAt })) };
    });
  }

  /** Personel cüzdanları: kalan, günlük puan, bugün kullanılan. */
  wallets(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      this.assertBusiness(access, businessId);
      const [wallets, branches, members] = await Promise.all([
        tx.posStaffPoints.findMany({ where: { businessId } }),
        tx.branch.findMany({ where: { businessId }, select: { id: true, businessId: true } }),
        membersWithAccess(tx, access.accountId),
      ]);
      const tz = await this.businessTz(tx, businessId);
      const today = dayIn(new Date(), tz);
      const walletOf = new Map(wallets.map((w) => [w.membershipId, w]));
      // u-rapor-isletme: aylık limitli kişilerin bu ay kullandığı tutar.
      const usedOf = new Map<string, number>();
      for (const w of wallets) if (w.monthlyLimit !== null) usedOf.set(w.membershipId, await staffMonthUsed(tx, businessId, w.membershipId, today.slice(0, 7), tz));
      const staff = members.filter((m) => walletOf.has(m.membershipId) || branches.some((b) => m.access.coversBranch('POS_SELL', b)));
      return {
        today,
        items: staff
          .map((m) => {
            const w = walletOf.get(m.membershipId) ?? null;
            const s = walletToday(w, today);
            return { drinkItemId: w?.drinkItemId, ...freeItemsToday(w, today), ...monthlyLimitState(w?.monthlyLimit, usedOf.get(m.membershipId) ?? 0), membershipId: m.membershipId, name: m.fullName, balance: s.balance, dailyPoints: s.dailyPoints, usedToday: s.dailyUsed, dailyLeft: s.dailyLeft, available: s.available, updatedByName: w?.updatedByName ?? null, updatedAt: w?.updatedAt ?? null };
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'tr')),
      };
    });
  }

  private async member(tx: Tx, access: Access, membershipId: string) {
    const [m] = await membersWithAccess(tx, access.accountId, { ids: [membershipId] });
    if (!m) throw new NotFoundException('Personel bulunamadı.');
    return m;
  }

  putWallet(access: Access, membershipId: string, dto: PutWalletDto) {
    return this.db.run(access, async (tx) => {
      this.assertBusiness(access, dto.businessId);
      const m = await this.member(tx, access, membershipId);
      const by = await actorName(tx, access);
      if (!await tx.business.findFirst({ where: { id: dto.businessId, accountId: access.accountId, archivedAt: null } })) throw new NotFoundException('İşletme bulunamadı.');
      if (dto.drinkItemId && !await tx.posMenuItem.findFirst({ where: { id: dto.drinkItemId, businessId: dto.businessId, staffAllowed: true, staffPoints: { gt: 0 }, active: true, archivedAt: null } })) {
        throw new NotFoundException('Personelin alabileceği puanlı bir ürün seçin.');
      }
      const old = await tx.posStaffPoints.findUnique({ where: { businessId_membershipId: { businessId: dto.businessId, membershipId } }, select: { monthlyLimit: true } });
      const w = await tx.posStaffPoints.upsert({
        where: { businessId_membershipId: { businessId: dto.businessId, membershipId } },
        create: { accountId: access.accountId, businessId: dto.businessId, membershipId, drinkItemId: dto.drinkItemId, freeItemLimit: dto.freeItemLimit, dailyPoints: dto.dailyPoints, monthlyLimit: dto.monthlyLimit === undefined ? undefined : dto.monthlyLimit === null ? null : Math.round(dto.monthlyLimit * 100), updatedByName: by },
        update: { drinkItemId: dto.drinkItemId, freeItemLimit: dto.freeItemLimit, dailyPoints: dto.dailyPoints, monthlyLimit: dto.monthlyLimit === undefined ? undefined : dto.monthlyLimit === null ? null : Math.round(dto.monthlyLimit * 100), updatedByName: by },
      });
      if (dto.monthlyLimit !== undefined) {
        await audit(tx, access, { action: 'pos.staff_monthly_limit_set', entityType: 'MEMBERSHIP', entityId: membershipId, meta: { businessId: dto.businessId, monthlyLimit: w.monthlyLimit, name: m.fullName, ...changed(old, { monthlyLimit: w.monthlyLimit }) } });
      }
      const s = walletToday(w, dayIn(new Date(), await this.businessTz(tx, dto.businessId)));
      return { membershipId, name: m.fullName, ...s };
    });
  }

  /** Puan ver (artı, GRANT) ya da düş (eksi, ADJUST); bakiye eksiye düşmez. */
  grant(access: Access, membershipId: string, dto: GrantPointsDto) {
    const request = requestKey(access, ['staff-points', membershipId], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      this.assertBusiness(access, dto.businessId);
      const m = await this.member(tx, access, membershipId);
      if (await seenRequest(tx, access, request)) {
        const wallet = await tx.posStaffPoints.findUnique({ where: { businessId_membershipId: { businessId: dto.businessId, membershipId } } });
        return { membershipId, name: m.fullName, ...walletToday(wallet, dayIn(new Date(), await this.businessTz(tx, dto.businessId))), duplicate: true };
      }
      const by = await actorName(tx, access);
      await tx.posStaffPoints.upsert({ where: { businessId_membershipId: { businessId: dto.businessId, membershipId } }, create: { accountId: access.accountId, businessId: dto.businessId, membershipId, updatedByName: by }, update: {} });
      await tx.$queryRawUnsafe('SELECT id FROM pos_staff_points WHERE business_id = $1::uuid AND membership_id = $2::uuid FOR UPDATE', dto.businessId, membershipId);
      const w = (await tx.posStaffPoints.findUnique({ where: { businessId_membershipId: { businessId: dto.businessId, membershipId } } }))!;
      if (w.balance + dto.points < 0) throw new BadRequestException({ statusCode: 400, code: 'STAFF_POINTS_NEGATIVE', message: tmsg('Bakiye eksiye düşemez (mevcut {balance}).', { balance: w.balance }) });
      const updated = await tx.posStaffPoints.update({ where: { id: w.id }, data: { balance: { increment: dto.points }, updatedByName: by } });
      await tx.posStaffPointTx.create({ data: { id: request?.id, accountId: access.accountId, businessId: dto.businessId, membershipId, staffName: m.fullName, kind: dto.points > 0 ? 'GRANT' : 'ADJUST', points: dto.points, note: dto.note, byName: by } });
      await audit(tx, access, { action: 'pos.staff_points_granted', entityType: 'MEMBERSHIP', entityId: membershipId, meta: { businessId: dto.businessId, points: dto.points, note: dto.note }, request });
      const s = walletToday(updated, dayIn(new Date(), await this.businessTz(tx, dto.businessId)));
      return { membershipId, name: m.fullName, ...s };
    }));
  }
}
