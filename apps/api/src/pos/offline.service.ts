/**
 * POS-10a: çevrimdışı kuyruğun sunucu tarafı (docs/pos-cevrimdisi.md §7).
 *
 * `replay`: terminalin kalıcı kuyruğundaki işlemler (adisyon açma, komut)
 * sırayla, tek tek `PosTicketsService.open` / `command` ile uygulanır; yani
 * idempotentlik (`clientOpId`), sürüm denetimi, düzenleme kirası, rol,
 * onay ve canlı olaylar normal istekle birebir aynıdır. Her işlemin sonucu
 * ayrı döner. Bir adisyonda hata olursa aynı paketteki o adisyonun sonraki
 * işlemleri uygulanmaz (`skipped`): istemci çakışmayı çözüp yeniden gönderir.
 * Beklenmeyen (HTTP olmayan) bir hatada işleme durur, kalanlar `skipped`
 * döner; yanıt yine 200'dür ki istemci kuyruğu korusun.
 *
 * `report`: cihazın eşitleme günlüğü özeti (kopma/dönüş, sayılar, test kipi)
 * saklanır, terminalin `lastSyncAt`'i güncellenir ve işlem kaydına yazılır.
 */
import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { CashDiffDto, QueueStatusDto, ReplayDto, ReplayOpDto, SyncReportDto } from './offline.dto';
import { clientTime } from './offline-time';
import { jobView } from './printing/print-queue.service';
import { requestStatus } from './printing/print-terminal.service';
import { OpenTicketDto, TicketCommandDto } from './pos.dto';
import type { StaffCtx, TerminalCtx } from './pos-auth.service';
import { PosTicketsService, type TicketView } from './tickets.service';

export type ReplayStatus = 'ok' | 'duplicate' | 'error' | 'skipped';

/** İşlemin kimin adına uygulanacağı; hata dönerse işlem uygulanmaz (o adisyonun sonrakiler `skipped`). */
export type OriginResolver = (op: ReplayOpDto, index: number) => Promise<{ ctx: StaffCtx } | { error: ReplayError }>;

export interface ReplayError {
  status: number;
  code?: string;
  message: string;
  /** Hatanın ek alanları: ör. `ticket` (TICKET_VERSION, TICKET_LOCKED, TICKET_CLOSED), `lock`, `tickets` (TABLE_OCCUPIED). */
  details?: Record<string, unknown>;
}

export interface ReplayResult {
  /** İşlemin `clientOpId`'si. */
  opId: string;
  status: ReplayStatus;
  ticket?: TicketView;
  /** ADD_ITEM: eklenen/birleşen üst kalemler (sırayla); tekrar gelen istekte de. */
  addedLineIds?: string[];
  error?: ReplayError;
}

/** HttpException → istemciye dönen hata özeti. */
export function replayError(e: HttpException): ReplayError {
  const status = e.getStatus();
  const res = e.getResponse();
  if (typeof res === 'string') return { status, message: res };
  const { statusCode: _s, code, message, error: _e, ...rest } = res as Record<string, unknown>;
  const text = Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : e.message;
  return { status, ...(typeof code === 'string' ? { code } : {}), message: text, ...(Object.keys(rest).length ? { details: rest } : {}) };
}

/** POS-8 `pos_check_drawer` tetikleyicisinin hatası → istemcinin çakışma kuralının anladığı 409. */
export function drawerGate(e: unknown): ReplayError | null {
  if (!(e instanceof Error) || !e.name.startsWith('PrismaClient')) return null;
  if (e.message.includes('POS8_DRAWER_REQUIRED')) return { status: 409, code: 'DRAWER_REQUIRED', message: 'Nakit işlem için kasayı başlatın.' };
  if (e.message.includes('POS8_DAY_CLOSED')) return { status: 409, code: 'DAY_CLOSED', message: 'Bu iş günü kapandı.' };
  return null;
}

@Injectable()
export class PosOfflineService {
  private readonly log = new Logger('PosOffline');

  constructor(
    private readonly db: PrismaService,
    private readonly tickets: PosTicketsService,
  ) {}

  async replay(ctx: StaffCtx, dto: ReplayDto): Promise<{ results: ReplayResult[] }> {
    // Kökenli işlem yalnız ana kasanın aktarım ucundan gelir (§23.9).
    const own: OriginResolver = async (op) =>
      op.origin ? { error: { status: 400, code: 'HUB_ORIGIN_NOT_ALLOWED', message: 'Başka cihaz adına işlem yalnız ana kasa üzerinden aktarılır.' } } : { ctx };
    return this.apply(ctx, dto, own, null);
  }

  /**
   * Yerel merkez (§23.9): ana kasanın taşıdığı işlemler. Her işlem `origin`
   * ile çözülen cihaz ve personel adına uygulanır; ilk kez uygulanan işlemin
   * olayına taşıyan ana kasa `relayTerminalId` olarak yazılır. Aynı işlem
   * başka yoldan önce geldiyse `duplicate` döner ve kayıt değişmez.
   */
  replayRelayed(hub: TerminalCtx, dto: ReplayDto, origin: OriginResolver): Promise<{ results: ReplayResult[] }> {
    return this.apply(hub, dto, origin, hub.terminalId);
  }

  private async apply(owner: TerminalCtx, dto: ReplayDto, resolve: OriginResolver, relayTerminalId: string | null): Promise<{ results: ReplayResult[] }> {
    const results: ReplayResult[] = [];
    /** Bu pakette hata alan adisyonlar: sonraki işlemleri uygulanmaz. */
    const failed = new Set<string>();
    let halted = false;
    for (const [index, op] of dto.ops.entries()) {
      const opId = op.body.clientOpId;
      const ticketId = op.kind === 'OPEN' ? (op.body as OpenTicketDto).id : op.ticketId;
      if (halted || (ticketId && failed.has(ticketId))) {
        results.push({ opId, status: 'skipped' });
        continue;
      }
      try {
        const who = await resolve(op, index);
        if ('error' in who) {
          if (ticketId) failed.add(ticketId);
          results.push({ opId, status: 'error', error: who.error });
          continue;
        }
        const ctx = who.ctx;
        const r = op.kind === 'OPEN' ? await this.tickets.open(ctx, op.body as OpenTicketDto) : await this.tickets.command(ctx, op.ticketId!, op.body as TicketCommandDto);
        const ids = (r as { addedLineIds?: string[] }).addedLineIds;
        const added = ids?.length ? { addedLineIds: ids } : {};
        if (relayTerminalId && !r.duplicate) await this.markRelayed(ctx, opId, r.ticket.id, relayTerminalId);
        results.push({ opId, status: r.duplicate ? 'duplicate' : 'ok', ticket: r.ticket, ...added });
      } catch (e) {
        if (ticketId) failed.add(ticketId);
        if (e instanceof HttpException) {
          results.push({ opId, status: 'error', error: replayError(e) });
          continue;
        }
        // POS-8 veritabanı kuralı (tek uçta `DrawerErrors` çevirir): kasa kapalı / gün kapandı → 409, kuyruk durmaz.
        const gate = drawerGate(e);
        if (gate) {
          results.push({ opId, status: 'error', error: gate });
          continue;
        }
        this.log.error(`Kuyruk işlemi uygulanamadı (terminal ${owner.terminalId}, işlem ${opId}): ${(e as Error)?.stack ?? e}`);
        results.push({ opId, status: 'error', error: { status: 500, message: 'Beklenmeyen bir hata oluştu; işlem kuyrukta kaldı, yeniden denenecek.' } });
        halted = true;
      }
    }
    if (results.some((r) => r.status === 'ok' || r.status === 'duplicate')) await this.touch(owner);
    return { results };
  }

  /**
   * Aktarılan işlem ilk kez bu yoldan uygulandı: taşıyan ana kasa yazılır.
   * Olay günlüğü değiştirilemediği için ayrı, yalnız eklenen kayıt.
   */
  private markRelayed(ctx: StaffCtx, clientOpId: string, ticketId: string, relayTerminalId: string) {
    return this.db.run({ accountId: ctx.accountId }, (tx) =>
      tx.posRelayedOp.createMany({
        data: [{ accountId: ctx.accountId, clientOpId, ticketId, relayTerminalId, originTerminalId: ctx.terminalId, membershipId: ctx.membershipId }],
        skipDuplicates: true,
      }),
    );
  }

  /** Terminalin son eşitleme anı (sunucu saati). */
  private touch(ctx: TerminalCtx) {
    return this.db.run({ accountId: ctx.accountId }, (tx) => tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { lastSyncAt: new Date() } }));
  }

  async report(ctx: StaffCtx, dto: SyncReportDto): Promise<{ id: string; duplicate: boolean }> {
    try {
      return await this.saveReport(ctx, dto);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException({ statusCode: 409, code: 'POS_SYNC_REPORT_ID_TAKEN', message: 'Bu rapor kimliği başka bir kayıtta kullanılmış; rapor yeni kimlikle gönderilmeli.' });
      }
      throw e;
    }
  }

  private saveReport(ctx: StaffCtx, dto: SyncReportDto): Promise<{ id: string; duplicate: boolean }> {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      if (dto.id) {
        const seen = await tx.posSyncReport.findUnique({ where: { id: dto.id }, select: { id: true, terminalId: true } });
        if (seen && seen.terminalId === ctx.terminalId) return { id: seen.id, duplicate: true };
      }
      const counts = { queued: dto.queued, sent: dto.sent, conflicts: dto.conflicts, discarded: dto.discarded ?? 0 };
      const row = await tx.posSyncReport.create({
        data: {
          ...(dto.id ? { id: dto.id } : {}),
          accountId: ctx.accountId,
          terminalId: ctx.terminalId,
          membershipId: ctx.membershipId,
          staffName: ctx.staffName,
          startedAt: new Date(dto.startedAt),
          endedAt: dto.endedAt ? new Date(dto.endedAt) : null,
          ...counts,
          test: !!dto.test,
          detail: (dto.detail ?? []).map((d) => Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined))) as Prisma.InputJsonValue,
        },
      });
      await tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { lastSyncAt: new Date() } });
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
        action: 'pos.offline_sync',
        entityType: 'PosTerminal',
        entityId: ctx.terminalId,
        meta: { terminal: ctx.terminalName, staff: ctx.staffName, reportId: row.id, ...counts, test: !!dto.test, startedAt: dto.startedAt, endedAt: dto.endedAt ?? null },
      });
      return { id: row.id, duplicate: false };
    });
  }

  // ---- POS-10b ----

  /**
   * `GET /pos/ops/:clientOpId`: bu anahtarla işlem sunucuda uygulandı mı.
   * Yanıtı kaybolan (zaman aşımı, sayfa yenileme) ödeme yeniden denenmeden
   * önce sorulur: uygulandıysa adisyonun güncel hali ve (ödemeyse) ödeme
   * satırı döner; uygulanmadıysa `applied: false` (aynı anahtarla gönderilmesi
   * güvenlidir: sunucu tekrarı yine tek uygular). Kasa farkı yazıldıysa o da.
   * Bu işlemden doğan yazdırma işleri (`dedupeKey` = `<clientOpId>:…`) durumlarıyla.
   */
  async opStatus(ctx: StaffCtx, clientOpId: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const ev = await tx.posTicketEvent.findUnique({
        where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } },
        select: { ticketId: true, type: true, createdAt: true, offline: true, ticket: { select: { branchId: true } } },
      });
      const diff = await tx.posCashDiff.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } } });
      const jobs = await tx.posPrintJob.findMany({ where: { branchId: ctx.branchId, dedupeKey: { startsWith: `${clientOpId}:` } }, orderBy: { createdAt: 'asc' } });
      const names = new Map((await tx.posPrinter.findMany({ where: { id: { in: [...new Set(jobs.map((j) => j.printerId))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
      const printJobs = jobs.map((j) => jobView(j, names.get(j.printerId) ?? null));
      const cashDiff = diff && diff.branchId === ctx.branchId ? { id: diff.id, amount: diff.amount, resolution: diff.resolution, reason: diff.reason, createdAt: diff.createdAt } : null;
      // Başka şubenin işlemi görünmez (aynı hesapta da).
      if (!ev || ev.ticket.branchId !== ctx.branchId) return { clientOpId, applied: false as const, cashDiff, print: printJobs.length ? { status: requestStatus(printJobs), jobs: printJobs } : null };
      const ticket = await this.tickets.viewIn(tx, ctx, ev.ticketId);
      const payment = await tx.posTicketPayment.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } }, select: { id: true, kind: true, name: true, amount: true, tendered: true, change: true, status: true, offline: true, matchStatus: true } });
      return { clientOpId, applied: true as const, type: ev.type, ticketId: ev.ticketId, appliedAt: ev.createdAt, offline: ev.offline, ticket, payment, cashDiff, print: printJobs.length ? { status: requestStatus(printJobs), jobs: printJobs } : null };
    });
  }

  /**
   * Kasa farkı: kuyruktaki nakit ödeme adisyona işlenemedi (adisyon kapandı,
   * tutar değişti) ya da fazlası işlenemedi. Aynı `clientOpId` ile ikinci istek
   * ilk kaydı döner. Ödeme o anahtarla zaten işlendiyse yeni fark oluşturulmaz:
   * aynı para hem adisyona hem farka yazılmaz.
   */
  async cashDiff(ctx: StaffCtx, dto: CashDiffDto) {
    try {
      return await this.saveCashDiff(ctx, dto);
    } catch (e) {
      // İki eşzamanlı deneme aynı anahtarı boş görebilir. Hatalı işlem kapandıktan
      // sonra kazanan kaydı yeni işlemde aynı şube ve içerik denetiminden geçir.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      const seen = await this.db.run({ accountId: ctx.accountId }, (tx) => this.existingDiff(tx, ctx, dto));
      if (!seen) throw e;
      return { diff: seen, duplicate: true };
    }
  }

  private diffConflict() {
    // POS_OP_APPLIED istemcide kuyruktan silme anlamına gelir. Başka bir
    // işleme ait sonuçla ödeme uzlaştırılmasın, şube dışı veri de dönmesin.
    return new ConflictException({ statusCode: 409, code: 'POS_CASH_DIFF_CONFLICT', message: 'İşlem kimliği farklı bir kayıtla eşleşiyor. Ödemeyi ve kasa farkını kontrol edin.' });
  }

  private async existingDiff(tx: Tx, ctx: StaffCtx, dto: CashDiffDto) {
    const seen = await tx.posCashDiff.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } } });
    if (seen && (
      seen.branchId !== ctx.branchId || seen.ticketId !== (dto.ticketId?.toLowerCase() ?? null) ||
      seen.paymentMethodId !== (dto.paymentMethodId?.toLowerCase() ?? null) ||
      seen.amount !== dto.amount || seen.resolution !== dto.resolution || seen.reason !== dto.reason
    )) throw this.diffConflict();
    return seen;
  }

  private saveCashDiff(ctx: StaffCtx, dto: CashDiffDto) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const seen = await this.existingDiff(tx, ctx, dto);
      if (seen) return { diff: seen, duplicate: true };
      const paid = await tx.posTicketPayment.findUnique({
        where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } },
        select: { id: true, amount: true, paymentMethodId: true, status: true, ticketId: true, ticket: { select: { branchId: true } } },
      });
      if (paid && (paid.ticket.branchId !== ctx.branchId || (dto.ticketId && paid.ticketId !== dto.ticketId.toLowerCase()))) throw this.diffConflict();
      // Fazla tahsilatta fark önce kaydedilir. Tekrarı existingDiff karşılar.
      // Daha önce sonuçlanmış tam bir ödemenin üstüne yeni bir iade yazmayın.
      if (paid && (paid.status !== 'SUCCESS' || (dto.paymentMethodId && paid.paymentMethodId !== dto.paymentMethodId.toLowerCase())))
        throw this.diffConflict();
      if (paid) {
        throw new ConflictException({ statusCode: 409, code: 'POS_OP_APPLIED', message: 'Bu ödeme adisyona zaten işlenmiş; kasa farkı yazılmadı.', paymentId: paid.id, amount: paid.amount });
      }
      let ticketNumber: number | null = null;
      if (dto.ticketId) {
        const t = await tx.posTicket.findUnique({ where: { id: dto.ticketId }, select: { branchId: true, number: true } });
        if (!t || t.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'POS_TICKET_NOT_FOUND', message: 'Adisyon bulunamadı.' });
        ticketNumber = t.number;
      }
      const diff = await tx.posCashDiff.create({
        data: {
          accountId: ctx.accountId,
          businessId: ctx.businessId,
          branchId: ctx.branchId,
          terminalId: ctx.terminalId,
          ticketId: dto.ticketId ?? null,
          ticketNumber,
          clientOpId: dto.clientOpId,
          paymentMethodId: dto.paymentMethodId ?? null,
          amount: dto.amount,
          resolution: dto.resolution,
          reason: dto.reason,
          note: dto.note?.trim() || null,
          membershipId: ctx.membershipId,
          staffName: ctx.staffName,
          clientAt: clientTime(dto.clientAt),
        },
      });
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
        action: 'pos.offline_cash_diff',
        entityType: 'PosCashDiff',
        entityId: diff.id,
        meta: { terminal: ctx.terminalName, staff: ctx.staffName, ticketNumber, amount: dto.amount, resolution: dto.resolution, reason: dto.reason, clientOpId: dto.clientOpId },
      });
      return { diff, duplicate: false };
    });
  }

  /** Terminalin kuyruk özeti: gün sonunda "cihazda gönderilmemiş ödeme var" uyarısı buradan. */
  async queueStatus(ctx: StaffCtx, dto: QueueStatusDto) {
    if (dto.payments > dto.pending || (!dto.payments && dto.paymentTotal !== 0) || (!dto.pending && dto.oldestAt)) {
      throw new BadRequestException('Kuyruktaki işlem ve ödeme bilgileri tutarsız.');
    }
    if (!ctx.pairedAt) throw new ConflictException('Terminal eşlemesini kontrol edin.');
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const now = new Date();
      const result = await tx.posTerminal.updateMany({
        where: { id:ctx.terminalId, branchId:ctx.branchId, accountId:ctx.accountId, revokedAt:null,
          pairedAt:ctx.pairedAt, tokenHash:{not:null} },
        data: { queuePending: dto.pending, queuePayments: dto.payments, queuePaymentTotal: dto.paymentTotal,
          queueOldestAt: dto.oldestAt ? new Date(dto.oldestAt) : null, queueReportedAt: now,
          ...(dto.pending === 0 ? { lastSyncAt: now } : {}) },
      });
      if (!result.count) throw new ConflictException('Terminal eşlemesi değişti. Kasa bilgilerini kontrol edin.');
      return { ok: true };
    });
  }
}
