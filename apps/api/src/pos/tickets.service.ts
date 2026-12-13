/**
 * Adisyon ve komutları (POS-1: masasız hızlı satış).
 *
 * Her değişiklik bir komuttur (`POST /pos/tickets/:id/commands`): istemci bir
 * `clientOpId` (UUID) ve bildiği `version`'ı gönderir. Aynı `clientOpId`
 * ikinci kez uygulanmaz, güncel adisyon döner (`duplicate: true`); sürüm
 * tutmazsa `409 TICKET_VERSION` ve güncel adisyon döner. Her komut olay
 * günlüğüne yazılır (kim, hangi terminal, ne) ve aynı işlemde satış kaydına
 * yansıtılır (bkz. sales-bridge.ts).
 *
 * Komutlar: ADD_ITEM, SET_QUANTITY, REMOVE_LINE, SET_CUSTOMER, PAY (tek
 * ödeme, adisyonu kapatır; nakitte para üstü), DISCARD (boş adisyonu kapatır).
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { customerRefOf, normalizeMemberCode, normalizeMobile } from '../sales/customer-ref';
import { changeFor, isValidQuantity, lineTotal, totalsOf } from './money';
import { ticketToSale } from './mirror';
import { effectivePrice } from './catalog.service';
import { OpenTicketDto, TicketCommandDto, TicketListQueryDto } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { writeMirror } from './sales-bridge';

const TICKET_INCLUDE = {
  lines: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
  payments: { orderBy: { createdAt: 'asc' } },
  terminal: { select: { name: true } },
} satisfies Prisma.PosTicketInclude;
type TicketRow = Prisma.PosTicketGetPayload<{ include: typeof TICKET_INCLUDE }>;

export function ticketView(t: TicketRow) {
  const active = t.lines.filter((l) => !l.removedAt);
  return {
    id: t.id,
    number: t.number,
    status: t.status,
    version: t.version,
    orderType: t.orderType,
    openedAt: t.openedAt,
    openedByName: t.openedByName,
    closedAt: t.closedAt,
    closedByName: t.closedByName,
    terminalName: t.terminal?.name ?? null,
    businessDate: t.businessDate ? t.businessDate.toISOString().slice(0, 10) : null,
    total: t.total,
    taxTotal: t.taxTotal,
    paidTotal: t.paidTotal,
    changeGiven: t.changeGiven,
    itemCount: active.reduce((a, l) => a + Number(l.quantity), 0),
    customerLabel: t.customerLabel,
    hasSale: !!t.saleId,
    lines: active.map((l) => ({
      id: l.id,
      menuItemId: l.menuItemId,
      name: l.name,
      code: l.code,
      categoryName: l.categoryName,
      unitPrice: l.unitPrice,
      quantity: Number(l.quantity),
      total: l.total,
      taxRateBp: l.taxRateBp,
      addedByName: l.addedByName,
    })),
    payments: t.payments.map((p) => ({ id: p.id, kind: p.kind, name: p.name, amount: p.amount, tendered: p.tendered, change: p.change, takenByName: p.takenByName, createdAt: p.createdAt })),
  };
}
export type TicketView = ReturnType<typeof ticketView>;

/** "0532 *** ** 67" ya da "Kart ••12AB". */
export function maskCustomer(raw: string): string | null {
  const phone = normalizeMobile(raw);
  if (phone) return `0${phone.slice(2, 5)} *** ** ${phone.slice(-2)}`;
  const code = normalizeMemberCode(raw);
  return code ? `Kart ••${code.slice(-4)}` : null;
}

const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

@Injectable()
export class PosTicketsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async load(tx: Tx, ctx: StaffCtx, id: string): Promise<TicketRow> {
    const t = await tx.posTicket.findUnique({ where: { id }, include: TICKET_INCLUDE });
    if (!t || t.branchId !== ctx.branchId) throw new NotFoundException('Adisyon bulunamadı.');
    return t;
  }

  /** Yeni adisyon. Aynı `clientOpId` ile ikinci istek aynı adisyonu döner. */
  async open(ctx: StaffCtx, dto: OpenTicketDto) {
    try {
      return await this.db.run({ accountId: ctx.accountId }, async (tx) => {
        const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } }, select: { ticketId: true } });
        if (seen) return { ticket: ticketView(await this.load(tx, ctx, seen.ticketId)), duplicate: true };
        // Şubede artan numara: aynı anda açılan iki adisyon aynı numarayı almasın.
        await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-ticket-no:${ctx.branchId}`}, 0))`);
        const max = await tx.posTicket.aggregate({ where: { branchId: ctx.branchId }, _max: { number: true } });
        const t = await tx.posTicket.create({
          data: {
            accountId: ctx.accountId,
            businessId: ctx.businessId,
            branchId: ctx.branchId,
            terminalId: ctx.terminalId,
            number: (max._max.number ?? 0) + 1,
            orderType: 'TAKEAWAY',
            openedByMembershipId: ctx.membershipId,
            openedByName: ctx.staffName,
          },
        });
        await tx.posTicketEvent.create({
          data: { accountId: ctx.accountId, ticketId: t.id, clientOpId: dto.clientOpId, type: 'OPEN', payload: { orderType: 'TAKEAWAY' }, versionAfter: 1, terminalId: ctx.terminalId, membershipId: ctx.membershipId, actorName: ctx.staffName },
        });
        return { ticket: ticketView(await this.load(tx, ctx, t.id)), duplicate: false };
      });
    } catch (e) {
      if (isUniqueClash(e)) return this.byOp(ctx, dto.clientOpId);
      throw e;
    }
  }

  get(ctx: StaffCtx, id: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => ticketView(await this.load(tx, ctx, id)));
  }

  /** Şubenin açık adisyonları ya da bugünkü son kapananlar. */
  list(ctx: StaffCtx, q: TicketListQueryDto) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const recent = q.view === 'RECENT';
      const rows = await tx.posTicket.findMany({
        where: recent
          ? { branchId: ctx.branchId, status: { in: ['PAID', 'CANCELLED'] }, closedAt: { gte: new Date(Date.now() - 24 * 3600_000) } }
          : { branchId: ctx.branchId, status: 'OPEN' },
        include: TICKET_INCLUDE,
        orderBy: recent ? { closedAt: 'desc' } : { openedAt: 'desc' },
        take: recent ? 30 : 100,
      });
      return rows.map(ticketView);
    });
  }

  private async byOp(ctx: StaffCtx, clientOpId: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } }, select: { ticketId: true } });
      if (!seen) throw new ConflictException('İşlem aynı anda iki kez gönderildi; yeniden deneyin.');
      return { ticket: ticketView(await this.load(tx, ctx, seen.ticketId)), duplicate: true };
    });
  }

  async command(ctx: StaffCtx, id: string, dto: TicketCommandDto) {
    try {
      return await this.db.run({ accountId: ctx.accountId }, (tx) => this.apply(tx, ctx, id, dto));
    } catch (e) {
      // Aynı komut aynı anda iki kez geldi: ilki uygulandı, ikincisi güncel adisyonu alır.
      if (isUniqueClash(e)) return this.byOp(ctx, dto.clientOpId);
      throw e;
    }
  }

  private async apply(tx: Tx, ctx: StaffCtx, id: string, dto: TicketCommandDto) {
    const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } }, select: { ticketId: true } });
    if (seen) return { ticket: ticketView(await this.load(tx, ctx, seen.ticketId)), duplicate: true };
    // Satır kilidi: aynı adisyona gelen eşzamanlı komutlar sırayla işlenir.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
    const t = await this.load(tx, ctx, id);
    if (t.version !== dto.version) {
      throw new ConflictException({ statusCode: 409, code: 'TICKET_VERSION', message: 'Adisyon başka bir işlemle değişti; güncel hali yüklendi.', ticket: ticketView(t) });
    }
    if (t.status !== 'OPEN') {
      throw new ConflictException({ statusCode: 409, code: 'TICKET_CLOSED', message: t.status === 'PAID' ? 'Bu adisyon ödenip kapanmış.' : 'Bu adisyon kapatılmış.', ticket: ticketView(t) });
    }
    const now = new Date();
    let payload: Record<string, unknown> = {};
    const active = t.lines.filter((l) => !l.removedAt);
    const ticketData: Prisma.PosTicketUpdateInput = {};

    switch (dto.type) {
      case 'ADD_ITEM': {
        const qty = dto.quantity ?? 1;
        if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', 'Adet 0\'dan büyük olmalı (en çok 3 ondalık).');
        if (!dto.menuItemId && !dto.barcode) throw bad('POS_COMMAND_INVALID', 'Ürün seçin.');
        const item = await tx.posMenuItem.findFirst({
          where: { businessId: ctx.businessId, ...(dto.menuItemId ? { id: dto.menuItemId } : { barcode: dto.barcode!, archivedAt: null }) },
          include: { prices: { where: { branchId: ctx.branchId } }, menuCategory: { select: { name: true } } },
        });
        if (!item) throw bad('POS_ITEM_NOT_FOUND', dto.barcode ? `Barkod bulunamadı: ${dto.barcode}` : 'Ürün bulunamadı.');
        const e = effectivePrice(item, item.prices[0]);
        if (!e.available) throw bad('POS_ITEM_UNAVAILABLE', `${item.name} bu şubede satışa kapalı.`);
        const same = active.find((l) => l.menuItemId === item.id && l.unitPrice === e.price && !l.note);
        if (same) {
          const q = Number(same.quantity) + qty;
          if (!isValidQuantity(q)) throw bad('POS_QUANTITY_INVALID', 'Adet çok büyük.');
          await tx.posTicketLine.update({ where: { id: same.id }, data: { quantity: new Prisma.Decimal(q), total: lineTotal(same.unitPrice, q) } });
          payload = { lineId: same.id, menuItemId: item.id, name: item.name, quantity: qty, merged: true };
        } else {
          const line = await tx.posTicketLine.create({
            data: {
              accountId: ctx.accountId,
              ticketId: t.id,
              menuItemId: item.id,
              name: item.name,
              code: item.code,
              productKey: item.productKey,
              categoryName: item.menuCategory?.name ?? null,
              taxRateBp: item.taxRateBp,
              unitPrice: e.price,
              quantity: new Prisma.Decimal(qty),
              total: lineTotal(e.price, qty),
              addedByMembershipId: ctx.membershipId,
              addedByName: ctx.staffName,
              sortOrder: t.lines.length,
            },
          });
          payload = { lineId: line.id, menuItemId: item.id, name: item.name, quantity: qty, unitPrice: e.price };
        }
        break;
      }
      case 'SET_QUANTITY': {
        const line = active.find((l) => l.id === dto.lineId);
        if (!line) throw bad('POS_LINE_NOT_FOUND', 'Kalem bulunamadı.');
        const qty = dto.quantity;
        if (qty === 0) {
          await tx.posTicketLine.update({ where: { id: line.id }, data: { removedAt: now, removedByName: ctx.staffName } });
          payload = { lineId: line.id, name: line.name, from: Number(line.quantity), to: 0 };
          break;
        }
        if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', 'Adet 0\'dan büyük olmalı (en çok 3 ondalık).');
        await tx.posTicketLine.update({ where: { id: line.id }, data: { quantity: new Prisma.Decimal(qty), total: lineTotal(line.unitPrice, qty) } });
        payload = { lineId: line.id, name: line.name, from: Number(line.quantity), to: qty };
        break;
      }
      case 'REMOVE_LINE': {
        const line = active.find((l) => l.id === dto.lineId);
        if (!line) throw bad('POS_LINE_NOT_FOUND', 'Kalem bulunamadı.');
        await tx.posTicketLine.update({ where: { id: line.id }, data: { removedAt: now, removedByName: ctx.staffName } });
        payload = { lineId: line.id, name: line.name, quantity: Number(line.quantity), total: line.total };
        break;
      }
      case 'SET_CUSTOMER': {
        const raw = dto.customer?.trim() || null;
        if (!raw) {
          ticketData.customerRef = null;
          ticketData.customerLabel = null;
          payload = { cleared: true };
          break;
        }
        const ref = customerRefOf(raw);
        if (!ref) throw bad('POS_CUSTOMER_INVALID', 'Cep telefonu (05xx) ya da sadakat kart kodu girin.');
        const member = await tx.loyaltyMember.findFirst({
          where: { businessId: ctx.businessId, deletedAt: null, archivedAt: null, ...(ref.startsWith('p:') ? { phoneHash: ref.slice(2) } : { code: ref.slice(2) }) },
          select: { name: true },
        });
        const mask = maskCustomer(raw)!;
        ticketData.customerRef = ref;
        ticketData.customerLabel = member ? `${shortName(member.name)} · ${mask}` : mask;
        payload = { member: !!member, label: ticketData.customerLabel };
        break;
      }
      case 'PAY': {
        if (!active.length) throw bad('POS_TICKET_EMPTY', 'Adisyonda ürün yok.');
        const total = totalsOf(active.map((l) => ({ unitPrice: l.unitPrice, quantity: Number(l.quantity), taxRateBp: l.taxRateBp }))).total;
        if (total <= 0) throw bad('POS_TICKET_EMPTY', 'Adisyon tutarı sıfır.');
        if (!dto.paymentMethodId) throw bad('POS_COMMAND_INVALID', 'Ödeme yöntemini seçin.');
        const method = await tx.posPaymentMethod.findUnique({ where: { id: dto.paymentMethodId } });
        if (!method || method.businessId !== ctx.businessId || method.archivedAt) throw bad('POS_PAYMENT_METHOD_INVALID', 'Ödeme yöntemi bulunamadı.');
        const amount = dto.amount ?? total;
        if (amount !== total) throw bad('POS_PAYMENT_AMOUNT', 'Ödeme tutarı adisyon toplamına eşit olmalı (parçalı ödeme sonraki sürümde).');
        let tendered: number | null = null;
        let change = 0;
        if (method.kind === 'CASH') {
          tendered = dto.tendered ?? amount;
          const c = changeFor(amount, tendered);
          if (c === null) throw bad('POS_TENDERED_SHORT', 'Alınan nakit tutardan az.');
          change = c;
        }
        await tx.posTicketPayment.create({
          data: { accountId: ctx.accountId, ticketId: t.id, paymentMethodId: method.id, kind: method.kind, name: method.name, amount, tendered, change, takenByMembershipId: ctx.membershipId, takenByName: ctx.staffName },
        });
        Object.assign(ticketData, { status: 'PAID', closedAt: now, closedByName: ctx.staffName, paidTotal: amount, changeGiven: change });
        payload = { paymentMethodId: method.id, kind: method.kind, name: method.name, amount, tendered, change };
        break;
      }
      case 'DISCARD': {
        if (active.length) throw bad('POS_TICKET_NOT_EMPTY', 'Adisyonda ürün var; önce ürünleri çıkarın.');
        Object.assign(ticketData, { status: 'CANCELLED', closedAt: now, closedByName: ctx.staffName });
        break;
      }
    }

    // Toplamlar kalemlerden yeniden hesaplanır.
    const lines = await tx.posTicketLine.findMany({ where: { ticketId: t.id }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    const live = lines.filter((l) => !l.removedAt);
    const totals = totalsOf(live.map((l) => ({ unitPrice: l.unitPrice, quantity: Number(l.quantity), taxRateBp: l.taxRateBp })));
    const version = t.version + 1;
    const updated = await tx.posTicket.update({ where: { id: t.id }, data: { ...ticketData, version, total: totals.total, taxTotal: totals.taxTotal } });
    await tx.posTicketEvent.create({
      data: { accountId: ctx.accountId, ticketId: t.id, clientOpId: dto.clientOpId, type: dto.type, payload: payload as Prisma.InputJsonValue, versionAfter: version, terminalId: ctx.terminalId, membershipId: ctx.membershipId, actorName: ctx.staffName },
    });

    // Satış kaydı: kalemi olan adisyon yazılır; kalemi kalmayan açık adisyonun kaydı silinir.
    if (live.length || updated.saleId) {
      const payments = await tx.posTicketPayment.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: 'asc' } });
      const itemIds = [...new Set(live.map((l) => l.menuItemId).filter((x): x is string => !!x))];
      const items = itemIds.length ? await tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, productCategoryId: true } }) : [];
      const catOf = new Map(items.map((i) => [i.id, i.productCategoryId]));
      const staff = new Map<string, string>();
      if (updated.openedByMembershipId) staff.set(updated.openedByMembershipId, updated.openedByName);
      for (const l of live) if (l.addedByMembershipId) staff.set(l.addedByMembershipId, l.addedByName);
      for (const p of payments) if (p.takenByMembershipId) staff.set(p.takenByMembershipId, p.takenByName);
      const sale = ticketToSale(
        { ...updated, status: updated.status },
        lines.map((l) => ({ ...l, quantity: Number(l.quantity) })),
        payments,
        t.terminal?.name ?? null,
      );
      const res = await writeMirror(
        tx,
        this.notifications,
        { accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, currency: ctx.currency },
        sale,
        {
          products: live.map((l) => ({ productKey: l.productKey, label: l.name, productCategoryId: (l.menuItemId && catOf.get(l.menuItemId)) || null })),
          payments: payments.map((p) => ({ label: p.name, kind: p.kind })),
          staff: [...staff].map(([membershipId, name]) => ({ membershipId, name })),
        },
        { existingSaleId: updated.saleId },
      );
      if (res.saleId !== updated.saleId || (res.businessDate?.getTime() ?? null) !== (updated.businessDate?.getTime() ?? null)) {
        await tx.posTicket.update({ where: { id: t.id }, data: { saleId: res.saleId, businessDate: res.businessDate } });
      }
    }
    return { ticket: ticketView(await this.load(tx, ctx, t.id)), duplicate: false };
  }
}

function shortName(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

function isUniqueClash(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}
