/**
 * POS-3: satış terminalinin salon uçları. Masa planı özeti (bölümler,
 * masalar, açık adisyon özetleri, düzenleme kirası, sunucu saati), masayı
 * "temizlendi" yapma, tükendi işaretleri ve terminalin geçerli ayarı.
 *
 * Masa durumu ve rengi istemcide hesaplanır (`floor.ts` ile aynı kurallar):
 * özet zaman damgalarını ve sunucu saatini taşır; terminal saati kaysa da
 * süre sunucu saatine göre doğru kalır.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { finBranch } from '../finance/finance-common';
import { isDayClosed } from './drawer/days';
import { period } from './drawer/report';
import { PosEventsService } from './events.service';
import { discardEmptyTickets } from './empty-ticket';
import { readColorBase, readFixtures, readRules } from './floor-admin.service';
import { dueCourses } from './kitchen/course-due';
import { minutesOpen, tableState, visibleAreas } from './floor';
import type { StaffCtx, TerminalCtx } from './pos-auth.service';
import { counterFields, counterState } from './stock-counter';
import { nextReason, readReason } from './stock-out-reasons';
import { StockOutDto } from './pos3.dto';
import { terminalSettings } from './profiles.service';
import { openAreas } from './revenue-centers/person-areas';
import { upcomingByTable } from './reservations/upcoming';
import { lockView } from './tickets.service';
import { OWNER_FIELDS, seesTicket, ticketOwner } from './ticket-visibility';
import { leftWaiters } from './left-waiters';
import { tmsg } from '../i18n/msg';

const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

@Injectable()
export class PosFloorTerminalService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  settings(ctx: TerminalCtx) {
    return this.db.run({ accountId: ctx.accountId }, (tx) => terminalSettings(tx, ctx.terminalId));
  }

  /** Salon: bölümler (sıralı), masalar ve açık adisyon özetleri. */
  async floor(ctx: StaffCtx) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const now = Date.now();
      // D3-4: kirası dolmuş (terminal kapandı, bağlantı koptu), hiç kalemsiz masa adisyonu açık kalmaz.
      const swept = await discardEmptyTickets(
        tx,
        { accountId: ctx.accountId, branchId: ctx.branchId },
        'lease_expired',
        { name: 'Sistem' },
        new Date(now),
      );
      const [cfg, areas, tickets] = await Promise.all([
        terminalSettings(tx, ctx.terminalId),
        tx.posArea.findMany({
          where: { branchId: ctx.branchId, archivedAt: null },
          include: { tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        }),
        tx.posTicket.findMany({
          where: { branchId: ctx.branchId, status: 'OPEN', deliveries: { none: {} } },
          orderBy: { openedAt: 'asc' },
          select: {
            id: true, number: true, version: true, tableId: true, total: true, guestCount: true, typeName: true, customerName: true, customerLabel: true,
            ...OWNER_FIELDS, waiterName: true, openedAt: true, openedByName: true, lastOrderAt: true, billPrintedAt: true, billRequestedAt: true, payingAt: true,
            lockMembershipId: true, lockName: true, lockTerminalId: true, lockTerminalName: true, lockSince: true, lockExpiresAt: true,
            _count: { select: { lines: { where: { removedAt: null, parentLineId: null } } } },
          },
        }),
      ]);
      const reservations = await upcomingByTable(tx, ctx.branchId, new Date(now));
      const due = await dueCourses(tx, ctx.branchId, tickets.map((t) => t.id), new Date(now));
      const { day } = await period(tx, await finBranch(tx, ctx.branchId), new Date(now));
      const dayClosed = await isDayClosed(tx, ctx.accountId, ctx.branchId, day);
      const summary = (t: (typeof tickets)[number]) => ({
        id: t.id,
        number: t.number,
        version: t.version,
        tableId: t.tableId,
        total: t.total,
        itemCount: t._count.lines,
        guestCount: t.guestCount,
        typeName: t.typeName,
        customerName: t.customerName,
        customerLabel: t.customerLabel,
        waiterMembershipId: t.waiterMembershipId,
        waiterName: t.waiterName,
        ownerMembershipId: ticketOwner(t),
        openedAt: t.openedAt,
        openedByName: t.openedByName,
        lastOrderAt: t.lastOrderAt,
        billPrintedAt: t.billPrintedAt,
        billRequestedAt: t.billRequestedAt,
        payingAt: t.payingAt,
        /** Önceki marş bitti: sıradaki marşın gönderilmesi gereken an. */
        courseDueAt: due.get(t.id)?.toISOString() ?? null,
        lock: lockView(t, now),
        // Kişiye kapalı adisyon: masanın dolu olduğu, kimin baktığı ve süresi görünür; tutar, ürün sayısı ve müşteri görünmez.
        ...(seesTicket(ctx, t) ? {} : { hidden: true, total: 0, itemCount: 0, courseDueAt: null, customerName: null, customerLabel: null }),
      });
      const byTable = new Map<string, ReturnType<typeof summary>[]>();
      const quick: ReturnType<typeof summary>[] = [];
      for (const t of tickets) {
        const s = summary(t);
        if (t.tableId) byTable.set(t.tableId, [...(byTable.get(t.tableId) ?? []), s]);
        else if (seesTicket(ctx, t)) quick.push(s);
      }
      // Masası arşivlenmiş ya da bölümü kapatılmış açık adisyonlar kaybolmasın: masasızlarla listelenir.
      const shown = new Set(areas.flatMap((a) => a.tables.map((t) => t.id)));
      for (const [tableId, list] of byTable) if (!shown.has(tableId)) quick.push(...list);
      const assigns = ctx.access.coversBranch('POS_ASSIGN_WAITER', { id: ctx.branchId, businessId: ctx.businessId });
      const seen = visibleAreas(areas, (await openAreas(tx, ctx, cfg.settings.areaIds)).ids);
      return {
        swept: swept.length,
        serverNow: new Date(now).toISOString(),
        /** Bugünün gün sonu alındı: şube yeni iş gününe kadar satış yapamaz. Tutar taşımaz. */
        dayClosed,
        settingsVersion: cfg.version,
        /** Bu terminalde ilk açılacak bölüm; boşsa son bakılan. */
        startAreaId: seen.find((a) => a.id === cfg.settings.startAreaId)?.id ?? null,
        areas: seen.map((a) => ({
          id: a.id,
          name: a.name,
          gridCols: a.gridCols,
          gridRows: a.gridRows,
          showPlan: a.showPlan,
          colorRules: readRules(a.colorRules) ?? cfg.settings.colorRules,
          /** D3-13: renk zamanlayıcısı tabanı (bölüm ya da işletme ayarı). */
          colorBase: readColorBase(a.colorBase) ?? cfg.settings.colorBase,
          fixtures: readFixtures(a.fixtures),
          tables: a.tables.map((t) => {
            const open = byTable.get(t.id) ?? [];
            return {
              id: t.id, name: t.name, shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation, seats: t.seats,
              dirtyAt: t.dirtyAt,
              state: tableState(open, t.dirtyAt),
              minutesOpen: minutesOpen(open, now),
              tickets: open,
              /** Masanın 3 saat içindeki ya da geciken rezervasyonu. */
              reservation: reservations.get(t.id) ?? null,
            };
          }),
        })),
        /** Masasız açık adisyonlar (hızlı satışta bekletilenler). */
        quickTickets: quick,
        /** Mesaiden çıkmış, açık adisyonu kalmış garsonlar; yalnız devredebilen kişiye. */
        ...(assigns ? { leftWaiters: await leftWaiters(tx, ctx.accountId, tickets, new Date(now)) } : {}),
      };
    });
    const { swept, ...view } = res;
    if (swept) this.events.publish(ctx.branchId, { type: 'floor' });
    return view;
  }

  /** Masayı temizlendi yap ("temizlenecek" → boş). */
  async cleanTable(ctx: StaffCtx, tableId: string) {
    await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await tx.posTable.findUnique({ where: { id: tableId }, select: { branchId: true, archivedAt: true } });
      if (!t || t.branchId !== ctx.branchId || t.archivedAt) throw new NotFoundException('Masa bulunamadı.');
      await tx.posTable.update({ where: { id: tableId }, data: { dirtyAt: null } });
    });
    this.events.publish(ctx.branchId, { type: 'floor', tableId });
    return { ok: true };
  }

  /** Tükendi işaretle / kaldır (POS_STOCK_OUT); bütün terminallere `menu` olayı gider. */
  async stockOut(ctx: StaffCtx, dto: StockOutDto) {
    if (!ctx.access.coversBranch('POS_STOCK_OUT', { id: ctx.branchId, businessId: ctx.businessId })) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_STOCK_OUT_NOT_ALLOWED', message: 'Tükendi işaretleme yetkiniz yok.' });
    }
    if (!!dto.menuItemId === !!dto.optionId) throw bad('POS_COMMAND_INVALID', tmsg('Ürün ya da seçenek seçin.'));
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      let name: string;
      if (dto.menuItemId) {
        const item = await tx.posMenuItem.findUnique({ where: { id: dto.menuItemId }, select: { businessId: true, name: true, saleUnit: true } });
        if (!item || item.businessId !== ctx.businessId) throw bad('POS_ITEM_NOT_FOUND', tmsg('Ürün bulunamadı.'));
        if (item.saleUnit !== 'KG' && dto.remaining != null && !Number.isInteger(dto.remaining))
          throw bad('POS_COMMAND_INVALID', tmsg('Kesirli miktar yalnız kilogramla satılan ürünlerde kullanılabilir.'));
        name = item.name;
      } else {
        const opt = await tx.posOption.findUnique({ where: { id: dto.optionId! }, select: { name: true, group: { select: { name: true, businessId: true } } } });
        if (!opt || opt.group.businessId !== ctx.businessId) throw bad('POS_OPTION_INVALID', tmsg('Seçenek bulunamadı.'));
        name = `${opt.group.name}: ${opt.name}`;
      }
      const where = dto.menuItemId ? { branchId: ctx.branchId, menuItemId: dto.menuItemId } : { branchId: ctx.branchId, optionId: dto.optionId! };
      // Kalan adet sayacı yalnız üründe (seçenek ikili).
      if (dto.optionId && dto.remaining !== undefined && dto.remaining !== null) throw bad('POS_COMMAND_INVALID', tmsg('Kalan adet yalnız üründe tutulur.'));
      const remaining = dto.out && dto.menuItemId ? (dto.remaining ?? null) : null;
      const existing = await tx.posStockOut.findFirst({ where });
      // P1: kapatma sebebi; verilmezse eskisi korunur.
      const reason = dto.out ? nextReason(existing?.reason, dto.reason) : null;
      // Aynı işaret iki terminalden aynı anda gelirse tekil dizin çakışması 500 olmasın: ON CONFLICT DO NOTHING.
      const created = dto.out && !existing ? await tx.posStockOut.createMany({ data: [{ accountId: ctx.accountId, ...where, name, ...counterFields(remaining), reason, setByMembershipId: ctx.membershipId, setByName: ctx.staffName }], skipDuplicates: true }) : null;
      // Elle yeniden işaretlemede kişi ve saat aynı işleme ait olsun. Satışla azalan sayaç bu bilgiyi değiştirmez.
      const updated = dto.out && existing && (counterState(existing).remaining !== remaining || readReason(existing.reason) !== reason) ? await tx.posStockOut.updateMany({ where: { id: existing.id, branchId: ctx.branchId }, data: { ...counterFields(remaining), reason, createdAt: new Date(), setByMembershipId: ctx.membershipId, setByName: ctx.staffName } }) : null;
      const removed = !dto.out && existing ? await tx.posStockOut.deleteMany({ where: { id: existing.id } }) : null;
      if (!created?.count && !removed?.count && !updated?.count) return { changed: false, name };
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: dto.out ? 'pos.stock_out' : 'pos.stock_back', entityType: dto.menuItemId ? 'PosMenuItem' : 'PosOption', entityId: dto.menuItemId ?? dto.optionId!, meta: { branchId: ctx.branchId, name, terminal: ctx.terminalName, ...(remaining !== null ? { remaining } : {}), ...(reason ? { reason } : {}) } });
      return { changed: true, name };
    });
    if (res.changed) this.events.publish(ctx.branchId, { type: 'menu' });
    return { ok: true, out: dto.out, name: res.name, remaining: dto.out && dto.menuItemId ? (dto.remaining ?? null) : null };
  }

  /** Şubenin tükendi listesi (kim, ne zaman). */
  stockOuts(ctx: StaffCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) =>
      (await tx.posStockOut.findMany({ where: { branchId: ctx.branchId }, orderBy: { createdAt: 'desc' } })).map((s) => ({ id: s.id, menuItemId: s.menuItemId, optionId: s.optionId, name: s.name, ...counterState(s), reason: readReason(s.reason), setByName: s.setByName, createdAt: s.createdAt })),
    );
  }
}
