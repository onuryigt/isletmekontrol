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

import { Access } from '../../access/access';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { visibleBranches } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { loadBranch } from '../../workforce/workplace';
import type { StaffCtx, TerminalCtx } from '../pos-auth.service';
import { PosBridgeService, type CommandView } from './bridge.service';
import { paymentDrawerEnabled } from './terminal-print';
import type { DrawerLogQueryDto, DrawerOpenDto } from './drawer.dto';

const DRAWER_LOG_PAGE = 1000;
const DRAWER_LOG_MAX_DAYS = 366;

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

/** Çekmece açılış özeti (X/Z raporu bunu kullanır). */
export async function drawerSummary(tx: Tx, branchId: string | string[], from: Date, to: Date, staffId?: string): Promise<DrawerSummary> {
  const groups = await tx.posDeviceCommand.groupBy({
    by: ['reason', 'status'],
    where: { branchId: { in: [branchId].flat() }, type: 'DRAWER_OPEN', createdAt: { gte: from, lt: to }, ...(staffId ? { requestedByMembershipId: staffId } : {}) },
    _count: { _all: true },
  });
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
  for (const r of groups) {
    const ok = r.status === 'OK';
    const n = r._count._all;
    s.total += n;
    if (ok) s.opened += n;
    else if (r.status !== 'PENDING' && r.status !== 'SENT') s.failed += n;
    if (r.reason === 'NO_SALE') {
      s.noSale += n;
      if (ok) s.noSaleOpened += n;
    } else if (r.reason === 'SALE') s.sale += n;
    else if (r.reason === 'REFUND') s.refund += n;
    else if (r.reason === 'CASH_IN') s.cashIn += n;
    else if (r.reason === 'CASH_OUT') s.cashOut += n;
  }
  return s;
}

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

  log(access: Access, q: DrawerLogQueryDto) {
    return this.db.run(access, async (tx) => {
      let branches: { id: string; name: string }[];
      if (q.branchId) {
        const branch = await loadBranch(tx, q.branchId);
        if (!access.coversBranch('POS_MANAGE', branch)) throw new ForbiddenException('Bu şubenin çekmece kaydını görme yetkiniz yok.');
        branches = [branch];
      } else {
        branches = (await visibleBranches(tx, access, ['POS_MANAGE'], q.businessId ? { businessId: q.businessId } : {})).filter((b) => !access.moduleBlockedAt('POS', b.id));
      }
      const to = q.to ? new Date(q.to) : new Date();
      const from = q.from ? new Date(q.from) : new Date(to.getTime() - 24 * 3_600_000);
      if (from >= to) throw new BadRequestException('Başlangıç bitişten önce olmalı.');
      if (to.getTime() - from.getTime() > DRAWER_LOG_MAX_DAYS * 24 * 3_600_000) throw new BadRequestException(tmsg('En fazla {gun} günlük aralık seçilebilir.', { gun: DRAWER_LOG_MAX_DAYS }));
      const ids = branches.map((b) => b.id);
      const where = {
        branchId: { in: ids },
        type: 'DRAWER_OPEN',
        createdAt: { gte: from, lt: to },
        ...(q.reason ? { reason: q.reason } : {}),
        ...(q.staffId ? { requestedByMembershipId: q.staffId } : {}),
      };
      const total = await tx.posDeviceCommand.count({ where });
      const rows = await tx.posDeviceCommand.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: q.skip ?? 0, take: DRAWER_LOG_PAGE });
      const pick = (key: 'requestedTerminalId' | 'ticketId' | 'paymentMethodId') => ({ id: { in: [...new Set(rows.flatMap((r) => r[key] ?? []))] } });
      const [terminals, tickets, methods, staff] = await Promise.all([
        tx.posTerminal.findMany({ where: pick('requestedTerminalId'), select: { id: true, name: true } }),
        tx.posTicket.findMany({ where: pick('ticketId'), select: { id: true, number: true } }),
        tx.posPaymentMethod.findMany({ where: pick('paymentMethodId'), select: { id: true, name: true } }),
        // Kişi süzgecinin seçenekleri: aralıkta çekmece açmış herkes.
        tx.posDeviceCommand.groupBy({ by: ['requestedByMembershipId'], where: { branchId: { in: ids }, type: 'DRAWER_OPEN', createdAt: { gte: from, lt: to }, requestedByMembershipId: { not: null } }, _max: { requestedByName: true }, _count: { _all: true } }),
      ]);
      const nameOf = (list: { id: string; name: string }[]) => new Map(list.map((x) => [x.id, x.name]));
      const [terminalName, methodName, branchName] = [nameOf(terminals), nameOf(methods), nameOf(branches)];
      const number = new Map(tickets.map((t) => [t.id, t.number]));
      return {
        from,
        to,
        /** Şube, aralık ve kişiye göre; sebep süzgecinden etkilenmez. */
        summary: await drawerSummary(tx, ids, from, to, q.staffId),
        staff: staff.map((p) => ({ id: p.requestedByMembershipId, name: p._max.requestedByName, count: p._count._all })).sort((a, b) => b.count - a.count),
        total,
        pageSize: DRAWER_LOG_PAGE,
        items: rows.map((r) => ({
          id: r.id,
          at: r.createdAt,
          branchId: r.branchId,
          branchName: branchName.get(r.branchId) ?? null,
          reason: r.reason,
          note: r.note,
          status: r.status,
          errorCode: r.errorCode,
          error: r.error,
          staffId: r.requestedByMembershipId,
          staffName: r.requestedByName,
          terminalName: r.requestedTerminalId ? (terminalName.get(r.requestedTerminalId) ?? null) : null,
          ticketId: r.ticketId,
          ticketNumber: r.ticketId ? (number.get(r.ticketId) ?? null) : null,
          paymentMethodId: r.paymentMethodId,
          paymentMethodName: r.paymentMethodId ? (methodName.get(r.paymentMethodId) ?? null) : null,
        })),
      };
    });
  }
}
