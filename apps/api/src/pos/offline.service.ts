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
import { ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { ReplayDto, SyncReportDto } from './offline.dto';
import { OpenTicketDto, TicketCommandDto } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { PosTicketsService, type TicketView } from './tickets.service';

export type ReplayStatus = 'ok' | 'duplicate' | 'error' | 'skipped';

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

@Injectable()
export class PosOfflineService {
  private readonly log = new Logger('PosOffline');

  constructor(
    private readonly db: PrismaService,
    private readonly tickets: PosTicketsService,
  ) {}

  async replay(ctx: StaffCtx, dto: ReplayDto): Promise<{ results: ReplayResult[] }> {
    const results: ReplayResult[] = [];
    /** Bu pakette hata alan adisyonlar: sonraki işlemleri uygulanmaz. */
    const failed = new Set<string>();
    let halted = false;
    for (const op of dto.ops) {
      const opId = op.body.clientOpId;
      const ticketId = op.kind === 'OPEN' ? (op.body as OpenTicketDto).id : op.ticketId;
      if (halted || (ticketId && failed.has(ticketId))) {
        results.push({ opId, status: 'skipped' });
        continue;
      }
      try {
        const r = op.kind === 'OPEN' ? await this.tickets.open(ctx, op.body as OpenTicketDto) : await this.tickets.command(ctx, op.ticketId!, op.body as TicketCommandDto);
        const ids = (r as { addedLineIds?: string[] }).addedLineIds;
        const added = ids?.length ? { addedLineIds: ids } : {};
        results.push({ opId, status: r.duplicate ? 'duplicate' : 'ok', ticket: r.ticket, ...added });
      } catch (e) {
        if (ticketId) failed.add(ticketId);
        if (e instanceof HttpException) {
          results.push({ opId, status: 'error', error: replayError(e) });
          continue;
        }
        this.log.error(`Kuyruk işlemi uygulanamadı (terminal ${ctx.terminalId}, işlem ${opId}): ${(e as Error)?.stack ?? e}`);
        results.push({ opId, status: 'error', error: { status: 500, message: 'Beklenmeyen bir hata oluştu; işlem kuyrukta kaldı, yeniden denenecek.' } });
        halted = true;
      }
    }
    if (results.some((r) => r.status === 'ok' || r.status === 'duplicate')) await this.touch(ctx);
    return { results };
  }

  /** Terminalin son eşitleme anı (sunucu saati). */
  private touch(ctx: StaffCtx) {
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
}
