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
import { loadBranch } from '../../workforce/workplace';
import type { StaffCtx, TerminalCtx } from '../pos-auth.service';
import { PosBridgeService, type CommandView } from './bridge.service';
import { paymentDrawerEnabled } from './terminal-print';
import type { DrawerLogQueryDto, DrawerOpenDto } from './drawer.dto';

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
export async function drawerSummary(tx: Tx, branchId: string, from: Date, to: Date): Promise<DrawerSummary> {
  const rows = await tx.posDeviceCommand.findMany({
    where: { branchId, type: 'DRAWER_OPEN', createdAt: { gte: from, lt: to } },
    select: { reason: true, status: true },
  });
  const s: DrawerSummary = {
    total: rows.length,
    opened: 0,
    noSale: 0,
    noSaleOpened: 0,
    sale: 0,
    refund: 0,
    cashIn: 0,
    cashOut: 0,
    failed: 0,
  };
  for (const r of rows) {
    const ok = r.status === 'OK';
    if (ok) s.opened += 1;
    else if (r.status !== 'PENDING' && r.status !== 'SENT') s.failed += 1;
    if (r.reason === 'NO_SALE') {
      s.noSale += 1;
      if (ok) s.noSaleOpened += 1;
    } else if (r.reason === 'SALE') s.sale += 1;
    else if (r.reason === 'REFUND') s.refund += 1;
    else if (r.reason === 'CASH_IN') s.cashIn += 1;
    else if (r.reason === 'CASH_OUT') s.cashOut += 1;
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
      const branch = await loadBranch(tx, q.branchId);
      if (!access.coversBranch('POS_MANAGE', branch)) throw new ForbiddenException('Bu şubenin çekmece kaydını görme yetkiniz yok.');
      const to = q.to ? new Date(q.to) : new Date();
      const from = q.from ? new Date(q.from) : new Date(to.getTime() - 24 * 3_600_000);
      if (from >= to) throw new BadRequestException('Başlangıç bitişten önce olmalı.');
      const rows = await tx.posDeviceCommand.findMany({
        where: {
          branchId: branch.id,
          type: 'DRAWER_OPEN',
          createdAt: { gte: from, lt: to },
        },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      const terms = await tx.posTerminal.findMany({
        where: {
          id: {
            in: [...new Set(rows.flatMap((r) => (r.requestedTerminalId ? [r.requestedTerminalId] : [])))],
          },
        },
        select: { id: true, name: true },
      });
      const tName = new Map(terms.map((t) => [t.id, t.name]));
      return {
        from,
        to,
        summary: await drawerSummary(tx, branch.id, from, to),
        items: rows.map((r) => ({
          id: r.id,
          at: r.createdAt,
          reason: r.reason,
          note: r.note,
          status: r.status,
          errorCode: r.errorCode,
          error: r.error,
          staffName: r.requestedByName,
          terminalName: r.requestedTerminalId ? (tName.get(r.requestedTerminalId) ?? null) : null,
          ticketId: r.ticketId,
          paymentMethodId: r.paymentMethodId,
        })),
      };
    });
  }
}
