import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { effectiveAccountState } from '../../billing/account-state';
import { PrismaService, Tx } from '../../db/prisma.service';
import { loadModuleState } from '../../modules/module-state';
import { imageUrlOf } from '../catalog-extras';
import { effectivePrice } from '../catalog.service';
import { applyChannel } from '../delivery/channels';
import { CallDto, CartLineDto, GuestDto, RequestDto, VisitDto } from '../delivery/delivery.dto';
import { DeliveryDrivers, Scope } from '../delivery/drivers';
import { json, settings } from '../delivery/settings';
import { loadMenuDefs } from '../option-defs';
import { sha256, StaffCtx } from '../pos-auth.service';
import { applyPromotions } from '../promotions';
import { resolveSelection, SelectionError, setSellable, visibleGroups, visibleSlots, type CatalogGroup } from '../selection';
import { PosTicketsService } from '../tickets.service';
import { checkLocation, kitchenOpen, MenuScope, readToken, ticketToken, validTicketToken } from './menu';

const closed = () => new ForbiddenException('Bu masada açık adisyon gerekli.');
const unavailable = () => new BadRequestException('Ürün satışta değil veya tükendi.');
export async function serviceCall(tx: Tx, s: Scope, tableId: string, kind: string, drivers: DeliveryDrivers) {
  const { accountId, branchId } = s;
  const table = await tx.posTable.findFirst({ where: { branchId, id: tableId, archivedAt: null, area: { archivedAt: null } } });
  if (!table) throw new NotFoundException('Masa bulunamadı.');
  const existing = await tx.posServiceCall.findFirst({ where: { branchId, tableId, kind, answeredAt: null } });
  if (existing) return { id: existing.id };
  const call = await tx.posServiceCall.create({ data: { accountId, branchId, tableId, kind } });
  await drivers.notify(tx, s, kind, call.id, true);
  return { id: call.id };
}

@Injectable()
export class QrService {
  constructor(private db: PrismaService, private drivers: DeliveryDrivers, private tickets: PosTicketsService) { }

  private async context(tx: Tx, s: MenuScope) {
    const { accountId, branchId, tableId } = s;
    const account = await tx.account.findUnique({ where: { id: accountId } });
    const modules = await loadModuleState(tx, accountId);
    const branch = await tx.branch.findFirst({ where: { id: branchId, archivedAt: null, business: { archivedAt: null } }, include: { business: { select: { timezone: true, currency: true } } } });
    const { qr } = await settings(tx, s);
    if (!account || !branch || !qr.published || !modules.active.includes('POS') || !modules.active.includes('SALES') ||
      !['ACTIVE', 'TRIAL'].includes(effectiveAccountState(account, new Date()).status)) throw new ForbiddenException('Menü yayında değil.');
    const table = tableId ? await tx.posTable.findFirst({ where: { id: tableId, branchId, archivedAt: null, area: { archivedAt: null } } }) : null;
    if (tableId && !table) throw closed();
    const timezone = branch.timezone ?? branch.business.timezone;
    const week = await tx.branchWorkingHours.findMany({ where: { branchId } });
    const open = kitchenOpen(new Date(), timezone, qr.start, qr.end, week);
    return { qr, branch, timezone, table, open };
  }

  menu(token: string) {
    const s = readToken(token);
    return this.db.run(s, async tx => {
      const { qr, branch, timezone, table, open } = await this.context(tx, s);
      const { businessId } = branch;
      const rows = await tx.posMenuItem.findMany({
        where: { businessId, active: true, archivedAt: null, openPrice: false },
        include: { prices: { where: { branchId: s.branchId } }, menuCategory: { select: { name: true } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }]
      });
      const defs = await loadMenuDefs(tx, businessId, s.branchId, null);
      await applyChannel(tx, s.branchId, 'QR_ORDER', defs);
      const promos = await tx.posPromotion.findMany({ where: { businessId, active: true, archivedAt: null } });
      const now = new Date();
      // Misafir yalnız seçim metnini görür. Stok anahtarları ve maliyetler çıkmaz.
      const groups = (values: CatalogGroup[]) => visibleGroups(values).map(({ hidden: _hidden, ...g }) => ({
        ...g, options: g.options.map(o => ({
          id: o.id, name: o.name, priceDelta: qr.showRequestPrice ? o.priceDelta : 0, active: o.active, isDefault: o.isDefault,
        }))
      }));
      const ticket = table && await tx.posTicket.findFirst({ where: { branchId: s.branchId, tableId: table.id, status: 'OPEN' }, orderBy: { openedAt: 'desc' }, select: { id: true } });
      const items = rows.flatMap(row => {
        const def = defs.items.get(row.id);
        const meta = qr.products.find(p => p.itemId === row.id);
        if (!def || meta?.hidden || !effectivePrice(row, row.prices[0]).available) return [];
        if (def.kind === 'SET' && !setSellable(def.slots)) return [];
        const gross = def.price;
        const promo = applyPromotions(promos, [{ id: row.id, menuItemId: row.id, categoryId: row.menuCategoryId, quantity: 1, unitGross: gross, gross, at: now, excluded: false }],
          { branchId: s.branchId, hasCustomer: false, now, timezone, orderType: 'DINE_IN' });
        const discount = (promo.lines.get(row.id)?.amount ?? 0) + promo.ticket.amount;
        return [{
          id: row.id, name: row.name, names: row.nameI18n, category: row.menuCategory?.name, imageUrl: imageUrlOf(row.imageKey),
          rank: meta?.rank ?? row.sortOrder, description: meta?.description, allergens: meta?.allergens, calories: meta?.calories,
          soldOut: defs.soldOutItems.has(row.id), price: qr.showRequestPrice ? gross - discount : null, discount: qr.showRequestPrice ? discount : 0,
          groups: groups(def.groups), slots: visibleSlots(def.slots).map(slot => ({
            ...slot, components: slot.components.map(c => ({
              menuItemId: c.menuItemId, name: c.name, isDefault: c.isDefault, priceDelta: qr.showRequestPrice ? c.priceDelta : 0, groups: groups(c.groups),
            }))
          }))
        }];
      }).sort((a, b) => a.rank - b.rank);
      const { products, ...style } = qr;
      return { name: branch.name, table: table?.name, ticketToken: ticket ? ticketToken(ticket.id) : null, open, currency: branch.business.currency, style, items };
    });
  }

  guest(token: string, kind: 'visit' | 'order' | 'call', input: GuestDto) {
    const s = readToken(token);
    const { accountId, branchId, tableId } = s;
    return this.db.run(s, async tx => {
      const { qr, branch, open } = await this.context(tx, s);
      const sessionHash = sha256(token + ':' + input.session);
      if (kind !== 'visit') {
        if (!tableId) throw closed();
        if (qr.gps) checkLocation(branch, input);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-table:' + tableId},0))`;
        if (kind === 'call') {
          if (!qr.calls) throw new ForbiddenException('Çağrılar kapalı.');
          return serviceCall(tx, s, tableId, (input as CallDto).kind, this.drivers);
        }
        if (!qr.orders || !open) throw new ForbiddenException('Mutfak siparişe kapalı.');
      }
      const { line, requestId } = input as RequestDto;
      const itemId = kind === 'order' ? line?.menuItemId : (input as VisitDto).itemId;
      if (itemId) {
        const item = await tx.posMenuItem.findFirst({ where: { businessId: branch.businessId, id: itemId, archivedAt: null, active: true, openPrice: false }, include: { prices: { where: { branchId } } } });
        if (!item || !effectivePrice(item, item.prices[0]).available || qr.products.some(p => p.itemId === itemId && p.hidden)) throw unavailable();
      }
      if (kind === 'visit') {
        // Açılış anında birden çok adisyonu olan masa da yalnız bir kez sayılır.
        let occupancyBp = null;
        if (!itemId) {
          const scope = { branchId, archivedAt: null, area: { archivedAt: null } };
          const total = await tx.posTable.count({ where: scope });
          const used = await tx.posTable.count({ where: { ...scope, tickets: { some: { status: 'OPEN' } } } });
          if (total) occupancyBp = Math.round(10000 * used / total);
        }
        await tx.posQrVisit.create({ data: { accountId, branchId, itemId, sessionHash, occupancyBp } });
        return { ok: true };
      }
      if (!tableId || !line || !itemId) throw unavailable();
      const ticket = await tx.posTicket.findFirst({ where: { branchId, tableId, status: 'OPEN' }, orderBy: { openedAt: 'desc' } });
      if (!ticket) throw closed();
      if (!validTicketToken(ticket.id, (input as RequestDto).ticketToken)) throw new ForbiddenException('Masa oturumu değişti. Menüyü yenileyin.');
      const defs = await loadMenuDefs(tx, branch.businessId, branchId, [itemId]);
      const def = defs.items.get(itemId);
      if (!def || defs.soldOutItems.has(itemId) || (defs.remaining.get(itemId) ?? Infinity) < line.quantity) throw unavailable();
      await applyChannel(tx, branchId, 'QR_ORDER', defs);
      try { resolveSelection(def, line); } catch (e) { if (e instanceof SelectionError) throw new BadRequestException(e.message); throw e; }
      const prev = await tx.posQrRequest.findFirst({ where: { requestId, branchId, sessionHash, ticketId: ticket.id } });
      if (prev) return { id: prev.id, status: prev.status };
      const request = await tx.posQrRequest.create({ data: { requestId, accountId, branchId, ticketId: ticket.id, itemId, sessionHash, selection: json(line) } });
      await this.drivers.notify(tx, s, 'QR_ORDER', request.id);
      return { id: request.id, status: request.status };
    });
  }

  async decide(tx: Tx, ctx: StaffCtx, id: string, approve: boolean) {
    const { accountId, branchId } = ctx;
    const row = await tx.posQrRequest.findFirst({ where: { id, branchId } });
    if (!row) throw new NotFoundException('İstek bulunamadı.');
    const status = approve ? 'APPROVED' : 'REJECTED';
    const hit = await tx.posQrRequest.updateMany({ where: { id, branchId, status: 'PENDING' }, data: { status, decidedAt: new Date() } });
    if (!hit.count) throw new ConflictException('Bu istek daha önce yanıtlandı.');
    if (approve) {
      const ticket = await this.tickets.orderLines(tx, ctx, 'DINE_IN', 'QR_ORDER', [row.selection as unknown as CartLineDto], null, row.ticketId);
      await tx.posQrRequest.update({ where: { id, branchId }, data: { lineId: ticket.lineIds[0] } });
      await this.drivers.kitchen.send({ accountId, branchId, id, ticketId: row.ticketId, lineIds: ticket.lineIds, print: false });
    }
    return { id, status };
  }
}
