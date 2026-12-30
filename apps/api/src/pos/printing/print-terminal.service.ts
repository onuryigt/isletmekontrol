/**
 * POS-6: satış ekranından yazdırma (personel oturumu). Şube özeti (3 parçalı
 * durum göstergesi), idempotent yazdırma istekleri (POS-10a çevrimdışı
 * sözleşmesi, docs/pos-6.md §3.2), işi yeniden deneme ve başka yazıcıya gönderme.
 */
import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { PosPrinter, PosPrintJob } from '@prisma/client';

import { hiddenOptions } from '../option-print';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { i18nOf } from '../catalog-extras';
import type { StaffCtx } from '../pos-auth.service';
import { assertTicketsVisible } from '../ticket-visibility';
import { channelOf } from '../kitchen/board';
import { isReprint } from './print-queue-machine';
import { billPrinter, labelPrinter } from './terminal-print';
import { targetsFor, DEFAULT_PRINT_SETTINGS } from './print-settings';
import { jobView, PosPrintQueueService, type JobView } from './print-queue.service';
import { messageDocument, PRINTER_MESSAGE_MAX, testDocument } from './print-queue-docs';
import type { PrintRequestDto } from './print-terminal.dto';
import type { PrintDocument, ReceiptBlock } from './print-types';
import { activeTemplate, shownWifi, PosReceiptsService } from './receipts.service';
import { defaultBlocks, safeBlocks } from './receipt-blocks';
import { destinationsFor, type RouteContext } from '../kitchen/kitchen-routing';
import { centerRoutes } from '../revenue-centers/center-stations';
import { tmsg } from '../../i18n/msg';
import { ensurePaymentMethods } from '../payment-methods.service';

const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

export const requestKey = (clientRequestId: string) => `req:${clientRequestId}`;

/** İsteğin işlerinden tek durum: hata > gönderiliyor > bekliyor > basıldı. */
export function requestStatus(jobs: { status: string }[]): string {
  if (!jobs.length) return 'PENDING';
  if (jobs.some((j) => j.status === 'FAILED')) return 'FAILED';
  if (jobs.every((j) => j.status === 'CANCELLED')) return 'CANCELLED';
  if (jobs.every((j) => j.status === 'PRINTED' || j.status === 'CANCELLED')) return 'PRINTED';
  if (jobs.some((j) => j.status === 'PENDING')) return 'PENDING';
  return 'DISPATCHED';
}

/** Müşterinin tutarlarını taşıyan fişler. */
const MONEY_RECEIPTS: string[] = ['BILL', 'RECEIPT'];

@Injectable()
export class PosPrintTerminalService {
  constructor(
    private readonly db: PrismaService,
    private readonly queue: PosPrintQueueService,
    private readonly receipts: PosReceiptsService,
  ) {}

  private async printerMessagesEnabled(tx: Tx, businessId: string) {
    try {
      return (await this.receipts.printSettings(tx, businessId)).values.printerMessages;
    } catch {
      return DEFAULT_PRINT_SETTINGS.printerMessages;
    }
  }

  /**
   * Bağlantı yokken kasanın fişi kendisi basabilmesi için gerekenler: yazıcılar,
   * ürün → istasyon yazıcıları, şablon blokları, yazdırma ayarları ve fiş başlığı.
   * Satış ekranı bunu çevrimiçiyken saklar (docs/pos-cevrimdisi.md §22).
   */
  async kit(ctx: StaffCtx) {
    const { logoKey, ...kit } = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const scope = { accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId };
      await ensurePaymentMethods(tx, ctx.accountId, ctx.businessId);
      const [ps, stations, printers, routes, categories, items, business, info, terminal, bill, methods] = await Promise.all([
        this.receipts.printSettings(tx, ctx.businessId),
        tx.posStation.findMany({ where: { businessId: ctx.businessId, archivedAt: null, OR: [{ branchId: null }, { branchId: ctx.branchId }] }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
        tx.posPrinter.findMany({ where: { branchId: ctx.branchId, archivedAt: null, deviceType: { not: 'LABEL' } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
        tx.posStationRoute.findMany({ where: { businessId: ctx.businessId } }),
        tx.posMenuCategory.findMany({ where: { businessId: ctx.businessId }, select: { id: true, parentId: true } }),
        tx.posMenuItem.findMany({ where: { businessId: ctx.businessId }, select: { id: true, menuCategoryId: true, printAsSingleLine: true, saleUnit: true, nameI18n: true } }),
        tx.business.findFirst({ where: { id: ctx.businessId, accountId: ctx.accountId }, select: { name: true, legalName: true, address: true, district: true, city: true, phone: true, taxOffice: true, taxNumber: true } }),
        tx.posBranchInfo.findUnique({ where: { branchId: ctx.branchId }, select: { wifi: true, receiptFooter: true, qrUrl: true } }),
        tx.posTerminal.findUnique({ where: { id: ctx.terminalId }, select: { paymentDrawerEnabled: true } }),
        billPrinter(tx, ctx),
        tx.posPaymentMethod.findMany({ where: { accountId: ctx.accountId, businessId: ctx.businessId }, select: { id: true, name: true, openDrawer: true, printReceipt: true, receiptConfigured: true } }),
      ]);
      const values = { ...DEFAULT_PRINT_SETTINGS, ...ps.values };
      const route: RouteContext = {
        items: new Map(items.map((i) => [i.id, { menuCategoryId: i.menuCategoryId, printAsSingleLine: i.printAsSingleLine }])),
        categories: new Map(categories.map((c) => [c.id, c.parentId])),
        routes: routes.map((r) => ({ menuItemId: r.menuItemId, menuCategoryId: r.menuCategoryId, stationId: r.stationId, printerId: r.printerId })),
        stations: stations.map((s) => ({ id: s.id, isDefault: s.isDefault })),
        printers: printers.map((p) => ({ id: p.id, stationId: p.stationId, kind: p.kind })),
        settings: { useOwnPrinters: values.useOwnPrinters, splitSetComponents: values.splitSetComponents, setMenuSingleLine: values.setMenuSingleLine },
      };
      const slim = (d: { stationId: string | null; printerIds: string[] }[]) => d.map((x) => ({ stationId: x.stationId, printerIds: x.printerIds }));
      // Ürün başına yalnız genel yerden farklı olan yazılır.
      const routeOf = (stationSwaps: Record<string, string>) => {
        const at = { ...route, stationSwaps };
        const fallback = slim(destinationsFor(null, at));
        const same = JSON.stringify(fallback);
        const destinations: Record<string, { stationId: string | null; printerIds: string[] }[]> = {};
        for (const i of items) {
          const d = slim(destinationsFor(i.id, at));
          if (JSON.stringify(d) !== same) destinations[i.id] = d;
        }
        return { destinations, fallback };
      };
      const { destinations, fallback } = routeOf({});
      const byCenter = await centerRoutes(tx, ctx, routeOf);
      const blocks = async (kind: 'KITCHEN' | 'BILL', stationId?: string | null) => {
        const tpl = await activeTemplate(tx, scope, kind, stationId);
        return tpl ? safeBlocks(kind, tpl.blocks) : defaultBlocks(kind);
      };
      const kitchen: Record<string, ReceiptBlock[]> = {};
      for (const s of stations) kitchen[s.id] = await blocks('KITCHEN', s.id);
      const billBlocks = await blocks('BILL');
      const general = await blocks('KITCHEN');
      const slips = [general, ...Object.values(kitchen)];
      const on = (b: ReceiptBlock[], key: string) => b.find((x) => x.type === 'ITEMS' && x.enabled)?.options[key];
      const languages = new Set(slips.map((b) => on(b, 'secondLanguage')).filter((l): l is string => typeof l === 'string' && !!l));
      const itemNames: Record<string, Record<string, string>> = {};
      if (languages.size) {
        for (const i of items) {
          const names = Object.entries(i18nOf(i.nameI18n)).filter(([l]) => languages.has(l));
          if (names.length) itemNames[i.id] = Object.fromEntries(names);
        }
      }
      const merges = [billBlocks, ...slips].some((b) => on(b, 'mergeSame') === true);
      const hidden = await hiddenOptions(tx, ctx.businessId);
      const tipRates = await this.receipts.tipRates(tx, scope, billBlocks);
      const place = [business?.district, business?.city].filter(Boolean).join('/');
      // Kasa yalnız kendi basabileceği yazıcıları görür (ağ ve USB; başka kasaya bağlı olanlar hariç).
      const local = printers.filter((p) => p.kind === 'PRINTER' && (p.connection === 'NETWORK' || p.connection === 'USB') && (!p.bridgeTerminalId || p.bridgeTerminalId === ctx.terminalId));
      return {
        logoKey: await this.receipts.billLogoKey(tx, scope, billBlocks, values),
        version: 1,
        // Kasa, ürün başına fişte yalnız basabildiği parçaları bildirebilir (`KITCHEN_PART`).
        acceptsPrintedParts: true,
        at: new Date().toISOString(),
        business: {
          name: business?.name ?? ctx.businessName,
          legalName: business?.legalName ?? null,
          address: [business?.address, place].filter(Boolean).join(' ') || null,
          phone: business?.phone ?? null,
          taxOffice: business?.taxOffice ?? null,
          taxNumber: business?.taxNumber ?? null,
        },
        branchName: ctx.branchName,
        terminalName: ctx.terminalName,
        timezone: ctx.timezone,
        currency: ctx.currency,
        wifi: shownWifi(info?.wifi),
        footer: info?.receiptFooter ?? null,
        qr: info?.qrUrl ? { url: info.qrUrl, caption: null } : null,
        settings: values,
        rules: ps.rules,
        printers: local.map((p) => ({ id: p.id, name: p.name, connection: p.connection, host: p.host, port: p.port, usbName: p.usbName, columns: p.columns, copies: p.copies, stationId: p.stationId })),
        stations: stations.map((s) => ({ id: s.id, name: s.name })),
        billPrinterId: bill && local.some((p) => p.id === bill.id) ? bill.id : null,
        paymentDrawer: !!terminal?.paymentDrawerEnabled,
        // Fiş tercihi hiç ayarlanmamış yöntem genel kuralı izler (kapanış fişiyle aynı).
        methods: methods.map((m) => ({ id: m.id, name: m.name, openDrawer: m.openDrawer, printReceipt: !m.receiptConfigured || m.printReceipt })),
        destinations,
        fallback,
        // Gelir merkezinin kendi hazırlık yeri varsa.
        ...(byCenter ? { centerRoutes: byCenter } : {}),
        blocks: { kitchen: general, kitchenByStation: kitchen, bill: billBlocks },
        // Yalnız açık olan fiş seçeneklerinin verisi; hepsi kapalıysa paket eskisiyle aynıdır.
        ...(languages.size ? { itemNames } : {}),
        ...(merges ? { weighedItemIds: items.filter((i) => i.saleUnit === 'KG').map((i) => i.id) } : {}),
        ...(hidden.bill.length || hidden.kitchen.length ? { hiddenOptions: hidden } : {}),
        ...(tipRates ? { tipRates } : {}),
      };
    });
    // Görsel işlem dışında hazırlanır; en çok üç yazıcı genişliği vardır (32, 42, 48).
    const logo = logoKey ? await this.receipts.logoByColumns(logoKey, kit.printers.map((p) => p.columns)) : null;
    return logo ? { ...kit, billLogoByColumns: logo } : kit;
  }

  async status(ctx: StaffCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const s = await this.queue.branchStatus(tx, ctx.branchId);
      const me = await tx.posTerminal.findUnique({
        where: { id: ctx.terminalId },
        select: { bridgeTerminalId: true, printBridgeId: true, paymentDrawerEnabled: true },
      });
      return {
        ...s,
        scaleEnabled: (await this.receipts.printSettings(tx, ctx.businessId)).values.scaleEnabled,
        canOpenDrawer: ctx.access.coversBranch('POS_CASH_DRAWER', { id: ctx.branchId, businessId: ctx.businessId }),
        billPrinterId: (await billPrinter(tx, ctx))?.id ?? null,
        /** Boşsa bu cihazdan ürün etiketi basılamaz. */
        labelPrinterId: (await labelPrinter(tx, ctx))?.id ?? null,
        printBridgeId: me?.printBridgeId ?? null,
        paymentDrawerEnabled: me?.paymentDrawerEnabled ?? false,
        terminalBridgeId: me?.bridgeTerminalId ?? null,
        printerMessages: await this.printerMessagesEnabled(tx, ctx.businessId),
        messageMax: PRINTER_MESSAGE_MAX,
      };
    });
  }

  private async printer(tx: Tx, ctx: StaffCtx, id: string | undefined, opts: { required: string }) {
    if (!id) throw bad('POS_PRINTER_REQUIRED', opts.required);
    const p = await tx.posPrinter.findUnique({ where: { id } });
    if (!p || p.branchId !== ctx.branchId || p.archivedAt) throw bad('POS_PRINTER_INVALID', tmsg('Yazıcı bulunamadı ya da bu şubenin değil.'));
    if (p.kind === 'KDS') throw bad('POS_PRINTER_IS_KDS', tmsg('Mutfak ekranına (KDS) fiş gönderilemez.'));
    return p;
  }

  private async ticket(tx: Tx, ctx: StaffCtx, id: string | undefined) {
    if (!id) throw bad('POS_TICKET_REQUIRED', tmsg('Adisyon seçilmedi.'));
    const t = await tx.posTicket.findUnique({
      where: { id },
      select: { id: true, branchId: true, orderType: true, tableId: true },
    });
    if (!t || t.branchId !== ctx.branchId)
      throw new NotFoundException({
        statusCode: 404,
        code: 'POS_TICKET_NOT_FOUND',
        message: 'Adisyon bulunamadı.',
      });
    await assertTicketsVisible(tx, ctx, [t.id]);
    return t;
  }

  private async views(tx: Tx, jobs: PosPrintJob[]): Promise<JobView[]> {
    const names = await this.queue.printerNames(
      tx,
      jobs.map((j) => j.printerId),
    );
    return jobs.map((j) => jobView(j, names.get(j.printerId) ?? null));
  }

  private async findJobs(tx: Tx, ctx: StaffCtx, clientRequestId: string) {
    const key = requestKey(clientRequestId);
    return tx.posPrintJob.findMany({
      where: {
        branchId: ctx.branchId,
        OR: [{ dedupeKey: key }, { dedupeKey: { startsWith: `${key}:` } }],
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async answer(tx: Tx, ctx: StaffCtx, clientRequestId: string, duplicate: boolean, found?: PosPrintJob[]) {
    const jobs = found ?? (await this.findJobs(tx, ctx, clientRequestId));
    const views = await this.views(tx, jobs);
    const failed = views.find((j) => j.status === 'FAILED') ?? views.find((j) => j.errorCode === 'NO_BRIDGE');
    return {
      clientRequestId,
      status: requestStatus(views),
      errorCode: failed?.errorCode ?? null,
      error: failed?.error ?? null,
      noBridge: views.some((j) => j.status === 'PENDING' && j.errorCode === 'NO_BRIDGE'),
      duplicate,
      jobs: views,
    };
  }

  /** `GET /pos/print/requests/:clientRequestId`: yoksa 404 (istek sunucuya henüz ulaşmadı). */
  async getRequest(ctx: StaffCtx, clientRequestId: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const jobs = await this.findJobs(tx, ctx, clientRequestId);
      if (!jobs.length)
        throw new NotFoundException({
          statusCode: 404,
          code: 'POS_PRINT_REQUEST_UNKNOWN',
          message: 'Bu yazdırma isteği sunucuya ulaşmadı.',
        });
      return this.answer(tx, ctx, clientRequestId, false);
    });
  }

  async request(ctx: StaffCtx, dto: PrintRequestDto) {
    const key = requestKey(dto.clientRequestId);
    const now = new Date();
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      if ((await this.findJobs(tx, ctx, dto.clientRequestId)).length) return this.answer(tx, ctx, dto.clientRequestId, true);
      const base = {
        accountId: ctx.accountId,
        branchId: ctx.branchId,
        createdByName: ctx.staffName,
        createdTerminalId: ctx.terminalId,
      };
      let duplicate = false;
      switch (dto.kind) {
        case 'TEST': {
          const p = await this.printer(tx, ctx, dto.printerId, {
            required: 'Denenecek yazıcıyı seçin.',
          });
          const doc = testDocument({
            printerName: p.name,
            connection: p.connection,
            columns: p.columns,
            branchName: ctx.branchName,
            businessName: ctx.businessName,
            staffName: ctx.staffName,
            at: now,
            timezone: ctx.timezone,
          });
          duplicate = (
            await this.queue.enqueue(tx, {
              ...base,
              printerId: p.id,
              kind: 'TEST',
              document: doc,
              copies: 1,
              dedupeKey: key,
            })
          ).duplicate;
          break;
        }
        case 'MESSAGE': {
          if (!(await this.printerMessagesEnabled(tx, ctx.businessId))) throw bad('POS_MESSAGE_DISABLED', tmsg('Yazıcıya mesaj gönderme ayarı kapalı.'));
          const message = (dto.message ?? '').trim();
          if (!message) throw bad('POS_MESSAGE_EMPTY', tmsg('Mesaj boş olamaz.'));
          if ([...message].length > PRINTER_MESSAGE_MAX) throw bad('POS_MESSAGE_TOO_LONG', tmsg('Mesaj en çok {sayi} karakter olabilir.', { sayi: PRINTER_MESSAGE_MAX }));
          const p = await this.printer(tx, ctx, dto.printerId, {
            required: 'Mesajın gideceği yazıcıyı seçin.',
          });
          if (p.deviceType === 'LABEL') throw bad('POS_MESSAGE_LABEL_PRINTER', tmsg('Etiket yazıcısına mesaj gönderilemez.'));
          let tableName: string | null = null;
          if (dto.tableId) {
            const t = await tx.posTable.findUnique({
              where: { id: dto.tableId },
              select: { name: true, branchId: true },
            });
            if (!t || t.branchId !== ctx.branchId) throw bad('POS_TABLE_INVALID', tmsg('Masa bulunamadı.'));
            tableName = t.name;
          }
          const doc = messageDocument({
            message,
            printerName: p.name,
            columns: p.columns,
            staffName: ctx.staffName,
            terminalName: ctx.terminalName,
            tableName,
            at: now,
            timezone: ctx.timezone,
          });
          duplicate = (
            await this.queue.enqueue(tx, {
              ...base,
              printerId: p.id,
              kind: 'MESSAGE',
              document: doc,
              copies: 1,
              dedupeKey: key,
            })
          ).duplicate;
          break;
        }
        case 'REPRINT_BILL': {
          // Hesap fişini yeniden basmak ayrı yetki (fişle ikinci tahsilat/ödeme kanıtı riskine karşı).
          if (!ctx.access.coversBranch('POS_REPRINT', { id: ctx.branchId, businessId: ctx.businessId })) {
            throw new ForbiddenException({ statusCode: 403, code: 'POS_REPRINT_NOT_ALLOWED', message: 'Hesap fişini yeniden yazdırma yetkiniz yok.' });
          }
          const t = await this.ticket(tx, ctx, dto.ticketId);
          const settings = await this.receipts.printSettings(tx, ctx.businessId);
          const rule = targetsFor(settings.rules, 'BILL', channelOf(t.orderType, !!t.tableId))[0];
          const id = dto.printerId ?? rule?.printerId;
          const p = id ? await this.printer(tx, ctx, id, { required: '' }) : await this.defaultPrinter(tx, ctx);
          if (p.deviceType === 'LABEL') throw bad('POS_PRINTER_INVALID', tmsg('Etiket yazıcısına hesap fişi gönderilemez.'));
          const rendered = await this.bill(tx, ctx, t.id, 'BILL', p.columns);
          duplicate = (
            await this.queue.enqueue(tx, {
              ...base,
              printerId: p.id,
              kind: 'BILL',
              copies: (rule?.copies ?? settings.values.billCopies) * p.copies,
              document: rendered.document,
              templateId: rendered.templateId,
              templateVersion: rendered.templateVersion,
              ticketId: t.id,
              dedupeKey: key,
            })
          ).duplicate;
          break;
        }
        case 'PAYMENT_RECEIPT':
          return this.paymentReceipt(tx, ctx, dto);
        case 'REPRINT_KITCHEN': {
          const t = await this.ticket(tx, ctx, dto.ticketId);
          if (dto.printerId) await this.printer(tx, ctx, dto.printerId, { required: '' });
          const rows = await tx.posPrintJob.findMany({
            where: {
              accountId: ctx.accountId, branchId: ctx.branchId, ticketId: t.id,
              kind: 'KITCHEN',
              status: { not: 'CANCELLED' },
              ...(dto.printerId ? { printerId: dto.printerId } : {}),
              NOT: { dedupeKey: { startsWith: 'req:' } },
            },
            orderBy: { createdAt: 'asc' },
          });
          const jobs = rows.filter(j => !isReprint(j.kind, j.dedupeKey));
          if (!jobs.length) throw bad('POS_NOTHING_TO_REPRINT', tmsg('Bu adisyonun mutfak fişi yok.'));
          let n = 0;
          for (const j of jobs) {
            const doc = j.document as unknown as PrintDocument;
            const again: PrintDocument = {
              ...doc,
              lines: [{ text: 'TEKRAR', align: 'center', bold: true, invert: true }, ...(doc.lines ?? [])],
            };
            n += 1;
            const r = await this.queue.enqueue(tx, {
              ...base,
              printerId: dto.printerId ?? j.printerId,
              kind: 'KITCHEN',
              document: again,
              copies: j.copies,
              ticketId: t.id,
              kitchenOrderId: j.kitchenOrderId,
              templateId: j.templateId,
              templateVersion: j.templateVersion,
              dedupeKey: n === 1 ? key : `${key}:${n}`,
            });
            if (n === 1) duplicate = r.duplicate;
          }
          break;
        }
      }
      return this.answer(tx, ctx, dto.clientRequestId, duplicate);
    });
  }

  /**
   * Ödeme fişi (kasadaki ödeme düğmesi). Kapanışın otomatik fişi ödemeyle aynı
   * işlemde kuyruğa girer; o ödemeden sonra kuyrukta fiş varsa yenisi eklenmez,
   * var olan döner. Yoksa ödeme kimliğiyle bir kez eklenir: istemci her denemede
   * yeni `clientRequestId` verse de ikinci fiş çıkmaz.
   */
  private async paymentReceipt(tx: Tx, ctx: StaffCtx, dto: PrintRequestDto) {
    const t = await this.ticket(tx, ctx, dto.ticketId);
    // Yalnız ödemeyi alan kişi: başkasının fişini yeniden basmak POS_REPRINT ister.
    const payment = dto.paymentId
      ? await tx.posTicketPayment.findFirst({
          where: { id: dto.paymentId, accountId: ctx.accountId, ticketId: t.id, status: 'SUCCESS', takenByMembershipId: ctx.membershipId },
          select: { id: true, createdAt: true },
        })
      : null;
    if (!payment) throw bad('POS_RECEIPT_PAYMENT_REQUIRED', tmsg('Bu adisyonda kaydedilmiş ödemeniz yok.'));
    const dedupeKey = `payment:${payment.id}:RECEIPT`;
    const queued = await tx.posPrintJob.findMany({
      where: { accountId: ctx.accountId, branchId: ctx.branchId, ticketId: t.id, kind: 'RECEIPT', OR: [{ dedupeKey }, { createdAt: { gte: payment.createdAt } }] },
      orderBy: { createdAt: 'asc' },
    });
    if (queued.length) return this.answer(tx, ctx, dto.clientRequestId, true, queued);
    const channel = channelOf(t.orderType, !!t.tableId);
    const settings = await this.receipts.printSettings(tx, ctx.businessId);
    const rule = targetsFor(settings.rules, channel === 'DINE_IN' ? 'CLOSE_TABLE' : 'CLOSE_QUICK', channel)[0];
    const printerId = dto.printerId ?? rule?.printerId;
    const p = printerId ? await this.printer(tx, ctx, printerId, { required: '' }) : await this.defaultPrinter(tx, ctx);
    if (p.deviceType === 'LABEL') throw bad('POS_PRINTER_INVALID', tmsg('Etiket yazıcısına hesap fişi gönderilemez.'));
    const { id, duplicate } = await this.queue.enqueue(tx, {
      ...(await this.bill(tx, ctx, t.id, 'RECEIPT', p.columns)),
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      createdByName: ctx.staffName,
      createdTerminalId: ctx.terminalId,
      printerId: p.id,
      kind: 'RECEIPT',
      copies: (rule?.copies || 1) * p.copies,
      ticketId: t.id,
      dedupeKey,
    });
    return this.answer(tx, ctx, dto.clientRequestId, duplicate, await tx.posPrintJob.findMany({ where: { id } }));
  }

  /** Hesap (`BILL`) ya da ödeme (`RECEIPT`) fişinin belgesi. */
  private async bill(tx: Tx, ctx: StaffCtx, ticketId: string, kind: 'BILL' | 'RECEIPT', columns: number) {
    const scope = { accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId };
    try {
      const data = await this.receipts.billData(tx, scope, ticketId, kind);
      return await this.receipts.document(tx, scope, 'BILL', data, { columns, trackingTicketId: ticketId });
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: 'POS_RECEIPT_UNAVAILABLE',
        message: 'Hesap fişi hazırlanamadı.',
      });
    }
  }

  private async defaultPrinter(tx: Tx, ctx: StaffCtx): Promise<PosPrinter> {
    const p = await billPrinter(tx, ctx);
    if (!p) throw bad('POS_NO_BILL_PRINTER', tmsg('Şubede varsayılan (adisyon) yazıcısı yok. Panelden bir yazıcıyı varsayılan yapın.'));
    return p;
  }

  private guard(ctx: StaffCtx) {
    return async (job: PosPrintJob, tx: Tx) => {
      if (job.branchId !== ctx.branchId)
        throw new NotFoundException({
          statusCode: 404,
          code: 'POS_PRINT_JOB_NOT_FOUND',
          message: 'Yazdırma işi bulunamadı.',
        });
      // Mutfak fişini herkes yeniden bastırır (yazıcı arızası beklemez); tutar taşıyan fiş adisyonun iznine bağlıdır.
      if (MONEY_RECEIPTS.includes(job.kind)) await assertTicketsVisible(tx, ctx, [job.ticketId]);
    };
  }

  retry(ctx: StaffCtx, jobId: string, expectedRevision?: string) {
    return this.queue.manual(ctx.accountId, jobId, { type: 'RETRY' }, this.guard(ctx), expectedRevision);
  }

  reroute(ctx: StaffCtx, jobId: string, printerId: string, expectedRevision?: string) {
    return this.queue.manual(ctx.accountId, jobId, { type: 'REROUTE', printerId }, this.guard(ctx), expectedRevision);
  }
}
