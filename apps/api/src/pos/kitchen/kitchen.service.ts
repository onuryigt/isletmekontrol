/**
 * POS-6: mutfak (docs/pos-6.md). Adisyon komutlarına iki yerden bağlanır
 * (kitchen-hook.ts):
 *
 *  - Kanca (`setKitchenHook`): her komut kaydedildikten sonra ve düzenleme
 *    oturumu kapanınca AYNI İŞLEMDE çalışır. Kayda geçen kalemleri mutfağa
 *    gönderir (istasyon yönlendirmesi + marş), iptal/zayi edilen gönderilmiş
 *    kalemin mutfak kalemini iptal eder, adet ve not değişikliğini işaretler,
 *    masa taşıma / birleştirme / kalem taşıma fişini, ödemede (hızlı satış)
 *    gönderimi ve kapanış fişini kuyruğa yazar.
 *  - Komut çalıştırıcı (`setKitchenCommandRunner`): SEND, ASSIGN_COURSE,
 *    FIRE_COURSE, SKIP_COURSE, UNSKIP_COURSE, RESEND, PRINT_BILL,
 *    SET_CALL_NUMBER, MARK_SERVED. Bu komutların işi burada biter; kanca
 *    bunlar için yalnız genel denetimi (adet/not) yapar.
 *
 * Yazdırma işleri `PosPrintQueueService.enqueue` ile işlemin içinde açılır
 * (`dedupeKey` = `<clientOpId|gönderim>:<yazıcı>:<tür>`; yeniden oynatmada
 * iş çoğalmaz). Canlı yayın işlem kaydedilince (`onCommit`).
 */
import { BadRequestException, ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { hiddenOptions } from '../option-print';
import type { Tx } from '../../db/prisma.service';
import { i18nOf } from '../catalog-extras';
import { CALL_NUMBER, callNumberClash } from '../call-number';
import { onCommit } from '../../db/request-context';
import { billPrinter, paymentDrawerEnabled } from '../printing/terminal-print';
import { openDrawerForPayment } from '../printing/drawer.service';
import { setBarcodeHandler } from '../printing/bridge.service';
import { PosPrintQueueService } from '../printing/print-queue.service';
import { DEFAULT_PRINT_SETTINGS, targetsFor, type PrintSettingsValues } from '../printing/print-settings';
import type { KitchenReceiptData, PrintChannel, PrintEvent, PrintRule, ReceiptDetail, ReceiptKind } from '../printing/print-types';
import { PosReceiptsService } from '../printing/receipts.service';
import { channelOf } from './board';
import { checkSkip, checkUnskip, courseName, CourseError, firePlan, sendPlan } from './courses';
import { KITCHEN_COMMANDS, setKitchenCommandRunner, setKitchenHook, type KitchenCommandArgs, type KitchenHookArgs, type KitchenActor } from './kitchen-hook';
import { notifyTerminals } from './kitchen-notifications';
import { PosKitchenEventsService } from './kitchen-events.service';
import { centerStations } from '../revenue-centers/center-stations';
import { destinationsFor, orderGroupKey, routeUnits, type RouteContext, type RouteLine } from './kitchen-routing';
import { tmsg } from '../../i18n/msg';

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });

/** Mutfakta hâlâ işi süren kalem durumları. */
export const OPEN_ITEM_STATUSES = ['SENT', 'PREPARING', 'READY'];

const TICKET_SELECT = {
  id: true,
  number: true,
  status: true,
  tableId: true,
  revenueCenterId: true,
  orderType: true,
  typeName: true,
  channel: true,
  callNumber: true,
  waiterName: true,
  guestCount: true,
  serviceChargeType: true,
  ticketNote: true,
  billRequestedAt: true,
  table: { select: { name: true, area: { select: { name: true } } } },
} satisfies Prisma.PosTicketSelect;
type TicketHead = Prisma.PosTicketGetPayload<{ select: typeof TICKET_SELECT }>;
type LineRow = Prisma.PosTicketLineGetPayload<object>;
type ItemRow = Prisma.PosKitchenItemGetPayload<object>;
type PrinterRow = Prisma.PosPrinterGetPayload<object>;
type StationRow = Prisma.PosStationGetPayload<object>;

type PrintKind = KitchenReceiptData['kind'];
interface PrintItem {
  menuItemId?: string | null;
  name: string;
  quantity: number;
  detail: ReceiptDetail[];
  note?: string | null;
  delta?: number | null;
  course?: number | null;
}
/** Bir istasyon (ya da doğrudan yazıcı) parçasının basılacak kalemleri. */
interface PrintBatch {
  event?: PrintEvent;
  kind: PrintKind;
  orderId: string | null;
  stationId: string | null;
  printerIds: string[];
  items: PrintItem[];
  reason?: string | null;
  fromTableName?: string | null;
}

/**
 * Ürün başına fişte kasanın bastığı parçalar. Ürünü ve adedi aynı olan parçaların bir bölümü
 * basıldıysa hangisi olduğu bilinemez (notları farklı olabilir): hepsi yeniden basılır.
 */
function locallyPrintedParts(local: Set<string>, printerId: string, items: PrintItem[]): Set<PrintItem> {
  const same = new Map<string, PrintItem[]>();
  for (const i of items) {
    if (!i.menuItemId) continue;
    const key = `${printerId}:KITCHEN_PART:${i.menuItemId}:${Math.round(i.quantity * 1000)}`;
    same.set(key, [...(same.get(key) ?? []), i]);
  }
  return new Set([...same].flatMap(([key, group]) => (local.has(`${key}:${group.length}`) ? group : [])));
}

interface Env {
  tx: Tx;
  ctx: KitchenActor;
  now: Date;
  ticket: TicketHead;
  values: PrintSettingsValues;
  rules: PrintRule[];
  /** İdempotent iş anahtarının başı: komutun `clientOpId`'si ya da gönderim kimliği. */
  opKey: string;
  prints: PrintBatch[];
  orders: Set<string>;
  stations: Set<string | null>;
  reasons: Set<string>;
  /** Bağlantı yokken kasanın kendisinin bastıkları: `<yazıcı>:KITCHEN:<adet×1000>`, `<yazıcı>:RECEIPT`, `DRAWER`.
   * Mutfak işaretindeki adet sunucunun o yazıcıya göndereceği toplamla aynı değilse fiş yine basılır (eksik fiş çıkmasın). */
  local: Set<string>;
  /** Yönlendirme bağlamı (tembel). */
  route?: { ctx: RouteContext; printers: PrinterRow[]; stations: StationRow[] };
}

const num = (d: Prisma.Decimal | number | null | undefined) => (d === null || d === undefined ? 0 : Number(d));
const fmtQty = (q: number) => (Number.isInteger(q) ? String(q) : q.toLocaleString('tr-TR', { maximumFractionDigits: 3 }));

/** Kalemin mutfak birimine dönüşen satır biçimi. */
const routeLine = (l: LineRow): RouteLine => ({
  id: l.id,
  parentLineId: l.parentLineId,
  kind: l.kind,
  menuItemId: l.menuItemId,
  name: l.name,
  quantity: num(l.quantity),
  unitQuantity: l.unitQuantity === null ? 1 : num(l.unitQuantity),
  groupName: l.groupName,
  note: l.note,
  course: l.course,
  sortOrder: l.sortOrder,
});

/** Adisyonun alt ağacındaki satır kimlikleri (kalem + seçimleri + bileşenleri). */
function subtreeIds(lines: { id: string; parentLineId: string | null }[], rootIds: string[]): string[] {
  const out: string[] = [];
  const walk = (id: string) => {
    out.push(id);
    for (const c of lines.filter((l) => l.parentLineId === id)) walk(c.id);
  };
  rootIds.forEach(walk);
  return out;
}

@Injectable()
export class PosKitchenService implements OnModuleInit {
  constructor(
    private readonly receipts: PosReceiptsService,
    private readonly queue: PosPrintQueueService,
    private readonly events: PosKitchenEventsService,
  ) {}

  onModuleInit() {
    setBarcodeHandler(({ branchId, bridgeTerminalId, payload }) => {
      this.events.publish(branchId, { type: 'barcode', data: { bridgeTerminalId, code: payload.code } });
    });
    setKitchenHook((a) => this.hook(a));
    setKitchenCommandRunner((a) => this.command(a));
  }

  // ---------------------------------------------------------------------------
  // Ortam
  // ---------------------------------------------------------------------------

  private async env(tx: Tx, ctx: KitchenActor, ticketId: string, opKey: string | undefined, dto?: Record<string, unknown>): Promise<Env> {
    const ticket = await tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: TICKET_SELECT });
    const ps = await this.receipts.printSettings(tx, ctx.businessId);
    const values = { ...DEFAULT_PRINT_SETTINGS, ...ps.values };
    // Ayar kaydı yoksa printSettings varsayılan satırları üretir.
    const rules = ps.rules;
    // Yalnız kuyruktan gelen (çevrimdışı) işlemde ve işlemi yapan kasanın kendisi için geçerlidir.
    const local = new Set<string>(dto?.offline === true && ctx.terminalId && Array.isArray(dto.localPrinted) ? dto.localPrinted.filter((x): x is string => typeof x === 'string') : []);
    return { tx, ctx, now: new Date(), ticket, values, rules, opKey: opKey ?? randomUUID(), prints: [], orders: new Set(), stations: new Set(), reasons: new Set(), local };
  }

  // Phone and marketplace pickup tickets share TAKEAWAY with counter sales.
  // Preserve QUICK for a walk-in or QR kiosk and use PICKUP for kitchen routing and KDS snapshots.
  private kitchenType(t: TicketHead) {
    return t.orderType === 'TAKEAWAY' && t.channel && t.channel !== 'QR_ORDER' ? 'PICKUP' : t.orderType;
  }

  private channel(env: Env): PrintChannel {
    return channelOf(this.kitchenType(env.ticket), !!env.ticket.tableId);
  }

  /** Hızlı satışta mutfak ayarı kapalıysa kalemler mutfağa gitmez (KDS ve numaratör de). */
  private kitchenOn(env: Env) {
    return this.channel(env) !== 'QUICK' || env.values.quickSaleKitchen;
  }

  private coursesOn(env: Env) {
    return env.values.coursesEnabled && !!env.ticket.tableId;
  }

  private async routing(env: Env, menuItemIds: (string | null)[]) {
    const { tx, ctx } = env;
    if (!env.route) {
      const [stationSwaps, stations, printers, routes, categories] = await Promise.all([
        centerStations(tx, env.ticket.revenueCenterId),
        tx.posStation.findMany({ where: { businessId: ctx.businessId, archivedAt: null, OR: [{ branchId: null }, { branchId: ctx.branchId }] }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
        tx.posPrinter.findMany({ where: { branchId: ctx.branchId, archivedAt: null, deviceType: { not: 'LABEL' } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
        tx.posStationRoute.findMany({ where: { businessId: ctx.businessId } }),
        tx.posMenuCategory.findMany({ where: { businessId: ctx.businessId }, select: { id: true, parentId: true } }),
      ]);
      env.route = {
        stations,
        printers,
        ctx: {
          items: new Map(),
          categories: new Map(categories.map((c) => [c.id, c.parentId])),
          routes: routes.map((r) => ({ menuItemId: r.menuItemId, menuCategoryId: r.menuCategoryId, stationId: r.stationId, printerId: r.printerId })),
          stations: stations.map((s) => ({ id: s.id, isDefault: s.isDefault })),
          printers: printers.map((p) => ({ id: p.id, stationId: p.stationId, kind: p.kind })),
          settings: { useOwnPrinters: env.values.useOwnPrinters, splitSetComponents: env.values.splitSetComponents, setMenuSingleLine: env.values.setMenuSingleLine },
          stationSwaps,
        },
      };
    }
    const missing = [...new Set(menuItemIds.filter((x): x is string => !!x && !env.route!.ctx.items.has(x)))];
    if (missing.length) {
      const rows = await tx.posMenuItem.findMany({ where: { id: { in: missing } }, select: { id: true, menuCategoryId: true, printAsSingleLine: true, saleUnit: true, nameI18n: true } });
      for (const r of rows) env.route.ctx.items.set(r.id, { menuCategoryId: r.menuCategoryId, printAsSingleLine: r.printAsSingleLine, weighed: r.saleUnit === 'KG', names: i18nOf(r.nameI18n) });
    }
    return env.route;
  }

  /** Var olan mutfak kaleminin yazıcıları (iptal, değişiklik, taşıma fişi için). */
  private async printersOfItem(env: Env, item: { stationId: string | null; menuItemId: string | null }): Promise<string[]> {
    const r = await this.routing(env, [item.menuItemId]);
    const d = destinationsFor(item.menuItemId, r.ctx).find((x) => x.stationId === item.stationId);
    if (d) return d.printerIds;
    return item.stationId ? r.printers.filter((p) => p.stationId === item.stationId && p.kind === 'PRINTER').map((p) => p.id) : [];
  }

  private touch(env: Env, orderIds: string[], stationIds: (string | null)[], reason: string) {
    orderIds.forEach((o) => env.orders.add(o));
    stationIds.forEach((s) => env.stations.add(s));
    env.reasons.add(reason);
  }

  // ---------------------------------------------------------------------------
  // Gönderim ve marş
  // ---------------------------------------------------------------------------

  private orderSnapshot(env: Env) {
    const t = env.ticket;
    return {
      accountId: env.ctx.accountId,
      branchId: env.ctx.branchId,
      ticketId: t.id,
      ticketNumber: t.number,
      tableName: t.table?.name ?? null,
      orderType: this.kitchenType(t),
      callNumber: t.callNumber,
      waiterName: t.waiterName,
      guestCount: t.guestCount,
      ticketNote: t.ticketNote,
      sentByName: env.ctx.staffName,
    };
  }

  /**
   * Kayda geçen üst kalemleri mutfağa gönderir: mutfak siparişleri (istasyon
   * başına; bekleyen marş ayrı sipariş) ve kalemleri açılır, hemen gidenler
   * basılır. `hold`: marşlar bekletilsin mi.
   */
  private async sendLines(env: Env, topIds: string[], hold: boolean, waiting: string[] = []): Promise<{ sent: number; held: number; batchId: string | null }> {
    const { tx, ctx, now } = env;
    if (!topIds.length) return { sent: 0, held: 0, batchId: null };
    const lines = await tx.posTicketLine.findMany({ where: { ticketId: env.ticket.id, removedAt: null } });
    const r = await this.routing(env, lines.map((l) => l.menuItemId));
    const hidden = lines.some((l) => l.optionId) ? new Set((await hiddenOptions(tx, ctx.businessId)).kitchen) : null;
    const units = routeUnits(lines.map((l) => ({ ...routeLine(l), ...(l.optionId && hidden?.has(l.optionId) ? { noPrint: true } : {}) })), topIds, r.ctx);
    if (!units.length) return { sent: 0, held: 0, batchId: null };
    const existing = await tx.posTicketCourse.findMany({ where: { ticketId: env.ticket.id } });
    const delayed = new Set(waiting);
    const plan = sendPlan({
      enabled: this.coursesOn(env), hold, existing, selectedOnly: delayed.size > 0,
      courses: units.filter(u => !delayed.has(u.lineId)).map(u => u.course),
    });
    for (const n of plan.fire) await this.markCourse(env, n, 'FIRED');
    for (const n of plan.hold) await tx.posTicketCourse.create({ data: { accountId: ctx.accountId, ticketId: env.ticket.id, number: n, status: 'HELD' } });
    // Bekletmesiz gönderim: kalemlerin marşlarında bekleyen eski kalemler de gider.
    if (!hold && !delayed.size && plan.fire.length) await this.fireHeld(env, plan.fire);
    const batchId = randomUUID();
    const groups = new Map<string, { stationId: string | null; printerIds: string[]; held: boolean; course: number | null; units: typeof units }>();
    for (const u of units) {
      const status = delayed.has(u.lineId) ? 'HELD' : plan.statusOf(u.course);
      for (const d of u.destinations) {
        const key = orderGroupKey(u, d.stationId, d.printerIds, status === 'HELD' ? u.course : null);
        const g = groups.get(key) ?? { stationId: d.stationId, printerIds: [], held: status === 'HELD', course: status === 'HELD' ? u.course : null, units: [] };
        for (const p of d.printerIds) if (!g.printerIds.includes(p)) g.printerIds.push(p);
        if (!g.units.some((x) => x.lineId === u.lineId)) g.units.push(u);
        groups.set(key, g);
      }
    }
    let sent = 0;
    let held = 0;
    for (const g of groups.values()) {
      const courses = [...new Set(g.units.map((u) => u.course))];
      const order = await tx.posKitchenOrder.create({
        data: { ...this.orderSnapshot(env), batchId, stationId: g.stationId, course: g.held ? g.course : courses.length === 1 ? courses[0] : null, kind: 'ORDER', status: 'OPEN', sentAt: now },
      });
      await tx.posKitchenItem.createMany({
        data: g.units.map((u) => ({
          accountId: ctx.accountId,
          branchId: ctx.branchId,
          orderId: order.id,
          ticketId: env.ticket.id,
          lineId: u.lineId,
          parentLineId: u.parentLineId,
          stationId: g.stationId,
          menuItemId: u.menuItemId,
          name: u.name,
          quantity: new Prisma.Decimal(u.quantity),
          detail: u.detail as unknown as Prisma.InputJsonValue,
          note: u.note,
          course: u.course,
          status: g.held ? 'HELD' : 'SENT',
          sentAt: g.held ? null : now,
        })),
      });
      if (g.held) held += g.units.length;
      else {
        sent += g.units.length;
        env.prints.push({ kind: 'ORDER', orderId: order.id, stationId: g.stationId, printerIds: g.printerIds, items: g.units.map((u) => ({ menuItemId: u.menuItemId, name: u.name, quantity: u.quantity, detail: u.detail, note: u.note, course: u.course })) });
      }
      this.touch(env, [order.id], [g.stationId], 'SEND');
    }
    return { sent, held, batchId };
  }

  private async markCourse(env: Env, n: number, status: 'FIRED' | 'HELD') {
    const data = status === 'FIRED' ? { status, firedAt: env.now, firedByName: env.ctx.staffName } : { status };
    await env.tx.posTicketCourse.upsert({
      where: { ticketId_number: { ticketId: env.ticket.id, number: n } },
      create: { accountId: env.ctx.accountId, ticketId: env.ticket.id, number: n, ...data },
      update: data,
    });
  }

  /** Bekleyen (HELD) mutfak kalemlerini bu marşlarda ateşler: sipariş yeniden "gönderildi", fiş basılır. */
  private async fireHeld(env: Env, courses: number[]): Promise<number> {
    const { tx, now } = env;
    const items = await tx.posKitchenItem.findMany({ where: { ticketId: env.ticket.id, status: 'HELD', course: { in: courses } }, orderBy: { createdAt: 'asc' } });
    const byOrder = new Map<string, ItemRow[]>();
    for (const i of items) byOrder.set(i.orderId, [...(byOrder.get(i.orderId) ?? []), i]);
    for (const [orderId, rows] of byOrder) {
      await tx.posKitchenItem.updateMany({ where: { id: { in: rows.map((i) => i.id) } }, data: { status: 'SENT', sentAt: now, version: { increment: 1 } } });
      const order = await tx.posKitchenOrder.update({ where: { id: orderId }, data: { sentAt: now, sentByName: env.ctx.staffName, status: 'OPEN', completedAt: null } });
      const printerIds = new Set<string>();
      for (const i of rows) (await this.printersOfItem(env, i)).forEach((p) => printerIds.add(p));
      env.prints.push({ kind: 'ORDER', orderId, stationId: order.stationId, printerIds: [...printerIds], items: rows.map((i) => this.printItem(i)) });
      this.touch(env, [orderId], [order.stationId], 'FIRE');
    }
    return items.length;
  }

  private printItem(i: ItemRow, delta: number | null = null): PrintItem {
    return { menuItemId: i.menuItemId, name: i.name, quantity: num(i.quantity), detail: (Array.isArray(i.detail) ? i.detail : []) as unknown as ReceiptDetail[], note: i.note, delta, course: i.course };
  }

  /** Sipariş durumu: bütün kalemler iptal → VOIDED; mutfakta iş kalmadı → DONE; değilse OPEN. */
  async recomputeOrders(tx: Tx, orderIds: string[], now = new Date()) {
    for (const id of [...new Set(orderIds)]) {
      const items = await tx.posKitchenItem.findMany({ where: { orderId: id }, select: { status: true } });
      if (!items.length) {
        // Kalemleri başka siparişe taşınmış (marş değişti): boş sipariş kalmaz.
        await tx.posKitchenOrder.deleteMany({ where: { id } });
        continue;
      }
      const all = (s: string[]) => items.every((i) => s.includes(i.status));
      const status = all(['VOIDED']) ? 'VOIDED' : all(['READY', 'SERVED', 'VOIDED']) ? 'DONE' : 'OPEN';
      const cur = await tx.posKitchenOrder.findUnique({ where: { id }, select: { status: true, completedAt: true } });
      if (!cur) continue;
      if (cur.status !== status) await tx.posKitchenOrder.update({ where: { id }, data: { status, completedAt: status === 'OPEN' ? null : (cur.completedAt ?? now) } });
      else await tx.posKitchenOrder.update({ where: { id }, data: { updatedAt: now } });
    }
  }

  // ---------------------------------------------------------------------------
  // İptal, değişiklik, bölünen kalem
  // ---------------------------------------------------------------------------

  private async voidItems(env: Env, items: ItemRow[], kind: 'VOID' | 'WASTE', reason: string | null) {
    if (!items.length) return;
    const { tx, now } = env;
    await tx.posKitchenItem.updateMany({
      where: { id: { in: items.map((i) => i.id) } },
      data: { status: 'VOIDED', voidedAt: now, voidReason: reason, changeNote: kind === 'WASTE' ? 'Zayi' : 'İptal', changedAt: now, version: { increment: 1 } },
    });
    // Ödenip kapanmış adisyonun iptalinde fiş çıkmaz: aynı masa adıyla çıkan iptal yeni misafirin siparişini durdurabilir.
    const printed = env.ctx.cancelling ? [] : items.filter((i) => i.status !== 'HELD');
    const byOrder = new Map<string, ItemRow[]>();
    for (const i of printed) byOrder.set(i.orderId, [...(byOrder.get(i.orderId) ?? []), i]);
    for (const [orderId, rows] of byOrder) {
      const printerIds = new Set<string>();
      for (const i of rows) (await this.printersOfItem(env, i)).forEach((p) => printerIds.add(p));
      env.prints.push({ kind, orderId, stationId: rows[0].stationId, printerIds: [...printerIds], items: rows.map((i) => this.printItem(i)), reason });
    }
    this.touch(env, items.map((i) => i.orderId), items.map((i) => i.stationId), kind);
  }

  /**
   * Kısmi işlemde (ikram, iptal, zayi, taşıma) kalem ikiye bölünür: yeni
   * satırın mutfak kaydı eskisinden kopyalanır, eskisinin adedi düşer.
   */
  private async adoptSplit(env: Env, origTopId: string, newTopId: string, targetTicketId?: string) {
    const { tx } = env;
    if (origTopId === newTopId) return;
    const orig = await tx.posKitchenItem.findMany({ where: { OR: [{ lineId: origTopId }, { parentLineId: origTopId }], status: { not: 'VOIDED' } } });
    if (!orig.length) return;
    const lines = await tx.posTicketLine.findMany({ where: { OR: [{ id: { in: [origTopId, newTopId] } }, { parentLineId: { in: [origTopId, newTopId] } }] } });
    const byId = new Map(lines.map((l) => [l.id, l]));
    const mapLine = (lineId: string): LineRow | undefined => {
      if (lineId === origTopId) return byId.get(newTopId);
      const o = byId.get(lineId);
      return o ? lines.find((l) => l.parentLineId === newTopId && l.sortOrder === o.sortOrder && l.name === o.name) : undefined;
    };
    for (const it of orig) {
      const nl = mapLine(it.lineId);
      const ol = byId.get(it.lineId);
      if (!nl || !ol) continue;
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = it;
      await tx.posKitchenItem.create({
        data: { ...rest, detail: (it.detail ?? undefined) as Prisma.InputJsonValue | undefined, lineId: nl.id, parentLineId: it.parentLineId ? newTopId : null, quantity: nl.quantity, ticketId: targetTicketId ?? it.ticketId },
      });
      await tx.posKitchenItem.update({ where: { id: it.id }, data: { quantity: ol.quantity } });
    }
  }

  /**
   * Genel denetim (her komuttan sonra): kaldırılan gönderilmiş kalemin mutfak
   * kalemi iptal; değişen adet ve not mutfağa bildirilir.
   */
  private async reconcile(env: Env, restoredLineIds: string[] = []) {
    const { tx, now } = env;
    // Older UPDATE_LINE calls could rebind a live kitchen card to a replacement
    // component with no sentAt. Include those rows when matching existing cards.
    const lines = await tx.posTicketLine.findMany({
      where: { ticketId: env.ticket.id, OR: [{ sentAt: { not: null } }, { kind: 'COMPONENT', parentLineId: { not: null } }] },
    });
    if (!lines.length) return;
    const items = await tx.posKitchenItem.findMany({
      where: {
        lineId: { in: lines.map(l => l.id) },
        OR: [
          { status: { not: 'VOIDED' } },
          ...(restoredLineIds.length ? [
            { ticketId: env.ticket.id, lineId: { in: restoredLineIds } },
            { ticketId: env.ticket.id, parentLineId: { in: restoredLineIds } },
          ] : []),
        ],
      },
    });
    if (!items.length) return;
    const byId = new Map(lines.map((l) => [l.id, l]));
    // A course can leave the kitchen before its parent set has been fully sent.
    const missingParents = [...new Set(items.flatMap(i => i.parentLineId && !byId.has(i.parentLineId) ? [i.parentLineId] : []))];
    if (missingParents.length) {
      const parents = await tx.posTicketLine.findMany({ where: { ticketId: env.ticket.id, id: { in: missingParents } } });
      for (const parent of parents) byId.set(parent.id, parent);
    }
    const voids: { kind: 'VOID' | 'WASTE'; reason: string | null; items: ItemRow[] }[] = [];
    const changes: { item: ItemRow; delta: number | null }[] = [];
    for (const it of items) {
      let line = byId.get(it.lineId)!;
      if (it.status === 'VOIDED') {
        // Tam iptal geri alındı. Aynı istasyon kartını ve hazırlık aşamasını koru.
        // Kısmi iptalde ayrılan satır silinik kalır, eski kalemin adedi aşağıda düzelir.
        if (line.removedAt) continue;
        const status = it.servedAt ? 'SERVED' : it.readyAt ? 'READY' : it.startedAt ? 'PREPARING' : it.sentAt ? 'SENT' : 'HELD';
        const changeNote = it.changeNote === 'Zayi' ? 'Zayi geri alındı' : 'İptal geri alındı';
        const restored = await tx.posKitchenItem.update({
          where: { id: it.id },
          data: { status, voidedAt: null, voidReason: null, changeNote, changedAt: now, version: { increment: 1 } },
        });
        changes.push({ item: { ...restored, note: [changeNote, restored.note].filter(Boolean).join(' · ') }, delta: null });
        continue;
      }
      if (line.removedAt) {
        if (line.removeKind === 'MOVED') continue;
        // Seçim değişince (UPDATE_LINE) bileşen satırı yeniden yazılır: mutfak kalemi yenisine geçer.
        if (!line.removeKind && line.parentLineId) {
          const parent = byId.get(line.parentLineId) ?? (await tx.posTicketLine.findUnique({ where: { id: line.parentLineId } }));
          if (parent && !parent.removedAt) {
            const taken = new Set(items.map((i) => i.lineId));
            const twin = await tx.posTicketLine.findFirst({ where: { parentLineId: parent.id, removedAt: null, kind: line.kind, name: line.name, menuItemId: line.menuItemId, id: { notIn: [...taken] } } });
            if (twin) {
              await tx.posKitchenItem.update({ where: { id: it.id }, data: { lineId: twin.id } });
              it.lineId = twin.id;
              line = twin;
            }
          }
        }
      }
      if (line.removedAt) {
        const kind = line.removeKind === 'WASTE' ? 'WASTE' : 'VOID';
        const reason = [line.removeReason, line.removeNote].filter(Boolean).join(' · ') || null;
        const g = voids.find((v) => v.kind === kind && v.reason === reason) ?? (voids.push({ kind, reason, items: [] }), voids[voids.length - 1]);
        g.items.push(it);
        continue;
      }
      const qty = num(line.quantity);
      const was = num(it.quantity);
      // Match kitchenUnits: a split component always carries the note of its set.
      const owner = it.parentLineId ? byId.get(it.parentLineId) : line;
      const note = owner ? owner.note : it.note;
      const noteChanged = it.note !== note;
      const quantityChanged = Math.abs(qty - was) > 0.0005;
      if (quantityChanged || noteChanged) {
        const notes = [quantityChanged ? `Adet ${fmtQty(was)} → ${fmtQty(qty)}` : null, noteChanged ? `Not: ${note ?? '—'}` : null].filter(Boolean).join(' · ');
        const updated = await tx.posKitchenItem.update({ where: { id: it.id }, data: { quantity: line.quantity, note, changeNote: notes, changedAt: now, version: { increment: 1 } } });
        changes.push({ item: noteChanged && !note ? { ...updated, note: 'Not kaldırıldı' } : updated, delta: quantityChanged ? Math.round((qty - was) * 1000) / 1000 : null });
      }
    }
    for (const v of voids) await this.voidItems(env, v.items, v.kind, v.reason);
    const printed = changes.filter((c) => c.item.status !== 'HELD');
    const byOrder = new Map<string, typeof changes>();
    for (const c of printed) byOrder.set(c.item.orderId, [...(byOrder.get(c.item.orderId) ?? []), c]);
    for (const [orderId, rows] of byOrder) {
      const printerIds = new Set<string>();
      for (const c of rows) (await this.printersOfItem(env, c.item)).forEach((p) => printerIds.add(p));
      env.prints.push({ kind: 'CHANGE', orderId, stationId: rows[0].item.stationId, printerIds: [...printerIds], items: rows.map((c) => this.printItem(c.item, c.delta)) });
    }
    if (changes.length) this.touch(env, changes.map((c) => c.item.orderId), changes.map((c) => c.item.stationId), 'CHANGE');
  }

  /** Taşıma/birleştirme fişi: açık (gönderilmiş, bitmemiş) kalemlerin istasyonlarına. */
  private async moveSlip(env: Env, kind: 'MOVE' | 'MERGE', items: ItemRow[], fromTableName: string | null) {
    const open = items.filter((i) => OPEN_ITEM_STATUSES.includes(i.status));
    const byOrder = new Map<string, ItemRow[]>();
    for (const i of open) byOrder.set(i.orderId, [...(byOrder.get(i.orderId) ?? []), i]);
    for (const [orderId, rows] of byOrder) {
      const printerIds = new Set<string>();
      for (const i of rows) (await this.printersOfItem(env, i)).forEach((p) => printerIds.add(p));
      env.prints.push({ kind, orderId, stationId: rows[0].stationId, printerIds: [...printerIds], items: rows.map((i) => this.printItem(i)), fromTableName });
    }
    this.touch(env, items.map((i) => i.orderId), items.map((i) => i.stationId), kind);
  }

  // ---------------------------------------------------------------------------
  // Kanca
  // ---------------------------------------------------------------------------

  async hook(a: KitchenHookArgs): Promise<void> {
    if (KITCHEN_COMMANDS.has(a.type)) return; // komut çalıştırıcı işini bitirdi (çift iş olmasın)
    const { tx, ctx } = a;
    const p = (a.payload ?? {}) as Record<string, any>;
    const dto = (a.dto ?? {}) as Record<string, any>;
    const env = await this.env(tx, ctx, a.ticketId, typeof dto.clientOpId === 'string' ? dto.clientOpId : undefined, dto);
    switch (a.type) {
      case 'DELIVERY_CONFIRM':
      case 'UNLOCK': {
        if (!this.kitchenOn(env)) break;
        const ids = await this.withoutKitchen(tx, p.lineIds ?? []);
        await this.sendLines(env, ids, true);
        if (a.type === 'DELIVERY_CONFIRM' && env.ticket.orderType === 'DELIVERY') {
          for (const batch of env.prints) batch.event = 'DELIVERY_CONFIRM';
        }
        break;
      }
      case 'SET_INFO':
      case 'SERVICE_CHARGE': {
        if (!env.values.printOnNewCover || env.ticket.serviceChargeType !== 'PER_GUEST') break;
        const quantity = a.type === 'SET_INFO'
          ? Number(p.to?.guestCount ?? 1) - Number(p.from?.guestCount ?? 1)
          : p.action === 'APPLY' ? env.ticket.guestCount || 1 : 0;
        if (quantity <= 0) break;
        const r = await this.routing(env, []);
        for (const d of destinationsFor(null, r.ctx)) {
          env.prints.push({ kind: 'ORDER', event: 'NEW_COVER', orderId: null, stationId: d.stationId,
            printerIds: d.printerIds, items: [{ name: 'Kuver', quantity, detail: [] }] });
        }
        break;
      }
      case 'CLOSE':
      case 'PAY':
      case 'PAYMENT_RESTORE':
      case 'PAYMENT_RESULT': {
        // Kart sonucu dışarıdan geldikten sonra tahsilatı geri çeviremeyiz.
        if (a.type !== 'PAYMENT_RESULT') {
          const held = await tx.posTicketCourse.findMany({ where: { ticketId: a.ticketId, status: 'HELD' }, select: { number: true } });
          if (held.length && await tx.posKitchenItem.count({ where: { ticketId: a.ticketId, status: 'HELD', course: { in: held.map(c => c.number) } } })) {
            throw conflict('POS_PENDING_COURSES', tmsg('Ödemeden önce bekleyen marşları gönderin, atlayın veya iptal edin.'));
          }
        }
        const { paymentMethodId, paymentId } = p;
        // Geri alınan ödemede (`status` yok) para el değiştirmez: çekmece açılmaz.
        if ('membershipId' in ctx && ctx.terminalId && p.status === 'SUCCESS' && p.amount > 0 && typeof paymentId === 'string' && typeof paymentMethodId === 'string' &&
            await tx.posPaymentMethod.count({ where: { id: paymentMethodId, businessId: ctx.businessId, openDrawer: true } })) {
          // Bekleyen çekimi başka bir kasa veya personel yokladığında oradaki çekmeceyi açma.
          const ownPayment = a.type === 'PAY' || await tx.posTicketEvent.count({
            where: {
              accountId: ctx.accountId, ticketId: a.ticketId, type: 'PAY',
              terminalId: ctx.terminalId, membershipId: ctx.membershipId,
              payload: { path: ['paymentId'], equals: paymentId },
            },
          });
          if (ownPayment && !env.local.has('DRAWER') && await paymentDrawerEnabled(tx, ctx)) onCommit(() => openDrawerForPayment(ctx, a.ticketId, paymentMethodId, { paymentId }));
        }
        // POS-5 sentAt alanını doldurdu. Yalnız bu komutta kayda geçen taslakları gönder.
        if (this.kitchenOn(env) && p.lineIds?.length) {
          const saved = await tx.posTicketLine.findMany({
            where: { accountId: ctx.accountId, ticketId: a.ticketId, id: { in: p.lineIds }, removedAt: null, sentAt: { not: null } },
            select: { id: true },
          });
          await this.sendLines(env, await this.withoutKitchen(tx, saved.map(l => l.id)), false);
        }
        if (env.ticket.status === 'PAID') await this.closeSlip(env);
        break;
      }
      case 'TREAT':
      case 'VOID_LINE':
      case 'WASTE_LINE':
        if (typeof p.lineId === 'string' && typeof dto.lineId === 'string') await this.adoptSplit(env, dto.lineId, p.lineId);
        break;
      case 'CANCEL_TICKET': {
        const items = await tx.posKitchenItem.findMany({ where: { ticketId: env.ticket.id, status: { not: 'VOIDED' } } });
        const t = await tx.posTicket.findUniqueOrThrow({ where: { id: env.ticket.id }, select: { cancelReason: true } });
        await this.voidItems(env, items.filter((i) => i.status !== 'SERVED'), 'VOID', t.cancelReason ?? 'Adisyon iptali');
        break;
      }
      case 'MOVE_TABLE': {
        if (!a.before || a.before.tableId === env.ticket.tableId) break;
        await tx.posKitchenOrder.updateMany({ where: { ticketId: env.ticket.id, status: { not: 'VOIDED' } }, data: { tableName: env.ticket.table?.name ?? null, orderType: env.ticket.orderType } });
        const items = await tx.posKitchenItem.findMany({ where: { ticketId: env.ticket.id, status: { in: OPEN_ITEM_STATUSES } } });
        if (env.values.printOnTableMove) await this.moveSlip(env, 'MOVE', items, a.before.tableName ?? null);
        else this.touch(env, items.map((i) => i.orderId), items.map((i) => i.stationId), 'MOVE');
        break;
      }
      case 'MERGE': {
        const into = p.into as { ticketId: string } | undefined;
        if (!into) break;
        const target = await tx.posTicket.findUniqueOrThrow({ where: { id: into.ticketId }, select: TICKET_SELECT });
        await tx.posKitchenItem.updateMany({ where: { ticketId: env.ticket.id }, data: { ticketId: target.id } });
        await tx.posKitchenOrder.updateMany({ where: { ticketId: env.ticket.id }, data: { ticketId: target.id, ticketNumber: target.number, tableName: target.table?.name ?? null, callNumber: target.callNumber } });
        const items = await tx.posKitchenItem.findMany({ where: { ticketId: target.id, lineId: { in: (p.lineIds as string[]) ?? [] }, status: { in: OPEN_ITEM_STATUSES } } });
        const fromTable = env.ticket.table?.name ?? null;
        env.ticket = target; // fiş hedef adisyonun bilgileriyle
        if (env.values.printOnMerge) await this.moveSlip(env, 'MERGE', items, fromTable);
        else this.touch(env, items.map((i) => i.orderId), items.map((i) => i.stationId), 'MERGE');
        break;
      }
      case 'UNDO_MERGE': {
        const restored = p.restored as { ticketId: string } | undefined;
        if (restored && Array.isArray(p.lineIds)) {
          const items = await tx.posKitchenItem.findMany({ where: { lineId: { in: p.lineIds as string[] } } });
          await tx.posKitchenItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { ticketId: restored.ticketId } });
          this.touch(env, items.map((i) => i.orderId), items.map((i) => i.stationId), 'MOVE');
        }
        break;
      }
      case 'MOVE_LINES': {
        const to = p.to as { ticketId: string; tableName?: string | null } | undefined;
        const moved = (p.lines as { lineId: string }[] | undefined) ?? [];
        const picks = (dto.lines as { lineId: string }[] | undefined) ?? [];
        if (!to) break;
        for (const [i, m] of moved.entries()) if (picks[i] && picks[i].lineId !== m.lineId) await this.adoptSplit(env, picks[i].lineId, m.lineId, to.ticketId);
        const target = await tx.posTicket.findUniqueOrThrow({ where: { id: to.ticketId }, select: TICKET_SELECT });
        const tops = moved.map((m) => m.lineId);
        const items = await tx.posKitchenItem.findMany({ where: { OR: [{ lineId: { in: tops } }, { parentLineId: { in: tops } }], status: { not: 'VOIDED' } } });
        await tx.posKitchenItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { ticketId: target.id } });
        const fromTable = env.ticket.table?.name ?? null;
        if (p.emptied) await tx.posKitchenOrder.updateMany({ where: { ticketId: env.ticket.id }, data: { ticketId: target.id, ticketNumber: target.number, tableName: target.table?.name ?? null } });
        if (env.values.printOnTableMove && items.length) {
          const source = env.ticket;
          env.ticket = target;
          await this.moveSlip(env, 'MOVE', items, fromTable);
          env.ticket = source;
        } else this.touch(env, items.map((i) => i.orderId), items.map((i) => i.stationId), 'MOVE');
        break;
      }
    }
    if (a.type !== 'MERGE') await this.reconcile(env, a.type === 'UNDO_REMOVE' ? (p.lineIds ?? [p.lineId]) : undefined);
    // Paket baskısı kapalı olsa da istasyon kartları ve canlı bildirimler güncellenir.
    if (a.type === 'DELIVERY_CONFIRM' && p.print === false) env.prints = [];
    await this.finish(env);
  }

  /** Mutfak kaydı olmayan üst kalemler. */
  private async withoutKitchen(tx: Tx, topIds: string[]): Promise<string[]> {
    if (!topIds.length) return [];
    const have = await tx.posKitchenItem.findMany({ where: { OR: [{ lineId: { in: topIds } }, { parentLineId: { in: topIds } }] }, select: { lineId: true, parentLineId: true } });
    const done = new Set(have.flatMap((h) => [h.lineId, h.parentLineId].filter((x): x is string => !!x)));
    return topIds.filter((id) => !done.has(id));
  }

  // ---------------------------------------------------------------------------
  // Komutlar
  // ---------------------------------------------------------------------------

  async command(a: KitchenCommandArgs): Promise<Record<string, unknown>> {
    const { tx, ctx, dto } = a;
    const env = await this.env(tx, ctx, a.ticket.id, dto.clientOpId, dto);
    env.now = a.now;
    try {
      const payload = await this.run(env, a);
      await this.finish(env);
      return payload;
    } catch (e) {
      if (e instanceof CourseError) throw e.status === 409 ? conflict(e.code, e.message) : bad(e.code, e.message);
      throw e;
    }
  }

  private async run(env: Env, a: KitchenCommandArgs): Promise<Record<string, unknown>> {
    const { tx, ctx, now } = env;
    const dto = a.dto as KitchenCommandArgs['dto'] & { lineIds?: string[]; course?: number; holdCourses?: boolean; callNumber?: string | null; printerId?: string };
    const live = await tx.posTicketLine.findMany({ where: { ticketId: env.ticket.id, removedAt: null } });
    const tops = live.filter((l) => !l.parentLineId);
    const pick = (onlySent: boolean | null) => {
      if (dto.lineIds?.length) {
        return [...new Set(dto.lineIds)].map((id) => {
          const l = tops.find((x) => x.id === id) ?? (env.values.splitSetComponents
            ? live.find(x => x.id === id && x.kind === 'COMPONENT') : undefined);
          if (!l) throw live.some((x) => x.id === id) ? bad('POS_LINE_CHILD', tmsg('Seçenek satırı ayrıca seçilemez; kalemi seçin.')) : bad('POS_LINE_NOT_FOUND', tmsg('Kalem bulunamadı.'));
          return l;
        });
      }
      return tops.filter((l) => onlySent === null || !!l.sentAt === onlySent);
    };
    switch (dto.type) {
      case 'SEND': {
        if (!this.kitchenOn(env)) throw bad('POS_QUICK_KITCHEN_OFF', tmsg('Hızlı satışta mutfak kapalı.'));
        const chosen = pick(false).filter(l => !l.sentAt);
        const parents = new Set(chosen.map(l => l.parentLineId ?? l.id));
        const drafts = tops.filter(l => parents.has(l.id) && !l.sentAt);
        // Menü fiyat ve iptal açısından tek kalem kalır. Seçilmemiş kardeşleri
        // taslak bırakmak yerine bekleyen marşa al, böylece kayıtta tekrar gitmez.
        const ids = new Set(chosen.map(l => l.id));
        const rest = live.filter(l => l.kind === 'COMPONENT' && l.parentLineId && parents.has(l.parentLineId) && !ids.has(l.parentLineId) && !ids.has(l.id));
        if (rest.length) {
          if (!this.coursesOn(env)) throw bad('POS_COURSES_OFF', tmsg('Bileşenleri ayrı göndermek için masada marş sistemini açın.'));
          const existing = await tx.posTicketCourse.findMany({ where: { accountId: ctx.accountId, ticketId: env.ticket.id } });
          const selectedCourses = drafts.flatMap(top => {
            const parts = live.filter(l => l.kind === 'COMPONENT' && l.parentLineId === top.id && (ids.has(top.id) || ids.has(l.id)));
            return parts.length ? parts.map(l => l.course ?? top.course ?? 0) : [top.course ?? 0];
          });
          const blocked = new Set([...selectedCourses, ...existing.filter(c => c.status !== 'HELD').map(c => c.number)]);
          const free = Array.from({ length: 9 }, (_, i) => i + 1).filter(n => !blocked.has(n));
          const next = free.find(n => n > Math.max(...selectedCourses)) ?? free[0];
          for (const l of rest) {
            const course = l.course && !blocked.has(l.course) ? l.course : next;
            if (!course) throw bad('POS_COURSE_REQUIRED', tmsg('Kalan bileşenlere ayrı bir marş atayın.'));
            await tx.posTicketLine.updateMany({ where: { accountId: ctx.accountId, ticketId: env.ticket.id, id: l.id }, data: { course } });
            if (!existing.some(c => c.number === course)) await this.markCourse(env, course, 'HELD');
          }
        }
        if (!drafts.length) throw bad('POS_NOTHING_TO_SEND', tmsg('Mutfağa gönderilecek yeni ürün yok.'));
        await tx.posTicketLine.updateMany({ where: { id: { in: subtreeIds(live, drafts.map((l) => l.id)) } }, data: { sentAt: now } });
        const r = await this.sendLines(env, drafts.map((l) => l.id), !!dto.holdCourses, rest.map(l => l.id));
        return { lineIds: drafts.map((l) => l.id), sent: r.sent, held: r.held, batchId: r.batchId, ...(dto.holdCourses ? { holdCourses: true } : {}) };
      }
      case 'ASSIGN_COURSE':
        return this.assignCourse(env, pick(null), dto.lineIds?.length ? (dto.course ?? null) : undefined, live);
      case 'FIRE_COURSE': {
        const existing = await tx.posTicketCourse.findMany({ where: { ticketId: env.ticket.id } });
        const n = dto.course;
        const drafts = n ? tops.filter(l => !l.sentAt && (l.course === n ||
          live.some(c => c.parentLineId === l.id && c.kind === 'COMPONENT' && c.course === n))) : [];
        const heldCount = n ? await tx.posKitchenItem.count({ where: { ticketId: env.ticket.id, status: 'HELD', course: n } }) : 0;
        const plan = firePlan({ course: n, existing, hasItems: drafts.length + heldCount > 0 });
        for (const c of plan.fire) await this.markCourse(env, c, 'FIRED');
        let count = await this.fireHeld(env, plan.fire);
        if (drafts.length) {
          await tx.posTicketLine.updateMany({ where: { id: { in: subtreeIds(live, drafts.map((l) => l.id)) } }, data: { sentAt: now } });
          count += (await this.sendLines(env, drafts.map((l) => l.id), true)).sent;
        }
        if (!count && !plan.fire.some((c) => c !== n)) throw bad('POS_COURSE_EMPTY', tmsg('{mars}. marşta gönderilecek ürün yok.', { mars: n }));
        return { course: n, courseName: courseName(n, env.values.courseNames), fired: plan.fire, items: count, ...(plan.outOfOrder ? { outOfOrder: true } : {}) };
      }
      case 'SKIP_COURSE': {
        const existing = await tx.posTicketCourse.findMany({ where: { ticketId: env.ticket.id } });
        checkSkip({ course: dto.course, existing });
        await tx.posTicketCourse.update({ where: { ticketId_number: { ticketId: env.ticket.id, number: dto.course! } }, data: { status: 'SKIPPED', skippedAt: now, skippedByName: ctx.staffName } });
        const held = await tx.posKitchenItem.findMany({ where: { ticketId: env.ticket.id, status: 'HELD', course: dto.course }, select: { orderId: true, stationId: true } });
        this.touch(env, held.map((h) => h.orderId), held.map((h) => h.stationId), 'COURSE');
        return { course: dto.course, skippedCount: held.length };
      }
      case 'UNSKIP_COURSE': {
        const existing = await tx.posTicketCourse.findMany({ where: { ticketId: env.ticket.id } });
        checkUnskip({ course: dto.course, existing, now });
        await tx.posTicketCourse.update({ where: { ticketId_number: { ticketId: env.ticket.id, number: dto.course! } }, data: { status: 'HELD', skippedAt: null, skippedByName: null } });
        this.touch(env, [], [], 'COURSE');
        return { course: dto.course };
      }
      case 'RESEND': {
        const lines = pick(true).filter((l) => l.sentAt);
        const items = lines.length
          ? await tx.posKitchenItem.findMany({ where: { accountId: ctx.accountId, branchId: ctx.branchId, ticketId: env.ticket.id, OR: [{ lineId: { in: lines.map((l) => l.id) } }, { parentLineId: { in: lines.map((l) => l.id) } }], status: { in: [...OPEN_ITEM_STATUSES, 'SERVED'] } }, orderBy: { createdAt: 'asc' } })
          : [];
        if (!items.length) throw bad('POS_NOTHING_SENT', tmsg('Mutfağa gönderilmiş ürün yok.'));
        const byOrder = new Map<string, ItemRow[]>();
        for (const i of items) byOrder.set(i.orderId, [...(byOrder.get(i.orderId) ?? []), i]);
        for (const [orderId, rows] of byOrder) {
          const printerIds = new Set<string>();
          for (const i of rows) (await this.printersOfItem(env, i)).forEach((p) => printerIds.add(p));
          env.prints.push({ kind: 'RESEND', orderId, stationId: rows[0].stationId, printerIds: [...printerIds], items: rows.map((i) => this.printItem(i)) });
        }
        return { lineIds: lines.map((l) => l.id), items: items.length };
      }
      case 'PRINT_BILL':
        return this.printBill(env, a, dto.printerId);
      case 'SET_CALL_NUMBER': {
        if (env.values.callNumberMode !== 'MANUAL') throw bad('POS_CALL_NUMBER_OFF', tmsg('Sipariş zil numarası elle girilmiyor (ayar: yazdırma → zil numarası).'));
        const value = dto.callNumber?.trim() || null;
        if (value && !CALL_NUMBER.test(value)) throw bad('POS_CALL_NUMBER_INVALID', tmsg('Zil numarası en çok 12 karakter; harf, rakam ve tire.'));
        if (value) {
          const clash = await callNumberClash(tx, ctx.branchId, value, { lock: true, exceptTicketId: env.ticket.id });
          if (clash) throw conflict('POS_CALL_NUMBER_TAKEN', tmsg('{numara} numarası açık #{adisyon} adisyonunda kullanılıyor.', { numara: value, adisyon: clash.number }));
        }
        a.ticketData.callNumber = value;
        const orders = await tx.posKitchenOrder.findMany({ where: { ticketId: env.ticket.id }, select: { id: true, stationId: true } });
        await tx.posKitchenOrder.updateMany({ where: { ticketId: env.ticket.id }, data: { callNumber: value } });
        this.touch(env, orders.map((o) => o.id), orders.map((o) => o.stationId), 'CALL_NUMBER');
        return { from: env.ticket.callNumber, to: value };
      }
      case 'MARK_SERVED': {
        const lines = pick(true);
        const ids = lines.map((l) => l.id);
        const items = ids.length ? await tx.posKitchenItem.findMany({ where: { accountId: ctx.accountId, branchId: ctx.branchId, ticketId: env.ticket.id, OR: [{ lineId: { in: ids } }, { parentLineId: { in: ids } }], status: 'READY' } }) : [];
        if (!items.length) throw bad('POS_NOTHING_READY', tmsg('Servis edilecek hazır ürün yok.'));
        await tx.posKitchenItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { status: 'SERVED', servedAt: now, servedByName: ctx.staffName, version: { increment: 1 } } });
        this.touch(env, items.map((i) => i.orderId), items.map((i) => i.stationId), 'STATUS');
        return { items: items.length, lineIds: [...new Set(items.map((i) => i.parentLineId ?? i.lineId))] };
      }
      default:
        throw bad('POS_COMMAND_INVALID', tmsg('Bilinmeyen komut.'));
    }
  }

  /** Kalemleri marşa atar: taslak serbest; gönderilmişse yalnız bekleyen (HELD) kalem. */
  private async assignCourse(env: Env, lines: LineRow[], course: number | null | undefined, live: LineRow[]) {
    const { tx, ctx } = env;
    if (course === undefined || !lines.length) throw bad('POS_COMMAND_INVALID', tmsg('Marşa atanacak kalemleri seçin.'));
    if (!env.values.coursesEnabled) throw bad('POS_COURSES_OFF', tmsg('Marş sistemi kapalı (ayar: yazdırma → marş).'));
    const scope = { accountId: ctx.accountId, branchId: ctx.branchId, ticketId: env.ticket.id };
    const courses = await tx.posTicketCourse.findMany({ where: { ticketId: env.ticket.id } });
    const row = course ? courses.find((c) => c.number === course) : undefined;
    const moves = new Map<string, ItemRow>();
    for (const l of lines) {
      if (!l.sentAt) continue;
      const items = await tx.posKitchenItem.findMany({ where: { ...scope, OR: [{ lineId: l.id }, { parentLineId: l.id }], status: { not: 'VOIDED' } } });
      if (!items.length || items.some((i) => i.status !== 'HELD')) throw bad('POS_LINE_SENT', tmsg('{urun} mutfağa gitti; marşı değiştirilemez.', { urun: l.name }), { lineId: l.id });
      if (!course) throw bad('POS_COURSE_REQUIRED', tmsg('{urun} bekleyen marşta; bir marş seçin.', { urun: l.name }), { lineId: l.id });
      if (row?.status === 'FIRED') throw conflict('POS_COURSE_FIRED', tmsg('{mars}. marş zaten gönderildi; kalemi "gönder" ile yollayın.', { mars: course }));
      for (const item of items) if (item.course !== course) moves.set(item.id, item);
    }
    for (const l of lines) {
      await tx.posTicketLine.updateMany({ where: { id: { in: subtreeIds(live, [l.id]) } }, data: { course } });
    }
    if (moves.size && course) {
      const heldMoves = [...moves.values()];
      if (!row) await tx.posTicketCourse.create({ data: { accountId: ctx.accountId, ticketId: env.ticket.id, number: course, status: 'HELD' } });
      // İlk gönderimdeki gruplamayı koru. Hedef marşta uygun bir kart varsa yenisini açma.
      const existing = await tx.posKitchenItem.findMany({
        where: { ...scope, course, status: 'HELD', order: { ...scope, course, kind: 'ORDER', status: 'OPEN' } },
        select: { orderId: true, stationId: true, menuItemId: true, lineId: true, parentLineId: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      await this.routing(env, [...existing, ...heldMoves].map(i => i.menuItemId));
      const targets = new Map<string, string>();
      for (const it of existing) {
        const key = orderGroupKey(it, it.stationId, await this.printersOfItem(env, it), course);
        if (!targets.has(key)) targets.set(key, it.orderId);
      }
      for (const it of heldMoves) {
        const key = orderGroupKey(it, it.stationId, await this.printersOfItem(env, it), course);
        let orderId = targets.get(key);
        if (!orderId) {
          orderId = (await tx.posKitchenOrder.create({ data: { ...this.orderSnapshot(env), batchId: randomUUID(), stationId: it.stationId, course, kind: 'ORDER', status: 'OPEN', sentAt: env.now } })).id;
          targets.set(key, orderId);
        }
        await tx.posKitchenItem.update({ where: { id: it.id }, data: { orderId, course, version: { increment: 1 } } });
        this.touch(env, [it.orderId, orderId], [it.stationId], 'COURSE');
      }
    }
    return { lineIds: lines.map((l) => l.id), course };
  }

  /** Bu şubenin adisyon yazıcısı: istenen ya da varsayılan. */
  private async billPrinter(env: Env, printerId?: string | null): Promise<PrinterRow | null> {
    const { tx, ctx } = env;
    if (printerId) {
      const p = await tx.posPrinter.findUnique({ where: { id: printerId } });
      if (!p || p.branchId !== ctx.branchId || p.archivedAt || p.kind !== 'PRINTER' || p.deviceType === 'LABEL') throw bad('POS_PRINTER_NOT_FOUND', tmsg('Yazıcı bulunamadı.'));
      return p;
    }
    return billPrinter(tx, ctx);
  }

  private scope(env: Env) {
    return { accountId: env.ctx.accountId, businessId: env.ctx.businessId, branchId: env.ctx.branchId };
  }

  /** Ön hesap fişi; ayara göre masa "hesap istendi" (renk). */
  private async printBill(env: Env, a: KitchenCommandArgs, printerId?: string) {
    const { tx, ctx, now } = env;
    if (!a.ticket.lines.some((l) => !l.removedAt)) throw bad('POS_TICKET_EMPTY', tmsg('Adisyonda ürün yok.'));
    const billRule = targetsFor(env.rules, 'BILL', this.channel(env))[0];
    const printer = await this.billPrinter(env, printerId ?? billRule?.printerId ?? undefined);
    if (!printer) throw bad('POS_NO_BILL_PRINTER', tmsg('Şubede varsayılan adisyon yazıcısı yok; yazıcı seçin ya da panelden varsayılan yazıcı belirleyin.'));
    const data = await this.receipts.billData(tx, this.scope(env), env.ticket.id, 'BILL');
    const doc = await this.receipts.document(tx, this.scope(env), 'BILL', data, { columns: printer.columns, trackingTicketId: env.ticket.id });
    const rule = targetsFor(env.rules, 'BILL', this.channel(env))[0];
    const job = await this.queue.enqueue(tx, {
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      printerId: printer.id,
      kind: 'BILL',
      document: doc.document,
      copies: (rule?.copies || env.values.billCopies || 1) * printer.copies,
      ticketId: env.ticket.id,
      templateId: doc.templateId,
      templateVersion: doc.templateVersion,
      dedupeKey: `${env.opKey}:${printer.id}:BILL`,
      createdByName: ctx.staffName,
      createdTerminalId: ctx.terminalId,
    });
    if (env.values.billPrintedColor) a.ticketData.billPrintedAt = now;
    if (env.values.billPrintedColor) Object.assign(a.ticketData, { billRequestedAt: env.ticket.billRequestedAt ?? now, payingAt: null });
    return { printerId: printer.id, printerName: printer.name, jobId: job.id };
  }

  /** Kapanış fişi (ödeme): masalıda `printOnCloseTable`, hızlı satışta `printOnCloseQuick` kuralıyla. */
  private async closeSlip(env: Env) {
    const { tx, ctx } = env;
    const channel = this.channel(env);
    const event: PrintEvent = channel === 'DINE_IN' ? 'CLOSE_TABLE' : 'CLOSE_QUICK';
    const on = channel === 'DINE_IN' ? env.values.printOnCloseTable : env.values.printOnCloseQuick;
    if (!on) return;
    const rules = targetsFor(env.rules, event, channel);
    if (!rules.length) return;
    // Kapanışta tek fiş. Yalnız bütün başarılı ödeme yöntemleri açıkça
    // kapatıldıysa baskıyı atla. Eski yöntemler ve sıfır tutarlı kapanışlar
    // genel kuralı devralır. İptaller, başarısız ve bekleyen ödemeler sayılmaz.
    const paid = await tx.posTicketPayment.findMany({
      where: { accountId: ctx.accountId, ticketId: env.ticket.id, status: 'SUCCESS', amount: { gt: 0 } },
      select: { paymentMethodId: true },
    });
    const ids = new Set(paid.map(p => p.paymentMethodId));
    if (ids.size && !ids.has(null)) {
      const optedOut = await tx.posPaymentMethod.count({
        where: { accountId: ctx.accountId, businessId: ctx.businessId, id: { in: [...ids] as string[] },
          receiptConfigured: true, printReceipt: false },
      });
      if (optedOut === ids.size) return;
    }
    let data: Awaited<ReturnType<PosReceiptsService['billData']>> | null = null;
    for (const rule of rules) {
      const printer = rule.target === 'PRINTER' && rule.printerId ? await tx.posPrinter.findFirst({ where: { id: rule.printerId, branchId: ctx.branchId, archivedAt: null, kind: 'PRINTER' } }) : await this.billPrinter(env, null);
      if (!printer) continue;
      data ??= await this.receipts.billData(tx, this.scope(env), env.ticket.id, 'RECEIPT');
      const doc = await this.receipts.document(tx, this.scope(env), 'BILL', data, { columns: printer.columns, trackingTicketId: env.ticket.id });
      await this.queue.enqueue(tx, {
        accountId: ctx.accountId,
        branchId: ctx.branchId,
        printerId: printer.id,
        kind: 'RECEIPT',
        document: doc.document,
        copies: (rule.copies || 1) * printer.copies,
        ticketId: env.ticket.id,
        templateId: doc.templateId,
        templateVersion: doc.templateVersion,
        dedupeKey: `${env.opKey}:${printer.id}:RECEIPT`,
        createdByName: ctx.staffName,
        createdTerminalId: ctx.terminalId,
        printedLocally: env.local.has(`${printer.id}:RECEIPT`),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Basım ve yayın
  // ---------------------------------------------------------------------------

  /** Biriken mutfak fişlerini kurallara göre yazıcı başına tek işe çevirir. */
  private async flushPrints(env: Env) {
    const { tx, ctx } = env;
    if (!env.prints.length) return;
    const channel = this.channel(env);
    const kinds = [...new Set(env.prints.map((b) => b.kind))];
    const r = await this.routing(env, env.prints.flatMap((b) => b.items.map((i) => i.menuItemId ?? null)));
    const printerRow = new Map(r.printers.map((p) => [p.id, p]));
    const stationName = new Map(r.stations.map((s) => [s.id, s.name]));
    for (const kind of kinds) {
      const batches = env.prints.filter((b) => b.kind === kind);
      const event: PrintEvent = batches[0].event ?? (kind === 'VOID' || kind === 'WASTE' ? 'VOID' : kind === 'MOVE' ? 'MOVE_TABLE' : kind === 'MERGE' ? 'MERGE' : kind === 'ORDER' && channel === 'TAKEAWAY' ? 'TAKEAWAY' : 'ORDER');
      const enabled: Partial<Record<PrintEvent, boolean>> = {
        DELIVERY_CONFIRM: env.values.printOnDeliveryConfirm,
        TAKEAWAY: env.values.printOnTakeaway,
        NEW_COVER: env.values.printOnNewCover,
        ORDER: env.values.printOnOrder,
        VOID: env.values.printOnVoid,
        MOVE_TABLE: env.values.printOnTableMove,
        MERGE: env.values.printOnMerge,
      };
      const toggle = enabled[event];
      // Yeniden gönderim elle istenir: kural ve anahtardan bağımsız istasyon yazıcılarına.
      const rules: PrintRule[] = kind === 'RESEND' ? [{ id: 'resend', event: 'ORDER', channels: [], target: 'STATIONS', copies: 1, enabled: true }] : toggle ? targetsFor(env.rules, event, channel) : [];
      const perPrinter = new Map<string, { batches: PrintBatch[]; copies: number }>();
      const add = (printerId: string, b: PrintBatch[], copies: number) => {
        const p = printerRow.get(printerId);
        if (!p || p.kind !== 'PRINTER') return;
        const cur = perPrinter.get(printerId) ?? { batches: [], copies };
        for (const x of b) if (!cur.batches.includes(x)) cur.batches.push(x);
        cur.copies = Math.max(cur.copies, copies);
        perPrinter.set(printerId, cur);
      };
      for (const rule of rules) {
        const copies = rule.copies || 1;
        if (rule.target === 'STATIONS') for (const b of batches) for (const p of b.printerIds) add(p, [b], copies);
        else if (rule.target === 'PRINTER' && rule.printerId) add(rule.printerId, batches, copies);
        else if (rule.target === 'BILL_PRINTER') {
          const def = await this.billPrinter(env);
          if (def) add(def.id, batches, copies);
        }
      }
      for (const [printerId, { batches: bs, copies }] of perPrinter) {
        const printer = printerRow.get(printerId)!;
        const stationId = bs.find((b) => b.stationId)?.stationId ?? printer.stationId ?? null;
        const allItems = bs.flatMap((b) => b.items);
        const parts = env.values.singleTicket ? [allItems] : allItems.map(item => [item]);
        const wholeLocal = env.local.has(`${printerId}:KITCHEN:${Math.round(allItems.reduce((sum, x) => sum + x.quantity, 0) * 1000)}`);
        const partLocal = env.values.singleTicket ? new Set<PrintItem>() : locallyPrintedParts(env.local, printerId, allItems);
        for (const [index, items] of parts.entries()) {
          const courses = [...new Set(items.map((i) => i.course ?? null))];
          const course = courses.length === 1 ? courses[0] : null;
          const data: KitchenReceiptData = {
            kind,
            businessName: ctx.businessName,
            branchName: ctx.branchName,
            stationName: stationId ? (stationName.get(stationId) ?? null) : null,
            ticketNumber: env.ticket.number,
            callNumber: env.ticket.callNumber,
            tableName: env.ticket.table?.name ?? null,
            areaName: env.ticket.table?.area.name ?? null,
            fromTableName: bs.find((b) => b.fromTableName)?.fromTableName ?? null,
            orderType: env.ticket.orderType,
            typeName: env.ticket.typeName,
            guestCount: env.ticket.guestCount,
            waiterName: env.ticket.waiterName,
            staffName: ctx.staffName,
            terminalName: ctx.terminalName,
            at: env.now.toISOString(),
            timezone: ctx.timezone,
            course,
            courseName: course && this.coursesOn(env) ? courseName(course, env.values.courseNames) : null,
            ticketNote: env.ticket.ticketNote,
            reason: bs.find((b) => b.reason)?.reason ?? null,
            items: items.map((i) => {
              const info = i.menuItemId ? r.ctx.items.get(i.menuItemId) : undefined;
              return { name: i.name, quantity: i.quantity, detail: i.detail, note: i.note ?? null, delta: i.delta ?? null, course: i.course ?? null, weighed: info?.weighed, names: info?.names };
            }),
          };
          const receiptKind: ReceiptKind = kind === 'VOID' || kind === 'WASTE' ? 'VOID' : kind === 'MOVE' || kind === 'MERGE' ? 'MOVE' : 'KITCHEN';
          const doc = await this.receipts.document(tx, this.scope(env), receiptKind, data, { columns: printer.columns, stationId });
          const tag = event === 'NEW_COVER' ? event : kind === 'ORDER' ? 'KITCHEN' : kind;
          await this.queue.enqueue(tx, {
            accountId: ctx.accountId,
            branchId: ctx.branchId,
            printerId,
            kind: receiptKind,
            document: doc.document,
            copies: copies * printer.copies,
            ticketId: env.ticket.id,
            kitchenOrderId: bs.find((b) => b.orderId)?.orderId ?? null,
            templateId: doc.templateId,
            templateVersion: doc.templateVersion,
            dedupeKey: `${env.opKey}:${printerId}:${tag}` + (index ? ':' + index : ''),
            createdByName: ctx.staffName,
            createdTerminalId: ctx.terminalId,
            printedLocally: tag === 'KITCHEN' && (wholeLocal || partLocal.has(items[0])),
          });
        }
      }
    }
    env.prints = [];
  }

  /** Fişleri kuyruğa yazar, sipariş durumlarını tazeler ve işlem kaydedilince yayınlar. */
  private async finish(env: Env) {
    await this.flushPrints(env);
    if (!env.orders.size && !env.reasons.size) return;
    const orderIds = [...env.orders];
    await this.recomputeOrders(env.tx, orderIds, env.now);
    const branchId = env.ctx.branchId;
    if ((env.reasons.has('SEND') || env.reasons.has('FIRE')) && await env.tx.posKitchenItem.count({ where: { orderId: { in: orderIds }, status: 'SENT' } })) {
      await notifyTerminals(env.tx, env.ctx, 'ORDER', env.opKey);
    }
    const e = { type: 'kitchen' as const, ticketId: env.ticket.id, orderIds, stationIds: [...env.stations], reason: [...env.reasons].join(',') };
    onCommit(() => this.events.publish(branchId, e));
  }
}
