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
 *
 * POS-2: ADD_ITEM seçimlerle (seçenek, porsiyon, set menü bileşeni) ve notla
 * gelir; seçimler üst satırın alt satırları olarak yazılır. UPDATE_LINE bir
 * kalemin seçimini/notunu değiştirir, SET_NOTE yalnız notu. Alt satırlar üst
 * satırla birlikte silinir ve adedi üst satırın adediyle değişir; doğrudan
 * hedeflenemez.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { customerRefOf, normalizeMemberCode, normalizeMobile } from '../sales/customer-ref';
import { changeFor, isValidQuantity, lineTotal, totalsOf } from './money';
import { ticketToSale } from './mirror';
import { effectivePrice } from './catalog.service';
import { loadMenuDefs } from './option-defs';
import { defaultOptions, ResolvedChild, resolveSelection, SelectionError } from './selection';
import { OpenTicketDto, TicketCommandDto, TicketListQueryDto } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { writeMirror } from './sales-bridge';
import { audit } from '../audit/audit';
import { PosEventsService } from './events.service';
import { terminalSettings } from './profiles.service';
import { canSell, canTakePayment, ROLE_LABEL, type TerminalRole } from './settings';
import { membersWithAccess } from './members';
import { applyDuePrices } from './price-schedule';

const TICKET_INCLUDE = {
  lines: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
  payments: { orderBy: { createdAt: 'asc' } },
  terminal: { select: { name: true } },
  table: { select: { id: true, name: true, area: { select: { name: true } } } },
} satisfies Prisma.PosTicketInclude;
type TicketRow = Prisma.PosTicketGetPayload<{ include: typeof TICKET_INCLUDE }>;

type LineRow = TicketRow['lines'][number];

function childView(l: LineRow, kids: Map<string, LineRow[]>): ChildView {
  return {
    id: l.id,
    kind: l.kind,
    name: l.name,
    groupName: l.groupName,
    slotName: l.slotName,
    optionId: l.optionId,
    menuItemId: l.menuItemId,
    unitPrice: l.unitPrice,
    priceDelta: l.priceDelta,
    quantity: Number(l.quantity),
    unitQuantity: l.unitQuantity === null ? 1 : Number(l.unitQuantity),
    total: l.total,
    children: (kids.get(l.id) ?? []).map((c) => childView(c, kids)),
  };
}
interface ChildView {
  id: string;
  kind: string;
  name: string;
  groupName: string | null;
  slotName: string | null;
  optionId: string | null;
  menuItemId: string | null;
  unitPrice: number;
  priceDelta: number;
  quantity: number;
  unitQuantity: number;
  total: number;
  children: ChildView[];
}
const subtreeTotal = (c: { total: number; children: { total: number; children: unknown[] }[] }): number => c.total + c.children.reduce((a, x) => a + subtreeTotal(x as typeof c), 0);

export function ticketView(t: TicketRow) {
  const live = t.lines.filter((l) => !l.removedAt);
  const active = live.filter((l) => !l.parentLineId);
  const kids = new Map<string, LineRow[]>();
  for (const l of live) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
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
    // POS-3: masa, kişi, garson, durum, düzenleme kirası
    tableId: t.tableId,
    tableName: t.table?.name ?? null,
    areaName: t.table?.area.name ?? null,
    guestCount: t.guestCount,
    customerName: t.customerName,
    waiterMembershipId: t.waiterMembershipId,
    waiterName: t.waiterName,
    billRequestedAt: t.billRequestedAt,
    payingAt: t.payingAt,
    lastOrderAt: t.lastOrderAt,
    lock: lockView(t),
    lines: active.map((l) => {
      const children = (kids.get(l.id) ?? []).map((c) => childView(c, kids));
      const lineTotal = l.total + children.reduce((a, c) => a + subtreeTotal(c), 0);
      const qty = Number(l.quantity);
      return {
        id: l.id,
        menuItemId: l.menuItemId,
        kind: l.kind,
        name: l.name,
        code: l.code,
        categoryName: l.categoryName,
        unitPrice: l.unitPrice,
        quantity: qty,
        total: l.total,
        taxRateBp: l.taxRateBp,
        addedByName: l.addedByName,
        note: l.note,
        configKey: l.configKey,
        children,
        /** Bir adedin seçimlerle birlikte fiyatı ve kalemin toplamı (ekranda gösterilen). */
        displayUnitPrice: qty > 0 ? Math.round(lineTotal / qty) : l.unitPrice,
        displayTotal: lineTotal,
      };
    }),
    payments: t.payments.map((p) => ({ id: p.id, kind: p.kind, name: p.name, amount: p.amount, tendered: p.tendered, change: p.change, takenByName: p.takenByName, createdAt: p.createdAt })),
  };
}
export type TicketView = ReturnType<typeof ticketView>;

/** POS-3: düzenleme kirası süresi. Terminal açık adisyonda 20 sn'de bir yeniler. */
export const LOCK_LEASE_MS = 60_000;

type LockFields = { lockMembershipId: string | null; lockName: string | null; lockTerminalId: string | null; lockTerminalName: string | null; lockSince: Date | null; lockExpiresAt: Date | null };

/** Etkin kira (süresi dolmamış) ya da null. */
export function lockView(t: LockFields, now = Date.now()) {
  if (!t.lockMembershipId || !t.lockExpiresAt || t.lockExpiresAt.getTime() <= now) return null;
  return { membershipId: t.lockMembershipId, name: t.lockName, terminalId: t.lockTerminalId, terminalName: t.lockTerminalName, since: t.lockSince, expiresAt: t.lockExpiresAt };
}

const NO_LOCK = { lockMembershipId: null, lockName: null, lockTerminalId: null, lockTerminalName: null, lockSince: null, lockExpiresAt: null };

/** "0532 *** ** 67" ya da "Kart ••12AB". */
export function maskCustomer(raw: string): string | null {
  const phone = normalizeMobile(raw);
  if (phone) return `0${phone.slice(2, 5)} *** ** ${phone.slice(-2)}`;
  const code = normalizeMemberCode(raw);
  return code ? `Kart ••${code.slice(-4)}` : null;
}

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });

const closedError = (t: TicketRow) =>
  new ConflictException({ statusCode: 409, code: 'TICKET_CLOSED', message: t.status === 'PAID' ? 'Bu adisyon ödenip kapanmış.' : 'Bu adisyon kapatılmış.', ticket: ticketView(t) });

/** 409 TICKET_LOCKED: kim, hangi terminalde, ne zamandan beri; güncel adisyonla. */
const lockedError = (t: TicketRow, held: NonNullable<ReturnType<typeof lockView>>) =>
  new ConflictException({
    statusCode: 409,
    code: 'TICKET_LOCKED',
    message: `Bu adisyonu ${held.name ?? 'başka bir personel'}${held.terminalName ? ` (${held.terminalName})` : ''} düzenliyor; salt okunur açıldı.`,
    lock: held,
    ticket: ticketView(t),
  });

/** 403 TERMINAL_ROLE: terminalin rolü bu işlemi yapamaz (ör. sipariş terminali ödeme alamaz). */
const roleError = (role: TerminalRole, what: string) =>
  new ForbiddenException({ statusCode: 403, code: 'TERMINAL_ROLE', role, message: `Bu terminal "${ROLE_LABEL[role]}" olarak ayarlı; ${what}.` });

@Injectable()
export class PosTicketsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly events: PosEventsService,
  ) {}

  /** Adisyon değişti: şubedeki terminallere (işlem tamamlandıktan sonra). */
  private announce(ctx: StaffCtx, r: { ticket: TicketView; duplicate: boolean; menuChanged?: boolean }) {
    if (!r.duplicate) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: r.ticket.id, tableId: r.ticket.tableId, version: r.ticket.version });
    if (r.menuChanged) this.events.publish(ctx.branchId, { type: 'menu' });
    const { menuChanged: _ignored, ...out } = r;
    return out;
  }

  private async load(tx: Tx, ctx: StaffCtx, id: string): Promise<TicketRow> {
    const t = await tx.posTicket.findUnique({ where: { id }, include: TICKET_INCLUDE });
    if (!t || t.branchId !== ctx.branchId) throw new NotFoundException('Adisyon bulunamadı.');
    return t;
  }

  /** Yeni adisyon. Aynı `clientOpId` ile ikinci istek aynı adisyonu döner. POS-3: masaya açılabilir. */
  async open(ctx: StaffCtx, dto: OpenTicketDto) {
    try {
      return this.announce(ctx, await this.db.run({ accountId: ctx.accountId }, async (tx) => {
        const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } }, select: { ticketId: true } });
        if (seen) return { ticket: ticketView(await this.load(tx, ctx, seen.ticketId)), duplicate: true };
        const cfg = await terminalSettings(tx, ctx.terminalId);
        if (!canSell(cfg.role)) throw roleError(cfg.role, 'satış yapamaz');
        let table: { id: string; name: string } | null = null;
        if (dto.tableId) {
          if (!cfg.settings.tableSales) throw bad('POS_TABLE_SALES_OFF', 'Bu terminalde masalı satış kapalı.');
          // Aynı masaya aynı anda iki adisyon açılmasın: masa başına işlem kilidi.
          await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-table:${dto.tableId}`}, 0))`);
          const row = await tx.posTable.findUnique({ where: { id: dto.tableId }, select: { id: true, name: true, branchId: true, archivedAt: true, area: { select: { archivedAt: true } } } });
          if (!row || row.branchId !== ctx.branchId || row.archivedAt || row.area.archivedAt) throw bad('POS_TABLE_NOT_FOUND', 'Masa bulunamadı.');
          const open = await tx.posTicket.findMany({ where: { tableId: row.id, status: 'OPEN' }, select: { id: true, number: true } });
          if (open.length && !cfg.settings.multiTicket) {
            throw new ConflictException({ statusCode: 409, code: 'TABLE_OCCUPIED', message: `${row.name} masasında açık adisyon var (#${open[0].number}).`, tickets: open });
          }
          if (cfg.settings.guestCountRequired && !dto.guestCount) throw bad('POS_GUEST_COUNT_REQUIRED', 'Kişi sayısını girin.');
          table = row;
        } else if (!cfg.settings.quickSales) {
          throw bad('POS_QUICK_SALES_OFF', 'Bu terminalde hızlı satış kapalı; masa seçin.');
        }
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
            orderType: table ? 'DINE_IN' : 'TAKEAWAY',
            openedByMembershipId: ctx.membershipId,
            openedByName: ctx.staffName,
            // POS-3: masa, kişi, müşteri adı; garson açan kişidir; açan düzenleme kirasını alır.
            tableId: table?.id ?? null,
            guestCount: dto.guestCount ?? null,
            customerName: dto.customerName?.trim() || null,
            waiterMembershipId: ctx.membershipId,
            waiterName: ctx.staffName,
            ...this.lease(ctx, new Date()),
            lockSince: new Date(),
          },
        });
        if (table) await tx.posTable.update({ where: { id: table.id }, data: { dirtyAt: null } });
        await tx.posTicketEvent.create({
          data: {
            accountId: ctx.accountId,
            ticketId: t.id,
            clientOpId: dto.clientOpId,
            type: 'OPEN',
            payload: { orderType: t.orderType, ...(table ? { tableId: table.id, tableName: table.name } : {}), ...(dto.guestCount ? { guestCount: dto.guestCount } : {}), ...(t.customerName ? { customerName: t.customerName } : {}) },
            versionAfter: 1,
            terminalId: ctx.terminalId,
            membershipId: ctx.membershipId,
            actorName: ctx.staffName,
          },
        });
        return { ticket: ticketView(await this.load(tx, ctx, t.id)), duplicate: false };
      }));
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

  private lease(ctx: StaffCtx, now: Date) {
    return { lockMembershipId: ctx.membershipId, lockName: ctx.staffName, lockTerminalId: ctx.terminalId, lockTerminalName: ctx.terminalName, lockExpiresAt: new Date(now.getTime() + LOCK_LEASE_MS) };
  }

  /**
   * Düzenleme kirası al / yenile (POST /pos/tickets/:id/lock). Kilit personel
   * bazlıdır: aynı kişi başka terminalde açarsa kira oraya geçer (eski
   * terminal salt okunura düşer). Başka kişinin etkin kirası varsa 409
   * TICKET_LOCKED; `takeover` ile POS_TABLE_TAKEOVER yetkisi olan devralır,
   * olay günlüğüne ve işlem kaydına yazılır, eski terminale bildirim gider.
   */
  async lock(ctx: StaffCtx, id: string, takeover = false) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      if (t.status !== 'OPEN') throw closedError(t);
      const now = new Date();
      const held = lockView(t, now.getTime());
      let lost: { terminalId: string | null; sameStaff: boolean } | null = null;
      if (held && held.membershipId !== ctx.membershipId) {
        if (!takeover) throw lockedError(t, held);
        if (!ctx.access.coversBranch('POS_TABLE_TAKEOVER', { id: ctx.branchId, businessId: ctx.businessId })) {
          throw new ForbiddenException({ statusCode: 403, code: 'POS_TAKEOVER_NOT_ALLOWED', message: `Adisyonu ${held.name} düzenliyor; devralma yetkiniz yok.` });
        }
        lost = { terminalId: held.terminalId, sameStaff: false };
        await tx.posTicketEvent.create({
          data: { accountId: ctx.accountId, ticketId: t.id, type: 'TAKEOVER', payload: { from: { membershipId: held.membershipId, name: held.name, terminalId: held.terminalId, terminalName: held.terminalName } }, versionAfter: t.version, terminalId: ctx.terminalId, membershipId: ctx.membershipId, actorName: ctx.staffName },
        });
        await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.ticket_takeover', entityType: 'PosTicket', entityId: t.id, meta: { number: t.number, from: held.name, fromTerminal: held.terminalName, terminal: ctx.terminalName } });
      } else if (held && held.terminalId !== ctx.terminalId) {
        // Aynı kişi başka terminalde: kira bu terminale geçer.
        lost = { terminalId: held.terminalId, sameStaff: true };
      }
      const since = held && !lost ? held.since : now;
      await tx.posTicket.update({ where: { id: t.id }, data: { ...this.lease(ctx, now), lockSince: since } });
      return { ticket: ticketView(await this.load(tx, ctx, t.id)), lost, changed: !held || !!lost };
    });
    if (res.lost?.terminalId) {
      this.events.publish(ctx.branchId, { type: 'takeover', ticketId: id, tableId: res.ticket.tableId, terminalId: res.lost.terminalId, byName: ctx.staffName, byTerminalName: ctx.terminalName, sameStaff: res.lost.sameStaff });
    }
    if (res.changed) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: res.ticket.tableId, version: res.ticket.version });
    return { ticket: res.ticket };
  }

  /** Kirayı bırak (adisyondan çıkınca, ekran kilitlenince). Yalnız kendi kirası; değilse dokunmaz. */
  async unlock(ctx: StaffCtx, id: string) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      const mine = t.lockMembershipId === ctx.membershipId && t.lockTerminalId === ctx.terminalId;
      if (mine) await tx.posTicket.update({ where: { id }, data: NO_LOCK });
      return { ticket: mine ? ticketView(await this.load(tx, ctx, id)) : ticketView(t), released: mine };
    });
    if (res.released) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: res.ticket.tableId, version: res.ticket.version });
    return res;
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
      return this.announce(ctx, await this.db.run({ accountId: ctx.accountId }, (tx) => this.apply(tx, ctx, id, dto)));
    } catch (e) {
      // Aynı komut aynı anda iki kez geldi: ilki uygulandı, ikincisi güncel adisyonu alır.
      if (isUniqueClash(e)) return this.byOp(ctx, dto.clientOpId);
      throw e;
    }
  }

  /** Ürünün şubedeki tanımıyla seçimi çözer; seçim hatası 400 ve açıklamalı kod. */
  private async resolve(tx: Tx, ctx: StaffCtx, menuItemId: string, dto: TicketCommandDto, portionPick: string | null = null) {
    const defs = await loadMenuDefs(tx, ctx.businessId, ctx.branchId, [menuItemId]);
    const def = defs.items.get(menuItemId);
    if (!def) throw bad('POS_ITEM_NOT_FOUND', 'Ürün bulunamadı.');
    let options = dto.options;
    if (portionPick && !options) {
      // Okutulan boy, porsiyon grubunun varsayılanının yerine geçer.
      const portionGroup = def.groups.find((g) => g.options.some((o) => o.id === portionPick));
      options = [...defaultOptions(def.groups.filter((g) => g !== portionGroup)), { optionId: portionPick }];
    }
    try {
      return resolveSelection(def, { options, components: dto.components });
    } catch (e) {
      if (e instanceof SelectionError) throw new BadRequestException({ statusCode: 400, code: e.code, message: e.message, menuItemId, ...e.details });
      throw e;
    }
  }

  /** Alt satırları (ve bileşenlerin seçeneklerini) yazar. */
  private async createChildren(tx: Tx, ctx: StaffCtx, ticketId: string, parentId: string, categoryName: string | null, children: ResolvedChild[], parentQty: number, order: number): Promise<number> {
    let n = order;
    for (const c of children) {
      const qty = roundQty(parentQty * c.unitQuantity);
      const row = await tx.posTicketLine.create({
        data: {
          accountId: ctx.accountId,
          ticketId,
          parentLineId: parentId,
          menuItemId: c.menuItemId ?? null,
          kind: c.kind,
          name: c.name,
          code: c.code,
          productKey: c.productKey,
          categoryName: c.categoryName ?? categoryName,
          taxRateBp: c.taxRateBp,
          unitPrice: c.unitPrice,
          priceDelta: c.priceDelta,
          quantity: new Prisma.Decimal(qty),
          unitQuantity: new Prisma.Decimal(c.unitQuantity),
          total: lineTotal(c.unitPrice, qty),
          optionGroupId: c.groupId ?? null,
          groupName: c.groupName ?? null,
          optionId: c.optionId ?? null,
          slotId: c.slotId ?? null,
          slotName: c.slotName ?? null,
          asSaleLine: c.asSaleLine,
          addedByMembershipId: ctx.membershipId,
          addedByName: ctx.staffName,
          sortOrder: n++,
        },
      });
      if (c.children.length) n = await this.createChildren(tx, ctx, ticketId, row.id, c.categoryName ?? categoryName, c.children, qty, n);
    }
    return n;
  }

  /** Üst satırın adedi değişince alt satırlar da (kendi birim miktarlarıyla) değişir. */
  private async setLineQuantity(tx: Tx, line: TicketRow['lines'][number], live: TicketRow['lines'], qty: number) {
    await tx.posTicketLine.update({ where: { id: line.id }, data: { quantity: new Prisma.Decimal(qty), total: lineTotal(line.unitPrice, qty) } });
    for (const c of live.filter((x) => x.parentLineId === line.id)) {
      const q = roundQty(qty * (c.unitQuantity === null ? 1 : Number(c.unitQuantity)));
      await this.setLineQuantity(tx, c, live, q);
    }
  }

  private async removeDescendants(tx: Tx, parentId: string, live: TicketRow['lines'], at: Date, by: string) {
    const ids: string[] = [];
    const walk = (pid: string) => {
      for (const c of live.filter((x) => x.parentLineId === pid)) {
        ids.push(c.id);
        walk(c.id);
      }
    };
    walk(parentId);
    if (ids.length) await tx.posTicketLine.updateMany({ where: { id: { in: ids } }, data: { removedAt: at, removedByName: by } });
  }

  /** Komutun hedeflediği üst satır; seçenek ya da bileşen satırı doğrudan hedeflenemez. */
  private topLine(top: TicketRow['lines'], live: TicketRow['lines'], lineId: string | undefined) {
    const line = top.find((l) => l.id === lineId);
    if (line) return line;
    if (live.some((l) => l.id === lineId)) throw bad('POS_LINE_CHILD', 'Seçenek satırı ayrıca değiştirilemez; kalemi düzenleyin.');
    throw bad('POS_LINE_NOT_FOUND', 'Kalem bulunamadı.');
  }

  /**
   * d1c: birden çok ürüne bağlı porsiyon barkodunun adayları (Kardo
   * `barcode_search` seçim listesi): şubede satıştaki, tükenmemiş ve bu boyu
   * gizlemeyen ürünler; ad, boy ve o boyla birim fiyat.
   */
  private async barcodeCandidates(tx: Tx, ctx: StaffCtx, optionId: string) {
    const opt = await tx.posOption.findUniqueOrThrow({ where: { id: optionId }, select: { id: true, name: true, priceDelta: true, groupId: true } });
    const links = await tx.posMenuItemOptionGroup.findMany({
      where: { groupId: opt.groupId, item: { archivedAt: null, active: true, businessId: ctx.businessId } },
      select: { hiddenOptionIds: true, item: { select: { id: true, name: true, price: true, active: true, archivedAt: true, sortOrder: true, prices: { where: { branchId: ctx.branchId } } } } },
    });
    const out = await tx.posStockOut.findMany({ where: { branchId: ctx.branchId, menuItemId: { in: links.map((l) => l.item.id) } }, select: { menuItemId: true, remaining: true } });
    const soldOut = new Set(out.filter((r) => r.remaining === null || r.remaining <= 0).map((r) => r.menuItemId));
    return links
      .filter((l) => !l.hiddenOptionIds.includes(opt.id))
      .map((l) => ({ l, e: effectivePrice(l.item, l.item.prices[0]) }))
      .filter(({ l, e }) => e.available && !soldOut.has(l.item.id))
      .sort((a, b) => a.l.item.sortOrder - b.l.item.sortOrder || a.l.item.name.localeCompare(b.l.item.name, 'tr'))
      .map(({ l, e }) => ({ menuItemId: l.item.id, name: l.item.name, portionName: opt.name, unitPrice: e.price + opt.priceDelta }));
  }

  /** Bir kalem ekler (aynı ürün aynı seçimle notsuz varsa adedini artırır); olay günlüğü kaydını döner. */
  private async addItem(tx: Tx, ctx: StaffCtx, t: TicketRow, dto: TicketCommandDto, effects: { menu: boolean }): Promise<Record<string, unknown>> {
    const live = t.lines.filter((l) => !l.removedAt);
    const top = live.filter((l) => !l.parentLineId);
    const qty = dto.quantity ?? 1;
    if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', 'Adet 0\'dan büyük olmalı (en çok 3 ondalık).');
    if (!dto.menuItemId && !dto.barcode) throw bad('POS_COMMAND_INVALID', 'Ürün seçin.');
    // POS-1b: zamanı gelen ileri tarihli fiyat kaleme yeni fiyatla girer.
    await applyDuePrices(tx, ctx.accountId, ctx.businessId);
    let item = await tx.posMenuItem.findFirst({
      where: { businessId: ctx.businessId, ...(dto.menuItemId ? { id: dto.menuItemId } : { barcode: dto.barcode!, archivedAt: null }) },
      include: { prices: { where: { branchId: ctx.branchId } }, menuCategory: { select: { name: true } } },
    });
    // POS-1b: ek barkod.
    if (!item && dto.barcode && !dto.menuItemId) {
      const extra = await tx.posMenuItemBarcode.findFirst({ where: { businessId: ctx.businessId, barcode: dto.barcode, item: { archivedAt: null } }, select: { itemId: true } });
      if (extra) item = await tx.posMenuItem.findFirst({ where: { id: extra.itemId }, include: { prices: { where: { branchId: ctx.branchId } }, menuCategory: { select: { name: true } } } });
    }
    // POS-2: porsiyon barkodu → o boyla ürün (diğer gruplar varsayılanla).
    let portionPick: string | null = null;
    if (!item && dto.barcode && !dto.menuItemId) {
      const opt = await tx.posOption.findFirst({ where: { barcode: dto.barcode, archivedAt: null, active: true, group: { businessId: ctx.businessId, archivedAt: null, kind: 'PORTION' } }, select: { id: true, groupId: true } });
      const links = opt ? await tx.posMenuItemOptionGroup.findMany({ where: { groupId: opt.groupId, item: { archivedAt: null, active: true } }, select: { itemId: true } }) : [];
      if (links.length > 1) throw bad('POS_BARCODE_AMBIGUOUS', 'Bu boy barkodu birden çok üründe; hangi ürün olduğunu seçin.', { barcode: dto.barcode, candidates: await this.barcodeCandidates(tx, ctx, opt!.id) });
      if (opt && links.length === 1) {
        portionPick = opt.id;
        item = await tx.posMenuItem.findFirst({ where: { id: links[0].itemId }, include: { prices: { where: { branchId: ctx.branchId } }, menuCategory: { select: { name: true } } } });
      }
    }
    if (!item) throw bad('POS_ITEM_NOT_FOUND', dto.barcode ? `Barkod bulunamadı: ${dto.barcode}` : 'Ürün bulunamadı.');
    // d1c: barkodun adaylarından seçilen ürün (ürün + barkod birlikte) okutulan boyla eklenir.
    if (dto.menuItemId && dto.barcode && !dto.options && !portionPick) {
      const opt = await tx.posOption.findFirst({ where: { barcode: dto.barcode, archivedAt: null, active: true, group: { businessId: ctx.businessId, archivedAt: null, kind: 'PORTION', items: { some: { itemId: item.id } } } }, select: { id: true } });
      if (opt) portionPick = opt.id;
    }
    const e = effectivePrice(item, item.prices[0]);
    if (!e.available) throw bad('POS_ITEM_UNAVAILABLE', `${item.name} bu şubede satışa kapalı.`);
    // POS-3: şubede tükendi işaretli ürün eklenemez; sayaçlıysa sayaç düşer (bütün terminallere anında yayılır).
    await this.consume(tx, ctx, item.id, item.name, qty, effects);
    const r = await this.resolve(tx, ctx, item.id, dto, portionPick);
    const note = dto.note?.trim() || null;
    // POS-1b: kilogramla satılan ürünün her tartımı ayrı kalemdir.
    const same = item.saleUnit === 'KG' ? undefined : top.find((l) => l.menuItemId === item.id && l.unitPrice === r.unitPrice && l.name === r.name && (l.configKey ?? null) === r.configKey && !l.note && !note);
    if (same) {
      const q = Number(same.quantity) + qty;
      if (!isValidQuantity(q)) throw bad('POS_QUANTITY_INVALID', 'Adet çok büyük.');
      await this.setLineQuantity(tx, same, live, q);
      return { lineId: same.id, menuItemId: item.id, name: same.name, quantity: qty, merged: true };
    } else {
      const line = await tx.posTicketLine.create({
        data: {
          accountId: ctx.accountId,
          ticketId: t.id,
          menuItemId: item.id,
          kind: item.kind === 'SET' ? 'SET' : 'ITEM',
          name: r.name,
          code: item.code,
          productKey: item.productKey,
          categoryName: item.menuCategory?.name ?? null,
          taxRateBp: item.taxRateBp,
          unitPrice: r.unitPrice,
          quantity: new Prisma.Decimal(qty),
          total: lineTotal(r.unitPrice, qty),
          note,
          configKey: r.configKey,
          addedByMembershipId: ctx.membershipId,
          addedByName: ctx.staffName,
          sortOrder: t.lines.length,
        },
      });
      await this.createChildren(tx, ctx, t.id, line.id, item.menuCategory?.name ?? null, r.children, qty, t.lines.length + 1);
      return { lineId: line.id, menuItemId: item.id, name: r.name, quantity: qty, unitPrice: r.unitPrice, ...(r.children.length ? { selection: selectionLog(r.children) } : {}), ...(note ? { note } : {}) };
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
    if (t.status !== 'OPEN') throw closedError(t);
    const now = new Date();
    // POS-3: başka personelin etkin kirası varsa değiştirilemez; değilse kira bu terminale alınır/yenilenir.
    const held = lockView(t, now.getTime());
    if (held && held.membershipId !== ctx.membershipId) throw lockedError(t, held);
    const cfg = await terminalSettings(tx, ctx.terminalId);
    if (!canSell(cfg.role)) throw roleError(cfg.role, 'satış yapamaz');
    let payload: Record<string, unknown> = {};
    const active = t.lines.filter((l) => !l.removedAt);
    const live = active;
    const top = active.filter((l) => !l.parentLineId);
    const effects = { menu: false };
    const ticketData: Prisma.PosTicketUncheckedUpdateInput = { ...this.lease(ctx, now), ...(held && held.terminalId === ctx.terminalId ? {} : { lockSince: now }) };

    switch (dto.type) {
      case 'ADD_ITEM': {
        // POS-2b: "seçenekleri adet boyunca dağıt" — her adet kendi seçimiyle (aynı seçimler tek kalemde birleşir).
        const units = dto.units?.length ? dto.units : null;
        if (units && dto.quantity !== undefined && dto.quantity !== units.length) throw bad('POS_QUANTITY_INVALID', 'Adet, adet adet seçim sayısına eşit olmalı.');
        if (!units) {
          payload = await this.addItem(tx, ctx, t, dto, effects);
          Object.assign(ticketData, { lastOrderAt: now, billRequestedAt: null, payingAt: null });
          break;
        }
        const logs: Record<string, unknown>[] = [];
        for (const [k, u] of units.entries()) {
          const cur = k === 0 ? t : await this.load(tx, ctx, t.id);
          logs.push(await this.addItem(tx, ctx, cur, { ...dto, quantity: 1, options: u.options, components: u.components, note: u.note, units: undefined }, effects));
        }
        Object.assign(ticketData, { lastOrderAt: now, billRequestedAt: null, payingAt: null });
        payload = { menuItemId: dto.menuItemId ?? null, quantity: units.length, units: logs };
        break;
      }
      case 'UPDATE_LINE': {
        const line = this.topLine(top, live, dto.lineId);
        if (!line.menuItemId) throw bad('POS_COMMAND_INVALID', 'Bu kalemin seçimi değiştirilemez.');
        const qty = dto.quantity ?? Number(line.quantity);
        if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', 'Adet 0\'dan büyük olmalı (en çok 3 ondalık).');
        const r = await this.resolve(tx, ctx, line.menuItemId, dto);
        const note = dto.note === undefined ? line.note : dto.note?.trim() || null;
        await this.consume(tx, ctx, line.menuItemId, line.name, qty - Number(line.quantity), effects);
        await this.removeDescendants(tx, line.id, live, now, ctx.staffName);
        await tx.posTicketLine.update({ where: { id: line.id }, data: { name: r.name, unitPrice: r.unitPrice, quantity: new Prisma.Decimal(qty), total: lineTotal(r.unitPrice, qty), configKey: r.configKey, note } });
        await this.createChildren(tx, ctx, t.id, line.id, line.categoryName, r.children, qty, t.lines.length);
        payload = { lineId: line.id, name: r.name, from: { name: line.name, quantity: Number(line.quantity) }, quantity: qty, ...(r.children.length ? { selection: selectionLog(r.children) } : {}), note };
        break;
      }
      case 'SET_NOTE': {
        const line = this.topLine(top, live, dto.lineId);
        const note = dto.note?.trim() || null;
        await tx.posTicketLine.update({ where: { id: line.id }, data: { note } });
        payload = { lineId: line.id, name: line.name, from: line.note, note };
        break;
      }
      case 'SET_QUANTITY': {
        const line = this.topLine(top, live, dto.lineId);
        const qty = dto.quantity;
        if (line.menuItemId && qty !== undefined) await this.consume(tx, ctx, line.menuItemId, line.name, qty - Number(line.quantity), effects);
        if (qty === 0) {
          await this.removeDescendants(tx, line.id, live, now, ctx.staffName);
          await tx.posTicketLine.update({ where: { id: line.id }, data: { removedAt: now, removedByName: ctx.staffName } });
          payload = { lineId: line.id, name: line.name, from: Number(line.quantity), to: 0 };
          break;
        }
        if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', 'Adet 0\'dan büyük olmalı (en çok 3 ondalık).');
        await this.setLineQuantity(tx, line, live, qty);
        payload = { lineId: line.id, name: line.name, from: Number(line.quantity), to: qty };
        break;
      }
      case 'REMOVE_LINE': {
        const line = this.topLine(top, live, dto.lineId);
        if (line.menuItemId) await this.consume(tx, ctx, line.menuItemId, line.name, -Number(line.quantity), effects);
        await this.removeDescendants(tx, line.id, live, now, ctx.staffName);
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
        if (!canTakePayment(cfg.role)) throw roleError(cfg.role, 'ödeme alamaz; hesabı kasaya gönderin');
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
        Object.assign(ticketData, { status: 'PAID', closedAt: now, closedByName: ctx.staffName, paidTotal: amount, changeGiven: change, ...NO_LOCK, payingAt: null });
        // Ayar kapalıysa ödenen masa "temizlenecek" olur (masada başka açık adisyon yoksa).
        if (t.tableId && !cfg.settings.closeTableOnPay) {
          const others = await tx.posTicket.count({ where: { tableId: t.tableId, status: 'OPEN', id: { not: t.id } } });
          if (!others) await tx.posTable.update({ where: { id: t.tableId }, data: { dirtyAt: now } });
        }
        payload = { paymentMethodId: method.id, kind: method.kind, name: method.name, amount, tendered, change };
        break;
      }
      case 'DISCARD': {
        if (top.length) throw bad('POS_TICKET_NOT_EMPTY', 'Adisyonda ürün var; önce ürünleri çıkarın.');
        Object.assign(ticketData, { status: 'CANCELLED', closedAt: now, closedByName: ctx.staffName, ...NO_LOCK });
        break;
      }
      // ---- POS-3 ----
      case 'SET_INFO': {
        const from = { guestCount: t.guestCount, customerName: t.customerName };
        if (dto.guestCount !== undefined) {
          if (dto.guestCount === null && t.tableId && cfg.settings.guestCountRequired) throw bad('POS_GUEST_COUNT_REQUIRED', 'Kişi sayısı zorunlu.');
          ticketData.guestCount = dto.guestCount;
        }
        if (dto.customerName !== undefined) ticketData.customerName = dto.customerName?.trim() || null;
        if (dto.guestCount === undefined && dto.customerName === undefined) throw bad('POS_COMMAND_INVALID', 'Kişi sayısı ya da müşteri adı girin.');
        payload = { from, to: { guestCount: ticketData.guestCount ?? from.guestCount, customerName: ticketData.customerName === undefined ? from.customerName : ticketData.customerName } };
        break;
      }
      case 'SET_WAITER': {
        if (!dto.membershipId) throw bad('POS_COMMAND_INVALID', 'Personeli seçin.');
        if (dto.membershipId !== ctx.membershipId && !ctx.access.coversBranch('POS_ASSIGN_WAITER', { id: ctx.branchId, businessId: ctx.businessId })) {
          throw new ForbiddenException({ statusCode: 403, code: 'POS_ASSIGN_NOT_ALLOWED', message: 'Masayı başka personele atama yetkiniz yok.' });
        }
        const [m] = await membersWithAccess(tx, ctx.accountId, { ids: [dto.membershipId] });
        if (!m || !m.access.coversBranch('POS_SELL', { id: ctx.branchId, businessId: ctx.businessId })) throw bad('POS_WAITER_INVALID', 'Bu kişi bu şubede satış yapamaz.');
        Object.assign(ticketData, { waiterMembershipId: m.membershipId, waiterName: m.fullName });
        payload = { from: { membershipId: t.waiterMembershipId, name: t.waiterName }, to: { membershipId: m.membershipId, name: m.fullName } };
        break;
      }
      case 'SET_STAGE': {
        const stage = dto.stage;
        if (!stage) throw bad('POS_COMMAND_INVALID', 'Durumu seçin.');
        if (stage !== 'ORDERING' && !top.length) throw bad('POS_TICKET_EMPTY', 'Adisyonda ürün yok.');
        if (stage === 'PAYING' && !canTakePayment(cfg.role)) throw roleError(cfg.role, 'ödeme alamaz');
        Object.assign(ticketData, stage === 'ORDERING' ? { billRequestedAt: null, payingAt: null } : stage === 'BILL' ? { billRequestedAt: t.billRequestedAt ?? now, payingAt: null } : { payingAt: now, billRequestedAt: t.billRequestedAt ?? now });
        payload = { stage };
        break;
      }
    }

    // Toplamlar kalemlerden yeniden hesaplanır.
    const lines = await tx.posTicketLine.findMany({ where: { ticketId: t.id }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    const after = lines.filter((l) => !l.removedAt);
    const totals = totalsOf(after.map((l) => ({ unitPrice: l.unitPrice, quantity: Number(l.quantity), taxRateBp: l.taxRateBp })));
    const version = t.version + 1;
    const updated = await tx.posTicket.update({ where: { id: t.id }, data: { ...ticketData, version, total: totals.total, taxTotal: totals.taxTotal } });
    await tx.posTicketEvent.create({
      data: { accountId: ctx.accountId, ticketId: t.id, clientOpId: dto.clientOpId, type: dto.type, payload: payload as Prisma.InputJsonValue, versionAfter: version, terminalId: ctx.terminalId, membershipId: ctx.membershipId, actorName: ctx.staffName },
    });

    // Satış kaydı: kalemi olan adisyon yazılır; kalemi kalmayan açık adisyonun kaydı silinir.
    if (after.length || updated.saleId) {
      const payments = await tx.posTicketPayment.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: 'asc' } });
      const itemIds = [...new Set(after.map((l) => l.menuItemId).filter((x): x is string => !!x))];
      const items = itemIds.length ? await tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, productCategoryId: true } }) : [];
      const catOf = new Map(items.map((i) => [i.id, i.productCategoryId]));
      // Seçenek satırının rapor kategorisi üst ürününkidir.
      const byId = new Map(after.map((l) => [l.id, l]));
      const ownerItem = (l: (typeof after)[number]): string | null => (l.menuItemId ? l.menuItemId : l.parentLineId && byId.get(l.parentLineId) ? ownerItem(byId.get(l.parentLineId)!) : null);
      const staff = new Map<string, string>();
      if (updated.openedByMembershipId) staff.set(updated.openedByMembershipId, updated.openedByName);
      for (const l of after) if (l.addedByMembershipId) staff.set(l.addedByMembershipId, l.addedByName);
      for (const p of payments) if (p.takenByMembershipId) staff.set(p.takenByMembershipId, p.takenByName);
      const sale = ticketToSale(
        { ...updated, status: updated.status, tableName: t.table?.name ?? null, areaName: t.table?.area.name ?? null },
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
          products: [
            ...new Map(
              sale.items.map((it) => {
                const l = after.find((x) => x.productKey === it.productKey && x.name === it.name) ?? after.find((x) => x.productKey === it.productKey);
                const owner = l ? ownerItem(l) : null;
                return [it.productKey!, { productKey: it.productKey!, label: it.name, productCategoryId: (owner && catOf.get(owner)) || null }] as const;
              }),
            ).values(),
          ],
          payments: payments.map((p) => ({ label: p.name, kind: p.kind })),
          staff: [...staff].map(([membershipId, name]) => ({ membershipId, name })),
        },
        { existingSaleId: updated.saleId },
      );
      if (res.saleId !== updated.saleId || (res.businessDate?.getTime() ?? null) !== (updated.businessDate?.getTime() ?? null)) {
        await tx.posTicket.update({ where: { id: t.id }, data: { saleId: res.saleId, businessDate: res.businessDate } });
      }
    }
    return { ticket: ticketView(await this.load(tx, ctx, t.id)), duplicate: false, menuChanged: effects.menu };
  }

  /**
   * POS-3: tükendi ve kalan adet sayacı. `delta` > 0 satış (sayaç düşer,
   * yetmezse 400), < 0 iade (kalemden çıkarma; sayaç geri artar). Sayaç
   * değişirse paket değişir: `menu` olayı yayılır.
   */
  private async consume(tx: Tx, ctx: StaffCtx, menuItemId: string, name: string, delta: number, effects: { menu: boolean }) {
    if (!delta) return;
    const row = await tx.posStockOut.findFirst({ where: { branchId: ctx.branchId, menuItemId }, select: { id: true, remaining: true } });
    if (!row) return;
    const units = Math.ceil(Math.abs(delta));
    if (delta > 0) {
      if (row.remaining === null || row.remaining <= 0) throw bad('POS_ITEM_UNAVAILABLE', `${name} tükendi.`, { soldOut: true, menuItemId });
      // Koşullu düşüm: iki terminal son adedi aynı anda satamaz.
      const done = await tx.posStockOut.updateMany({ where: { id: row.id, remaining: { gte: units } }, data: { remaining: { decrement: units } } });
      if (!done.count) throw bad('POS_ITEM_UNAVAILABLE', `${name}: yalnız ${row.remaining} adet kaldı.`, { soldOut: false, remaining: row.remaining, menuItemId });
    } else if (row.remaining !== null) {
      await tx.posStockOut.update({ where: { id: row.id }, data: { remaining: { increment: units } } });
    } else return;
    effects.menu = true;
  }
}

/** Olay günlüğü için seçimin kısa dökümü. */
function selectionLog(children: ResolvedChild[]): unknown[] {
  return children.map((c) => ({ kind: c.kind, name: c.name, ...(c.groupName ? { group: c.groupName } : {}), ...(c.slotName ? { slot: c.slotName } : {}), ...(c.unitQuantity !== 1 ? { quantity: c.unitQuantity } : {}), ...(c.priceDelta ? { priceDelta: c.priceDelta } : {}), ...(c.children.length ? { options: selectionLog(c.children) } : {}) }));
}

/** Binde bire yuvarlanmış adet (alt satır = üst adet × birim miktar). */
const roundQty = (q: number) => Math.round(q * 1000) / 1000;

function shortName(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

function isUniqueClash(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}
