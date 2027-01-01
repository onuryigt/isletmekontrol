/**
 * POS-4b: onay kurallarının önizlemesi ("son 30 günde kaç işlem onaya
 * düşerdi") ve onay geçmişi (PIN ve uygulanan uzaktan kararlar). Panel, POS_MANAGE işletme kapsamında.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { actionLabel, actionOfCommand, actionOfEvent, decodeCursor, encodeCursor, localDate, median, PREVIEW_EVENT_TYPES, PreviewEvent, previewRules, startOfLocalDay, storedActionsOf, suspiciousFlags } from './approvals';
import { askResults, asksSince } from './approval-results';
import type { RemotePolicyDto } from './remote-policy';
import { membersWithAccess } from './members';
import { OPS_EVENT_TYPES, SUSPICIOUS_LABEL } from './ops-admin.service';
import { ApprovalsQueryDto, PreviewRulesDto } from './ops.dto';
import { tmsg } from '../i18n/msg';
import { undoneEvents } from './undone-events';
import { labelText } from '../i18n/label-text';
import { readableBranches } from './readable-branches';

const PERM = 'POS_MANAGE';
const DAY = 86_400_000;
const PREVIEW_DAYS = 30;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
/** Bağlam kartında sayılan işlemler: iptal (kalem iptali + adisyon iptali), zayi, ikram. */
const DAY_KIND: Record<string, 'VOID' | 'WASTE' | 'TREAT'> = { VOID_LINE: 'VOID', CANCEL_TICKET: 'VOID', WASTE_LINE: 'WASTE', TREAT: 'TREAT' };

const DENIED = 'Bu işletmenin satış ekranı işlem kurallarını yönetme yetkiniz yok.';

@Injectable()
export class PosApprovalsService {
  constructor(private readonly db: PrismaService) {}

  /** `read`: şube müdürü kendi şubesini okuyabilir; kural önizlemesi işletme yetkisi ister. */
  private async scope(tx: Tx, access: Access, businessId: string, branchId?: string, read = false) {
    if (!read && !access.coversBusiness(PERM, businessId)) throw new ForbiddenException(DENIED);
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, timezone: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    const all = await tx.branch.findMany({ where: { businessId }, select: { id: true, name: true, businessId: true, timezone: true } });
    const own = readableBranches(access, PERM, businessId, all, branchId, DENIED);
    if (branchId && !all.some((x) => x.id === branchId)) throw new NotFoundException('Şube bulunamadı.');
    return { tz: b.timezone ?? 'Europe/Istanbul', own, visible: own.filter((x) => !branchId || x.id === branchId) };
  }

  /**
   * Taslak kuralların son 30 günde (şubenin, şube yoksa işletmenin saat
   * diliminde, bugün dahil) kaç işlemi onaya düşüreceği; mevcut kurallarla
   * karşılaştırma. Yalnız kural tartılır (`basis: 'RULE_ONLY'`): yetki ve rol
   * limiti sebepleri sayılmaz; işlemi yapan kişi bugün onaycıysa (POS_APPROVE)
   * kurallardan muaf olduğundan sayılmaz; taslak kalem işlemleri sayılmaz.
   */
  preview(access: Access, dto: PreviewRulesDto) {
    return this.db.run(access, async (tx) => {
      const { tz: bizTz, visible } = await this.scope(tx, access, dto.businessId, dto.branchId);
      if (dto.branchId && !visible.length) throw new ForbiddenException('Bu şubenin kurallarını yönetme yetkiniz yok.');
      const tz = (dto.branchId ? visible[0].timezone : null) ?? bizTz;
      const now = new Date();
      const from = startOfLocalDay(tz, new Date(now.getTime() - (PREVIEW_DAYS - 1) * DAY));
      const LIMIT = 50_000;
      const rows = await tx.posTicketEvent.findMany({
        where: { type: { in: PREVIEW_EVENT_TYPES }, amount: { gt: 0 }, createdAt: { gte: from, lte: now }, ticket: { branchId: { in: visible.map((b) => b.id) } } },
        select: { id: true, type: true, amount: true, payload: true, membershipId: true, actorName: true, ticket: { select: { branchId: true } } },
        orderBy: { createdAt: 'desc' },
        take: LIMIT,
      });
      const ids = [...new Set(rows.map((r) => r.membershipId).filter((x): x is string => !!x))];
      const members = ids.length ? await membersWithAccess(tx, access.accountId, { ids }) : [];
      const accessOf = new Map(members.map((m) => [m.membershipId, m.access]));
      const branchOf = new Map(visible.map((b) => [b.id, b]));
      const events: PreviewEvent[] = [];
      let exempt = 0;
      const undone = await undoneEvents(tx, { ticket: { branchId: { in: visible.map((b) => b.id) } } }, from);
      for (const r of rows) {
        if (undone.has(r.id)) continue;
        const action = actionOfEvent(r);
        if (!action) continue;
        const a = r.membershipId ? accessOf.get(r.membershipId) : undefined;
        if (a?.coversBranch('POS_APPROVE', branchOf.get(r.ticket.branchId)!)) {
          exempt += 1;
          continue;
        }
        events.push({ action, amount: r.amount!, actorId: r.membershipId, actorName: r.actorName, branchId: r.ticket.branchId });
      }
      const current = await tx.posApprovalRule.findMany({ where: { businessId: dto.businessId }, select: { action: true, branchId: true, enabled: true, threshold: true, updatedAt: true } });
      const policies = await tx.posRemotePolicy.findMany({
        where: { branchId: { in: visible.map((b) => b.id) } }, select: { branchId: true, settings: true },
      });
      const overrides = new Map(policies.map((p) => [p.branchId, (p.settings as unknown as RemotePolicyDto).rules]));
      // Eşik önerisi kayıtlı kurala göredir ve kural değişince yeniden birikir: eski istekler eşiği adım adım yükseltirdi. Kendi kuralı olan şubenin istekleri işletme kuralına öneri olmaz.
      const own = (action: string, branchId: string | null) => current.find((r) => r.action === action && r.branchId === branchId);
      const inUse = (action: string) => (dto.branchId ? own(action, dto.branchId) : undefined) ?? own(action, null);
      const asks = await asksSince(tx, dto.businessId, visible.map((b) => b.id), from, (action, branchId, at) => at >= (inUse(action)?.updatedAt ?? now) && !overrides.get(branchId)?.some((r) => r.action === action) && (!!dto.branchId || !own(action, branchId)));
      return {
        asked: askResults(asks, Object.fromEntries(current.filter((r) => inUse(r.action)?.enabled).map((r) => [r.action, inUse(r.action)!.threshold]))),
        basis: 'RULE_ONLY' as const,
        businessId: dto.businessId,
        branchId: dto.branchId ?? null,
        timezone: tz,
        days: PREVIEW_DAYS,
        from,
        to: now,
        /** Onaycıların kendi işlemleri (kurallardan muaf) sayılmadı. */
        approverEventsExcluded: exempt,
        truncated: rows.length >= LIMIT,
        actions: previewRules({ events, current, overrides, proposed: dto.rules, branchId: dto.branchId ?? null, days: PREVIEW_DAYS }),
      };
    });
  }

  /**
   * Onay talepleri / onay geçmişi: en yeni önce, imleçle sayfalı. Her satırda
   * bağlam kartı (adisyon özeti, isteyenin o günkü iptal/zayi/ikramı, şüpheli
   * işaretleri) ve süzgece uyan tüm kayıtların özeti (medyan karar süresi dahil).
   */
  list(access: Access, q: ApprovalsQueryDto) {
    return this.db.run(access, async (tx) => {
      const { tz, own, visible } = await this.scope(tx, access, q.businessId, q.branchId, true);
      const to = q.to ? new Date(q.to) : new Date();
      const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * DAY);
      if (to.getTime() - from.getTime() > 93 * DAY) throw bad('POS_RANGE_TOO_LONG', tmsg('En çok 93 günlük aralık seçin.'));
      const limit = q.limit ?? 50;
      const where: Prisma.PosApprovalWhereInput = {
        businessId: q.businessId,
        branchId: { in: visible.map((b) => b.id) },
        createdAt: { gte: from, lte: to },
        ...(q.status ? { status: q.status } : {}),
        ...(q.action ? { action: { in: storedActionsOf(q.action) } } : {}),
        ...(q.requester ? { requestedByMembershipId: q.requester } : {}),
        ...(q.approver ? { approverMembershipId: q.approver } : {}),
      };
      let cursorWhere: Prisma.PosApprovalWhereInput = {};
      if (q.cursor) {
        const c = decodeCursor(q.cursor);
        if (!c) throw bad('POS_CURSOR_INVALID', tmsg('Sayfa imleci geçersiz.'));
        cursorWhere = { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] };
      }
      const [all2, page] = await Promise.all([
        tx.posApproval.findMany({ where, select: { status: true, action: true, decisionMs: true, approverMembershipId: true, approverName: true }, take: 20_000 }),
        tx.posApproval.findMany({ where: { AND: [where, cursorWhere] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1 }),
      ]);
      const more = page.length > limit;
      const items = more ? page.slice(0, limit) : page;

      // Adisyon özeti (güncel hal).
      const ticketIds = [...new Set(items.map((a) => a.ticketId).filter((x): x is string => !!x))];
      const tickets = ticketIds.length
        ? await tx.posTicket.findMany({ where: { id: { in: ticketIds } }, select: { id: true, number: true, status: true, total: true, table: { select: { name: true } }, lines: { where: { removedAt: null, parentLineId: null }, select: { id: true } } } })
        : [];
      const ticketOf = new Map(tickets.map((t) => [t.id, t]));
      // Onaya bağlı olay (şüpheli işaretleri için).
      const linked = items.length
        ? await tx.posTicketEvent.findMany({ where: { approvalId: { in: items.map((a) => a.id) }, type: { in: [...OPS_EVENT_TYPES] } }, select: { approvalId: true, type: true, amount: true, payload: true } })
        : [];
      const eventOf = new Map(linked.map((e) => [e.approvalId!, e]));
      // İsteyenin o günkü iptal/zayi/ikramı (işletmenin saat dilimi; işlem günlüğüyle aynı gün tanımı).
      const day = localDate(tz);
      const requesters = [...new Set(items.map((a) => a.requestedByMembershipId).filter((x): x is string => !!x))];
      const dayStats = new Map<string, { counts: Record<'VOID' | 'WASTE' | 'TREAT', number>; amounts: Record<'VOID' | 'WASTE' | 'TREAT', number>; voidWaste: number }>();
      if (requesters.length) {
        const times = items.map((a) => a.createdAt.getTime());
        const evs = await tx.posTicketEvent.findMany({
          where: {
            membershipId: { in: requesters },
            type: { in: Object.keys(DAY_KIND) },
            amount: { gt: 0 },
            createdAt: { gte: new Date(Math.min(...times) - 2 * DAY), lte: new Date(Math.max(...times) + 2 * DAY) },
            ticket: { branchId: { in: own.map((b) => b.id) } },
          },
          select: { id: true, membershipId: true, type: true, amount: true, payload: true, createdAt: true },
        });
        const undone = await undoneEvents(tx, { membershipId: { in: requesters } }, new Date(Math.min(...times) - 2 * DAY));
        for (const e of evs) {
          if (undone.has(e.id)) continue;
          if (e.type === 'VOID_LINE' && (e.payload as { kind?: string } | null)?.kind === 'DRAFT') continue;
          const k = `${e.membershipId}|${day(e.createdAt)}`;
          const s = dayStats.get(k) ?? { counts: { VOID: 0, WASTE: 0, TREAT: 0 }, amounts: { VOID: 0, WASTE: 0, TREAT: 0 }, voidWaste: 0 };
          const kind = DAY_KIND[e.type];
          s.counts[kind] += 1;
          s.amounts[kind] += e.amount ?? 0;
          if (e.type === 'VOID_LINE' || e.type === 'WASTE_LINE') s.voidWaste += 1;
          dayStats.set(k, s);
        }
      }
      const branchName = new Map(own.map((b) => [b.id, b.name]));

      const rows = items.map((a) => {
        const t = a.ticketId ? ticketOf.get(a.ticketId) : undefined;
        const date = day(a.createdAt);
        const ds = a.requestedByMembershipId ? dayStats.get(`${a.requestedByMembershipId}|${date}`) : undefined;
        const ev = eventOf.get(a.id);
        const flags = a.status === 'PIN_FAILED' ? (['PIN_FAILED'] as const) : ev ? suspiciousFlags(ev, ds?.voidWaste ?? 0) : [];
        const action = actionOfCommand(a.action);
        return {
          id: a.id,
          at: a.createdAt,
          status: a.status,
          action,
          actionLabel: actionLabel(action),
          amount: a.amount,
          reasons: a.reasons,
          method: a.method,
          decidedVia: a.decidedVia,
          applyStatus: a.applyStatus,
          requestedAt: a.requestedAt,
          decisionMs: a.decisionMs,
          decisionSeconds: a.decisionMs === null ? null : Math.round(a.decisionMs / 100) / 10,
          summary: a.summary,
          requester: { membershipId: a.requestedByMembershipId, name: a.requestedByName },
          approver: a.approverMembershipId || a.approverName ? { membershipId: a.approverMembershipId, name: a.approverName } : null,
          branchId: a.branchId,
          branchName: branchName.get(a.branchId) ?? null,
          terminalName: a.terminalName,
          snapshot: a.snapshot,
          ticket: a.ticketId
            ? { id: a.ticketId, number: t?.number ?? a.ticketNumber, tableName: t?.table?.name ?? null, lineCount: t ? t.lines.length : null, total: t?.total ?? null, status: t?.status ?? null }
            : null,
          requesterDay: { date, counts: ds?.counts ?? { VOID: 0, WASTE: 0, TREAT: 0 }, amounts: ds?.amounts ?? { VOID: 0, WASTE: 0, TREAT: 0 } },
          flags: flags.map((f) => ({ key: f, label: labelText(SUSPICIOUS_LABEL[f]) })),
        };
      });

      // Özet: süzgece uyan tüm kayıtlar (sayfadan bağımsız).
      const approved = all2.filter((a) => a.status === 'APPROVED');
      const samples = approved.map((a) => a.decisionMs).filter((x): x is number => x !== null);
      const med = median(samples);
      const byApprover = new Map<string, { membershipId: string | null; name: string; count: number }>();
      for (const a of approved) {
        const k = a.approverMembershipId ?? `name:${a.approverName}`;
        const s = byApprover.get(k) ?? { membershipId: a.approverMembershipId, name: a.approverName ?? '', count: 0 };
        s.count += 1;
        byApprover.set(k, s);
      }
      const byAction = new Map<string, number>();
      for (const a of all2) byAction.set(actionOfCommand(a.action), (byAction.get(actionOfCommand(a.action)) ?? 0) + 1);
      return {
        from,
        to,
        items: rows,
        nextCursor: more ? encodeCursor(items[items.length - 1].createdAt, items[items.length - 1].id) : null,
        summary: {
          total: all2.length,
          approved: approved.length,
          pinFailed: all2.filter((a) => a.status === 'PIN_FAILED').length,
          medianDecisionSeconds: med === null ? null : Math.round(med / 100) / 10,
          decisionSamples: samples.length,
          topApprovers: [...byApprover.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr')).slice(0, 5),
          byAction: [...byAction.entries()].map(([action, count]) => ({ action, label: actionLabel(action), count })).sort((a, b) => b.count - a.count),
          truncated: all2.length >= 20_000,
        },
        flagLabels: SUSPICIOUS_LABEL,
      };
    });
  }
}
