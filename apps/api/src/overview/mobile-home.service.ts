/**
 * Telefonda yönetici ekranları (53. aşama): "Durum" sekmesinin tek çağrıda
 * gelen özeti ve canlı personel durumu.
 *
 * Yeni bir hesap yapmaz; genel bakışın mevcut servislerini (günün ekibi,
 * dikkat isteyenler, günlük satış, onay sayaçları) birleştirir, böylece
 * panel ile telefon aynı sayıları gösterir. Tek bir izin istemez ve 403
 * vermez: her bölüm kendi izniyle gelir, izni olmayan bölüm `null` döner.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access, anyBranchWhere } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { ApprovalsService } from '../workforce/approvals.service';
import { OverviewService } from './overview.service';
import { TeamService } from './team.service';
import { TodayService } from './today.service';

export interface MobileQuery {
  branchId?: string;
}

/** Şube seçicisinde görünen şubeler: yöneticinin durum ya da vardiya görebildiği şubeler. */
const PICKER_PERMISSIONS = ['ATTENDANCE_VIEW', 'SHIFT_VIEW', 'SALES_VIEW', 'TASK_VIEW'] as const;

/** Canlı durum satırının sırası: önce dikkat isteyen. */
const STATE_ORDER: Record<string, number> = {
  NOT_ARRIVED: 0,
  ABSENT: 1,
  ON_BREAK: 2,
  WORKING: 3,
  UPCOMING: 4,
  PLANNED: 5,
  DONE: 6,
  ON_LEAVE: 7,
};

@Injectable()
export class MobileHomeService {
  constructor(
    private readonly db: PrismaService,
    private readonly team: TeamService,
    private readonly today: TodayService,
    private readonly overview: OverviewService,
    private readonly approvals: ApprovalsService,
  ) {}

  private async branches(access: Access) {
    return this.db.run(access, async (tx) => {
      const ors = PICKER_PERMISSIONS.filter((p) => access.scopeOf(p) !== 'OWN').map((p) => access.branchWhere(p)).filter((w): w is Record<string, unknown> => w !== null);
      if (!ors.length) return [];
      const rows = await tx.branch.findMany({
        where: { AND: [anyBranchWhere(ors), { archivedAt: null, business: { archivedAt: null } }] },
        select: { id: true, name: true, businessId: true, business: { select: { name: true } } },
        orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
      });
      return rows.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.business.name }));
    });
  }

  private async assertBranch(access: Access, branchId?: string) {
    if (!branchId) return;
    const found = await this.db.run(access, (tx) => tx.branch.findUnique({ where: { id: branchId }, select: { id: true } }));
    if (!found) throw new NotFoundException('Şube bulunamadı.');
  }

  /** Yönetici ana sayfası: canlı ciro, içeride/molada/geç kalan, dikkat isteyenler, beni bekleyenler, görevler. */
  async home(access: Access, q: MobileQuery, now = new Date()) {
    await this.assertBranch(access, q.branchId);
    const [branches, team, today, approvals, sales] = await Promise.all([
      this.branches(access),
      this.team.team(access, { branchId: q.branchId }, now),
      this.today.today(access, { branchId: q.branchId }, now),
      this.approvals.summary(access),
      access.has('SALES_VIEW')
        ? this.overview.daily(access, { branchId: q.branchId }, now).catch((e: unknown) => {
            if (e instanceof ForbiddenException) return null;
            throw e;
          })
        : Promise.resolve(null),
    ]);
    const s = sales?.sales ?? null;
    return {
      asOf: now.toISOString(),
      day: team.day,
      timeZone: team.timeZone,
      branchId: q.branchId ?? null,
      branches,
      sales: s
        ? {
            net: s.total.day.net,
            receipts: s.total.day.receipts,
            avgBasket: s.total.day.avgBasket,
            previousDaySameTime: s.total.previousDaySameTime?.net ?? null,
            lastWeekSameTime: s.total.lastWeekSameTime?.net ?? null,
            lastSaleAt: s.lastSaleAt,
            target: sales?.target ? { target: sales.target.target, achievement: sales.target.achievement, expectedNow: sales.target.expectedNow } : null,
          }
        : null,
      // Birden çok para birimi: satış null, gün para birimi başına.
      currency: sales?.currency ?? null,
      currencies: sales?.currencies ?? [],
      currencyTotals: sales?.currencyTotals ?? [],
      presence: today.presence
        ? {
            inside: today.presence.inside,
            onBreak: today.presence.onBreak,
            late: team.counts?.late ?? null,
            notArrived: team.counts?.notArrived ?? null,
            absent: team.counts?.absent ?? null,
            planned: team.counts?.planned ?? null,
          }
        : null,
      attention: today.attention,
      approvals: { total: approvals.total, tabs: approvals.tabs.filter((t) => t.available) },
      tasks: team.tasks ? { total: team.tasks.total, done: team.tasks.done, open: team.tasks.open, overdue: team.tasks.overdue } : null,
    };
  }

  /**
   * Canlı personel durumu: bugünün vardiyaları ve vardiyasız girişler, her
   * kişi için durum, giriş saati, gecikme. Telefon numarası yalnızca kişiyi
   * personel listesinde görebilen (MEMBER_VIEW) yöneticiye döner.
   */
  async status(access: Access, q: MobileQuery, now = new Date()) {
    await this.assertBranch(access, q.branchId);
    const [branches, team] = await Promise.all([this.branches(access), this.team.team(access, { branchId: q.branchId }, now)]);
    const ids = new Set<string>();
    for (const s of team.shifts ?? []) ids.add(s.membershipId);
    for (const u of team.unplanned ?? []) ids.add(u.membershipId);
    const people = ids.size
      ? await this.db.run(access, (tx) =>
          tx.membership.findMany({
            where: { id: { in: [...ids] } },
            select: { id: true, user: { select: { phone: true, avatarUpdatedAt: true } } },
          }),
        )
      : [];
    const byId = new Map(people.map((p) => [p.id, p]));
    const branchOf = new Map(branches.map((b) => [b.id, b]));
    const phoneFor = (membershipId: string, branchId: string) => {
      const b = branchOf.get(branchId);
      if (!b || !access.coversBranch('MEMBER_VIEW', { id: b.id, businessId: b.businessId })) return null;
      return byId.get(membershipId)?.user.phone ?? null;
    };
    const rows = [
      ...(team.shifts ?? []).map((s) => ({
        key: `shift:${s.id}`,
        membershipId: s.membershipId,
        personName: s.personName,
        roleName: s.roleName,
        branchId: s.branchId,
        branchName: s.branchName,
        state: s.state as string,
        shiftId: s.id as string | null,
        startsAt: s.startsAt as string | null,
        endsAt: s.endsAt as string | null,
        firstClockIn: s.firstClockIn,
        lastClockOut: s.lastClockOut,
        lateMinutes: s.lateMinutes,
        unplanned: false,
      })),
      ...(team.unplanned ?? []).map((u) => ({
        key: `unplanned:${u.membershipId}`,
        membershipId: u.membershipId,
        personName: u.personName,
        roleName: u.roleName,
        branchId: u.branchId,
        branchName: u.branchName,
        state: u.lastClockOut === null ? (u.onBreak ? 'ON_BREAK' : 'WORKING') : 'DONE',
        shiftId: null,
        startsAt: null,
        endsAt: null,
        firstClockIn: u.firstClockIn,
        lastClockOut: u.lastClockOut,
        lateMinutes: 0,
        unplanned: true,
      })),
    ]
      .map((r) => ({ ...r, phone: phoneFor(r.membershipId, r.branchId), avatarUpdatedAt: byId.get(r.membershipId)?.user.avatarUpdatedAt?.toISOString() ?? null }))
      .sort((a, b) => (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9) || a.personName.localeCompare(b.personName, 'tr'));
    return {
      asOf: now.toISOString(),
      day: team.day,
      timeZone: team.timeZone,
      branchId: q.branchId ?? null,
      branches,
      statusKnown: team.statusKnown,
      visible: team.shifts !== null || team.unplanned !== null,
      counts: team.counts,
      rows,
    };
  }
}
