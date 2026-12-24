import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosCashLimit } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { addDays } from '../common/clock';
import { PrismaService, type Tx } from '../db/prisma.service';
import { coveredBranch, dayEnd, dayStart, visibleBranches } from '../finance/finance-common';
import { actorName } from '../stock/stock-common';
import { effectiveLimits } from './cash-limit';
import type { CashBreachQuery, PutCashLimitsDto } from './cash-limits.controller';
import { PosEventsService } from './events.service';
import { PAID_STATUSES } from './payments';

const PAGE = 500;
const own = (r: PosCashLimit | undefined) => r ? { single: r.singleMode ? { mode: r.singleMode, limit: r.singleLimit } : null, tillLimit: r.tillLimit,
  updatedByName: r.updatedByName, updatedAt: r.updatedAt } : null;

@Injectable()
export class CashLimitsService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  get(access: Access, businessId: string) {
    return this.db.run(access, (tx) => this.view(tx, access, businessId));
  }

  private async view(tx: Tx, access: Access, businessId: string) {
    if (!await tx.business.count({ where: { id: businessId } })) throw new NotFoundException('İşletme bulunamadı.');
    const branches = await visibleBranches(tx, access, ['POS_MANAGE'], { businessId });
    if (!branches.length) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
    const rows = await tx.posCashLimit.findMany({ where: { businessId } });
    return {
      canEditBusiness: access.coversBusiness('POS_MANAGE', businessId),
      business: own(rows.find((r) => !r.branchId)),
      branches: branches.map((b) => ({ id: b.id, name: b.name, own: own(rows.find((r) => r.branchId === b.id)), effective: effectiveLimits(rows, b.id) })),
    };
  }

  put(access: Access, dto: PutCashLimitsDto) {
    return this.db.run(access, async (tx) => {
      const { businessId, branchId = null } = dto;
      if (!await tx.business.count({ where: { id: businessId } })) throw new NotFoundException('İşletme bulunamadı.');
      if (branchId) {
        const site = await coveredBranch(tx, access, branchId, ['POS_MANAGE'], { active: true });
        if (site.businessId !== businessId) throw new NotFoundException('Şube bulunamadı.');
      } else if (!access.coversBusiness('POS_MANAGE', businessId)) throw new ForbiddenException('Bu işletmenin satış ekranı işlem kurallarını yönetme yetkiniz yok.');
      // İki yönetici aynı anda kaydederse ikinci kayıt birincinin üstüne yazılır, satır çiftlenmez.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('pos-nakit-siniri:' || ${businessId}::text, 0))`;
      const old = await tx.posCashLimit.findFirst({ where: { businessId, branchId } });
      const data = {
        singleMode: dto.single === undefined ? old?.singleMode ?? null : dto.single?.mode ?? null,
        singleLimit: dto.single === undefined ? old?.singleLimit ?? null : dto.single?.limit ?? null,
        tillLimit: dto.tillLimit === undefined ? old?.tillLimit ?? null : dto.tillLimit,
        updatedByName: await actorName(tx, access),
      };
      if (data.singleMode === null && data.tillLimit === null) {
        if (old) await tx.posCashLimit.delete({ where: { id: old.id } });
      } else if (old) await tx.posCashLimit.update({ where: { id: old.id }, data });
      else await tx.posCashLimit.create({ data: { accountId: access.accountId, businessId, branchId, ...data } });
      await audit(tx, access, { action: 'pos.cash_limits_updated', entityType: branchId ? 'Branch' : 'Business', entityId: branchId ?? businessId,
        meta: { businessId, branchId, singleMode: data.singleMode, singleLimit: data.singleLimit, tillLimit: data.tillLimit, ...changed(old, { singleMode: data.singleMode, singleLimit: data.singleLimit, tillLimit: data.tillLimit }) } });
      const ids = branchId ? [branchId] : (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
      if (ids.length) this.events.publish(ids, { type: 'settings' });
      return this.view(tx, access, businessId);
    });
  }

  /** Sınırı aşarak alınan nakit; sonradan silinen ya da geri verilen ödeme `active: false` gelir. */
  breaches(access: Access, q: CashBreachQuery) {
    return this.db.run(access, async (tx) => {
      const site = await coveredBranch(tx, access, q.branchId, ['POS_REPORTS_VIEW']);
      const from = dayStart(site, q.from), to = dayEnd(site, q.to);
      if (!(to > from) || q.to > addDays(q.from, 92)) throw new BadRequestException('Geçerli bir tarih aralığı seçin (en çok 92 gün).');
      const rows = await tx.posCashLimitBreach.findMany({ where: { branchId: site.id, createdAt: { gte: from, lt: to } }, orderBy: { createdAt: 'desc' }, take: PAGE + 1 });
      const page = rows.slice(0, PAGE);
      const ids = (source: string, key: 'recordId' | 'ownerId') => page.filter((r) => r.source === source).map((r) => r[key]);
      const payments = await tx.posTicketPayment.findMany({ where: { id: { in: ids('TICKET', 'recordId') }, kind: 'CASH', status: { in: PAID_STATUSES } }, select: { id: true } });
      const entries = await tx.posAccountEntry.findMany({ where: { id: { in: ids('COLLECTION', 'recordId') }, reversedAt: null, reversal: { equals: Prisma.DbNull } }, select: { id: true } });
      const tickets = new Map((await tx.posTicket.findMany({ where: { id: { in: ids('TICKET', 'ownerId') } }, select: { id: true, number: true } })).map((t) => [t.id, t.number]));
      const parties = new Map((await tx.ledgerParty.findMany({ where: { id: { in: ids('COLLECTION', 'ownerId') } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
      const active = new Set([...payments, ...entries].map((r) => r.id));
      return {
        truncated: rows.length > PAGE,
        items: page.map((r) => ({
          id: r.id, source: r.source, recordId: r.recordId, ownerId: r.ownerId,
          ticketNumber: tickets.get(r.ownerId) ?? null, accountName: parties.get(r.ownerId) ?? null,
          mode: r.mode, limit: r.limitAmount, cashTotal: r.cashTotal, amount: r.amount, over: r.cashTotal - r.limitAmount,
          offline: r.offline, active: active.has(r.recordId), byName: r.byName, at: r.createdAt,
        })),
      };
    });
  }
}
