/**
 * POS-6: kalıcı ve onaylı yazdırma kuyruğu (docs/pos-6.md §3).
 * SÖZLEŞME (öteki modüller yalnız bunu kullanır):
 *  - `enqueue(tx, input)`: işlemin içinde iş açar; `dedupeKey` varsa idempotent
 *    (aynı anahtarla var olan işi döner). Dispatch işlem kaydedilince (`onCommit`).
 *    KDS'e iş açılmaz: `{ id: '', status: 'SKIPPED', duplicate: false }`.
 *  - `ticketStatus(tx, ticketId)`: adisyonun iş özetleri (rozet için).
 *
 * Gönderim (dispatch) yazıcının bağlantısına göre:
 *  - CLOUD: sunucu sürücüsü (`PRINT_DRIVER`, print-driver.ts) hemen basar ya da hata döner.
 *  - NETWORK / USB: şubedeki köprü. Yazıcıyı bildirmiş (yetenek) ve canlı akışı
 *    açık köprüye iş itilir; köprü RECEIVED, sonra fiziksel baskıdan sonra
 *    PRINTED ya da FAILED + kod döner. Köprü yoksa iş PENDING kalır
 *    (`errorCode = NO_BRIDGE`, deneme sayılmaz): terminalde "mutfağa gitmedi".
 *    Yalnız çekme kipindeki köprü işini `GET /pos/bridge/jobs` ile alır.
 *  - NONE (KDS) ya da arşivlenmiş yazıcı: yedek varsa yedeğe, yoksa kalıcı NO_PRINTER.
 *
 * Zamanlayıcı (`tick`, ~2 sn): zamanı gelen PENDING/FAILED işleri gönderir,
 * DISPATCHED işlerde alındı (5 sn) ve basıldı (60 sn) zaman aşımını uygular.
 * Testte kapalıdır (`NODE_ENV=test`); `PRINT_QUEUE_TICK_MS` ile açılır, test
 * `tick(now)`'u doğrudan çağırır.
 *
 * Tek API süreci varsayımı (PosEventsService gibi): iş satır kilidiyle
 * (`FOR UPDATE`) korunur, ama köprü kaydı süreç içidir. Birden çok süreçte
 * zamanlayıcı yalnız birinde açılmalı ve köprü olayları LISTEN/NOTIFY ile
 * süreçler arasında taşınmalı.
 */
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, type PosPrintJob, type PosPrinter } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';

import { PrismaService, type Tx } from '../../db/prisma.service';
import { onCommit } from '../../db/request-context';
import { publishKitchenEvent } from '../kitchen/kitchen-events.service';
import { PosEventsService } from '../events.service';
import { PosBridgeRegistry } from './bridge-registry';
import { documentToText as plainText } from './document-text';
import { documentToText } from './receipt-render';
import { printDriverFromEnv, type DriverResult, type PrintDriver } from './print-driver';
import { errorText, isReprint, maxWaitMs, type FailContext, type JobState, type PrintHistoryEntry, PRINT_TIMEOUT_MS, type QueueEvent, RECEIVE_TIMEOUT_MS, transition, waitingSince } from './print-queue-machine';
import { DEFAULT_PRINT_SETTINGS } from './print-settings';
import type { EnqueueInput, PrintDocument, PrintJobStatus } from './print-types';
import { PosReceiptsService } from './receipts.service';
import { tmsg } from '../../i18n/msg';

export interface TicketPrintSummary {
  pending: number;
  printed: number;
  failed: number;
  /** Son başarısız işlerin kısa özeti (rozet ipucu). */
  failures: {
    id: string;
    revision: string;
    retrying: boolean;
    printerName: string;
    kind: string;
    errorCode: string | null;
    error: string | null;
  }[];
  /** Köprüsü bağlı olmadığı için bekleyen iş var: "mutfağa gitmedi". */
  noBridge: boolean;
}

export type PrinterHealth = 'ok' | 'warn' | 'error' | 'unknown';

/** Yazıcının panel ve terminaldeki sağlık rengi. */
export function printerHealth(p: {
  kind: string;
  archived: boolean;
  lastPrintedAt: Date | null;
  lastErrorAt: Date | null;
  pending: number;
  failed: number;
  retrying: number;
  needsBridge: boolean;
  bridgeOnline: boolean;
}): PrinterHealth {
  if (p.kind === 'KDS') return 'ok';
  if (p.archived) return 'unknown';
  if (p.failed > 0) return 'error';
  if (p.needsBridge && !p.bridgeOnline) return p.pending > 0 ? 'error' : 'warn';
  if (p.retrying > 0) return 'warn';
  if (p.lastErrorAt && (!p.lastPrintedAt || p.lastErrorAt > p.lastPrintedAt)) return 'warn';
  return p.lastPrintedAt ? 'ok' : 'unknown';
}

/** Köprü ile basılan bağlantılar. */
export const BRIDGE_CONNECTIONS = ['NETWORK', 'USB'];
const ACTIVE: PrintJobStatus[] = ['PENDING', 'DISPATCHED', 'FAILED'];
/** Hata sayımı bu süreden eski işleri saymaz (eski kalıcı hata sağlığı sonsuza dek kırmızı yapmasın). */
const HEALTH_WINDOW_MS = 24 * 3_600_000;

type JobRow = PosPrintJob;

function toState(j: JobRow): JobState {
  return {
    status: j.status as PrintJobStatus,
    printerId: j.printerId,
    originalPrinterId: j.originalPrinterId,
    attempts: j.attempts,
    maxAttempts: j.maxAttempts,
    failStreak: j.failStreak,
    nextAttemptAt: j.nextAttemptAt,
    dispatchedAt: j.dispatchedAt,
    receivedAt: j.receivedAt,
    printedAt: j.printedAt,
    failedAt: j.failedAt,
    bridgeTerminalId: j.bridgeTerminalId,
    errorCode: j.errorCode,
    error: j.error,
    history: Array.isArray(j.history) ? (j.history as unknown as PrintHistoryEntry[]) : [],
  };
}

function stateData(s: JobState): Prisma.PosPrintJobUncheckedUpdateInput {
  return {
    status: s.status,
    printerId: s.printerId,
    originalPrinterId: s.originalPrinterId,
    attempts: s.attempts,
    maxAttempts: s.maxAttempts,
    failStreak: s.failStreak,
    nextAttemptAt: s.nextAttemptAt,
    dispatchedAt: s.dispatchedAt,
    receivedAt: s.receivedAt,
    printedAt: s.printedAt,
    failedAt: s.failedAt,
    bridgeTerminalId: s.bridgeTerminalId,
    errorCode: s.errorCode,
    error: s.error,
    history: s.history as unknown as Prisma.InputJsonValue,
  };
}

// Shared by terminal, panel and offline status. Compare only after locking the row.
function printRevision(job: Pick<JobRow, 'id' | 'updatedAt' | 'status' | 'attempts' | 'printerId' |
  'receivedAt' | 'errorCode' | 'nextAttemptAt' | 'maxAttempts'>) {
  return createHash('sha256').update(JSON.stringify([job.id, job.updatedAt, job.status,
    job.attempts, job.printerId, job.receivedAt, job.errorCode, job.nextAttemptAt, job.maxAttempts])).digest('hex');
}

export interface JobView {
  revision: string;
  id: string;
  kind: string;
  status: string;
  /** FAILED ama yeniden denenecek. */
  retrying: boolean;
  reprint: boolean;
  printerId: string;
  printerName: string | null;
  originalPrinterId: string | null;
  attempts: number;
  maxAttempts: number;
  errorCode: string | null;
  error: string | null;
  nextAttemptAt: Date | null;
  ticketId: string | null;
  kitchenOrderId: string | null;
  bridgeTerminalId: string | null;
  createdByName: string | null;
  createdAt: Date;
  dispatchedAt: Date | null;
  printedAt: Date | null;
  copies: number;
}

export function jobView(j: JobRow, printerName: string | null = null): JobView {
  return {
    id: j.id,
    revision: printRevision(j),
    kind: j.kind,
    status: j.status,
    reprint: isReprint(j.kind, j.dedupeKey),
    retrying: j.status === 'FAILED' && j.nextAttemptAt !== null,
    printerId: j.printerId,
    printerName,
    originalPrinterId: j.originalPrinterId,
    attempts: j.attempts,
    maxAttempts: j.maxAttempts,
    errorCode: j.errorCode,
    error: j.error,
    nextAttemptAt: j.nextAttemptAt,
    ticketId: j.ticketId,
    kitchenOrderId: j.kitchenOrderId,
    bridgeTerminalId: j.bridgeTerminalId,
    createdByName: j.createdByName,
    createdAt: j.createdAt,
    dispatchedAt: j.dispatchedAt,
    printedAt: j.printedAt,
    copies: j.copies,
  };
}

/** Köprüye giden iş (SSE `job` olayı ve `GET /pos/bridge/jobs`). */
export function bridgeJobPayload(j: JobRow, p: PosPrinter) {
  return {
    id: j.id,
    attempt: j.attempts,
    kind: j.kind,
    printer: {
      id: p.id,
      name: p.name,
      connection: p.connection,
      host: p.host,
      port: p.port,
      usbName: p.usbName,
      columns: p.columns,
      deviceType: p.deviceType,
    },
    document: j.document,
    content: j.content,
    copies: j.copies,
    createdAt: j.createdAt,
  };
}

type DispatchOutcome =
  | { mode: 'cloud'; job: JobRow; printer: PosPrinter }
  | {
      mode: 'bridge';
      pairedAtMs: number;
      job: JobRow;
      printer: PosPrinter;
      terminalId: string;
      push: boolean;
    }
  | { mode: 'idle'; job?: JobRow; again?: boolean };

@Injectable()
export class PosPrintQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('PrintQueue');
  /** Bulut yazıcı sürücüsü (testte değiştirilebilir). */
  driver: PrintDriver = printDriverFromEnv();
  receiveTimeoutMs = RECEIVE_TIMEOUT_MS;
  printTimeoutMs = PRINT_TIMEOUT_MS;
  private timer?: NodeJS.Timeout;
  private ticking = false;
  /** Aynı işi aynı anda iki kez göndermeyi önler (satır kilidi de var). */
  private readonly inflight = new Set<string>();

  constructor(
    private readonly db: PrismaService,
    private readonly registry: PosBridgeRegistry,
    private readonly receipts: PosReceiptsService,
    private readonly events: PosEventsService,
  ) {}

  onModuleInit() {
    const fallback = process.env.NODE_ENV === 'test' ? 0 : 2_000;
    const ms = Number(process.env.PRINT_QUEUE_TICK_MS ?? fallback);
    if (Number.isFinite(ms) && ms > 0) this.start(ms);
  }

  onModuleDestroy() {
    this.stop();
  }

  start(ms = 2_000) {
    this.stop();
    this.timer = setInterval(() => void this.db.trackBackground(this.tick()).catch((e) => this.logger.error(`Yazdırma kuyruğu çalışmadı: ${(e as Error).message}`)), ms);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  // ---------------------------------------------------------------- iş açma

  async enqueue(tx: Tx, input: EnqueueInput): Promise<{ id: string; status: string; duplicate: boolean }> {
    if (input.dedupeKey) {
      const hit = await tx.posPrintJob.findFirst({
        where: { accountId: input.accountId, dedupeKey: input.dedupeKey },
        select: { id: true, status: true, branchId: true },
      });
      if (hit && hit.branchId !== input.branchId) throw new BadRequestException('İş anahtarı bu şubeye ait değil.');
      if (hit) return { id: hit.id, status: hit.status, duplicate: true };
    }
    const printer = await tx.posPrinter.findUnique({
      where: { id: input.printerId },
    });
    if (!printer || printer.branchId !== input.branchId) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'POS_PRINTER_INVALID',
        message: 'Yazıcı bulunamadı ya da bu şubenin değil.',
      });
    }
    // KDS'e iş basılmaz (mutfak ekranı kendi kaydını okur).
    if (printer.kind === 'KDS') return { id: '', status: 'SKIPPED', duplicate: false };
    const values = await this.settings(tx, printer.businessId);
    const id = randomUUID();
    // Serbest mesaj ve cihaz testi satır kırmayı burada yapar. Şablonlu fiş
    // zaten biçimlendiği için editörle aynı metin işleyicisini kullanır.
    const text = input.kind === 'TEST' || input.kind === 'MESSAGE' ? plainText : documentToText;
    const content = input.content ?? text(input.document);
    // Aynı anahtarla eşzamanlı ikinci istek: ON CONFLICT DO NOTHING (işlem bozulmaz), sonra var olan okunur.
    await tx.posPrintJob.createMany({
      data: [
        {
          id,
          accountId: input.accountId,
          branchId: input.branchId,
          printerId: printer.id,
          kind: input.kind,
          ticketId: input.ticketId ?? null,
          kitchenOrderId: input.kitchenOrderId ?? null,
          templateId: input.templateId ?? null,
          templateVersion: input.templateVersion ?? null,
          dedupeKey: input.dedupeKey ?? null,
          content,
          document: input.document as unknown as Prisma.InputJsonValue,
          copies: Math.max(1, Math.min(30, input.copies ?? printer.copies ?? 1)),
          maxAttempts: values.maxAttempts,
          createdByName: input.createdByName ?? null,
          createdTerminalId: input.createdTerminalId ?? null,
          ...(input.printedLocally ? { status: 'PRINTED', printedAt: new Date(), bridgeTerminalId: input.createdTerminalId ?? null } : {}),
          history: (input.printedLocally
            ? [{ at: new Date().toISOString(), attempt: 0, status: 'PRINTED', printerId: printer.id, bridgeTerminalId: input.createdTerminalId ?? null, note: 'Bağlantı yokken kasada basıldı.' }]
            : []) as unknown as Prisma.InputJsonValue,
        },
      ],
      skipDuplicates: true,
    });
    if (input.dedupeKey) {
      const row = await tx.posPrintJob.findFirst({
        where: { accountId: input.accountId, dedupeKey: input.dedupeKey },
        select: { id: true, status: true, branchId: true },
      });
      if (row && row.branchId !== input.branchId) throw new BadRequestException('İş anahtarı bu şubeye ait değil.');
      if (row && row.id !== id) return { id: row.id, status: row.status, duplicate: true };
    }
    if (input.printedLocally) return { id, status: 'PRINTED', duplicate: false };
    const accountId = input.accountId;
    onCommit(() => this.dispatchSoon(accountId, id));
    return { id, status: 'PENDING', duplicate: false };
  }

  async ticketStatus(tx: Tx, ticketId: string): Promise<TicketPrintSummary> {
    const rows = await tx.posPrintJob.findMany({
      where: { ticketId, status: { not: 'CANCELLED' } },
      select: {
        id: true,
        updatedAt: true,
        attempts: true,
        maxAttempts: true,
        receivedAt: true,
        nextAttemptAt: true,
        status: true,
        kind: true,
        errorCode: true,
        error: true,
        printerId: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    const failedRows = rows.filter((r) => r.status === 'FAILED');
    const attention = rows.filter(r => r.status === 'FAILED' || r.errorCode === 'NO_BRIDGE')
      .sort((a, b) => Number(b.errorCode === 'DELIVERY_UNKNOWN') - Number(a.errorCode === 'DELIVERY_UNKNOWN'));
    const names = await this.printerNames(
      tx,
      attention.slice(0, 5).map((r) => r.printerId),
    );
    return {
      pending: rows.filter((r) => r.status === 'PENDING' || r.status === 'DISPATCHED').length,
      printed: rows.filter((r) => r.status === 'PRINTED').length,
      failed: failedRows.length,
      failures: attention.slice(0, 5).map((r) => ({
        id: r.id,
        revision: printRevision(r),
        retrying: r.status === 'FAILED' && r.nextAttemptAt !== null,
        printerName: names.get(r.printerId) ?? '',
        kind: r.kind,
        errorCode: r.errorCode,
        error: r.error,
      })),
      noBridge: rows.some((r) => r.status === 'PENDING' && r.errorCode === 'NO_BRIDGE'),
    };
  }

  // ---------------------------------------------------------------- gönderim

  /** İşlem kaydedildikten sonra: beklemeden göndermeyi dene. */
  dispatchSoon(accountId: string, jobId: string) {
    void this.db.trackBackground(this.dispatch(accountId, jobId)).catch((e) => this.logger.error(`İş gönderilemedi (${jobId}): ${(e as Error).message}`));
  }

  private async settings(tx: Tx, businessId: string) {
    try {
      const s = await this.receipts.printSettings(tx, businessId);
      return {
        maxAttempts: Math.max(1, Math.min(20, s.values.maxAttempts || DEFAULT_PRINT_SETTINGS.maxAttempts)),
        failoverAfter: Math.max(1, s.values.failoverAfter || DEFAULT_PRINT_SETTINGS.failoverAfter),
        printerMessages: s.values.printerMessages,
      };
    } catch {
      return {
        maxAttempts: DEFAULT_PRINT_SETTINGS.maxAttempts,
        failoverAfter: DEFAULT_PRINT_SETTINGS.failoverAfter,
        printerMessages: DEFAULT_PRINT_SETTINGS.printerMessages,
      };
    }
  }

  /** Kullanılabilir yedek: arşivlenmemiş, KDS değil, aynı şube. */
  private async failContext(tx: Tx, printerId: string): Promise<FailContext> {
    const p = await tx.posPrinter.findUnique({
      where: { id: printerId },
      include: { backup: true },
    });
    if (!p)
      return {
        failoverAfter: DEFAULT_PRINT_SETTINGS.failoverAfter,
        backupPrinterId: null,
      };
    const { failoverAfter } = await this.settings(tx, p.businessId);
    const b = p.backup;
    const usable = b && !b.archivedAt && b.kind !== 'KDS' && b.connection !== 'NONE' && b.branchId === p.branchId && b.id !== p.id;
    return { failoverAfter, backupPrinterId: usable ? b.id : null };
  }

  private async lock(tx: Tx, jobId: string): Promise<JobRow | null> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_print_jobs WHERE id = ${jobId}::uuid FOR UPDATE`);
    return tx.posPrintJob.findUnique({ where: { id: jobId } });
  }

  private async save(tx: Tx, jobId: string, s: JobState): Promise<JobRow> {
    return tx.posPrintJob.update({ where: { id: jobId }, data: stateData(s) });
  }

  /** Yazıcının son basım / son hata alanları. */
  private async markPrinter(tx: Tx, printerId: string, s: JobState, at: Date) {
    if (s.status === 'PRINTED')
      await tx.posPrinter.updateMany({
        where: { id: printerId },
        data: { lastPrintedAt: at },
      });
    else if (s.errorCode && s.errorCode !== 'NO_BRIDGE') {
      await tx.posPrinter.updateMany({
        where: { id: printerId },
        data: {
          lastErrorAt: at,
          lastErrorCode: s.errorCode,
          lastError: s.error,
        },
      });
    }
  }

  /** Adisyonu izleyen terminaller rozeti tazelesin. */
  private notify(job: JobRow) {
    if (job.status === 'FAILED') publishKitchenEvent(job.branchId, {
      type: 'print_failed', ticketId: job.ticketId, data: { jobId: job.id, errorCode: job.errorCode, error: job.error },
    });
    if (job.ticketId)
      this.events.publish(job.branchId, {
        type: 'ticket',
        ticketId: job.ticketId,
      });
  }

  /**
   * İşi göndermeyi dener. `viaPull`: çekme isteği yapan köprü (canlı akışı
   * olmasa da iş ona verilir).
   */
  async dispatch(accountId: string, jobId: string, now = new Date(), opts: { viaPull?: string } = {}): Promise<void> {
    if (this.inflight.has(jobId)) return;
    this.inflight.add(jobId);
    let out: DispatchOutcome;
    try {
      out = await this.db.run({ accountId }, (tx) => this.dispatchTx(tx, jobId, now, opts));
    } finally {
      this.inflight.delete(jobId);
    }
    if (out.mode === 'cloud') {
      let result: DriverResult;
      try {
        result = await this.driver.print(
          {
            id: out.job.id,
            attempt: out.job.attempts,
            kind: out.job.kind,
            content: out.job.content,
            document: out.job.document,
            copies: out.job.copies,
          },
          out.printer,
        );
      } catch (e) {
        result = {
          ok: false,
          code: 'DRIVER_ERROR',
          message: (e as Error).message,
        };
      }
      await this.ack(
        accountId,
        out.job.id,
        result.ok
          ? { attempt: out.job.attempts, status: 'PRINTED' }
          : {
              attempt: out.job.attempts,
              status: 'FAILED',
              errorCode: result.code,
              error: result.message,
            },
        new Date(),
      );
      return;
    }
    if (out.mode === 'bridge') {
      if (out.push) this.registry.push(out.terminalId, 'job', bridgeJobPayload(out.job, out.printer), out.pairedAtMs);
      this.notify(out.job);
      return;
    }
    if (out.job) this.notify(out.job);
    if (out.again) await this.dispatch(accountId, jobId, now, opts);
  }

  private async dispatchTx(tx: Tx, jobId: string, now: Date, opts: { viaPull?: string }): Promise<DispatchOutcome> {
    const job = await this.lock(tx, jobId);
    if (!job) return { mode: 'idle' };
    let s = toState(job);
    let changed = false;
    if (s.status === 'FAILED') {
      const t = transition(s, { type: 'REQUEUE', at: now });
      if (!t.changed) return { mode: 'idle' };
      s = t.state;
      changed = true;
    }
    if (s.status !== 'PENDING' || (s.nextAttemptAt && s.nextAttemptAt > now)) {
      return changed ? { mode: 'idle', job: await this.save(tx, jobId, s) } : { mode: 'idle' };
    }
    if (now.getTime() - waitingSince(job.createdAt, s.history).getTime() > maxWaitMs(job.kind)) {
      s = transition(s, { type: 'ABORT', at: now, code: 'EXPIRED' }).state;
      const saved = await this.save(tx, jobId, s);
      await this.markPrinter(tx, s.printerId, s, now);
      return { mode: 'idle', job: saved };
    }
    const printer = await tx.posPrinter.findUnique({
      where: { id: s.printerId },
    });
    const usable = printer && !printer.archivedAt && printer.kind !== 'KDS' && printer.connection !== 'NONE';
    if (!usable) {
      const ctx = printer ? await this.failContext(tx, printer.id) : { failoverAfter: 2, backupPrinterId: null };
      if (ctx.backupPrinterId && ctx.backupPrinterId !== s.printerId) {
        s = transition(s, {
          type: 'REROUTE',
          at: now,
          printerId: ctx.backupPrinterId,
          extraAttempts: 0,
        }).state;
        return {
          mode: 'idle',
          job: await this.save(tx, jobId, s),
          again: true,
        };
      }
      const why = !printer ? 'Yazıcı silinmiş.' : printer.archivedAt ? 'Yazıcı arşivlenmiş.' : 'Bu kayıt yazıcı değil (mutfak ekranı).';
      s = transition(s, {
        type: 'ABORT',
        at: now,
        code: 'NO_PRINTER',
        message: `${why} Başka yazıcıya gönderin.`,
      }).state;
      const saved = await this.save(tx, jobId, s);
      if (printer) await this.markPrinter(tx, printer.id, s, now);
      return { mode: 'idle', job: saved };
    }
    if (printer.connection === 'CLOUD') {
      s = transition(s, {
        type: 'DISPATCH',
        at: now,
        bridgeTerminalId: null,
      }).state;
      return { mode: 'cloud', job: await this.save(tx, jobId, s), printer };
    }
    if (!BRIDGE_CONNECTIONS.includes(printer.connection)) {
      s = transition(s, {
        type: 'ABORT',
        at: now,
        code: 'UNSUPPORTED',
        message: `Bilinmeyen bağlantı türü: ${printer.connection}.`,
      }).state;
      return { mode: 'idle', job: await this.save(tx, jobId, s) };
    }
    // Yazıcıya sabitlenmiş köprü öncelikli. POS cihazı tercihi yazdırma seçimini değiştirmez.
    if (!printer.bridgeTerminalId && job.createdTerminalId) {
      const terminal = await tx.posTerminal.findFirst({
        where: { accountId: job.accountId, branchId: job.branchId, id: job.createdTerminalId, revokedAt: null },
        select: { printBridgeId: true },
      });
      printer.bridgeTerminalId = terminal?.printBridgeId ?? null;
    }
    // Köprü: çekme isteği yapan köprü önce; yoksa canlı akışı açık köprü.
    let target: { terminalId: string; push: boolean } | null = null;
    if (opts.viaPull) {
      const c = this.registry.get(opts.viaPull);
      if (c && c.branchId === printer.branchId && this.registry.canPrint(c, printer)) target = { terminalId: c.terminalId, push: false };
    }
    if (!target) {
      const found = this.registry.findForPrinter(printer, now.getTime());
      if (found?.push) target = { terminalId: found.conn.terminalId, push: true };
      else if (found) {
        // Köprü var ama yalnız çekme kipinde: iş çekilince verilir.
        if (s.errorCode === 'NO_BRIDGE') {
          s = { ...s, errorCode: null, error: null };
          return { mode: 'idle', job: await this.save(tx, jobId, s) };
        }
        return changed ? { mode: 'idle', job: await this.save(tx, jobId, s) } : { mode: 'idle' };
      }
    }
    const pairedAtMs = target && this.registry.get(target.terminalId)?.pairedAtMs;
    const valid = target && pairedAtMs != null && await tx.posTerminal.findFirst({
      where: { id: target.terminalId, accountId: job.accountId, branchId: job.branchId,
        pairedAt: new Date(pairedAtMs), tokenHash: { not: null }, revokedAt: null },
      select: { id: true },
    });
    if (!target || !valid || pairedAtMs == null) {
      if (target && this.registry.get(target.terminalId)?.pairedAtMs === pairedAtMs) this.registry.remove(target.terminalId);
      const t = transition(s, {
        type: 'NO_BRIDGE',
        at: now,
        message: this.noBridgeMessage(printer),
      });
      if (t.changed || changed) return { mode: 'idle', job: await this.save(tx, jobId, t.state) };
      return { mode: 'idle' };
    }
    s = transition(s, {
      type: 'DISPATCH',
      at: now,
      bridgeTerminalId: target.terminalId,
    }).state;
    await tx.posBridge
      .updateMany({
        where: { terminalId: target.terminalId },
        data: { lastSeenAt: now },
      })
      .catch(() => undefined);
    return {
      mode: 'bridge',
      pairedAtMs,
      job: await this.save(tx, jobId, s),
      printer,
      terminalId: target.terminalId,
      push: target.push,
    };
  }

  private noBridgeMessage(printer: PosPrinter) {
    return printer.bridgeTerminalId ? `"${printer.name}" yazıcısının köprüsü bağlı değil ya da bu yazıcıyı bildirmedi.` : `"${printer.name}" yazıcısını basabilecek bağlı köprü yok.`;
  }

  // ---------------------------------------------------------------- onay

  /**
   * Köprünün (ya da bulut sürücüsünün) onayı. `bridgeTerminalId` verilirse
   * iş o köprüye gönderilmiş olmalı (başka köprünün onayı yok sayılır).
   */
  async ack(
    accountId: string,
    jobId: string,
    a: {
      attempt: number;
      status: 'RECEIVED' | 'PRINTED' | 'FAILED';
      errorCode?: string | null;
      error?: string | null;
    },
    now = new Date(),
    guard?: (job: JobRow) => void,
  ): Promise<{ job: JobView; applied: boolean; ignored?: string }> {
    const res = await this.db.run({ accountId }, async (tx) => {
      const job = await this.lock(tx, jobId);
      if (!job)
        throw new NotFoundException({
          statusCode: 404,
          code: 'POS_PRINT_JOB_NOT_FOUND',
          message: 'Yazdırma işi bulunamadı.',
        });
      guard?.(job);
      const before = toState(job);
      const fail = a.status === 'FAILED' ? await this.failContext(tx, before.printerId) : undefined;
      const ev: QueueEvent = {
        type: 'ACK',
        at: now,
        attempt: a.attempt,
        status: a.status,
        code: a.errorCode ?? null,
        message: a.error ?? null,
        fail,
      };
      const t = transition(before, ev);
      if (!t.changed) return { job, applied: false, ignored: t.ignored, again: false };
      const saved = await this.save(tx, jobId, t.state);
      if (saved.status === 'PRINTED' && saved.kind === 'LABEL' && saved.dedupeKey?.startsWith('label:')) {
        const batch = (saved.document as unknown as PrintDocument | null)?.labelBatch;
        if (batch && Number.isInteger(batch.copies) && batch.copies > 0 && batch.copies <= 1000) {
          // Aynı ürünün farklı yazıcılardan eşzamanlı gelen son onaylarını sırala.
          const prefix = saved.dedupeKey.slice(0, saved.dedupeKey.lastIndexOf(':') + 1);
          await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${prefix}, 0))::text`);
          const keys: string[] = [];
          for (let n = batch.copies; n > 0; n -= 9) keys.push(prefix + n);
          const printed = await tx.posPrintJob.count({ where: {
            accountId, branchId: saved.branchId, kind: 'LABEL', status: 'PRINTED', dedupeKey: { in: keys },
          } });
          if (printed === keys.length) await tx.posLabelPrint.create({ data: {
            accountId, branchId: saved.branchId, businessId: batch.businessId,
            menuItemId: batch.menuItemId, price: batch.price, printedByName: saved.createdByName,
          } });
        }
      }
      if (a.status !== 'RECEIVED') await this.markPrinter(tx, before.printerId, t.state, now);
      return {
        job: saved,
        applied: true,
        ignored: undefined,
        again: t.state.status === 'PENDING',
      };
    });
    if (res.applied && res.job.status !== 'DISPATCHED') this.notify(res.job);
    if (res.again) this.dispatchSoon(accountId, jobId);
    return {
      job: jobView(res.job),
      applied: res.applied,
      ignored: res.ignored,
    };
  }

  // ---------------------------------------------------------------- zamanlayıcı

  /** Zamanı gelen işleri gönderir, zaman aşımlarını uygular. Testte doğrudan çağrılır. */
  async tick(now = new Date()): Promise<{ accounts: number; dispatched: number; timedOut: number }> {
    if (this.ticking) return { accounts: 0, dispatched: 0, timedOut: 0 };
    this.ticking = true;
    try {
      const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM pos_print_queue_account_ids() AS id`));
      let dispatched = 0;
      let timedOut = 0;
      for (const { id } of rows) {
        try {
          const r = await this.tickAccount(id, now);
          dispatched += r.dispatched;
          timedOut += r.timedOut;
        } catch (e) {
          this.logger.error(`Yazdırma kuyruğu (${id}) çalışmadı: ${(e as Error).message}`);
        }
      }
      return { accounts: rows.length, dispatched, timedOut };
    } finally {
      this.ticking = false;
    }
  }

  async tickAccount(accountId: string, now = new Date()): Promise<{ dispatched: number; timedOut: number }> {
    const batchSize = 500;
    let cursor: { id: string; createdAt: Date } | undefined;
    let dispatched = 0;
    let timedOut = 0;
    let checked = 0;
    while (checked < batchSize) {
      const after = cursor;
      const { jobs, printers } = await this.db.run({ accountId }, async (tx) => {
        const jobs = await tx.posPrintJob.findMany({
          where: {
            OR: [
              { status: 'DISPATCHED' },
              { status: 'FAILED', nextAttemptAt: { lte: now } },
              { status: 'PENDING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
            ],
            ...(after ? { AND: [{ OR: [
              { createdAt: { gt: after.createdAt } },
              { createdAt: after.createdAt, id: { gt: after.id } },
            ] }] } : {}),
          },
          select: { id: true, createdAt: true, status: true, errorCode: true, printerId: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: batchSize,
        });
        const ids = [...new Set(jobs.filter(j => j.status === 'PENDING' && j.errorCode === 'NO_BRIDGE').map(j => j.printerId))];
        const printers = ids.length ? await tx.posPrinter.findMany({ where: { id: { in: ids } } }) : [];
        return { jobs, printers };
      });
      const byId = new Map(printers.map(p => [p.id, p]));
      for (const j of jobs) {
        if (checked >= batchSize) break;
        const p = byId.get(j.printerId);
        // Köprüsü hâlâ bulunmayan işler yeni işleri veya zaman aşımı kontrollerini engellemesin.
        if (j.status === 'PENDING' && j.errorCode === 'NO_BRIDGE' && p && BRIDGE_CONNECTIONS.includes(p.connection) && !p.archivedAt && !this.registry.findForPrinter(p, now.getTime())) continue;
        checked += 1;
        if (j.status === 'DISPATCHED') {
          if (await this.timeoutCheck(accountId, j.id, now)) timedOut += 1;
        } else {
          await this.dispatch(accountId, j.id, now);
          dispatched += 1;
        }
      }
      if (jobs.length < batchSize) break;
      cursor = jobs[jobs.length - 1];
    }
    return { dispatched, timedOut };
  }

  private async timeoutCheck(accountId: string, jobId: string, now: Date): Promise<boolean> {
    const res = await this.db.run({ accountId }, async (tx) => {
      const job = await this.lock(tx, jobId);
      if (!job || job.status !== 'DISPATCHED') return null;
      const before = toState(job);
      const fail = await this.failContext(tx, before.printerId);
      const t = transition(before, {
        type: 'TIMEOUT_CHECK',
        at: now,
        fail,
        receiveTimeoutMs: this.receiveTimeoutMs,
        printTimeoutMs: this.printTimeoutMs,
      });
      if (!t.changed) return null;
      const saved = await this.save(tx, jobId, t.state);
      await this.markPrinter(tx, before.printerId, t.state, now);
      return saved;
    });
    if (!res) return false;
    this.notify(res);
    if (res.status === 'PENDING') this.dispatchSoon(accountId, jobId);
    return true;
  }

  // ---------------------------------------------------------------- köprü bağlanınca / çekince

  /** Köprünün basabileceği bekleyen işler (şube, oluşturulma sırasıyla). */
  private async pendingForBridge(accountId: string, branchId: string, terminalId: string, limit = 200) {
    const conn = this.registry.get(terminalId);
    if (!conn) return [];
    return this.db.run({ accountId }, async (tx) => {
      const printers = await tx.posPrinter.findMany({
        where: {
          branchId,
          archivedAt: null,
          connection: { in: BRIDGE_CONNECTIONS },
          kind: { not: 'KDS' },
        },
      });
      const able = printers.filter((p) => this.registry.canPrint(conn, p)).map((p) => p.id);
      if (!able.length) return [];
      const jobs = await tx.posPrintJob.findMany({
        where: {
          branchId,
          printerId: { in: able },
          status: 'PENDING',
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }],
        },
        select: { id: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
      });
      return jobs.map((j) => j.id);
    });
  }

  /**
   * Köprünün canlı akışı açıldı: bekleyen işler sırayla gönderilir; bu
   * köprüye gönderilmiş ama onaylanmamış işler (bağlantı koptuysa) aynı
   * deneme numarasıyla yeniden itilir — köprü iş kimliğiyle idempotenttir.
   * PRINTED iş bir daha gönderilmez.
   */
  async onBridgeConnected(accountId: string, branchId: string, terminalId: string, pairedAt?: Date | null) {
    const inFlight = await this.db.run({ accountId }, async (tx) => {
      const jobs = await tx.posPrintJob.findMany({
        where: { accountId, branchId, bridgeTerminalId: terminalId, status: 'DISPATCHED', ...(pairedAt && { dispatchedAt: { gte: pairedAt } }) },
        orderBy: { createdAt: 'asc' },
      });
      const printers = await tx.posPrinter.findMany({
        where: { id: { in: jobs.map((j) => j.printerId) } },
      });
      const byId = new Map(printers.map((p) => [p.id, p]));
      return jobs.flatMap((j) => (byId.get(j.printerId) ? [bridgeJobPayload(j, byId.get(j.printerId)!)] : []));
    });
    for (const p of inFlight) this.registry.push(terminalId, 'job', p, pairedAt?.getTime());
    for (const id of await this.pendingForBridge(accountId, branchId, terminalId)) await this.dispatch(accountId, id);
  }

  /** `GET /pos/bridge/jobs`: bekleyenleri bu köprüye verir, gönderilmiş ve onaylanmamışları döner. */
  async pullForBridge(accountId: string, branchId: string, terminalId: string, pairedAt?: Date | null) {
    // Onay bekleyenler de yanıt kotasını kullanır. Yanıta sığmayan bir işe
    // DISPATCHED demek, hiç gönderilmemiş fişi teslimi belirsiz hale getirir.
    const limit = 200;
    const assigned = { accountId, branchId, bridgeTerminalId: terminalId, status: 'DISPATCHED', ...(pairedAt && { dispatchedAt: { gte: pairedAt } }) };
    const inFlight = await this.db.run({ accountId }, (tx) => tx.posPrintJob.findMany({
      where: assigned,
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    }));
    const available = limit - inFlight.length;
    const pending = available > 0 ? await this.pendingForBridge(accountId, branchId, terminalId, available) : [];
    for (const id of pending) await this.dispatch(accountId, id, new Date(), { viaPull: terminalId });
    const ids = [...inFlight.map(j => j.id), ...pending];
    if (!ids.length) return [];
    return this.db.run({ accountId }, async (tx) => {
      // Arada onaylananı çıkar. Eşzamanlı başka bir çekme bu yanıta ayrılmış
      // fişlerin yerini alamaz.
      const jobs = await tx.posPrintJob.findMany({
        where: { ...assigned, id: { in: ids } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const printers = await tx.posPrinter.findMany({
        where: { id: { in: jobs.map((j) => j.printerId) } },
      });
      const byId = new Map(printers.map((p) => [p.id, p]));
      return jobs.flatMap((j) => (byId.get(j.printerId) ? [bridgeJobPayload(j, byId.get(j.printerId)!)] : []));
    });
  }

  // ---------------------------------------------------------------- elle işlemler

  /** Elle yeniden dene / başka yazıcıya gönder / iptal. `guard` şube ve yetkiyi denetler. */
  async manual(accountId: string, jobId: string, action: { type: 'RETRY' } | { type: 'REROUTE'; printerId: string } | { type: 'CANCEL' }, guard: (job: JobRow, tx: Tx) => void | Promise<void>, expectedRevision: string | undefined): Promise<JobView> {
    const now = new Date();
    const res = await this.db.run({ accountId }, async (tx) => {
      const job = await this.lock(tx, jobId);
      if (!job)
        throw new NotFoundException({
          statusCode: 404,
          code: 'POS_PRINT_JOB_NOT_FOUND',
          message: 'Yazdırma işi bulunamadı.',
        });
      await guard(job, tx);
      if (expectedRevision !== printRevision(job))
        throw new ConflictException({ code: 'POS_PRINT_CHANGED', message: 'Baskı durumu değişti. Güncel fişi kontrol edin.' });
      if (action.type !== 'CANCEL' && job.status === 'FAILED' && job.nextAttemptAt !== null)
        throw new ConflictException({ code: 'POS_PRINT_RETRYING', message: 'Otomatik baskı denemesi bekleniyor. Fişi tekrar göndermeyin.' });
      if (job.errorCode === 'DELIVERY_UNKNOWN' && action.type !== 'CANCEL') {
        throw new BadRequestException({ code: 'POS_PRINT_UNCERTAIN', message: 'Teslim belirsiz. Yazıcıyı ve köprü kuyruğunu kontrol edin.' });
      }
      const p0 = await tx.posPrinter.findUnique({
        where: { id: job.printerId },
        select: { businessId: true },
      });
      const { maxAttempts } = p0 ? await this.settings(tx, p0.businessId) : { maxAttempts: DEFAULT_PRINT_SETTINGS.maxAttempts };
      let ev: QueueEvent;
      if (action.type === 'REROUTE') {
        const p = await tx.posPrinter.findUnique({
          where: { id: action.printerId },
        });
        if (!p || p.branchId !== job.branchId || p.archivedAt)
          throw new BadRequestException({
            statusCode: 400,
            code: 'POS_PRINTER_INVALID',
            message: 'Hedef yazıcı bulunamadı, arşivde ya da bu şubenin değil.',
          });
        if (p.kind === 'KDS')
          throw new BadRequestException({
            statusCode: 400,
            code: 'POS_PRINTER_IS_KDS',
            message: 'Mutfak ekranına (KDS) fiş gönderilemez.',
          });
        ev = {
          type: 'REROUTE',
          at: now,
          printerId: p.id,
          extraAttempts: maxAttempts,
        };
      } else if (action.type === 'RETRY') ev = { type: 'RETRY', at: now, extraAttempts: maxAttempts };
      else ev = { type: 'CANCEL', at: now };
      const t = transition(toState(job), ev);
      if (!t.changed) {
        const msg = job.status === 'PRINTED' ? tmsg('İş zaten basıldı.') : job.status === 'CANCELLED' ? tmsg('İş iptal edilmiş.') : tmsg('İş şu an gönderiliyor; onayı bekleyin.');
        throw new BadRequestException({
          statusCode: 400,
          code: 'POS_PRINT_JOB_STATE',
          message: msg,
        });
      }
      return this.save(tx, jobId, t.state);
    });
    this.notify(res);
    if (res.status === 'PENDING') this.dispatchSoon(accountId, jobId);
    const name = await this.db.run({ accountId }, async (tx) => (await this.printerNames(tx, [res.printerId])).get(res.printerId) ?? null);
    return jobView(res, name);
  }

  // ---------------------------------------------------------------- özetler

  async printerNames(tx: Tx, ids: string[]) {
    const uniq = [...new Set(ids.filter(Boolean))];
    if (!uniq.length) return new Map<string, string>();
    const rows = await tx.posPrinter.findMany({
      where: { id: { in: uniq } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** Yazıcı başına bekleyen / hatalı / yeniden denenecek / köprüsüz iş sayıları. */
  async printerCounts(tx: Tx, branchIds: string[], now = new Date()) {
    const since = new Date(now.getTime() - HEALTH_WINDOW_MS);
    const rows = await tx.posPrintJob.findMany({
      where: {
        branchId: { in: branchIds },
        status: { in: ACTIVE },
        createdAt: { gte: since },
      },
      select: {
        printerId: true,
        status: true,
        nextAttemptAt: true,
        errorCode: true,
      },
    });
    const out = new Map<string, { pending: number; failed: number; retrying: number; noBridge: number }>();
    for (const r of rows) {
      const c = out.get(r.printerId) ?? {
        pending: 0,
        failed: 0,
        retrying: 0,
        noBridge: 0,
      };
      if (r.status === 'PENDING' || r.status === 'DISPATCHED') c.pending += 1;
      if (r.status === 'PENDING' && r.errorCode === 'NO_BRIDGE') c.noBridge += 1;
      if (r.status === 'FAILED') {
        if (r.nextAttemptAt) c.retrying += 1;
        else c.failed += 1;
      }
      out.set(r.printerId, c);
    }
    return out;
  }

  /** Köprü bilgisi (kayıt + çevrimiçi durumu). */
  async bridges(tx: Tx, branchIds: string[], now = Date.now()) {
    const rows = await tx.posBridge.findMany({
      where: { branchId: { in: branchIds } },
      orderBy: { lastHelloAt: 'desc' },
    });
    const terms = await tx.posTerminal.findMany({
      where: { id: { in: rows.map((r) => r.terminalId) } },
      select: { id: true, name: true, revokedAt: true },
    });
    const names = new Map(terms.map((t) => [t.id, t]));
    return rows
      .filter((r) => !names.get(r.terminalId)?.revokedAt)
      .map((r) => {
        const live = this.registry.get(r.terminalId);
        const online = !!live && this.registry.isOnline(live, now);
        return {
          id: r.id,
          terminalId: r.terminalId,
          terminalName: names.get(r.terminalId)?.name ?? null,
          branchId: r.branchId,
          version: r.version,
          platform: r.platform,
          capabilities: live?.capabilities ?? r.capabilities,
          scale: r.scaleConfig ?? null,
          online,
          streaming: !!live && this.registry.isStreaming(live),
          lastHelloAt: r.lastHelloAt,
          lastSeenAt: live ? new Date(Math.max(live.lastSeenAt, r.lastSeenAt?.getTime() ?? 0)) : r.lastSeenAt,
        };
      });
  }

  /** Şubenin yazdırma özeti: terminaldeki 3 parçalı durum göstergesi ve panel. */
  async branchStatus(tx: Tx, branchId: string, now = new Date()) {
    const printers = await tx.posPrinter.findMany({
      where: { branchId, archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const counts = await this.printerCounts(tx, [branchId], now);
    const bridges = await this.bridges(tx, [branchId], now.getTime());
    const live = this.registry.forBranch(branchId, now.getTime());
    const views = printers.map((p) => {
      const c = counts.get(p.id) ?? {
        pending: 0,
        failed: 0,
        retrying: 0,
        noBridge: 0,
      };
      const needsBridge = BRIDGE_CONNECTIONS.includes(p.connection) && p.kind !== 'KDS';
      const bridge = needsBridge ? this.registry.findForPrinter(p, now.getTime()) : null;
      return {
        id: p.id,
        name: p.name,
        kind: p.kind,
        deviceType: p.deviceType,
        connection: p.connection,
        isDefault: p.isDefault,
        ...c,
        lastPrintedAt: p.lastPrintedAt,
        lastErrorAt: p.lastErrorAt,
        lastErrorCode: p.lastErrorCode,
        lastError: p.lastError,
        bridgeOnline: needsBridge ? !!bridge : null,
        bridgeTerminalId: bridge?.conn.terminalId ?? p.bridgeTerminalId,
        health: printerHealth({
          kind: p.kind,
          archived: false,
          lastPrintedAt: p.lastPrintedAt,
          lastErrorAt: p.lastErrorAt,
          ...c,
          needsBridge,
          bridgeOnline: !!bridge,
        }),
      };
    });
    const pending = views.reduce((n, v) => n + v.pending, 0);
    const failed = views.reduce((n, v) => n + v.failed + v.retrying, 0);
    const noBridge = views.reduce((n, v) => n + v.noBridge, 0);
    const needBridge = views.filter((v) => v.bridgeOnline !== null);
    const anyPrintCap = live.some((c) => c.capabilities.print.length > 0);
    // Köprü parçası: yazdırma yeteneği bildiren bağlı köprü yoksa "köprü yok".
    let bridgePart: { state: 'ok' | 'warn' | 'none' | 'idle'; label: string };
    if (!needBridge.length) bridgePart = live.length ? { state: 'ok', label: 'Köprü bağlı' } : { state: 'idle', label: 'Köprü gerekmiyor' };
    else if (!anyPrintCap) bridgePart = { state: 'none', label: 'Köprü yok' };
    else if (needBridge.some((v) => !v.bridgeOnline)) bridgePart = { state: 'warn', label: 'Bazı yazıcılar köprüde yok' };
    else bridgePart = { state: 'ok', label: 'Köprü bağlı' };
    const printable = views.filter((v) => v.kind !== 'KDS');
    const worst = printable.some((v) => v.health === 'error') ? 'error' : printable.some((v) => v.health === 'warn') ? 'warn' : printable.length ? 'ok' : 'none';
    const printerLabel = {
      error: 'Yazıcı hatası',
      warn: 'Yazıcı uyarısı',
      ok: 'Yazıcılar hazır',
      none: 'Yazıcı yok',
    }[worst];
    const warnings: string[] = [];
    if (noBridge) warnings.push(`${noBridge} fiş mutfağa gitmedi: köprü bağlı değil.`);
    for (const v of printable) if (v.failed) warnings.push(v.lastErrorCode === 'DELIVERY_UNKNOWN' ? `${v.name}: Teslim belirsiz. Çıktıyı kontrol edin.` : `${v.name}: ${v.failed} fiş basılamadı (${v.lastError ?? errorText(v.lastErrorCode)}).`);
    return {
      pending,
      failed,
      noBridge,
      indicator: {
        server: { state: 'ok' as const, label: 'Sunucu bağlı' },
        bridge: bridgePart,
        printers: { state: worst, label: printerLabel },
      },
      warnings,
      bridges,
      printers: views,
    };
  }
}
