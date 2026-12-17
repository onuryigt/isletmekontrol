/**
 * POS-6: satış ekranından yazdırma (personel oturumu). Şube özeti (3 parçalı
 * durum göstergesi), idempotent yazdırma istekleri (POS-10a çevrimdışı
 * sözleşmesi, docs/pos-6.md §3.2), işi yeniden deneme ve başka yazıcıya gönderme.
 */
import { BadRequestException, HttpException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { PosPrinter, PosPrintJob } from '@prisma/client';

import { PrismaService, type Tx } from '../../db/prisma.service';
import type { StaffCtx } from '../pos-auth.service';
import { channelOf } from '../kitchen/board';
import { isReprint } from './print-queue-machine';
import { billPrinter } from './terminal-print';
import { targetsFor, DEFAULT_PRINT_SETTINGS } from './print-settings';
import { jobView, PosPrintQueueService, type JobView } from './print-queue.service';
import { messageDocument, PRINTER_MESSAGE_MAX, testDocument } from './print-queue-docs';
import type { PrintRequestDto } from './print-terminal.dto';
import type { PrintDocument } from './print-types';
import { PosReceiptsService } from './receipts.service';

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
    if (!p || p.branchId !== ctx.branchId || p.archivedAt) throw bad('POS_PRINTER_INVALID', 'Yazıcı bulunamadı ya da bu şubenin değil.');
    if (p.kind === 'KDS') throw bad('POS_PRINTER_IS_KDS', 'Mutfak ekranına (KDS) fiş gönderilemez.');
    return p;
  }

  private async ticket(tx: Tx, ctx: StaffCtx, id: string | undefined) {
    if (!id) throw bad('POS_TICKET_REQUIRED', 'Adisyon seçilmedi.');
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

  private async answer(tx: Tx, ctx: StaffCtx, clientRequestId: string, duplicate: boolean) {
    const jobs = await this.findJobs(tx, ctx, clientRequestId);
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
          if (!(await this.printerMessagesEnabled(tx, ctx.businessId))) throw bad('POS_MESSAGE_DISABLED', 'Yazıcıya mesaj gönderme ayarı kapalı.');
          const message = (dto.message ?? '').trim();
          if (!message) throw bad('POS_MESSAGE_EMPTY', 'Mesaj boş olamaz.');
          if ([...message].length > PRINTER_MESSAGE_MAX) throw bad('POS_MESSAGE_TOO_LONG', `Mesaj en çok ${PRINTER_MESSAGE_MAX} karakter olabilir.`);
          const p = await this.printer(tx, ctx, dto.printerId, {
            required: 'Mesajın gideceği yazıcıyı seçin.',
          });
          if (p.deviceType === 'LABEL') throw bad('POS_MESSAGE_LABEL_PRINTER', 'Etiket yazıcısına mesaj gönderilemez.');
          let tableName: string | null = null;
          if (dto.tableId) {
            const t = await tx.posTable.findUnique({
              where: { id: dto.tableId },
              select: { name: true, branchId: true },
            });
            if (!t || t.branchId !== ctx.branchId) throw bad('POS_TABLE_INVALID', 'Masa bulunamadı.');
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
          const t = await this.ticket(tx, ctx, dto.ticketId);
          const settings = await this.receipts.printSettings(tx, ctx.businessId);
          const rule = targetsFor(settings.rules, 'BILL', channelOf(t.orderType, !!t.tableId))[0];
          const id = dto.printerId ?? rule?.printerId;
          const p = id ? await this.printer(tx, ctx, id, { required: '' }) : await this.defaultPrinter(tx, ctx);
          if (p.deviceType === 'LABEL') throw bad('POS_PRINTER_INVALID', 'Etiket yazıcısına hesap fişi gönderilemez.');
          const scope = {
            accountId: ctx.accountId,
            businessId: ctx.businessId,
            branchId: ctx.branchId,
          };
          let rendered: {
            document: PrintDocument;
            templateId: string | null;
            templateVersion: number | null;
          };
          try {
            const data = await this.receipts.billData(tx, scope, t.id, 'BILL');
            rendered = await this.receipts.document(tx, scope, 'BILL', data, {
              columns: p.columns, trackingTicketId: t.id,
            });
          } catch (e) {
            if (e instanceof HttpException) throw e;
            throw new ServiceUnavailableException({
              statusCode: 503,
              code: 'POS_RECEIPT_UNAVAILABLE',
              message: 'Hesap fişi hazırlanamadı.',
            });
          }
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
          if (!jobs.length) throw bad('POS_NOTHING_TO_REPRINT', 'Bu adisyonun mutfak fişi yok.');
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

  private async defaultPrinter(tx: Tx, ctx: StaffCtx): Promise<PosPrinter> {
    const p = await billPrinter(tx, ctx);
    if (!p) throw bad('POS_NO_BILL_PRINTER', 'Şubede varsayılan (adisyon) yazıcısı yok. Panelden bir yazıcıyı varsayılan yapın.');
    return p;
  }

  private guard(ctx: StaffCtx) {
    return (job: PosPrintJob) => {
      if (job.branchId !== ctx.branchId)
        throw new NotFoundException({
          statusCode: 404,
          code: 'POS_PRINT_JOB_NOT_FOUND',
          message: 'Yazdırma işi bulunamadı.',
        });
    };
  }

  retry(ctx: StaffCtx, jobId: string, expectedRevision?: string) {
    return this.queue.manual(ctx.accountId, jobId, { type: 'RETRY' }, this.guard(ctx), expectedRevision);
  }

  reroute(ctx: StaffCtx, jobId: string, printerId: string, expectedRevision?: string) {
    return this.queue.manual(ctx.accountId, jobId, { type: 'REROUTE', printerId }, this.guard(ctx), expectedRevision);
  }
}
