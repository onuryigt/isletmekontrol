/**
 * POS-6: para çekmecesi (köprü komutu DRAWER_OPEN). Her açılış
 * `PosDeviceCommand` olarak kayıtlıdır; satışsız (NO_SALE) açılışlar X/Z
 * raporunda ayrı satır (`drawerSummary`).
 *
 *  - Elle açma: `POS_CASH_DRAWER` yetkisi (yoksa 403), neden zorunlu.
 *  - Ödemede açma: ödeme yönteminin `openDrawer` bayrağı açıksa (yetki
 *    istemez, neden SALE). Ödeme akışı POS-5'te; web PAY başarılı olunca
 *    `POST /pos/drawer/payment` çağırır ya da sunucu tarafı
 *    `openDrawerForPayment(...)`'ı işlem kaydedildikten sonra çağırır.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { Access, type BranchRef } from '../../access/access';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { visibleBranches } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { MAX_PERIOD_DAYS } from '../../overview/period-range';
import { loadBranch } from '../../workforce/workplace';
import type { StaffCtx, TerminalCtx } from '../pos-auth.service';
import { PosBridgeService, type CommandView } from './bridge.service';
import { paymentDrawerEnabled } from './terminal-print';
import { DRAWER_LOG_PAGE, type DrawerLogQueryDto, type DrawerOpenDto } from './drawer.dto';

export interface DrawerSummary {
  /** Bütün açılış istekleri. */
  total: number;
  /** Köprünün "açıldı" dediği. */
  opened: number;
  /** Satışsız açılış istekleri (X/Z'de ayrı satır) ve bunlardan açılanlar. */
  noSale: number;
  noSaleOpened: number;
  sale: number;
  refund: number;
  cashIn: number;
  cashOut: number;
  /** Açılamayan (köprü yok, zaman aşımı, hata). */
  failed: number;
}

/** Köprünün henüz yanıtlamadığı komut durumları. */
const WAITING = ['PENDING', 'SENT'];

/** Çekmece açılış özeti (X/Z raporu bunu kullanır). */
export function drawerSummary(tx: Tx, branchId: string, from: Date, to: Date): Promise<DrawerSummary> {
  return summarize(tx, { branchId, type: 'DRAWER_OPEN', createdAt: { gte: from, lt: to } });
}

/** Süzgece uyan bütün açılışların sayıları; satırlar değil, gruplar okunur. */
async function summarize(tx: Tx, where: Prisma.PosDeviceCommandWhereInput): Promise<DrawerSummary> {
  const groups = await tx.posDeviceCommand.groupBy({ by: ['reason', 'status'], where, _count: { _all: true } });
  const s: DrawerSummary = {
    total: 0,
    opened: 0,
    noSale: 0,
    noSaleOpened: 0,
    sale: 0,
    refund: 0,
    cashIn: 0,
    cashOut: 0,
    failed: 0,
  };
  for (const g of groups) {
    const n = g._count._all;
    const ok = g.status === 'OK';
    s.total += n;
    if (ok) s.opened += n;
    else if (!WAITING.includes(g.status)) s.failed += n;
    if (g.reason === 'NO_SALE') {
      s.noSale += n;
      if (ok) s.noSaleOpened += n;
    } else if (g.reason === 'SALE') s.sale += n;
    else if (g.reason === 'REFUND') s.refund += n;
    else if (g.reason === 'CASH_IN') s.cashIn += n;
    else if (g.reason === 'CASH_OUT') s.cashOut += n;
  }
  return s;
}

type LogBranch = BranchRef & { name: string; businessName: string };

type PaymentCtx = TerminalCtx & {
  membershipId?: string | null;
  staffName?: string | null;
};

let instance: PosDrawerService | null = null;

/**
 * Ödeme yöntemi `openDrawer` bayrağıyla çekmeceyi açar (neden SALE, yetki
 * istemez). POS-5 ödeme akışı bunu işlem KAYDEDİLDİKTEN sonra çağırır
 * (ör. `onCommit(() => openDrawerForPayment(ctx, ticketId, methodId))`);
 * köprü yanıtını en çok 5 sn bekler. Bayrak kapalıysa 400 POS_DRAWER_NOT_FLAGGED.
 */
export function openDrawerForPayment(ctx: PaymentCtx, ticketId: string, paymentMethodId: string, opts: { clientRequestId?: string | null; paymentId?: string } = {}): Promise<CommandView> {
  if (!instance) return Promise.reject(new Error('Çekmece servisi yüklenmedi.'));
  return instance.openForPayment(ctx, ticketId, paymentMethodId, opts);
}

@Injectable()
export class PosDrawerService implements OnModuleInit {
  constructor(
    private readonly db: PrismaService,
    private readonly bridge: PosBridgeService,
  ) {}

  onModuleInit() {
    instance = this;
  }

  async openManual(ctx: StaffCtx, dto: DrawerOpenDto): Promise<CommandView> {
    if (
      !ctx.access.coversBranch('POS_CASH_DRAWER', {
        id: ctx.branchId,
        businessId: ctx.businessId,
      })
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'POS_DRAWER_NOT_ALLOWED',
        message: 'Para çekmecesini elle açma yetkiniz yok.',
      });
    }
    return this.bridge.sendCommand({
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      type: 'DRAWER_OPEN',
      payload: { reason: dto.reason },
      reason: dto.reason,
      note: dto.note || null,
      requestedByMembershipId: ctx.membershipId,
      requestedByName: ctx.staffName,
      requestedTerminalId: ctx.terminalId,
      clientRequestId: dto.clientRequestId,
    });
  }

  async openForPayment(ctx: PaymentCtx, ticketId: string, paymentMethodId: string, opts: { clientRequestId?: string | null; paymentId?: string } = {}): Promise<CommandView> {
    const payment = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const ticket = await tx.posTicket.findUnique({
        where: { id: ticketId },
        select: { branchId: true },
      });
      if (!ticket || ticket.branchId !== ctx.branchId)
        throw new NotFoundException({
          statusCode: 404,
          code: 'POS_TICKET_NOT_FOUND',
          message: 'Adisyon bulunamadı.',
        });
      const m = await tx.posPaymentMethod.findUnique({
        where: { id: paymentMethodId },
        select: { businessId: true, openDrawer: true },
      });
      if (!m || m.businessId !== ctx.businessId)
        throw new NotFoundException({
          statusCode: 404,
          code: 'POS_PAYMENT_METHOD_NOT_FOUND',
          message: 'Ödeme yöntemi bulunamadı.',
        });
      if (!await paymentDrawerEnabled(tx, ctx)) throw new BadRequestException({
        statusCode: 400, code: 'POS_DRAWER_DISABLED', message: 'Bu terminalde ödemeyle çekmece açma kapalı.',
      });
      if (!m.openDrawer)
        throw new BadRequestException({
          statusCode: 400,
          code: 'POS_DRAWER_NOT_FLAGGED',
          message: 'Bu ödeme yönteminde çekmece açılmıyor.',
        });
      const paid = await tx.posTicketPayment.findFirst({
        where: { accountId: ctx.accountId, id: opts.paymentId, status: 'SUCCESS', ticketId, paymentMethodId, takenByMembershipId: ctx.membershipId ?? undefined, amount: { gt: 0 } },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (!paid) throw new BadRequestException({ statusCode: 400, code: 'POS_DRAWER_PAYMENT_REQUIRED', message: 'Bu yöntemle kaydedilmiş ödemeniz yok.' });
      return paid;
    });
    return this.bridge.sendCommand({
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      type: 'DRAWER_OPEN',
      payload: { reason: 'SALE' },
      reason: 'SALE',
      ticketId,
      paymentMethodId,
      requestedByMembershipId: ctx.membershipId ?? null,
      requestedByName: ctx.staffName ?? null,
      requestedTerminalId: ctx.terminalId,
      // İstemci yeni bir anahtar verse de aynı ödeme çekmeceyi bir kez açar.
      clientRequestId: payment.id,
    });
  }

  /**
   * Çekmece geçmişi. Toplamlar süzgece uyan bütün kayıtlardan, seçenekler
   * yalnız şube ve tarihten hesaplanır; ikisi de sayfadan etkilenmez.
   */
  log(access: Access, q: DrawerLogQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await this.logBranches(tx, access, q.branchId);
      const to = q.to ? new Date(q.to) : new Date();
      const from = q.from ? new Date(q.from) : new Date(to.getTime() - 24 * 3_600_000);
      if (Number.isNaN(+from) || Number.isNaN(+to)) throw new BadRequestException('Tarih geçersiz.');
      if (from >= to) throw new BadRequestException('Başlangıç bitişten önce olmalı.');
      // 92 takvim günü, saat geri alındığında 1 saat daha uzundur.
      if (+to - +from > MAX_PERIOD_DAYS * 86_400_000 + 3_600_000) throw new BadRequestException(tmsg('Aralık en fazla {gun} gün olabilir.', { gun: MAX_PERIOD_DAYS }));
      const paged = q.limit !== undefined || q.offset !== undefined;
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const base: Prisma.PosDeviceCommandWhereInput = {
        branchId: { in: [...branchOf.keys()] },
        type: 'DRAWER_OPEN',
        createdAt: { gte: from, lt: to },
      };
      const where: Prisma.PosDeviceCommandWhereInput = {
        ...base,
        reason: q.reason && { in: q.reason },
        requestedByMembershipId: q.staffId,
        requestedTerminalId: q.terminalId,
        status: q.result && { opened: 'OK', failed: { notIn: ['OK', ...WAITING] }, waiting: { in: WAITING } }[q.result],
      };
      const rows = await tx.posDeviceCommand.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: paged ? (q.limit ?? DRAWER_LOG_PAGE) : 1000,
        skip: q.offset,
      });
      const summary = await summarize(tx, where);
      const { terminalName, options } = await this.logOptions(tx, base, branchOf);
      const ticketOf = await this.logTickets(tx, access, rows, branchOf);
      return {
        from,
        to,
        total: summary.total,
        summary,
        options,
        items: rows.map((r) => {
          const ticket = r.ticketId ? ticketOf.get(r.ticketId) : undefined;
          return {
            id: r.id,
            at: r.createdAt,
            branchId: r.branchId,
            branchName: branchOf.get(r.branchId)!.name,
            businessName: branchOf.get(r.branchId)!.businessName,
            reason: r.reason,
            note: r.note,
            status: r.status,
            errorCode: r.errorCode,
            error: r.error,
            staffId: r.requestedByMembershipId,
            staffName: r.requestedByName,
            terminalId: r.requestedTerminalId,
            terminalName: r.requestedTerminalId ? (terminalName.get(r.requestedTerminalId) ?? null) : null,
            ticketId: r.ticketId,
            ticketNumber: ticket?.number ?? null,
            saleId: ticket?.saleId ?? null,
            paymentMethodId: r.paymentMethodId,
          };
        }),
      };
      // Çok şubede 92 günlük toplam, yoğun sunucuda varsayılan 5 saniyeyi aşabilir.
    }, { timeoutMs: 20_000 });
  }

  /** İstenen şube ya da çekmece kaydı görülebilen bütün şubeler (arşivdekiler dahil). */
  private async logBranches(tx: Tx, access: Access, branchId?: string): Promise<LogBranch[]> {
    if (branchId) {
      const branch = await loadBranch(tx, branchId);
      if (!access.coversBranch('POS_MANAGE', branch)) throw new ForbiddenException('Bu şubenin çekmece kaydını görme yetkiniz yok.');
      return [{ ...branch, businessName: branch.business.name }];
    }
    const branches = await visibleBranches(tx, access, ['POS_MANAGE'], { includeArchived: true });
    if (!branches.length) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
    return branches;
  }

  /**
   * Aralıkta çekmece açan kişiler ve terminaller. Kişinin kayıttaki son adı kullanılır.
   * Aynı adlı şubeler işletme adıyla, kaldırılıp yeniden eklenen terminal `removed` ile ayrılır.
   */
  private async logOptions(tx: Tx, where: Prisma.PosDeviceCommandWhereInput, branchOf: Map<string, LogBranch>) {
    const groups = await tx.posDeviceCommand.groupBy({
      by: ['branchId', 'requestedTerminalId', 'requestedByMembershipId', 'requestedByName'],
      where,
      _max: { createdAt: true },
    });
    groups.sort((a, b) => +a._max.createdAt! - +b._max.createdAt!);
    const staff = new Map<string, string>();
    const terminalBranch = new Map<string, string>();
    for (const g of groups) {
      if (g.requestedByMembershipId && g.requestedByName) staff.set(g.requestedByMembershipId, g.requestedByName);
      if (g.requestedTerminalId) terminalBranch.set(g.requestedTerminalId, g.branchId);
    }
    const terminals = await tx.posTerminal.findMany({ where: { id: { in: [...terminalBranch.keys()] } }, select: { id: true, name: true, revokedAt: true } });
    const byName = (a: string, b: string) => a.localeCompare(b, 'tr', { numeric: true });
    return {
      terminalName: new Map(terminals.map((t) => [t.id, t.name])),
      options: {
        staff: [...staff].map(([id, name]) => ({ id, name })).sort((a, b) => byName(a.name, b.name) || byName(a.id, b.id)),
        terminals: terminals
          .map((t) => {
            const branch = branchOf.get(terminalBranch.get(t.id)!)!;
            return { id: t.id, name: t.name, branchId: branch.id, branchName: branch.name, businessName: branch.businessName, removed: !!t.revokedAt };
          })
          .sort((a, b) => byName(a.branchName, b.branchName) || byName(a.businessName, b.businessName) || byName(a.name, b.name) || byName(a.id, b.id)),
      },
    };
  }

  /**
   * Satırların adisyon numarası ve fişi. Fiş, ayrıntısını açan yetkiyle
   * (SALES_VIEW) ve satış kaydı duruyorsa verilir; yoksa null.
   */
  private async logTickets(tx: Tx, access: Access, rows: { ticketId: string | null }[], branchOf: Map<string, LogBranch>) {
    const ticketIds = [...new Set(rows.flatMap((r) => r.ticketId ?? []))];
    const tickets = ticketIds.length ? await tx.posTicket.findMany({ where: { id: { in: ticketIds } }, select: { id: true, number: true, saleId: true } }) : [];
    const saleIds = access.has('SALES_VIEW') ? tickets.flatMap((t) => t.saleId ?? []) : [];
    const sales = saleIds.length ? await tx.sale.findMany({ where: { id: { in: saleIds } }, select: { id: true, branchId: true } }) : [];
    const open = new Set<string>();
    for (const s of sales) {
      const branch = branchOf.get(s.branchId);
      if (branch && access.coversBranch('SALES_VIEW', branch)) open.add(s.id);
    }
    return new Map(tickets.map((t) => [t.id, { number: t.number, saleId: t.saleId && open.has(t.saleId) ? t.saleId : null }]));
  }
}
