/**
 * POS-6: mutfak ekranı (KDS), garsonun adisyon mutfak özeti ve hazırlama
 * süresi raporu.
 *
 * KDS yalnız cihaz anahtarıyla ve rolü "Mutfak ekranı" olan terminalden
 * açılır (personel oturumu istemez, Kardo'daki gibi). Kopukluğa dayanıklı
 * eşitleme (Kardo `K kod/C:302-351`): `GET state` her yanıtta artan bir
 * `cursor` ve sunucu saati döner; istemci kopukluktan sonra
 * `GET state?since=<cursor>` ile yalnız değişen siparişleri ve görünümden
 * çıkanların kimliklerini alır, elindekilerle silmeden birleştirir.
 *
 * Kalem durumunu iki istasyon aynı anda değiştirirse `version` ile iyimser
 * eşzamanlılık: yalnız biri geçiş yapar; aynı hedefe giden ikinci istek
 * 200 (değişmedi), farklı hedefe giden 409 `KDS_ITEM_CHANGED` + güncel kalem.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { onCommit } from '../../db/request-context';
import { PosAuthService, type StaffCtx, type TerminalCtx } from '../pos-auth.service';
import { OrdersService } from '../delivery/orders.service';
import { PosEventsService } from '../events.service';
import { PosPrintQueueService } from '../printing/print-queue.service';
import { DEFAULT_PRINT_SETTINGS } from '../printing/print-settings';
import { PosReceiptsService } from '../printing/receipts.service';
import { terminalSettings } from '../profiles.service';
import { ROLE_LABEL } from '../settings';
import { channelOf } from './board';
import { courseName, UNSKIP_WINDOW_MS } from './courses';
import { PosKitchenEventsService } from './kitchen-events.service';
import { PosKitchenService } from './kitchen.service';

// Serialize updates on marketplace items with cancellation intake. Lock the
// source rows before testing the flag so a concurrent stop cannot slip through.
async function marketplaceStops(tx:Tx,ctx:TerminalCtx,ids:string[],write=false) {
  if (!ids.length) return new Set<string>();
  const rows=await tx.$queryRaw<{ticketId:string;stopped:boolean}[]>(Prisma.sql`
    SELECT d.ticket_id AS "ticketId",
      (e.raw->>'source'='bridge-v1' AND e.raw->'remoteCancelled'='true'::jsonb) AS stopped
    FROM pos_deliveries d JOIN pos_external_orders e
      ON (e.account_id,e.branch_id,e.delivery_id)=(d.account_id,d.branch_id,d.id)
    WHERE d.account_id=${ctx.accountId}::uuid AND d.branch_id=${ctx.branchId}::uuid
      AND d.ticket_id=ANY(${[...new Set(ids)]}::uuid[])
    ORDER BY e.id ${write ? Prisma.sql`FOR SHARE OF e` : Prisma.empty}`);
  const stopped=new Set(rows.filter(r=>r.stopped).map(r=>r.ticketId));
  if(write && stopped.size) throw new ConflictException({statusCode:409,code:'KDS_PLATFORM_CANCELLED',
    message:'Platform iptali var. Hazırlığı durdurun ve kasa ile kontrol edin.'});
  return stopped;
}

export const KDS_STATUSES = ['SENT', 'PREPARING', 'READY', 'SERVED'] as const;
export type KdsStatus = (typeof KDS_STATUSES)[number];

/** İzin verilen geçişler (HELD ve VOIDED KDS'ten değişmez). */
const TRANSITIONS: Record<string, KdsStatus[]> = {
  SENT: ['PREPARING', 'READY', 'SERVED'],
  PREPARING: ['SENT', 'READY', 'SERVED'],
  READY: ['SENT', 'PREPARING', 'SERVED'],
  SERVED: ['READY'],
};

/** Eşitlemede saat kayması ve uçuştaki işlemler için geriye pay. */
const SINCE_SLACK_MS = 5_000;
/** KDS'in baktığı pencere. */
const WINDOW_MS = 24 * 3600_000;
const DONE_WINDOW_MS = 12 * 3600_000;
const NOTIFY_WINDOW_MS = 30 * 60_000;

const ORDER_INCLUDE = { items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } satisfies Prisma.PosKitchenOrderInclude;
type OrderRow = Prisma.PosKitchenOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;
type ItemRow = OrderRow['items'][number];

const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

let lastCursor = 0;
/** Artan eşitleme imleci (ms; aynı ms'de iki istek de farklı imleç alır). */
function nextCursor(now = Date.now()) {
  lastCursor = Math.max(now, lastCursor + 1);
  return lastCursor;
}

/** Kalemin durum değişikliğinde yazılan alanlar. */
function statusData(to: KdsStatus, from: string, by: string, now: Date, startedAt: Date | null): Prisma.PosKitchenItemUpdateManyMutationInput {
  switch (to) {
    case 'PREPARING':
      return { status: to, startedAt: startedAt ?? now, readyAt: null, readyByName: null };
    case 'READY':
      return { status: to, startedAt: startedAt ?? now, readyAt: now, readyByName: by, servedAt: null, servedByName: null };
    case 'SERVED':
      return { status: to, servedAt: now, servedByName: by, ...(from !== 'READY' ? { readyAt: now, readyByName: by, startedAt: startedAt ?? now } : {}) };
    case 'SENT':
      return { status: to, startedAt: null, readyAt: null, readyByName: null };
  }
}

export function itemView(i: ItemRow) {
  return {
    id: i.id,
    orderId: i.orderId,
    lineId: i.lineId,
    parentLineId: i.parentLineId,
    stationId: i.stationId,
    menuItemId: i.menuItemId,
    name: i.name,
    quantity: Number(i.quantity),
    detail: (i.detail ?? []) as unknown[],
    note: i.note,
    course: i.course,
    status: i.status,
    version: i.version,
    sentAt: i.sentAt,
    startedAt: i.startedAt,
    readyAt: i.readyAt,
    servedAt: i.servedAt,
    voidedAt: i.voidedAt,
    voidReason: i.voidReason,
    readyByName: i.readyByName,
    servedByName: i.servedByName,
    changeNote: i.changeNote,
    changedAt: i.changedAt,
    recallCount: i.recallCount,
  };
}

@Injectable()
export class PosKdsService {
  constructor(
    private readonly db: PrismaService,
    private readonly auth: PosAuthService,
    private readonly kitchen: PosKitchenService,
    private readonly events: PosKitchenEventsService,
    private readonly queue: PosPrintQueueService,
    private readonly receipts: PosReceiptsService,
    private readonly terminals: PosEventsService,
    private readonly orders: OrdersService,
  ) {}

  /** Cihaz anahtarı + rol: yalnız "Mutfak ekranı" (403 TERMINAL_ROLE). */
  async kdsCtx(authorization: unknown, write = false): Promise<TerminalCtx> {
    const ctx = await this.auth.terminal(authorization, { write });
    const role = await this.db.run({ accountId: ctx.accountId }, async (tx) => (await terminalSettings(tx, ctx.terminalId)).role);
    if (role !== 'KDS') throw new ForbiddenException({ statusCode: 403, code: 'TERMINAL_ROLE', role, message: tmsg('Bu terminal "{rol}" olarak ayarlı; mutfak ekranı açılamaz. Mutfak için panelden ayrı bir terminal ekleyin.', { rol: ROLE_LABEL[role] }) });
    return ctx;
  }

  private async stations(tx: Tx, ctx: TerminalCtx) {
    return tx.posStation.findMany({
      where: { businessId: ctx.businessId, archivedAt: null, OR: [{ branchId: null }, { branchId: ctx.branchId }] },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, kind: true, color: true, targetMinutes: true, warnMinutes: true, isDefault: true },
    });
  }

  private orderView(o: OrderRow, target: { warn: number; late: number }, names: string[], now: Date) {
    const working = o.items.filter((i) => i.status === 'SENT' || i.status === 'PREPARING');
    const start = working.length ? Math.min(...working.map((i) => (i.sentAt ?? o.sentAt).getTime())) : null;
    const ageSec = start ? Math.max(0, Math.round((now.getTime() - start) / 1000)) : null;
    return {
      id: o.id,
      ticketId: o.ticketId,
      ticketNumber: o.ticketNumber,
      callNumber: o.callNumber,
      number: o.callNumber || String(o.ticketNumber),
      tableName: o.tableName,
      orderType: o.orderType,
      channel: channelOf(o.orderType, !!o.tableName),
      waiterName: o.waiterName,
      guestCount: o.guestCount,
      ticketNote: o.ticketNote,
      course: o.course,
      courseName: courseName(o.course, names),
      kind: o.kind,
      status: o.status,
      stationId: o.stationId,
      sentAt: o.sentAt,
      sentByName: o.sentByName,
      completedAt: o.completedAt,
      /** Bekleyen kalemlerin en eskisinden beri geçen süre (sn); iş kalmadıysa null. */
      ageSec,
      urgency: ageSec === null ? null : ageSec >= target.late * 60 ? 'LATE' : ageSec >= target.warn * 60 ? 'WARN' : 'OK',
      voided: o.status === 'VOIDED',
      items: o.items.filter((i) => i.status !== 'HELD').map(itemView),
    };
  }

  /** Sipariş KDS'in hangi görünümünde: etkin (mutfakta iş var), bitmiş ya da hiçbiri (yalnız bekleyen marş). */
  private viewOf(o: OrderRow): 'active' | 'done' | null {
    const visible = o.items.filter((i) => i.status !== 'HELD');
    if (!visible.length) return null;
    if (o.status === 'OPEN' && visible.some((i) => i.status === 'SENT' || i.status === 'PREPARING')) return 'active';
    return 'done';
  }

  /**
   * KDS durumu. `view`: active (varsayılan) ya da done. `since` verilirse
   * yalnız o imleçten sonra değişen siparişler (`orders`) ve görünümden
   * çıkanlar (`removed`) döner; istemci silmeden birleştirir.
   */
  async state(ctx: TerminalCtx, q: { stationId?: string; view?: 'active' | 'done'; since?: number }) {
    const view = q.view === 'done' ? 'done' : 'active';
    const now = new Date();
    const cursor = nextCursor(now.getTime());
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const stations = await this.stations(tx, ctx);
      const station = q.stationId ? stations.find((s) => s.id === q.stationId) : null;
      if (q.stationId && !station) throw new NotFoundException({ statusCode: 404, code: 'KDS_STATION_NOT_FOUND', message: 'İstasyon bulunamadı.' });
      const target = station ? { warn: station.warnMinutes, late: station.targetMinutes } : { warn: 5, late: 10 };
      const names = { ...DEFAULT_PRINT_SETTINGS, ...(await this.receipts.printSettings(tx, ctx.businessId)).values }.courseNames;
      const base: Prisma.PosKitchenOrderWhereInput = { branchId: ctx.branchId, sentAt: { gte: new Date(now.getTime() - WINDOW_MS) }, ...(station ? { stationId: station.id } : {}) };
      const counters = {
        active: await tx.posKitchenOrder.count({ where: { ...base, status: 'OPEN', items: { some: { status: { in: ['SENT', 'PREPARING'] } } } } }),
        done: await tx.posKitchenOrder.count({ where: { ...base, status: { in: ['DONE', 'VOIDED'] }, completedAt: { gte: new Date(now.getTime() - DONE_WINDOW_MS) } } }),
      };
      let orders: OrderRow[];
      let removed: string[] | undefined;
      if (q.since) {
        const after = new Date(q.since - SINCE_SLACK_MS);
        const changed = await tx.posKitchenOrder.findMany({ where: { ...base, OR: [{ updatedAt: { gt: after } }, { items: { some: { updatedAt: { gt: after } } } }] }, include: ORDER_INCLUDE });
        orders = changed.filter((o) => this.viewOf(o) === view);
        removed = changed.filter((o) => this.viewOf(o) !== view).map((o) => o.id);
        // Silinen (boşalıp kaldırılan) siparişler değişen listede görünmez; istemci kendi listesinde bulamadığını bilir.
      } else if (view === 'active') {
        orders = await tx.posKitchenOrder.findMany({ where: { ...base, status: 'OPEN', items: { some: { status: { in: ['SENT', 'PREPARING'] } } } }, include: ORDER_INCLUDE, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], take: 200 });
      } else {
        orders = await tx.posKitchenOrder.findMany({ where: { ...base, status: { in: ['DONE', 'VOIDED'] }, completedAt: { gte: new Date(now.getTime() - DONE_WINDOW_MS) } }, include: ORDER_INCLUDE, orderBy: [{ completedAt: 'desc' }, { id: 'asc' }], take: 100 });
      }
      // Toplu eklenen satırların zamanı aynı olabilir. UUID sırası yerine
      // adisyondaki ürün sırası kullanılır.
      if (orders.some(o => o.items.length > 1)) {
        const lines = await tx.posTicketLine.findMany({
          where: { id: { in: orders.flatMap(o => o.items.map(i => i.lineId)) } },
          select: { id: true, sortOrder: true },
        });
        const index = new Map(lines.map(l => [l.id, l.sortOrder]));
        for (const o of orders) o.items.sort((a, b) => (index.get(a.lineId) ?? 0) - (index.get(b.lineId) ?? 0));
      }
      // Bekleyen marşlar: kart değil ipucu ("2. marş bekliyor").
      const held = await tx.posKitchenItem.findMany({ where: { branchId: ctx.branchId, status: 'HELD', createdAt: { gte: new Date(now.getTime() - WINDOW_MS) }, ...(station ? { stationId: station.id } : {}) }, select: { ticketId: true, course: true, quantity: true, name: true, order: { select: { ticketNumber: true, tableName: true, callNumber: true } } } });
      const courseRows = held.length ? await tx.posTicketCourse.findMany({ where: { ticketId: { in: [...new Set(held.map((h) => h.ticketId))] } } }) : [];
      const heldMap = new Map<string, { ticketId: string; ticketNumber: number; tableName: string | null; course: number | null; courseName: string | null; status: string; items: { name: string; quantity: number }[] }>();
      const open = new Set(held.length ? (await tx.posTicket.findMany({
        where: { branchId: ctx.branchId, id: { in: [...new Set(held.map(h => h.ticketId))] }, status: 'OPEN' },
        select: { id: true },
      })).map(t => t.id) : []);
      for (const h of held) {
        if (!open.has(h.ticketId)) continue;
        const key = `${h.ticketId}:${h.course}`;
        const g = heldMap.get(key) ?? { ticketId: h.ticketId, ticketNumber: h.order.ticketNumber, tableName: h.order.tableName, course: h.course, courseName: courseName(h.course, names), status: courseRows.find((c) => c.ticketId === h.ticketId && c.number === h.course)?.status ?? 'HELD', items: [] };
        g.items.push({ name: h.name, quantity: Number(h.quantity) });
        heldMap.set(key, g);
      }
      // Bildirimler: son yarım saatte iptal ve değişiklikler (en çok 50).
      const changes = await tx.posKitchenItem.findMany({
        where: { branchId: ctx.branchId, changedAt: { gte: new Date(now.getTime() - NOTIFY_WINDOW_MS) }, ...(station ? { stationId: station.id } : {}) },
        orderBy: { changedAt: 'desc' },
        take: 50,
        select: { id: true, orderId: true, name: true, quantity: true, status: true, changeNote: true, changedAt: true, voidReason: true, order: { select: { ticketNumber: true, tableName: true, callNumber: true } } },
      });
      const stopped=await marketplaceStops(tx,ctx,orders.map(o=>o.ticketId));
      return {
        serverNow: now.toISOString(),
        cursor,
        view,
        ...(q.since ? { since: q.since, partial: true } : { partial: false }),
        station: station ?? null,
        stations,
        screens: await tx.posPrinter.findMany({
          where: { branchId: ctx.branchId, archivedAt: null, kind: 'KDS' },
          select: { id: true, name: true, stationId: true }, orderBy: { sortOrder: 'asc' },
        }),
        bell: (await terminalSettings(tx, ctx.terminalId)).settings.orderBell,
        counters,
        orders: orders.map((o) => ({...this.orderView(o, target, names, now),
          ...(stopped.has(o.ticketId)?{remoteCancelled:true}:{})})),
        ...(removed ? { removed } : {}),
        heldCourses: [...heldMap.values()],
        notifications: changes.map((c) => ({
          itemId: c.id,
          orderId: c.orderId,
          kind: c.status === 'VOIDED' ? 'VOID' : 'CHANGE',
          name: c.name,
          quantity: Number(c.quantity),
          note: c.changeNote,
          reason: c.voidReason,
          ticketNumber: c.order.ticketNumber,
          number: c.order.callNumber || String(c.order.ticketNumber),
          tableName: c.order.tableName,
          at: c.changedAt,
        })),
      };
    });
  }

  /** Kalem durumu (iyimser eşzamanlılık). */
  async setStatus(ctx: TerminalCtx, id: string, dto: { status: KdsStatus; version: number }) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const item = await tx.posKitchenItem.findUnique({ where: { id } });
      if (!item || item.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'KDS_ITEM_NOT_FOUND', message: 'Kalem bulunamadı.' });
      await marketplaceStops(tx,ctx,[item.ticketId],true);
      if (item.status === dto.status) return { item, changed: false };
      if (item.version !== dto.version) throw this.changedError(item);
      if (!TRANSITIONS[item.status]?.includes(dto.status)) {
        throw new ConflictException({ statusCode: 409, code: item.status === 'VOIDED' ? 'KDS_ITEM_VOIDED' : 'KDS_TRANSITION_INVALID', message: item.status === 'VOIDED' ? 'Bu kalem iptal edildi.' : 'Bu kalem bu duruma geçemez.', item: itemView(item) });
      }
      const now = new Date();
      const done = await tx.posKitchenItem.updateMany({ where: { id, version: dto.version, status: item.status }, data: { ...statusData(dto.status, item.status, ctx.terminalName, now, item.startedAt), version: { increment: 1 } } });
      if (!done.count) {
        const cur = await tx.posKitchenItem.findUniqueOrThrow({ where: { id } });
        if (cur.status === dto.status) return { item: cur, changed: false };
        throw this.changedError(cur);
      }
      await this.kitchen.recomputeOrders(tx, [item.orderId], now);
      const fresh = await tx.posKitchenItem.findUniqueOrThrow({ where: { id } });
      await this.afterStatus(tx, ctx, [fresh], [item]);
      return { item: fresh, changed: true };
    });
    return { item: itemView(res.item), changed: res.changed };
  }

  private changedError(item: ItemRow) {
    return new ConflictException({ statusCode: 409, code: 'KDS_ITEM_CHANGED', message: 'Kalem başka bir ekranda değişti; güncel hali yüklendi.', item: itemView(item) });
  }

  /** Toplu işaretleme ("tümü hazır"): kalemler ya da siparişin bütün kalemleri. */
  async bulk(ctx: TerminalCtx, dto: { itemIds?: string[]; orderId?: string; status: 'READY' | 'PREPARING' | 'SERVED' }) {
    if (!dto.itemIds?.length && !dto.orderId) throw bad('POS_COMMAND_INVALID', tmsg('Kalemleri ya da siparişi seçin.'));
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const items = await tx.posKitchenItem.findMany({ where: { branchId: ctx.branchId, ...(dto.orderId ? { orderId: dto.orderId } : { id: { in: dto.itemIds } }) } });
      if (!items.length) throw new NotFoundException({ statusCode: 404, code: 'KDS_ITEM_NOT_FOUND', message: 'Kalem bulunamadı.' });
      const now = new Date();
      await marketplaceStops(tx,ctx,items.map(i=>i.ticketId),true);
      const moved: string[] = [];
      for (const it of items) {
        if (it.status === dto.status || !TRANSITIONS[it.status]?.includes(dto.status)) continue;
        const done = await tx.posKitchenItem.updateMany({ where: { id: it.id, version: it.version }, data: { ...statusData(dto.status, it.status, ctx.terminalName, now, it.startedAt), version: { increment: 1 } } });
        if (done.count) moved.push(it.id);
      }
      await this.kitchen.recomputeOrders(tx, [...new Set(items.map((i) => i.orderId))], now);
      const fresh = await tx.posKitchenItem.findMany({ where: { id: { in: items.map((i) => i.id) } }, orderBy: { createdAt: 'asc' } });
      if (moved.length) await this.afterStatus(tx, ctx, fresh.filter((i) => moved.includes(i.id)), items.filter((i) => moved.includes(i.id)));
      return { updated: moved.length, items: fresh.map(itemView) };
    });
  }

  /** Geri çağır: hazır kalemler yeniden hazırlanıyor (sayaç artar). */
  async recall(ctx: TerminalCtx, orderId: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const order = await tx.posKitchenOrder.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
      if (!order || order.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'KDS_ORDER_NOT_FOUND', message: 'Sipariş bulunamadı.' });
      await marketplaceStops(tx,ctx,[order.ticketId],true);
      const ready = order.items.filter((i) => i.status === 'READY' || i.status === 'SERVED');
      if (!ready.length) throw new ConflictException({ statusCode: 409, code: 'KDS_NOTHING_TO_RECALL', message: 'Geri çağrılacak hazır kalem yok.' });
      const now = new Date();
      await tx.posKitchenItem.updateMany({ where: { id: { in: ready.map((i) => i.id) } }, data: { status: 'PREPARING', readyAt: null, readyByName: null, servedAt: null, servedByName: null, recallCount: { increment: 1 }, version: { increment: 1 } } });
      await this.kitchen.recomputeOrders(tx, [order.id], now);
      const fresh = await tx.posKitchenOrder.findUniqueOrThrow({ where: { id: orderId }, include: ORDER_INCLUDE });
      this.publish(ctx.branchId, fresh.ticketId, [fresh.id], [fresh.stationId], 'RECALL');
      if (ready.some((i) => i.status === 'READY')) this.publishReady(ctx.branchId, order.ticketId);
      return { order: { id: fresh.id, status: fresh.status, items: fresh.items.map(itemView) } };
    });
  }

  /**
   * Gün sonu alındı: `until` anından önce kapanmış hesapların bekleyen kartları
   * tamamlanır. Açık masa ve teslim edilmemiş (ileri tarihli dahil) paket
   * siparişi kalır. Hazır olma anı bilinmediği için `readyAt` boş bırakılır;
   * hazırlama süresi raporu bu kalemleri saymaz. O an mutfakta değişen kalem
   * beklenmez, elle yapılan işlem geçerlidir.
   */
  async completeClosed(accountId: string, branchId: string, until: Date) {
    await this.db.run({ accountId }, async (tx) => {
      const now = new Date();
      const items = await tx.$queryRaw<{ id: string; orderId: string; stationId: string | null }[]>(Prisma.sql`
        SELECT i.id, i.order_id AS "orderId", i.station_id AS "stationId"
        FROM pos_kitchen_items i
        JOIN pos_kitchen_orders o ON o.id = i.order_id
        JOIN pos_tickets t ON t.id = i.ticket_id AND t.branch_id = i.branch_id
        WHERE i.branch_id = ${branchId}::uuid AND i.status IN ('SENT', 'PREPARING')
          AND o.sent_at >= ${new Date(now.getTime() - WINDOW_MS)}
          AND t.status IN ('PAID', 'CANCELLED') AND t.closed_at < ${until}
          AND NOT EXISTS (SELECT FROM pos_deliveries d WHERE d.account_id = t.account_id AND d.ticket_id = t.id
            AND d.status NOT IN ('DELIVERED', 'FAILED', 'REJECTED', 'CANCELLED'))
        FOR UPDATE OF i SKIP LOCKED`);
      if (!items.length) return;
      await tx.posKitchenItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { status: 'SERVED', servedAt: now, servedByName: 'Gün sonu', version: { increment: 1 } } });
      const orderIds = [...new Set(items.map((i) => i.orderId))];
      await this.kitchen.recomputeOrders(tx, orderIds, now);
      this.publish(branchId, null, orderIds, [...new Set(items.map((i) => i.stationId))], 'STATUS');
    });
  }

  private publish(branchId: string, ticketId: string | null, orderIds: string[], stationIds: (string | null)[], reason: string) {
    onCommit(() => this.events.publish(branchId, { type: 'kitchen', ticketId, orderIds, stationIds, reason }));
  }

  /** Masa kartındaki "Hazır" yazısı değişti: masa planı yenilenir. */
  private publishReady(branchId: string, ticketId: string) {
    onCommit(() => this.terminals.publish(branchId, { type: 'floor', ticketId }));
  }

  /** Durum değişiminden sonra: yayın, paket siparişinin durumu ve "marş hazır" (yalnız garson terminallerine). */
  private async afterStatus(tx: Tx, ctx: TerminalCtx, items: ItemRow[], before: ItemRow[]) {
    const byTicket = new Map<string, ItemRow[]>();
    for (const i of items) byTicket.set(i.ticketId, [...(byTicket.get(i.ticketId) ?? []), i]);
    for (const [ticketId, rows] of byTicket) this.publish(ctx.branchId, ticketId, [...new Set(rows.map((r) => r.orderId))], [...new Set(rows.map((r) => r.stationId))], 'STATUS');
    for (const ticketId of new Set([...before, ...items].filter((i) => i.status === 'READY').map((i) => i.ticketId))) this.publishReady(ctx.branchId, ticketId);
    const done = [...new Set(items.filter((i) => i.status === 'READY' || i.status === 'SERVED').map((i) => i.ticketId))];
    if (done.length) {
      // Platforma bildirim gidebilir: mutfağın işlemi beklemez, bildirim gitmezse sipariş kasadaki düğmeyle ilerler.
      const deliveries = await tx.posDelivery.findMany({ where: { branchId: ctx.branchId, ticketId: { in: done }, status: 'ACCEPTED' }, select: { id: true } });
      for (const { id } of deliveries) onCommit(() => this.orders.kitchenReady(ctx, id));
    }
    const readyCourses = items.filter((i) => i.status === 'READY' && i.course !== null);
    if (!readyCourses.length) return;
    const values = { ...DEFAULT_PRINT_SETTINGS, ...(await this.receipts.printSettings(tx, ctx.businessId)).values };
    if (!values.coursesEnabled) return;
    for (const key of new Set(readyCourses.map((i) => `${i.ticketId}|${i.course}`))) {
      const [ticketId, c] = key.split('|');
      const course = Number(c);
      const pending = await tx.posKitchenItem.count({ where: { ticketId, course, status: { in: ['HELD', 'SENT', 'PREPARING'] } } });
      if (pending) continue;
      const t = await tx.posTicket.findUnique({ where: { id: ticketId }, select: { id: true, number: true, tableId: true, table: { select: { name: true } } } });
      if (!t) continue;
      const data = { ticketId: t.id, ticketNumber: t.number, tableId: t.tableId, tableName: t.table?.name ?? null, course, courseName: courseName(course, values.courseNames) };
      onCommit(() => this.events.publish(ctx.branchId, { type: 'course_ready', ticketId: t.id, data }));
    }
  }

  /** Garsonun adisyon mutfak özeti: kalem durumu, marşlar, zil numarası, yazdırma rozeti. */
  async ticketKitchen(ctx: StaffCtx, ticketId: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await tx.posTicket.findUnique({ where: { id: ticketId }, select: { id: true, branchId: true, number: true, callNumber: true, billPrintedAt: true, lines: { where: { removedAt: null, OR: [{ parentLineId: null }, { kind: 'COMPONENT' }] }, orderBy: [{ course: { sort: 'asc', nulls: 'first' } }, { sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, parentLineId: true, name: true, quantity: true, course: true, sentAt: true } } } });
      if (!t || t.branchId !== ctx.branchId) throw new NotFoundException('Adisyon bulunamadı.');
      const values = { ...DEFAULT_PRINT_SETTINGS, ...(await this.receipts.printSettings(tx, ctx.businessId)).values };
      const ids = t.lines.map((l) => l.id);
      const items = ids.length ? await tx.posKitchenItem.findMany({ where: { OR: [{ lineId: { in: ids } }, { parentLineId: { in: ids } }] }, orderBy: { createdAt: 'asc' } }) : [];
      const stations = new Map((await tx.posStation.findMany({ where: { businessId: ctx.businessId }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
      const courses = await tx.posTicketCourse.findMany({ where: { ticketId }, orderBy: { number: 'asc' } });
      const now = Date.now();
      const summary = (rows: ItemRow[]) => {
        const live = rows.filter((r) => r.status !== 'VOIDED');
        if (!live.length) return rows.length ? 'VOIDED' : null;
        for (const s of ['HELD', 'SENT', 'PREPARING']) if (live.some((r) => r.status === s) && live.every((r) => r.status === s)) return s;
        if (live.every((r) => r.status === 'SERVED')) return 'SERVED';
        if (live.every((r) => r.status === 'READY' || r.status === 'SERVED')) return 'READY';
        if (live.some((r) => r.status === 'HELD')) return 'HELD';
        return 'PREPARING';
      };
      return {
        ticketId: t.id,
        callNumber: t.callNumber,
        callNumberMode: values.callNumberMode,
        billPrintedAt: t.billPrintedAt,
        coursesEnabled: values.coursesEnabled,
        splitSetComponents: values.splitSetComponents,
        courseNames: values.courseNames,
        lines: t.lines.map((l) => {
          const rows = items.filter((i) => i.lineId === l.id || i.parentLineId === l.id);
          return {
            parentLineId: l.parentLineId,
            lineId: l.id,
            name: l.name,
            quantity: Number(l.quantity),
            course: l.course,
            sent: !!l.sentAt,
            status: summary(rows),
            items: rows.map((i) => ({ id: i.id, name: i.name, stationId: i.stationId, stationName: i.stationId ? (stations.get(i.stationId) ?? null) : null, status: i.status, readyAt: i.readyAt, servedAt: i.servedAt })),
          };
        }),
        courses: courses.map((c) => ({
          number: c.number,
          name: courseName(c.number, values.courseNames),
          status: c.status,
          firedAt: c.firedAt,
          firedByName: c.firedByName,
          skippedAt: c.skippedAt,
          /** "Atla"yı geri alma son anı. */
          unskipUntil: c.status === 'SKIPPED' && c.skippedAt && c.skippedAt.getTime() + UNSKIP_WINDOW_MS > now ? new Date(c.skippedAt.getTime() + UNSKIP_WINDOW_MS) : null,
          pending: items.filter((i) => i.course === c.number && i.status === 'HELD').length,
          ready: items.some((i) => i.course === c.number && i.status !== 'VOIDED') && items.filter((i) => i.course === c.number && i.status !== 'VOIDED').every((i) => i.status === 'READY' || i.status === 'SERVED'),
        })),
        print: await this.queue.ticketStatus(tx, t.id),
      };
    });
  }

  /** Hazırlama süresi raporu: ürün ve istasyon başına ortalama (gönderim → hazır), gecikme sayısı. */
  async report(access: Access, q: { from?: string; to?: string; branchId?: string }) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 7 * 24 * 3600_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw bad('POS_RANGE_INVALID', tmsg('Tarih aralığı geçersiz.'));
    return this.db.run(access, async (tx) => {
      const branches = await tx.branch.findMany({ where: { ...(q.branchId ? { id: q.branchId } : {}) }, select: { id: true, businessId: true, name: true } });
      const allowed = branches.filter((b) => access.coversBranch('POS_MANAGE', b) || access.coversBranch('SALES_VIEW', b));
      if (q.branchId && !allowed.length) throw new ForbiddenException('Bu şubenin mutfak raporunu görme yetkiniz yok.');
      if (!allowed.length) return { from, to, products: [], stations: [], total: { count: 0, avgPrepSec: null, late: 0 } };
      const items = await tx.posKitchenItem.findMany({
        where: { branchId: { in: allowed.map((b) => b.id) }, status: { in: ['READY', 'SERVED'] }, readyAt: { gte: from, lte: to }, sentAt: { not: null } },
        select: { menuItemId: true, name: true, stationId: true, sentAt: true, readyAt: true },
      });
      const stations = await tx.posStation.findMany({ where: { businessId: { in: [...new Set(allowed.map((b) => b.businessId))] } }, select: { id: true, name: true, targetMinutes: true } });
      const st = new Map(stations.map((s) => [s.id, s]));
      type Acc = { count: number; sum: number; late: number; max: number };
      const add = (m: Map<string, Acc & { label: string; extra?: object }>, key: string, label: string, sec: number, late: boolean, extra?: object) => {
        const a = m.get(key) ?? { label, count: 0, sum: 0, late: 0, max: 0, extra };
        a.count++;
        a.sum += sec;
        a.max = Math.max(a.max, sec);
        if (late) a.late++;
        m.set(key, a);
      };
      const products = new Map<string, Acc & { label: string; extra?: object }>();
      const byStation = new Map<string, Acc & { label: string; extra?: object }>();
      let total = { count: 0, sum: 0, late: 0 };
      for (const i of items) {
        const sec = Math.max(0, Math.round((i.readyAt!.getTime() - i.sentAt!.getTime()) / 1000));
        const s = i.stationId ? st.get(i.stationId) : undefined;
        const late = !!s && sec > s.targetMinutes * 60;
        add(products, i.menuItemId ?? `ad:${i.name}`, i.name, sec, late, { menuItemId: i.menuItemId });
        add(byStation, i.stationId ?? 'none', s?.name ?? 'İstasyonsuz', sec, late, { stationId: i.stationId, targetMinutes: s?.targetMinutes ?? null });
        total = { count: total.count + 1, sum: total.sum + sec, late: total.late + (late ? 1 : 0) };
      }
      const out = (m: Map<string, Acc & { label: string; extra?: object }>) =>
        [...m.values()].map((a) => ({ name: a.label, ...a.extra, count: a.count, avgPrepSec: Math.round(a.sum / a.count), maxPrepSec: a.max, late: a.late })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'));
      return { from, to, products: out(products), stations: out(byStation), total: { count: total.count, avgPrepSec: total.count ? Math.round(total.sum / total.count) : null, late: total.late } };
    });
  }
}
