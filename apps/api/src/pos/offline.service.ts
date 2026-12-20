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
import { relayMarkStorage } from '../db/request-context';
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
  /**
   * §24: ana kasa üzerinden gelen nakit ödeme adisyona (tamamı ya da bir kısmı)
   * işlenemedi; işlenemeyen tutar kasa farkına "fazla tahsilat, iade/kontrol
   * gerekli" olarak yazıldı. İşlem çözülmüş sayılır (`status: 'ok'`), para kaybolmaz.
   */
  held?: HeldPay;
  /**
   * §24: ana kasadan gelen nakit, cihazın gördüğünden farklı (güncel) kalanla
   * işlendi. Ana kasa ekranında kısa bilgi olarak gösterilir.
   */
  rebased?: { amount: number; expectedRemaining: number | null; remaining: number; change: number };
}

/** Ana kasadan gelen ödemenin işlenemeyen kısmı (kasa farkı). */
export interface HeldPay {
  /** Adisyona işlenen tutar (0: hiç işlenmedi). */
  applied: number;
  /** Kasa farkına yazılan tutar. */
  amount: number;
  reason: HeldReason;
  cashDiffId: string;
}

/** Kasa farkı nedenleri (`pos_cash_diffs.reason`); son ikisi yalnız ana kasa aktarımında. */
export type HeldReason = 'TICKET_CLOSED' | 'OVERPAID' | 'UNAUTHORIZED' | 'DAY_CLOSED';

/** Aktarılan ödemenin kasa farkı notu (yönetici ekranında ve gün sonu raporunda görünür). */
export const HELD_NOTE: Record<HeldReason, string> = {
  OVERPAID: 'Ana kasa üzerinden alınan nakit: fazla tahsilat, iade/kontrol gerekli.',
  TICKET_CLOSED: 'Ana kasa üzerinden alınan nakit: adisyon başka yerde kapanmış, iade/kontrol gerekli.',
  UNAUTHORIZED: 'Ana kasa üzerinden alınan nakit: personelin ya da cihazın ödeme alma yetkisi yok, yetki kontrolü gerekli.',
  DAY_CLOSED: 'Ana kasa üzerinden alınan nakit: iş günü kapanmış, iade/kontrol gerekli.',
};

const isPayOp = (op: ReplayOpDto) => op.kind === 'COMMAND' && (op.body as TicketCommandDto).type === 'PAY';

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
   * taşıyan ana kasası olayla aynı işlemde (transaction) `pos_relayed_ops`'a
   * yazılır (veritabanı tetikleyicisi). Aynı işlem başka yoldan önce geldiyse
   * `duplicate` döner ve kayıt değişmez.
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
        // §24: ana kasanın kasa farkına aldığı ödeme bir daha işlenmez (öteki yoldan, ör. cihazın kendi kuyruğundan gelse de).
        if (isPayOp(op)) {
          const held = await this.heldBefore(ctx, op);
          if (held) {
            results.push(held);
            continue;
          }
        }
        const runBody = (body: TicketCommandDto | OpenTicketDto) => () =>
          op.kind === 'OPEN' ? this.tickets.open(ctx, body as OpenTicketDto) : this.tickets.command(ctx, op.ticketId!, body as TicketCommandDto);
        // Aktarımda taşıyan ana kasa, işlemin olayıyla aynı işlemde (transaction) yazılır (bkz. `relayMarkStorage`).
        const exec = (body: TicketCommandDto | OpenTicketDto) => (relayTerminalId ? relayMarkStorage.run({ clientOpId: opId, relayTerminalId }, runBody(body)) : runBody(body)());
        let r: Awaited<ReturnType<typeof exec>>;
        try {
          r = await exec(op.body);
        } catch (e) {
          // §24: ana kasa üzerinden gelen nakit; para alınmıştır, ret yerine adisyona işlenir ya da kasa farkına yazılır.
          const held = relayTerminalId && isPayOp(op) ? await this.holdRelayedPay(ctx, op, e, exec) : null;
          if (!held) throw e;
          results.push(held);
          continue;
        }
        const ids = (r as { addedLineIds?: string[] }).addedLineIds;
        const added = ids?.length ? { addedLineIds: ids } : {};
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
   * §24: bu ödeme daha önce (ana kasa aktarımında) tamamen kasa farkına alındı mı.
   * Ödeme satırı yoksa ve fark ödemenin tamamını kapsıyorsa işlem çözülmüştür:
   * aynı ödeme ikinci yoldan gelirse yeniden işlenmez, aynı sonuç döner.
   * (POS-10b'de kasiyerin fazla tutar için yazdığı fark ödemeden küçüktür ve
   * ardından ödeme aynı anahtarla gelir; o akış burada durmaz.)
   */
  private async heldBefore(ctx: StaffCtx, op: ReplayOpDto): Promise<ReplayResult | null> {
    const body = op.body as TicketCommandDto;
    if (!op.ticketId || typeof body.amount !== 'number') return null;
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const diff = await tx.posCashDiff.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: body.clientOpId } } });
      if (!diff || diff.branchId !== ctx.branchId || diff.amount < (body.amount ?? 0)) return null;
      const paid = await tx.posTicketPayment.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: body.clientOpId } }, select: { id: true } });
      if (paid) return null;
      const ticket = await this.tickets.viewIn(tx, ctx, op.ticketId!);
      return { opId: body.clientOpId, status: 'ok' as const, ticket, held: { applied: 0, amount: diff.amount, reason: diff.reason as HeldReason, cashDiffId: diff.id } };
    });
  }

  /**
   * §24: ana kasa üzerinden gelen nakit ödeme sunucuda uygulanamadı. Nakit
   * müşteriden alınmıştır, ret ile kaybolmaz:
   * - Kalan değişti ama alınan ≤ yeni kalan: ödeme güncel kalanla adisyona işlenir.
   * - Alınan > yeni kalan > 0: kalan kadarı adisyona işlenir, fazlası kasa farkı (OVERPAID).
   * - Kalan 0 / adisyon kapandı / gün kapandı / ödeme alma yetkisi yok: tamamı kasa farkı.
   * Kasa farkı `KEPT` (kasada fazla) yazılır, notu "iade/kontrol gerekli" der; panelde
   * Kasa farkı sekmesinde ve gün sonu uyarılarında görünür. Bilinmeyen hata için null (normal hata).
   */
  private async holdRelayedPay(
    ctx: StaffCtx,
    op: ReplayOpDto,
    e: unknown,
    exec: (body: TicketCommandDto) => Promise<{ ticket: TicketView; duplicate?: boolean }>,
  ): Promise<ReplayResult | null> {
    let body = op.body as TicketCommandDto;
    const amount = body.amount;
    if (!op.ticketId || typeof amount !== 'number' || amount <= 0) return null;
    let err = e instanceof HttpException ? replayError(e) : drawerGate(e);
    if (!err?.code) return null;
    // Sürüm imzaya girmez (zarf alanı): ödeme kalemlere bağlı değil, güncel sürümle bir kez yeniden denenir.
    if (err.code === 'TICKET_VERSION') {
      const cur = (err.details as { ticket?: { version?: number; status?: string } } | undefined)?.ticket;
      if (typeof cur?.version !== 'number') return null;
      if (cur.status && cur.status !== 'OPEN') return this.writeHeld(ctx, op, amount, 0, 'TICKET_CLOSED', err.code);
      body = { ...body, version: cur.version } as TicketCommandDto;
      try {
        return { opId: body.clientOpId, status: 'ok', ticket: (await exec(body)).ticket };
      } catch (again) {
        err = again instanceof HttpException ? replayError(again) : drawerGate(again);
        if (!err?.code || err.code === 'TICKET_VERSION') throw again;
      }
    }
    const remainingOf = (x: ReplayError) => {
      const r = (x.details as { remaining?: unknown } | undefined)?.remaining;
      return typeof r === 'number' ? Math.max(0, r) : null;
    };
    let reason: HeldReason;
    let applied = 0;
    if (err.code === 'POS_OFFLINE_PAY_STALE' || err.code === 'PAYMENT_EXCEEDS_REMAINING') {
      const remaining = remainingOf(err);
      if (remaining === null) return null;
      if (remaining > 0) {
        const part = Math.min(amount, remaining);
        const tendered = part === amount ? body.tendered : part;
        let done: { ticket: TicketView };
        try {
          done = await exec({ ...body, amount: part, expectedRemaining: remaining, ...(tendered !== undefined ? { tendered } : {}) } as TicketCommandDto);
        } catch (again) {
          // İkinci deneme de olmadıysa (kalan yine değişti) tamamı kasa farkına yazılır.
          const next = again instanceof HttpException ? replayError(again) : drawerGate(again);
          if (next?.code !== 'POS_OFFLINE_PAY_STALE' && next?.code !== 'PAYMENT_EXCEEDS_REMAINING') throw again;
          return this.writeHeld(ctx, op, amount, 0, 'OVERPAID', err.code);
        }
        if (part === amount) {
          await this.db.run({ accountId: ctx.accountId }, (tx) =>
            audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
              action: 'pos.hub_pay_rebased',
              entityType: 'PosTicket',
              entityId: op.ticketId!,
              meta: { clientOpId: body.clientOpId, terminal: ctx.terminalName, staff: ctx.staffName, amount, expectedRemaining: body.expectedRemaining ?? null, remaining },
            }),
          );
          const change = typeof body.tendered === 'number' ? Math.max(0, body.tendered - amount - (body.tip ?? 0)) : 0;
          return { opId: body.clientOpId, status: 'ok', ticket: done.ticket, rebased: { amount, expectedRemaining: body.expectedRemaining ?? null, remaining, change } };
        }
        applied = part;
      }
      reason = 'OVERPAID';
    } else if (err.code === 'TICKET_CLOSED') reason = 'TICKET_CLOSED';
    else if (err.code === 'POS_PAYMENT_NOT_ALLOWED' || err.code === 'TERMINAL_ROLE') reason = 'UNAUTHORIZED';
    else if (err.code === 'DAY_CLOSED') reason = 'DAY_CLOSED';
    else return null;
    return this.writeHeld(ctx, op, amount - applied, applied, reason, err.code);
  }

  private async writeHeld(ctx: StaffCtx, op: ReplayOpDto, amount: number, applied: number, reason: HeldReason, cause: string): Promise<ReplayResult> {
    const body = op.body as TicketCommandDto;
    const ticketId = op.ticketId!;
    const save = () =>
      this.db.run({ accountId: ctx.accountId }, async (tx) => {
        const t = await tx.posTicket.findUnique({ where: { id: ticketId }, select: { branchId: true, number: true } });
        if (!t || t.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'POS_TICKET_NOT_FOUND', message: 'Adisyon bulunamadı.' });
        const diff = await tx.posCashDiff.create({
          data: {
            accountId: ctx.accountId,
            businessId: ctx.businessId,
            branchId: ctx.branchId,
            terminalId: ctx.terminalId,
            ticketId,
            ticketNumber: t.number,
            clientOpId: body.clientOpId,
            paymentMethodId: body.paymentMethodId ?? null,
            amount,
            resolution: 'KEPT',
            reason,
            note: `${HELD_NOTE[reason]} Personel: ${ctx.staffName ?? 'bilinmiyor'}.`,
            membershipId: ctx.membershipId,
            staffName: ctx.staffName,
            clientAt: clientTime(body.clientAt),
          },
        });
        await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
          action: 'pos.hub_pay_held',
          entityType: 'PosCashDiff',
          entityId: diff.id,
          meta: { clientOpId: body.clientOpId, ticketNumber: t.number, terminal: ctx.terminalName, staff: ctx.staffName, amount, applied, reason, cause },
        });
        return { diff, ticket: await this.tickets.viewIn(tx, ctx, ticketId) };
      });
    let saved: Awaited<ReturnType<typeof save>>;
    try {
      saved = await save();
    } catch (e) {
      // Aynı işlem eşzamanlı iki yoldan geldi: ilk yazılan kayıt geçerlidir.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      const again = await this.heldBefore(ctx, op);
      if (again) return again;
      throw e;
    }
    return { opId: body.clientOpId, status: 'ok', ticket: saved.ticket, held: { applied, amount, reason, cashDiffId: saved.diff.id } };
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
