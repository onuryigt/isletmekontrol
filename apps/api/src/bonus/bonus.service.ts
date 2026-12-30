import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { addDays, zonedInstant } from '../common/clock';
import { idList } from '../db/id-list';
import { currencyCode, moneyHead } from '../sales/currency';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { t } from '../i18n/dictionary';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { recordBonusAccrual, withdrawBonusAccrual } from '../staff-payments/staff-payments';
import { dayIn, parseDay } from '../workforce/dates';
import { expandUnits } from '../workforce/workplace';
import {
  attribute,
  attributeJoins,
  attributionLabel,
  BonusAttribution,
  BonusMetric,
  BonusPeriod,
  BonusPlanKind,
  evaluateRewards,
  evaluateTiers,
  countsJoins,
  isSalesMetric,
  KIND_LABEL,
  MAX_CUSTOM_DAYS,
  MAX_PLANS_PER_BUSINESS,
  measuredItems,
  METRIC_LABEL,
  metricValue,
  normalizeMatch,
  normalizeRewards,
  normalizeTiers,
  PERIOD_LABEL,
  periodLabel,
  periodOf,
  PeriodRange,
  PointRule,
  pointsMeasure,
  previousPeriod,
  Reward,
  SaleFact,
  SaleItemFact,
  SCOPE_LABEL,
  ShiftFact,
  targetMeasure,
  TargetScope,
  Tier,
  toKurus,
  toTl,
} from './bonus';
import { AdjustPointsDto, BonusPlanBaseDto, BonusPlanQueryDto, BonusResultsQueryDto, CreateBonusPlanDto, MarkPaidDto, UpdateBonusPlanDto } from './bonus.dto';
import { countedEnd } from '../workforce/open-record';
import { tmsg } from '../i18n/msg';
import { labelText, periodText } from '../i18n/label-text';

type PlanRow = Prisma.BonusPlanGetPayload<{ include: { business: { select: { name: true; timezone: true; currency: true } }; branch: { select: { name: true } } } }>;

const PLAN_INCLUDE = {
  business: { select: { name: true, timezone: true, currency: true } },
  branch: { select: { name: true } },
} satisfies Prisma.BonusPlanInclude;

const dateStr = (d: Date) => d.toISOString().slice(0, 10);
const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
/** Tarih aralıklı hedef bittikten sonra personele kaç gün daha gösterilir. */
const STAFF_CUSTOM_DAYS = 60;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** Personelin göreceği geçmiş dönem sayısı (içinde bulunulan hariç). */
const STAFF_HISTORY = 2;
/** Kişinin sayfası her plan için üç dönem, plan listesi her planı hesaplar; büyük şubede varsayılan işlem süresi yetmeyebilir. */
const READ_TIMEOUT_MS = 30_000;

/** Satış (ya da yeni üye hedefinde sadakat) verisi neden yok? */
type SalesUnavailable = 'SALES_MODULE_OFF' | 'LOYALTY_MODULE_OFF' | null;
const UNAVAILABLE_TEXT: Record<Exclude<SalesUnavailable, null>, string> = {
  SALES_MODULE_OFF: 'Satış ve kasa modülü kapalı olduğu için satışa bağlı değer hesaplanamıyor.',
  LOYALTY_MODULE_OFF: 'Sadakat modülü kapalı olduğu için yeni üye sayısı hesaplanamıyor.',
};
const unavailableText = (u: SalesUnavailable) => (u ? UNAVAILABLE_TEXT[u] : null);

interface MemberInfo {
  id: string;
  userId: string;
  name: string;
  roleId: string;
  roleName: string;
  isOwner: boolean;
  branchIds: string[];
}

interface MemberResult {
  membershipId: string;
  name: string;
  roleName: string;
  /** Hedef: metrik değeri (ciroda TL). Puan: toplam puan. */
  value: number | null;
  // Hedef
  tierIndex?: number;
  countedValue?: number;
  /** Hesaplanan prim (TL). */
  amount?: number;
  next?: { index: number; min: number; remaining: number } | null;
  // Puan
  salesPoints?: number | null;
  taskPoints?: number;
  /** Dönemde bitirilip merkez onayı bekleyen görevlerin puanı; toplama girmez. */
  pendingTaskPoints?: number;
  manualPoints?: number;
  rewardsEarned?: Reward[];
  nextReward?: (Reward & { remaining: number }) | null;
  // Ödeme
  payouts: PayoutView[];
}

interface PayoutView {
  id: string;
  rewardPoints: number;
  rewardLabel: string | null;
  value: number;
  /** TL. */
  amount: number;
  paidAt: Date;
  paidByName: string;
  note: string | null;
}

interface PeriodComputation {
  period: PeriodRange;
  label: string;
  ended: boolean;
  salesUnavailable: SalesUnavailable;
  /** SHIFT: mesaide uygun kimse yokken yapılan satışların katkısı (metrik biriminde / puan). */
  unattributed: number | null;
  /** Ciro ölçütünde sayılmayan satışların birimleri; ölçüt para değilse boş. */
  otherCurrencies: string[];
  members: MemberResult[];
}

const categoriesOf = (...names: (string | null)[]) => names.filter((c): c is string => !!c);
function push<T>(map: Map<string, T[]>, key: string, value: T) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Bir istekte birden çok planın paylaştığı okumalar: aynı şube ve dönemin fişleri bir kez okunur. */
type Reads = Map<string, Promise<unknown>>;
type SaleRow = { id: string; branchId: string; soldAt: Date; type: SaleFact['type']; total: number; currency: string; staffMembershipId: string | null };

/**
 * Prim ve hedef (35. aşama).
 *
 * Yönetici (BONUS_MANAGE) işletme ya da şube için plan tanımlar: kademeli
 * hedef primi ya da puan-ödül. Sonuçlar okunurken hesaplanır (sonradan gelen
 * satışlar da yansır). Hakediş "ödendi" işaretlenince o anki tutar saklanır;
 * işaret kaldırılabilir. Personel (BONUS_SELF) yalnızca kendi sonucunu görür.
 */
@Injectable()
export class BonusService {
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Planlar
  // ---------------------------------------------------------------------------

  async plans(access: Access, q: BonusPlanQueryDto) {
    return this.db.run(access, async (tx) => {
      const where: Prisma.BonusPlanWhereInput = { archivedAt: q.state === 'deleted' ? { not: null } : null, ...this.businessWhere(access) };
      if (q.businessId) where.businessId = q.businessId;
      const rows = await tx.bonusPlan.findMany({ where, include: PLAN_INCLUDE, orderBy: { createdAt: 'asc' } });
      const visible = rows.filter((p) => this.coversPlan(access, p) && (!q.state || q.state === 'deleted' || (q.state === 'past') === (this.stateOf(p) === 'PAST')));
      const roles = await tx.role.findMany({ select: { id: true, name: true } });
      const out = [];
      const shared = { now: this.now(), reads: new Map() as Reads };
      for (const p of visible) {
        const c = await this.compute(tx, access, p, this.currentPeriod(p), shared);
        out.push({
          ...this.planView(p, roles),
          current: {
            periodStart: c.period.start,
            periodEnd: c.period.end,
            label: c.label,
            people: c.members.length,
            totalAmount: p.kind === 'TARGET' ? toTl(c.members.reduce((a, m) => a + toKurus(m.amount ?? 0), 0)) : null,
            rewardsEarned: p.kind === 'POINTS' ? c.members.reduce((a, m) => a + (m.rewardsEarned?.length ?? 0), 0) : null,
            salesUnavailable: c.salesUnavailable,
            otherCurrencies: c.otherCurrencies,
          },
        });
      }
      return out;
    }, { timeoutMs: READ_TIMEOUT_MS });
  }

  async createPlan(access: Access, dto: CreateBonusPlanDto) {
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: dto.businessId } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      await this.assertScope(tx, access, dto.businessId, dto.branchId ?? null);
      const count = await tx.bonusPlan.count({ where: { businessId: dto.businessId, archivedAt: null } });
      if (count >= MAX_PLANS_PER_BUSINESS) throw new BadRequestException(tmsg('Bir işletmede en fazla {sayi} prim planı olabilir.', { sayi: MAX_PLANS_PER_BUSINESS }));
      const data = await this.planData(tx, dto.kind, dto, null);
      const p = await tx.bonusPlan.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          branchId: dto.branchId ?? null,
          name: dto.name.trim(),
          kind: dto.kind,
          createdById: access.membershipId,
          ...data,
        },
        include: PLAN_INCLUDE,
      });
      await audit(tx, access, { action: 'bonus_plan.created', entityType: 'BONUS_PLAN', entityId: p.id, meta: { name: p.name, kind: p.kind } });
      return this.planView(p, await tx.role.findMany({ select: { id: true, name: true } }));
    });
  }

  async updatePlan(access: Access, id: string, dto: UpdateBonusPlanDto) {
    return this.db.run(access, async (tx) => {
      const p = await this.loadPlan(tx, access, id);
      const branchId = dto.branchId === undefined ? p.branchId : dto.branchId;
      if (branchId !== p.branchId) await this.assertScope(tx, access, p.businessId, branchId);
      const data = await this.planData(tx, p.kind, dto, p);
      const updated = await tx.bonusPlan.update({
        where: { id },
        data: { branchId, ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...data },
        include: PLAN_INCLUDE,
      });
      await audit(tx, access, { action: 'bonus_plan.updated', entityType: 'BONUS_PLAN', entityId: id, meta: { name: updated.name } });
      return this.planView(updated, await tx.role.findMany({ select: { id: true, name: true } }));
    });
  }

  async archivePlan(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const p = await this.loadPlan(tx, access, id);
      await tx.bonusPlan.update({ where: { id }, data: { archivedAt: this.now() } });
      await audit(tx, access, { action: 'bonus_plan.archived', entityType: 'BONUS_PLAN', entityId: id, meta: { name: p.name } });
    });
  }

  /** Kaldırılan planı geri alır (ödeme kayıtları ve puanlar yerinde durur). */
  async restorePlan(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const p = await tx.bonusPlan.findUnique({ where: { id }, include: PLAN_INCLUDE });
      if (!p || !this.coversPlan(access, p)) throw new NotFoundException('Prim planı bulunamadı.');
      if (!p.archivedAt) return this.planView(p, await tx.role.findMany({ select: { id: true, name: true } }));
      const count = await tx.bonusPlan.count({ where: { businessId: p.businessId, archivedAt: null } });
      if (count >= MAX_PLANS_PER_BUSINESS) throw new BadRequestException(tmsg('Bir işletmede en fazla {sayi} prim planı olabilir.', { sayi: MAX_PLANS_PER_BUSINESS }));
      const restored = await tx.bonusPlan.update({ where: { id }, data: { archivedAt: null }, include: PLAN_INCLUDE });
      await audit(tx, access, { action: 'bonus_plan.restored', entityType: 'BONUS_PLAN', entityId: id, meta: { name: p.name } });
      return this.planView(restored, await tx.role.findMany({ select: { id: true, name: true } }));
    });
  }

  // ---------------------------------------------------------------------------
  // Sonuçlar ve hakediş
  // ---------------------------------------------------------------------------

  /** Yönetici: planın bir dönemdeki bütün kişileri, primleri ve ödeme durumu. */
  async results(access: Access, id: string, q: BonusResultsQueryDto) {
    return this.db.run(access, async (tx) => {
      const p = await this.loadPlan(tx, access, id);
      const period = this.periodAt(p, q.day);
      const c = await this.compute(tx, access, p, period);
      const roles = await tx.role.findMany({ select: { id: true, name: true } });
      const current = this.currentPeriod(p);
      return {
        plan: this.planView(p, roles),
        period: { start: c.period.start, end: c.period.end, label: c.label, ended: c.ended, current: c.period.start === current.start },
        // Tarih aralıklı hedefin tek dönemi vardır.
        previous: p.period === 'CUSTOM' ? null : previousPeriod(c.period, p.period).start,
        next: p.period !== 'CUSTOM' && c.period.start < current.start ? addDays(c.period.end, 1) : null,
        salesUnavailable: c.salesUnavailable,
        salesUnavailableText: unavailableText(c.salesUnavailable),
        unattributed: c.unattributed,
        currency: currencyCode(p.business.currency),
        otherCurrencies: c.otherCurrencies,
        totals: this.totals(p, c),
        members: c.members,
      };
    });
  }

  /**
   * Merkez, bitmiş bir dönemin görevini onayladı: puan o döneme yazılır.
   * Onayla ulaşılan ödül eşiği planı yönetenlere bildirilir; yoksa kapanmış
   * sayılan dönemdeki yeni hakediş gözden kaçar.
   */
  async lateTaskApproved(access: Access, task: { id: string; branchId: string; businessId: string; completedAt: Date; completedById: string; approvedAt: Date }): Promise<void> {
    if (!access.moduleEnabled('BONUS')) return;
    await this.db.run(access, async (tx) => {
      const plans = await tx.bonusPlan.findMany({
        where: { archivedAt: null, kind: 'POINTS', pointsPerTask: { gt: 0 }, businessId: task.businessId, OR: [{ branchId: null }, { branchId: task.branchId }] },
        include: PLAN_INCLUDE,
      });
      const shared = { now: this.now(), reads: new Map() as Reads };
      let managers: Access[] | null = null;
      for (const p of plans) {
        const day = dayIn(task.completedAt, p.business.timezone);
        const period = this.periodAt(p, day);
        if (day < period.start || day > period.end || zonedInstant(addDays(period.end, 1), 0, p.business.timezone) > shared.now) continue;
        const members = await this.eligibleMembers(tx, p);
        const person = members.find((m) => m.userId === task.completedById);
        if (!person) continue;
        const c = await this.compute(tx, access, p, period, { only: person.id, members, ...shared });
        const m = c.members[0];
        // Bu onaydan sonra onaylananlar da puana girmiştir; onlar sayılmazsa eş zamanlı iki onayın arasındaki eşik bildirilmeden geçilir.
        const approvals = await tx.task.count({
          where: {
            status: 'DONE',
            branchId: { in: await this.scopeBranchIds(tx, p) },
            completedById: task.completedById,
            completedAt: { gte: zonedInstant(period.start, 0, p.business.timezone), lt: zonedInstant(addDays(period.end, 1), 0, p.business.timezone) },
            approvedAt: { gte: task.approvedAt },
          },
        });
        const reached = (m.rewardsEarned ?? []).filter((r) => r.points > (m.value ?? 0) - approvals * p.pointsPerTask && !m.payouts.some((x) => x.rewardPoints === r.points));
        if (!reached.length) continue;
        managers ??= await memberAccesses(tx, access.accountId, true);
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'TASK_LATE_REWARD',
          title: (l) => t(l, 'Geç onaylanan görev ödül kazandırdı: {kisi}', { kisi: person.name }),
          body: [p.name, c.label, reached.map((r) => r.label).join(', ')].join(' · ').slice(0, 300),
          entityType: 'TASK',
          entityId: task.id,
          branchId: task.branchId,
          recipients: managers.filter((a) => this.coversPlan(a, p)).map((a) => a.membershipId),
        });
      }
    }, { timeoutMs: READ_TIMEOUT_MS });
  }

  /** Hakedişi ödendi işaretler; o anki tutar saklanır. Dönem bitmiş olmalı. */
  async markPaid(access: Access, dto: MarkPaidDto) {
    return this.db.run(access, async (tx) => {
      const p = await this.loadPlan(tx, access, dto.planId);
      const period = this.periodAt(p, dto.periodStart);
      if (period.start !== dto.periodStart) throw new BadRequestException('periodStart dönemin ilk günü olmalı.');
      const c = await this.compute(tx, access, p, period);
      if (!c.ended) throw new BadRequestException('Dönem bitmeden hakediş ödendi işaretlenemez.');
      const m = c.members.find((x) => x.membershipId === dto.membershipId);
      if (!m) throw new NotFoundException('Bu kişi bu planda değil.');
      let rewardPoints = 0;
      let rewardLabel: string | null = null;
      let amount = 0;
      if (p.kind === 'TARGET') {
        if (dto.rewardPoints !== undefined) throw new BadRequestException('Prim planında ödül eşiği gönderilmez.');
        amount = toKurus(m.amount ?? 0);
        if (amount <= 0) throw new BadRequestException('Bu dönemde ödenecek prim yok.');
      } else {
        const r = (m.rewardsEarned ?? []).find((x) => x.points === dto.rewardPoints);
        if (!r) throw new BadRequestException('Bu ödül eşiğine ulaşılmamış.');
        rewardPoints = r.points;
        rewardLabel = r.label;
      }
      const me = await this.myName(tx, access);
      try {
        const row = await tx.bonusPayout.create({
          data: {
            accountId: access.accountId,
            planId: p.id,
            membershipId: m.membershipId,
            periodStart: parseDay(period.start)!,
            periodEnd: parseDay(period.end)!,
            rewardPoints,
            rewardLabel,
            value: m.value ?? 0,
            amount,
            paidAt: this.now(),
            paidById: access.membershipId,
            paidByName: me,
            note: dto.note?.trim() || null,
          },
        });
        // 46. aşama: ödenen prim kişinin personel ödemeleri defterine hak ediş olarak yazılır.
        await recordBonusAccrual(tx, {
          accountId: access.accountId,
          membershipId: m.membershipId,
          payoutId: row.id,
          amount,
          paidAt: row.paidAt,
          periodStart: row.periodStart,
          periodEnd: row.periodEnd,
          planName: p.name,
          actorId: access.membershipId,
          actorName: me,
          timeZone: p.business.timezone,
        });
        await audit(tx, access, {
          action: 'bonus.paid',
          entityType: 'BONUS_PAYOUT',
          entityId: row.id,
          meta: { plan: p.name, member: m.name, period: period.start, amount: toTl(amount), reward: rewardLabel },
        });
        return this.payoutView(row);
      } catch (e) {
        if (isUniqueViolation(e)) throw new ConflictException('Bu hakediş zaten ödendi işaretlenmiş.');
        throw e;
      }
    });
  }

  async unmarkPaid(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.bonusPayout.findUnique({ where: { id }, include: { membership: { include: { user: { select: { fullName: true } } } } } });
      if (!row) throw new NotFoundException('Ödeme kaydı bulunamadı.');
      const p = await this.loadPlan(tx, access, row.planId);
      await tx.bonusPayout.delete({ where: { id } });
      await withdrawBonusAccrual(tx, { accountId: access.accountId, payoutId: id, actorId: access.membershipId, actorName: await this.myName(tx, access) });
      await audit(tx, access, {
        action: 'bonus.unpaid',
        entityType: 'BONUS_PAYOUT',
        entityId: id,
        meta: { plan: p.name, member: row.membership.user.fullName, period: dateStr(row.periodStart), amount: toTl(row.amount), reward: row.rewardLabel },
      });
    });
  }

  /** Elle puan (yalnızca puan planında). */
  async adjustPoints(access: Access, planId: string, dto: AdjustPointsDto) {
    const request = requestKey(access, ['bonus-points', planId], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const p = await this.loadPlan(tx, access, planId);
      if (request && (await seenRequest(tx, access, request))) {
        const old = (await tx.bonusPointAdjustment.findUnique({ where: { id: request.id } })) ?? requestReused();
        return { id: old.id, membershipId: old.membershipId, points: old.points, reason: old.reason, businessDate: dateStr(old.businessDate), createdByName: old.createdByName, duplicate: true };
      }
      if (p.kind !== 'POINTS') throw new BadRequestException('Elle puan yalnızca puan planında verilir.');
      const tz = p.business.timezone;
      const today = dayIn(this.now(), tz);
      const day = dto.businessDate ?? today;
      if (day > today) throw new BadRequestException('İleri bir tarihe puan yazılamaz.');
      const members = await this.eligibleMembers(tx, p);
      const m = members.find((x) => x.id === dto.membershipId);
      if (!m) throw new NotFoundException('Bu kişi bu planda değil.');
      const me = await this.myName(tx, access);
      const row = await tx.bonusPointAdjustment.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          planId,
          membershipId: m.id,
          businessDate: parseDay(day)!,
          points: dto.points,
          reason: dto.reason.trim(),
          createdById: access.membershipId,
          createdByName: me,
        },
      });
      await audit(tx, access, {
        action: 'bonus.points_adjusted',
        entityType: 'BONUS_PLAN',
        entityId: planId,
        meta: { plan: p.name, member: m.name, points: dto.points, reason: row.reason },
        request,
      });
      return { id: row.id, membershipId: m.id, points: row.points, reason: row.reason, businessDate: day, createdByName: me };
    }));
  }

  /** Yönetici: bir kişinin bir dönemdeki elle puanları. */
  async adjustments(access: Access, planId: string, q: BonusResultsQueryDto) {
    return this.db.run(access, async (tx) => {
      const p = await this.loadPlan(tx, access, planId);
      const period = this.periodAt(p, q.day);
      const rows = await tx.bonusPointAdjustment.findMany({
        where: { planId, businessDate: { gte: parseDay(period.start)!, lte: parseDay(period.end)! } },
        include: { membership: { include: { user: { select: { fullName: true } } } } },
        orderBy: { createdAt: 'desc' },
      });
      return rows.map((r) => ({
        id: r.id,
        membershipId: r.membershipId,
        name: r.membership.user.fullName,
        points: r.points,
        reason: r.reason,
        businessDate: dateStr(r.businessDate),
        createdByName: r.createdByName,
        createdAt: r.createdAt,
      }));
    });
  }

  // ---------------------------------------------------------------------------
  // Personel
  // ---------------------------------------------------------------------------

  /**
   * Kişinin dahil olduğu planlar: içinde bulunulan dönemde değeri, kademesi,
   * tahmini primi ya da puanı; önceki dönemlerde hakediş ve ödeme durumu.
   * Başkalarının sonucu ve yazılamayan satış gösterilmez.
   */
  async mine(access: Access) {
    return this.db.run(access, async (tx) => {
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { roleId: true, role: { select: { isOwner: true } } } });
      if (!me) return { plans: [] };
      return { plans: await this.personPlans(tx, access, access.membershipId, () => true) };
    }, { timeoutMs: READ_TIMEOUT_MS });
  }

  /**
   * Yönetici: bir kişinin o an etkin planları ve ilerlemesi (personel kartı).
   * Yalnız yöneticinin BONUS_MANAGE kapsamındaki (işletme/şube) planlar
   * listelenir; kişi kapsam dışında bir plandaysa o plan gösterilmez.
   * Tarihi geçmiş aralıklı hedef "etkin" sayılmaz.
   */
  async person(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { id: true } });
      if (!m) throw new NotFoundException('Kişi bulunamadı.');
      const plans = await this.personPlans(tx, access, membershipId, (p) => this.coversPlan(access, p) && this.stateOf(p) === 'ACTIVE');
      return { membershipId, plans };
    }, { timeoutMs: READ_TIMEOUT_MS });
  }

  private async personPlans(tx: Tx, access: Access, membershipId: string, include: (p: PlanRow) => boolean) {
    const rows = await tx.bonusPlan.findMany({ where: { archivedAt: null }, include: PLAN_INCLUDE, orderBy: { createdAt: 'asc' } });
    const plans = [];
    const shared = { now: this.now(), reads: new Map() as Reads };
    for (const p of rows) {
      if (!include(p)) continue;
      const members = await this.eligibleMembers(tx, p);
      if (!members.some((m) => m.id === membershipId)) continue;
      const current = this.currentPeriod(p);
      // Tarih aralıklı hedef bittikten bir süre sonra personelin listesinden düşer.
      if (p.period === 'CUSTOM' && daysBetween(current.end, this.todayOf(p)) > STAFF_CUSTOM_DAYS) continue;
      const periods = [current];
      if (p.period !== 'CUSTOM') for (let i = 1; i <= STAFF_HISTORY; i++) periods.push(previousPeriod(current, p.period, i));
      const results = [];
      for (const period of periods) {
        const c = await this.compute(tx, access, p, period, { only: membershipId, members, ...shared });
        const m = c.members.find((x) => x.membershipId === membershipId)!;
        results.push({
          periodStart: c.period.start,
          periodEnd: c.period.end,
          label: c.label,
          ended: c.ended,
          salesUnavailable: c.salesUnavailable,
          salesUnavailableText: unavailableText(c.salesUnavailable),
          otherCurrencies: c.otherCurrencies,
          ...this.staffResult(p, m),
        });
      }
      plans.push({
        id: p.id,
        name: p.name,
        kind: p.kind,
        kindLabel: labelText(KIND_LABEL[p.kind]),
        period: p.period,
        periodLabel: labelText(PERIOD_LABEL[p.period]),
        metric: p.kind === 'TARGET' ? p.metric : null,
        currency: currencyCode(p.business.currency),
        metricLabel: p.kind === 'TARGET' ? moneyHead(labelText(METRIC_LABEL[p.metric]), p.business.currency) : null,
        attribution: p.attribution,
        attributionLabel: labelText(attributionLabel(p.kind, p.metric, p.attribution)),
        businessName: p.business.name,
        businessToday: this.todayOf(p),
        branchName: p.branch?.name ?? null,
        productMatch: p.productMatch,
        targetScope: p.kind === 'TARGET' ? this.scopeOf(p) : null,
        targetScopeLabel: p.kind === 'TARGET' ? labelText(SCOPE_LABEL[this.scopeOf(p)]) : null,
        categoryMatch: p.categoryMatch,
        paymentMethods: p.paymentMethods,
        tiers: p.kind === 'TARGET' ? this.tiersOf(p) : [],
        pointsPerTask: p.kind === 'POINTS' ? p.pointsPerTask : 0,
        productPoints: p.kind === 'POINTS' ? this.pointRulesOf(p) : [],
        rewards: p.kind === 'POINTS' ? this.rewardsOf(p) : [],
        current: results[0],
        history: results.slice(1),
      });
    }
    return plans;
  }

  // ---------------------------------------------------------------------------
  // Hesap
  // ---------------------------------------------------------------------------

  private async compute(
    tx: Tx,
    access: Access,
    p: PlanRow,
    period: PeriodRange,
    opts: { only?: string; members?: MemberInfo[]; now?: Date; reads?: Reads } = {},
  ): Promise<PeriodComputation> {
    const tz = p.business.timezone;
    const now = opts.now ?? this.now();
    const from = zonedInstant(period.start, 0, tz);
    const toExcl = zonedInstant(addDays(period.end, 1), 0, tz);
    const until = toExcl < now ? toExcl : now;
    const ended = toExcl <= now;
    const members = opts.members ?? (await this.eligibleMembers(tx, p));
    const eligible = new Set(members.map((m) => m.id));
    const scopeBranchIds = await this.scopeBranchIds(tx, p);

    const rules = this.pointRulesOf(p);
    const joinsTarget = p.kind === 'TARGET' && countsJoins(p.metric);
    const needSales = (p.kind === 'TARGET' && isSalesMetric(p.metric, p.productMatch)) || rules.length > 0;
    // Abonelik satışında ürün kısmı satışla ölçülüyorsa sadakat modülü kapalıyken yalnız üyelik kısmı atlanır.
    const joinsAvailable = joinsTarget && access.moduleEnabled('LOYALTY');
    const salesUnavailable: SalesUnavailable = needSales && !access.moduleEnabled('SALES')
      ? 'SALES_MODULE_OFF'
      : joinsTarget && !joinsAvailable && !needSales
        ? 'LOYALTY_MODULE_OFF'
        : null;
    const scope = this.scopeOf(p);

    let byMember = new Map<string, number>();
    let unattributed: number | null = null;
    let otherCurrencies: string[] = [];
    if (needSales && !salesUnavailable && from < until) {
      const found = await this.loadSales(tx, { accountId: p.accountId, branchIds: scopeBranchIds, from, to: until }, {
        items: measuredItems({ ...p, scope }, rules),
        byStaff: p.attribution === 'SHIFT',
        payments: p.kind === 'TARGET' && scope === 'PAYMENT' ? p.paymentMethods : null,
      }, opts.reads ?? new Map());
      // Kademeler işletmenin birimindedir; başka birimin cirosu eklenirse prim yanlış çıkar. Adet ve fişte birim önemsizdir.
      const unit = p.kind === 'TARGET' && p.metric === 'REVENUE' ? currencyCode(p.business.currency) : null;
      const sales = unit ? found.filter((s) => (s.currency ?? unit) === unit) : found;
      if (unit) otherCurrencies = [...new Set(found.map((s) => s.currency ?? unit))].filter((c) => c !== unit).sort();
      const shifts = p.attribution === 'SHIFT' ? await this.loadShifts(tx, scopeBranchIds, from, until, now) : [];
      const branchMembers = new Map<string, string[]>();
      for (const m of members) for (const b of m.branchIds) branchMembers.set(b, [...(branchMembers.get(b) ?? []), m.id]);
      const measure =
        p.kind === 'TARGET' ? targetMeasure(p.metric, p.productMatch, { scope, categoryMatch: p.categoryMatch, paymentMethods: p.paymentMethods }) : pointsMeasure(rules);
      const r = attribute(sales, measure, { mode: p.attribution, eligible, shifts, branchMembers });
      byMember = r.byMember;
      unattributed = r.unattributed;
    }
    if (joinsAvailable && !salesUnavailable && from < until) {
      const branchMembers = new Map<string, string[]>();
      for (const m of members) for (const b of m.branchIds) branchMembers.set(b, [...(branchMembers.get(b) ?? []), m.id]);
      const joins = await this.loadJoins(tx, p.businessId, from, until, p.attribution === 'BRANCH' ? scopeBranchIds : null);
      const r = attributeJoins(joins, eligible, { mode: p.attribution, branchMembers });
      // Abonelik satışı: satılan abonelik ürünleri ile yeni üyeler toplanır.
      for (const [id, v] of r.byMember) byMember.set(id, (byMember.get(id) ?? 0) + v);
      unattributed = (unattributed ?? 0) + r.unattributed;
    }

    const shown = opts.only ? members.filter((m) => m.id === opts.only) : members;
    const payouts = await tx.bonusPayout.findMany({
      where: { planId: p.id, periodStart: parseDay(period.start)!, ...(opts.only ? { membershipId: opts.only } : {}) },
      orderBy: { rewardPoints: 'asc' },
    });

    let results: MemberResult[];
    if (p.kind === 'TARGET') {
      const tiers = this.tiersOf(p);
      results = shown.map((m) => {
        const raw = byMember.get(m.id) ?? 0;
        const value = salesUnavailable ? null : metricValue(p.metric, raw);
        const t = evaluateTiers(p.metric, tiers, value ?? 0);
        return {
          membershipId: m.id,
          name: m.name,
          roleName: m.roleName,
          value,
          tierIndex: t.tierIndex,
          countedValue: t.countedValue,
          amount: toTl(t.amount),
          next: value === null ? null : t.next,
          payouts: payouts.filter((x) => x.membershipId === m.id).map((x) => this.payoutView(x)),
        };
      });
    } else {
      const { done: taskPoints, waiting } = await this.taskPoints(tx, p, scopeBranchIds, members, from, until);
      const adjustments = await tx.bonusPointAdjustment.groupBy({
        by: ['membershipId'],
        where: { planId: p.id, businessDate: { gte: parseDay(period.start)!, lte: parseDay(period.end)! } },
        _sum: { points: true },
      });
      const manual = new Map(adjustments.map((a) => [a.membershipId, a._sum.points ?? 0]));
      const rewards = this.rewardsOf(p);
      results = shown.map((m) => {
        const salesPoints = salesUnavailable && rules.length > 0 ? null : round2(byMember.get(m.id) ?? 0);
        const tp = taskPoints.get(m.id) ?? 0;
        const mp = manual.get(m.id) ?? 0;
        const total = round2((salesPoints ?? 0) + tp + mp);
        const r = evaluateRewards(rewards, total);
        return {
          membershipId: m.id,
          name: m.name,
          roleName: m.roleName,
          value: total,
          salesPoints,
          taskPoints: tp,
          pendingTaskPoints: waiting.get(m.id) ?? 0,
          manualPoints: mp,
          rewardsEarned: r.earned,
          nextReward: r.next,
          payouts: payouts.filter((x) => x.membershipId === m.id).map((x) => this.payoutView(x)),
        };
      });
    }
    results.sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.name.localeCompare(b.name, 'tr'));
    return {
      period,
      label: periodText(periodLabel(period, p.period)),
      ended,
      salesUnavailable,
      otherCurrencies,
      unattributed: unattributed === null ? null : p.kind === 'TARGET' ? metricValue(p.metric, unattributed) : round2(unattributed),
      members: results,
    };
  }

  /**
   * Dönemin tamamlanmış satışları; yalnız ölçütün gerektirdiği kalem ve ödemelerle.
   * Büyük şubede bir ayda on binlerce kalem vardır; hepsi okunmaz:
   * - ölçüt ürüne ya da kategoriye bakıyorsa yalnız eşleşen kalemler,
   * - kişiye yazılırken (`byStaff`) yalnız kalemlerini farklı garsonların girdiği fişlerin bütün kalemleri,
   * - ödeme tipinde yalnız sayılan tipler.
   */
  private async loadSales(
    tx: Tx,
    range: { accountId: string; branchIds: string[]; from: Date; to: Date },
    need: { items: ((i: SaleItemFact) => boolean) | null; byStaff: boolean; payments: string[] | null },
    reads: Reads,
  ): Promise<SaleFact[]> {
    if (range.branchIds.length === 0) return [];
    const key = `${[...range.branchIds].sort().join()}|${range.from.getTime()}|${range.to.getTime()}`;
    const once = <T>(name: string, read: () => Promise<T>): Promise<T> => {
      const k = `${name}|${key}`;
      if (!reads.has(k)) reads.set(k, read());
      return reads.get(k) as Promise<T>;
    };
    const inRange = Prisma.sql`s.account_id = ${range.accountId}::uuid AND s.branch_id = ANY(${range.branchIds}::uuid[]) AND s.sold_at >= ${range.from} AND s.sold_at < ${range.to} AND s.status = 'COMPLETED'`;
    const rows = await once('fiş', () => tx.$queryRaw<SaleRow[]>(Prisma.sql`
      SELECT s.id, s.branch_id AS "branchId", s.sold_at AS "soldAt", s.type, s.total, s.currency, s.staff_membership_id AS "staffMembershipId" FROM sales s WHERE ${inRange}`));

    type Kind = { name: string; code: string | null; category: string | null; ours: string | null };
    const pick: Prisma.Sql[] = [];
    if (need.items) {
      // Eşleştirme Türkçe harf kuralıyla burada yapılır: önce dönemde satılan farklı ürünler okunur.
      const kinds = await once('ürün', () => tx.$queryRaw<Kind[]>(Prisma.sql`
        SELECT k.*, c.name AS ours FROM (
          SELECT DISTINCT i.name, i.product_code AS code, i.category, i.category_id AS "categoryId"
          FROM sales s JOIN sale_items i ON i.sale_id = s.id WHERE ${inRange} AND NOT i.treat) k
        LEFT JOIN product_categories c ON c.id = k."categoryId"`));
      const wanted = kinds.filter((k) => need.items!({ name: k.name, code: k.code, quantity: 0, categories: categoriesOf(k.category, k.ours) }));
      // Aynı adlı başka ürünün kalemi de gelebilir; değeri yine ölçüt süzer.
      if (wanted.length === kinds.length) pick.push(Prisma.sql`TRUE`);
      else if (wanted.length) {
        const all = (f: (k: Kind) => string) => [...new Set(wanted.map(f))];
        pick.push(Prisma.sql`(i.name = ANY(${all((k) => k.name)}::text[]) AND COALESCE(i.category, '') = ANY(${all((k) => k.category ?? '')}::text[]))`);
      }
    }
    if (need.byStaff) {
      const split = await once('bölünen', () => tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT DISTINCT s.id FROM sales s JOIN sale_items i ON i.sale_id = s.id
        WHERE ${inRange} AND NOT i.treat AND i.staff_membership_id IS NOT NULL AND i.staff_membership_id IS DISTINCT FROM s.staff_membership_id`));
      if (split.length) pick.push(Prisma.sql`s.id IN (SELECT w.id FROM ${idList(split.map((x) => x.id))})`);
    }
    const bySale = new Map<string, SaleItemFact[]>();
    if (pick.length) {
      const lines = await tx.$queryRaw<{ saleId: string; name: string; code: string | null; quantity: number; total: number; staffId: string | null; category: string | null; ours: string | null }[]>(Prisma.sql`
        SELECT i.sale_id AS "saleId", i.name, i.product_code AS code, i.quantity::float8 AS quantity, i.total, i.staff_membership_id AS "staffId", i.category, c.name AS ours
        FROM sales s JOIN sale_items i ON i.sale_id = s.id LEFT JOIN product_categories c ON c.id = i.category_id
        WHERE ${inRange} AND NOT i.treat AND (${Prisma.join(pick, ' OR ')})`);
      for (const { saleId, category, ours, ...i } of lines) push(bySale, saleId, { ...i, categories: categoriesOf(category, ours) });
    }
    const paidBySale = new Map<string, { method: string; amount: number }[]>();
    if (need.payments) {
      const paid = await tx.$queryRaw<{ saleId: string; method: string; amount: number }[]>(Prisma.sql`
        SELECT y.sale_id AS "saleId", y.method::text AS method, y.amount FROM sales s JOIN sale_payments y ON y.sale_id = s.id
        WHERE ${inRange} AND y.method::text = ANY(${need.payments}::text[])`);
      for (const { saleId, ...pay } of paid) push(paidBySale, saleId, pay);
    }
    return rows.map((r) => ({
      branchId: r.branchId,
      soldAt: r.soldAt,
      type: r.type,
      total: r.total,
      currency: currencyCode(r.currency),
      staffId: r.staffMembershipId,
      items: bySale.get(r.id) ?? [],
      ...(need.payments ? { payments: paidBySale.get(r.id) ?? [] } : {}),
    }));
  }

  /**
   * Dönemde işletmede açılan sadakat üyeleri (kaydeden ve şubeyle). Silinmiş
   * (anonimleşmiş) üye sayılmaz: sahte kaydın silinmesi primi de düşürür.
   * Kaydedene atıfta sayım işletme düzeyindedir (kişi kapsamı plana dahil
   * olanlarla sınırlı). Şube toplamında (`branchIds` verilir) yalnız planın
   * şubelerinde açılan üyeler sayılır; şubesi bilinmeyen üye de "yazılamayan"
   * olarak görünsün diye dahil edilir.
   */
  private async loadJoins(tx: Tx, businessId: string, from: Date, to: Date, branchIds: string[] | null) {
    return tx.loyaltyMember.findMany({
      where: {
        businessId,
        deletedAt: null,
        createdAt: { gte: from, lt: to },
        ...(branchIds ? { OR: [{ branchId: { in: branchIds } }, { branchId: null }] } : {}),
      },
      select: { createdById: true, branchId: true },
    });
  }

  private async loadShifts(tx: Tx, branchIds: string[], from: Date, to: Date, now: Date): Promise<ShiftFact[]> {
    if (branchIds.length === 0) return [];
    const rows = await tx.attendanceRecord.findMany({
      where: { branchId: { in: branchIds }, clockInAt: { lt: to }, OR: [{ clockOutAt: null }, { clockOutAt: { gt: from } }] },
      select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true },
    });
    return rows.map((r) => ({ membershipId: r.membershipId, branchId: r.branchId, from: r.clockInAt, to: countedEnd(r, now) }));
  }

  /**
   * Dönemde kapsamdaki şubelerde kişinin tamamladığı görevler × görev puanı.
   * Merkez onaylı görev bitirildiği dönemin puanıdır; onaylanana dek `waiting`
   * içinde durur.
   */
  private async taskPoints(tx: Tx, p: PlanRow, branchIds: string[], members: MemberInfo[], from: Date, to: Date) {
    const done = new Map<string, number>();
    const waiting = new Map<string, number>();
    if (p.pointsPerTask <= 0 || branchIds.length === 0 || members.length === 0) return { done, waiting };
    const byUser = new Map(members.map((m) => [m.userId, m.id]));
    const people = { in: [...byUser.keys()] };
    const within = { gte: from, lt: to };
    const [closed, submitted] = await Promise.all([
      tx.task.groupBy({ by: ['completedById'], where: { status: 'DONE', branchId: { in: branchIds }, completedAt: within, completedById: people }, _count: { _all: true } }),
      tx.task.groupBy({ by: ['submittedById'], where: { status: 'OPEN', branchId: { in: branchIds }, submittedAt: within, submittedById: people }, _count: { _all: true } }),
    ]);
    for (const r of closed) done.set(byUser.get(r.completedById!)!, r._count._all * p.pointsPerTask);
    for (const r of submitted) waiting.set(byUser.get(r.submittedById!)!, r._count._all * p.pointsPerTask);
    return { done, waiting };
  }

  /**
   * Planın kapsadığı kişiler: kapsamdaki şubelerden birinde çalışan aktif
   * üyeler; rol ya da kişi listesi verilmişse onlarla daraltılır. Hesap
   * sahibi rolündekiler yalnızca kişi listesinde adıyla varsa dahildir.
   */
  private async eligibleMembers(tx: Tx, p: PlanRow): Promise<MemberInfo[]> {
    const scope = await this.scopeBranchIds(tx, p);
    const scopeSet = new Set(scope);
    const branches = await tx.branch.findMany({ where: { businessId: p.businessId }, select: { id: true, businessId: true } });
    const rows = await tx.membership.findMany({
      where: { status: 'ACTIVE' },
      include: { user: { select: { fullName: true } }, role: { select: { name: true, isOwner: true } }, units: { select: { businessId: true, branchId: true } } },
    });
    const roleFilter = new Set(p.roleIds);
    const memberFilter = new Set(p.memberIds);
    const out: MemberInfo[] = [];
    for (const m of rows) {
      if (memberFilter.size > 0 && !memberFilter.has(m.id)) continue;
      if (roleFilter.size > 0 && !roleFilter.has(m.roleId)) continue;
      if (m.role.isOwner && !memberFilter.has(m.id)) continue;
      const wp = expandUnits(m.units, branches);
      const branchIds = wp.branches.map((b) => b.id).filter((id) => scopeSet.has(id));
      if (branchIds.length === 0) continue;
      out.push({ id: m.id, userId: m.userId, name: m.user.fullName, roleId: m.roleId, roleName: m.role.name, isOwner: m.role.isOwner, branchIds });
    }
    return out;
  }

  private async scopeBranchIds(tx: Tx, p: { businessId: string; branchId: string | null }): Promise<string[]> {
    if (p.branchId) return [p.branchId];
    const rows = await tx.branch.findMany({ where: { businessId: p.businessId, archivedAt: null }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  // ---------------------------------------------------------------------------
  // Yardımcılar
  // ---------------------------------------------------------------------------

  /** İşletmenin takvimindeki bugün: ekrandaki kalan gün dönemle aynı takvimden sayılsın diye yanıta konur. */
  private todayOf(p: { business: { timezone: string } }): string {
    return dayIn(this.now(), p.business.timezone);
  }

  private currentPeriod(p: { period: BonusPeriod; startsOn: Date | null; endsOn: Date | null; business: { timezone: string } }): PeriodRange {
    return this.periodAt(p, undefined);
  }

  /** Verilen günün dönemi; gün yoksa bugünün. Tarih aralıklı hedefin tek dönemi kendi aralığıdır. */
  private periodAt(p: { period: BonusPeriod; startsOn: Date | null; endsOn: Date | null; business: { timezone: string } }, day: string | undefined): PeriodRange {
    if (p.period === 'CUSTOM') {
      const today = this.todayOf(p);
      return { start: p.startsOn ? dateStr(p.startsOn) : today, end: p.endsOn ? dateStr(p.endsOn) : today };
    }
    return periodOf(day ?? this.todayOf(p), p.period);
  }

  private scopeOf(p: { kind: BonusPlanKind; targetScope: string }): TargetScope {
    return p.kind === 'TARGET' && (p.targetScope === 'PRODUCT' || p.targetScope === 'CATEGORY' || p.targetScope === 'PAYMENT') ? p.targetScope : 'ALL';
  }

  /** ACTIVE: yürüyor; PAST: tarih aralığı bitmiş; DELETED: kaldırılmış. */
  private stateOf(p: PlanRow): 'ACTIVE' | 'PAST' | 'DELETED' {
    if (p.archivedAt) return 'DELETED';
    if (p.period === 'CUSTOM' && p.endsOn && dateStr(p.endsOn) < this.todayOf(p)) return 'PAST';
    return 'ACTIVE';
  }

  private businessWhere(access: Access): Prisma.BonusPlanWhereInput {
    const vis = access.visibleBusinessIds('BONUS_MANAGE');
    if (vis === 'ALL') return {};
    return { businessId: { in: vis ?? [] } };
  }

  private coversPlan(access: Access, p: { businessId: string; branchId: string | null }) {
    return p.branchId ? access.coversBranch('BONUS_MANAGE', { id: p.branchId, businessId: p.businessId }) : access.coversBusiness('BONUS_MANAGE', p.businessId);
  }

  private async loadPlan(tx: Tx, access: Access, id: string): Promise<PlanRow> {
    const p = await tx.bonusPlan.findUnique({ where: { id }, include: PLAN_INCLUDE });
    if (!p || p.archivedAt || !this.coversPlan(access, p)) throw new NotFoundException('Prim planı bulunamadı.');
    return p;
  }

  private async assertScope(tx: Tx, access: Access, businessId: string, branchId: string | null) {
    if (branchId) {
      const b = await tx.branch.findUnique({ where: { id: branchId } });
      if (!b || b.businessId !== businessId || b.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch('BONUS_MANAGE', b)) throw new ForbiddenException('Bu şube için prim planı tanımlayamazsınız.');
    } else if (!access.coversBusiness('BONUS_MANAGE', businessId)) {
      throw new ForbiddenException('Bu işletme için prim planı tanımlayamazsınız.');
    }
  }

  /** Gönderilen alanları doğrular ve kayda çevirir. Güncellemede eksik alanlar plandan alınır. */
  private async planData(tx: Tx, kind: BonusPlanKind, dto: BonusPlanBaseDto, prev: PlanRow | null) {
    const metric: BonusMetric = dto.metric ?? prev?.metric ?? 'REVENUE';
    const attribution: BonusAttribution = dto.attribution ?? prev?.attribution ?? 'SHIFT';
    const period: BonusPeriod = dto.period ?? prev?.period ?? 'MONTHLY';
    const productMatch = dto.productMatch !== undefined ? normalizeMatch(dto.productMatch) : prev?.productMatch ?? [];
    const roleIds = dto.roleIds !== undefined ? [...new Set(dto.roleIds)] : prev?.roleIds ?? [];
    const memberIds = dto.memberIds !== undefined ? [...new Set(dto.memberIds)] : prev?.memberIds ?? [];
    if (roleIds.length) {
      const n = await tx.role.count({ where: { id: { in: roleIds } } });
      if (n !== roleIds.length) throw new BadRequestException('Rollerden biri bulunamadı.');
    }
    if (memberIds.length) {
      const n = await tx.membership.count({ where: { id: { in: memberIds } } });
      if (n !== memberIds.length) throw new BadRequestException('Kişilerden biri bulunamadı.');
    }
    // Tarih aralığı (38. aşama): yalnızca hedef planında.
    const startsOn = period === 'CUSTOM' ? (dto.startsOn ?? (prev?.startsOn ? dateStr(prev.startsOn) : undefined)) : undefined;
    const endsOn = period === 'CUSTOM' ? (dto.endsOn ?? (prev?.endsOn ? dateStr(prev.endsOn) : undefined)) : undefined;
    if (period === 'CUSTOM') {
      if (kind !== 'TARGET') throw new BadRequestException('Puan planı haftalık ya da aylık olur; tarih aralığı yalnızca hedef planında seçilir.');
      if (!startsOn || !endsOn || !parseDay(startsOn) || !parseDay(endsOn)) throw new BadRequestException('Tarih aralığı için başlangıç ve bitiş günü girin.');
      if (endsOn < startsOn) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
      if (daysBetween(startsOn, endsOn) + 1 > MAX_CUSTOM_DAYS) throw new BadRequestException(tmsg('Hedefin aralığı en fazla {gun} gün olabilir.', { gun: MAX_CUSTOM_DAYS }));
      if (prev && prev.period === 'CUSTOM' && prev.startsOn && dateStr(prev.startsOn) !== startsOn) {
        const paid = await tx.bonusPayout.count({ where: { planId: prev.id } });
        if (paid > 0) throw new BadRequestException('Bu hedefte ödendi işaretli hakediş var; başlangıç günü değiştirilemez.');
      }
    }
    const base = { period, attribution, roleIds, memberIds, startsOn: startsOn ? parseDay(startsOn)! : null, endsOn: endsOn ? parseDay(endsOn)! : null };
    if (kind === 'TARGET') {
      // Hedef türü gönderilmediyse eski davranış: adet hedefi ürün hedefidir, diğerleri genel.
      const prevScope = prev ? this.scopeOf(prev) : null;
      const scope: TargetScope =
        dto.targetScope ??
        (dto.metric === undefined
          ? (prevScope ?? (metric === 'QUANTITY' ? 'PRODUCT' : 'ALL'))
          : metric === 'QUANTITY'
            ? prevScope === 'CATEGORY'
              ? 'CATEGORY'
              : 'PRODUCT'
            : prev && prev.metric === metric
              ? (prevScope ?? 'ALL')
              : 'ALL');
      const categoryMatch = dto.categoryMatch !== undefined ? normalizeMatch(dto.categoryMatch) : prev?.categoryMatch ?? [];
      const paymentMethods = dto.paymentMethods !== undefined ? [...new Set(dto.paymentMethods)] : prev?.paymentMethods ?? [];
      if (scope === 'ALL' && metric === 'QUANTITY') throw new BadRequestException('Adet hedefi ürün ya da kategori hedefinde seçilir.');
      if (scope === 'PRODUCT' && productMatch.length === 0)
        throw new BadRequestException(metric === 'QUANTITY' ? 'Adet hedefinde en az bir ürün adı ya da kodu girin.' : 'Ürün hedefinde en az bir ürün adı ya da kodu girin.');
      if (scope === 'CATEGORY' && categoryMatch.length === 0) throw new BadRequestException('Kategori hedefinde en az bir kategori girin.');
      if (scope === 'PAYMENT' && paymentMethods.length === 0) throw new BadRequestException('Ödeme tipi hedefinde en az bir ödeme tipi seçin.');
      if (scope === 'PAYMENT' && metric === 'QUANTITY') throw new BadRequestException('Ödeme tipi hedefi ciro ya da fiş sayısıyla ölçülür.');
      if (metric === 'LOYALTY_MEMBERS' && scope !== 'ALL') throw new BadRequestException('Yeni sadakat üyesi hedefi ürün, kategori ya da ödeme tipiyle daraltılamaz.');
      if (metric === 'SUBSCRIPTIONS' && scope !== 'ALL')
        throw new BadRequestException('Abonelik/üyelik satışı hedefi kategori ya da ödeme tipiyle daraltılamaz; abonelik ürünlerini listeye yazın.');
      const input: Tier[] | undefined = dto.tiers?.map((t) => ({ min: t.min, max: t.max ?? null, rate: t.rate ?? 0, fixed: t.fixed ?? 0 }));
      const tiers = input ?? (prev ? this.tiersOf(prev) : []);
      const { tiers: sorted, error } = normalizeTiers(tiers);
      if (error) throw new BadRequestException(error);
      if (metric === 'REVENUE' && sorted.some((t) => t.rate > 100)) throw new BadRequestException('Ciro priminde oran yüzde 100\'den büyük olamaz.');
      return {
        ...base,
        metric,
        targetScope: scope,
        // Abonelik satışında liste, sayılacak abonelik ürünleridir (boş: yalnız üyelikler).
        productMatch: scope === 'PRODUCT' || metric === 'SUBSCRIPTIONS' ? productMatch : [],
        categoryMatch: scope === 'CATEGORY' ? categoryMatch : [],
        paymentMethods: scope === 'PAYMENT' ? paymentMethods : [],
        tiers: sorted as unknown as Prisma.InputJsonValue,
      };
    }
    const pointsPerTask = dto.pointsPerTask ?? prev?.pointsPerTask ?? 0;
    const rules: PointRule[] =
      dto.productPoints !== undefined
        ? dto.productPoints.map((r) => ({ match: normalizeMatch(r.match), points: r.points })).filter((r) => r.match.length > 0)
        : prev
          ? this.pointRulesOf(prev)
          : [];
    const rewardInput: Reward[] = dto.rewards ?? (prev ? this.rewardsOf(prev) : []);
    const { rewards, error } = normalizeRewards(rewardInput);
    if (error) throw new BadRequestException(error);
    if (rewards.length === 0) throw new BadRequestException('En az bir ödül eşiği girin.');
    if (pointsPerTask <= 0 && rules.length === 0) throw new BadRequestException('Puan için en az bir ürün kuralı ya da görev puanı girin. Elle puan her zaman verilebilir.');
    return {
      ...base,
      pointsPerTask,
      productPoints: rules as unknown as Prisma.InputJsonValue,
      rewards: rewards as unknown as Prisma.InputJsonValue,
    };
  }

  private tiersOf(p: { tiers: Prisma.JsonValue }): Tier[] {
    return Array.isArray(p.tiers) ? (p.tiers as unknown as Tier[]) : [];
  }

  private pointRulesOf(p: { kind: BonusPlanKind; productPoints: Prisma.JsonValue }): PointRule[] {
    if (p.kind !== 'POINTS' || !Array.isArray(p.productPoints)) return [];
    return p.productPoints as unknown as PointRule[];
  }

  private rewardsOf(p: { rewards: Prisma.JsonValue }): Reward[] {
    return Array.isArray(p.rewards) ? (p.rewards as unknown as Reward[]) : [];
  }

  private planView(p: PlanRow, roles: { id: string; name: string }[]) {
    const roleName = new Map(roles.map((r) => [r.id, r.name]));
    return {
      id: p.id,
      businessId: p.businessId,
      businessName: p.business.name,
      businessToday: this.todayOf(p),
      branchId: p.branchId,
      branchName: p.branch?.name ?? null,
      name: p.name,
      kind: p.kind,
      kindLabel: labelText(KIND_LABEL[p.kind]),
      period: p.period,
      periodLabel: labelText(PERIOD_LABEL[p.period]),
      metric: p.metric,
      /** Kademelerin, primlerin ve ciro değerinin birimi. */
      currency: currencyCode(p.business.currency),
      metricLabel: moneyHead(labelText(METRIC_LABEL[p.metric]), p.business.currency),
      attribution: p.attribution,
      attributionLabel: labelText(attributionLabel(p.kind, p.metric, p.attribution)),
      productMatch: p.productMatch,
      targetScope: this.scopeOf(p),
      targetScopeLabel: p.kind === 'TARGET' ? labelText(SCOPE_LABEL[this.scopeOf(p)]) : null,
      categoryMatch: p.categoryMatch,
      paymentMethods: p.paymentMethods,
      startsOn: p.startsOn ? dateStr(p.startsOn) : null,
      endsOn: p.endsOn ? dateStr(p.endsOn) : null,
      state: this.stateOf(p),
      archivedAt: p.archivedAt,
      roleIds: p.roleIds,
      roleNames: p.roleIds.map((id) => roleName.get(id) ?? ''),
      memberIds: p.memberIds,
      tiers: p.kind === 'TARGET' ? this.tiersOf(p) : [],
      pointsPerTask: p.pointsPerTask,
      productPoints: this.pointRulesOf(p),
      rewards: p.kind === 'POINTS' ? this.rewardsOf(p) : [],
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  private payoutView(x: {
    id: string;
    rewardPoints: number;
    rewardLabel: string | null;
    value: Prisma.Decimal;
    amount: number;
    paidAt: Date;
    paidByName: string;
    note: string | null;
  }): PayoutView {
    return {
      id: x.id,
      rewardPoints: x.rewardPoints,
      rewardLabel: x.rewardLabel,
      value: Number(x.value),
      amount: toTl(x.amount),
      paidAt: x.paidAt,
      paidByName: x.paidByName,
      note: x.note,
    };
  }

  /** Personelin kendi sonucu: ödeme durumu ve (varsa) ödenen tutar dahil. */
  private staffResult(p: PlanRow, m: MemberResult) {
    if (p.kind === 'TARGET') {
      const paid = m.payouts[0] ?? null;
      return {
        value: m.value,
        tierIndex: m.tierIndex ?? -1,
        amount: m.amount ?? 0,
        next: m.next ?? null,
        status: paid ? 'PAID' : (m.amount ?? 0) > 0 ? 'UNPAID' : 'NONE',
        paidAmount: paid?.amount ?? null,
        paidAt: paid?.paidAt ?? null,
      };
    }
    const given = new Set(m.payouts.map((x) => x.rewardPoints));
    return {
      value: m.value,
      salesPoints: m.salesPoints ?? null,
      taskPoints: m.taskPoints ?? 0,
      pendingTaskPoints: m.pendingTaskPoints ?? 0,
      manualPoints: m.manualPoints ?? 0,
      rewardsEarned: (m.rewardsEarned ?? []).map((r) => ({ ...r, given: given.has(r.points) })),
      nextReward: m.nextReward ?? null,
    };
  }

  private totals(p: PlanRow, c: PeriodComputation) {
    if (p.kind === 'TARGET') {
      const total = c.members.reduce((a, m) => a + toKurus(m.amount ?? 0), 0);
      const paid = c.members.reduce((a, m) => a + m.payouts.reduce((x, y) => x + toKurus(y.amount), 0), 0);
      const unpaid = c.members.filter((m) => m.payouts.length === 0).reduce((a, m) => a + toKurus(m.amount ?? 0), 0);
      return { people: c.members.length, amount: toTl(total), paid: toTl(paid), unpaid: toTl(unpaid) };
    }
    const earned = c.members.reduce((a, m) => a + (m.rewardsEarned?.length ?? 0), 0);
    const given = c.members.reduce((a, m) => a + m.payouts.length, 0);
    const pendingTaskPoints = c.members.reduce((a, m) => a + (m.pendingTaskPoints ?? 0), 0);
    return { people: c.members.length, rewardsEarned: earned, rewardsGiven: given, pendingTaskPoints };
  }

  private async myName(tx: Tx, access: Access) {
    const me = await tx.membership.findUnique({ where: { id: access.membershipId }, include: { user: { select: { fullName: true } } } });
    return me?.user.fullName ?? '';
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
