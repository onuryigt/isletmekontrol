import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { t } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch, openShiftAudience } from '../notifications/recipients';
import { checkAvailability } from './availability';
import { assertAvailabilityConfirmed, availabilityFor, loadSlots, StoredSlot } from './availability.service';
import { DAY } from './dates';
import { ApplyOpenShiftDto, CreateOpenShiftDto, OpenShiftQueryDto, SelectOpenShiftDto } from './dto';
import { hoursBlock } from './shift-issues';
import { findShiftConflict, ownConflictText, parseShiftTimes } from './shift-rules';
import { branchTimeZone, loadActiveMember, loadBranch, visibility, workplacesOf, worksAt } from './workplace';
import { replyMessage, replyText } from '../i18n/label-text';

/** Açık vardiya en fazla bu kadar gün ileriye yayınlanabilir. */
const MAX_AHEAD_DAYS = 62;
/** Sonuçlanmış açık vardiyalar bu kadar gün listede kalır. */
const HISTORY_DAYS = 30;

const BRANCH_SELECT = {
  id: true,
  name: true,
  businessId: true,
  timezone: true,
  business: { select: { name: true, timezone: true } },
} as const;

const OPEN_SHIFT_INCLUDE = {
  branch: { select: BRANCH_SELECT },
  filledMember: { select: { id: true, user: { select: { fullName: true } } } },
  applications: {
    include: { membership: { select: { id: true, status: true, user: { select: { fullName: true } } } } },
    orderBy: { createdAt: 'asc' as const },
  },
} as const;

type AppRow = {
  id: string;
  membershipId: string;
  status: 'APPLIED' | 'SELECTED' | 'NOT_SELECTED' | 'WITHDRAWN';
  note: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  membership: { id: string; status: string; user: { fullName: string } };
};

type OpenShiftRow = {
  id: string;
  branchId: string;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  status: 'OPEN' | 'FILLED' | 'CANCELLED';
  filledShiftId: string | null;
  filledMembershipId: string | null;
  filledAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  branch: { id: string; name: string; businessId: string; timezone: string | null; business: { name: string; timezone: string } };
  filledMember: { id: string; user: { fullName: string } } | null;
  applications: AppRow[];
};

/** Arayüzün göstereceği durum: süresi geçmiş açık vardiya ayrıca belirtilir. */
export type OpenShiftState = 'OPEN' | 'FILLED' | 'CANCELLED' | 'PAST';

const stateOf = (r: Pick<OpenShiftRow, 'status' | 'startsAt'>, now: number): OpenShiftState =>
  r.status === 'OPEN' && r.startsAt.getTime() <= now ? 'PAST' : r.status;

function baseView(r: OpenShiftRow, now: number) {
  return {
    id: r.id,
    branchId: r.branchId,
    branchName: r.branch.name,
    businessName: r.branch.business.name,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    note: r.note,
    status: r.status,
    state: stateOf(r, now),
    filledShiftId: r.filledShiftId,
    filledMembershipId: r.filledMembershipId,
    filledName: r.filledMember?.user.fullName ?? null,
    filledAt: r.filledAt,
    cancelledAt: r.cancelledAt,
    createdAt: r.createdAt,
    applicantCount: r.applications.filter((a) => a.status === 'APPLIED' || a.status === 'SELECTED').length,
  };
}

/**
 * Açık vardiyalar (25. aşama): yönetici şubesi için kimseye verilmemiş bir
 * vardiya yayınlar, şubede çalışan personel başvurur, yönetici birini seçer.
 * Seçimle normal bir vardiya oluşur; vardiya planındaki çakışma kuralları
 * (aynı saatte başka vardiya, onaylı izin) aynen uygulanır.
 */
@Injectable()
export class OpenShiftsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Yönetici (SHIFT_MANAGE)
  // ---------------------------------------------------------------------------

  async create(access: Access, dto: CreateOpenShiftDto) {
    const { start, end } = parseShiftTimes(dto.startsAt, dto.endsAt);
    const now = Date.now();
    const request = requestKey(access, ['open-shift'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      if (!access.coversBranch('SHIFT_MANAGE', branch)) throw new ForbiddenException('Bu şubenin vardiyasını planlama yetkiniz yok.');
      if (request && (await seenRequest(tx, access, request))) {
        const old = await tx.openShift.findUnique({ where: { id: request.id }, include: OPEN_SHIFT_INCLUDE });
        if (!old || old.status === 'CANCELLED') requestReused();
        return { ...(await this.managerView(tx, old as OpenShiftRow, now)), duplicate: true };
      }
      // Tekrar, vardiya başladıktan sonra da gelebilir: saat yalnız yeni kayıtta denetlenir.
      if (start.getTime() <= now) throw new BadRequestException('Açık vardiya ileri bir saat için yayınlanabilir.');
      if (start.getTime() > now + MAX_AHEAD_DAYS * DAY) throw new BadRequestException(tmsg('En fazla {gun} gün sonrası için yayınlanabilir.', { gun: MAX_AHEAD_DAYS }));
      const row = await tx.openShift.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          branchId: branch.id,
          startsAt: start,
          endsAt: end,
          note: dto.note || null,
          createdById: access.userId,
        },
        include: OPEN_SHIFT_INCLUDE,
      });
      const staff = await openShiftAudience(tx, access.accountId, branch.id);
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_OPEN_POSTED',
        title: (lang) => t(lang, 'Açık vardiya: başvurabilirsiniz'),
        body: `${formatShiftRange(start, end, branchTimeZone(branch))} · ${branch.name}`,
        entityType: 'OPEN_SHIFT',
        entityId: row.id,
        branchId: branch.id,
        recipients: staff,
        exclude: access.membershipId,
      });
      await audit(tx, access, {
        action: 'open_shift.created',
        entityType: 'OpenShift',
        entityId: row.id,
        meta: { branch: branch.name, startsAt: start.toISOString(), endsAt: end.toISOString() },
        request,
      });
      return this.managerView(tx, row as OpenShiftRow, Date.now());
    }));
  }

  async list(access: Access, q: OpenShiftQueryDto) {
    const now = Date.now();
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'SHIFT_MANAGE');
      if (vis.kind !== 'branches') return [];
      const branchWhere = vis.branchIds === 'ALL' ? {} : { branchId: { in: vis.branchIds } };
      const stateWhere =
        q.state === 'DONE'
          ? {
              startsAt: { gte: new Date(now - HISTORY_DAYS * DAY) },
              OR: [{ status: { in: ['FILLED', 'CANCELLED'] as ('FILLED' | 'CANCELLED')[] } }, { status: 'OPEN' as const, startsAt: { lte: new Date(now) } }],
            }
          : { status: 'OPEN' as const, startsAt: { gt: new Date(now) } };
      const rows = (await tx.openShift.findMany({
        where: { AND: [branchWhere, q.branchId ? { branchId: q.branchId } : {}, stateWhere] },
        include: OPEN_SHIFT_INCLUDE,
        orderBy: { startsAt: q.state === 'DONE' ? 'desc' : 'asc' },
        take: 300,
      })) as OpenShiftRow[];
      return this.managerViews(tx, rows, now);
    });
  }

  /** Başvuranlardan birini seçer: vardiya plana yazılır, diğer başvurular sonuçlanır. */
  async select(access: Access, id: string, dto: SelectOpenShiftDto) {
    return this.db.run(access, async (tx) => {
      const r = await this.loadForManager(tx, access, id);
      const now = Date.now();
      if (r.status !== 'OPEN') throw new ConflictException(r.status === 'FILLED' ? 'Bu vardiyaya zaten biri seçildi.' : 'Bu açık vardiya yayından kaldırıldı.');
      if (r.startsAt.getTime() <= now) throw new ConflictException('Vardiyanın başlangıç saati geçti.');
      const app = r.applications.find((a) => a.id === dto.applicationId);
      if (!app) throw new NotFoundException('Başvuru bulunamadı.');
      if (app.status !== 'APPLIED') throw new ConflictException('Bu başvuru geri çekilmiş ya da sonuçlanmış.');
      const member = await loadActiveMember(tx, app.membershipId).catch(() => {
        throw new ConflictException('Bu kişi artık hesapta etkin değil.');
      });
      if (!member.shiftEnabled) throw new ConflictException(tmsg('{ad} için mesai kapalı; vardiyaya yazılamaz.', { ad: member.user.fullName }));
      if (!worksAt(await workplacesOf(tx, app.membershipId), r.branchId)) throw new ConflictException('Bu kişi artık bu şubede çalışmıyor.');
      const tz = branchTimeZone(r.branch);
      await lockRow(tx, 'memberships', app.membershipId);
      const conflict =
        (await findShiftConflict(tx, app.membershipId, r.startsAt, r.endsAt, tz, [], member.user.fullName)) ??
        (await hoursBlock(tx, { membershipId: app.membershipId, name: member.user.fullName }, r, r.branch));
      if (conflict) throw new ConflictException(conflict);
      assertAvailabilityConfirmed(await availabilityFor(tx, app.membershipId, r.startsAt, r.endsAt, tz, member.user.fullName), dto.allowUnavailable);

      // Aynı anda iki seçim olmasın: yalnız hâlâ açıksa güncellenir.
      const claimed = await tx.openShift.updateMany({ where: { id: r.id, status: 'OPEN' }, data: { status: 'FILLED' } });
      if (claimed.count !== 1) throw new ConflictException('Bu vardiyaya zaten biri seçildi.');
      const shift = await tx.shift.create({
        data: {
          accountId: access.accountId,
          branchId: r.branchId,
          membershipId: app.membershipId,
          startsAt: r.startsAt,
          endsAt: r.endsAt,
          note: r.note,
          source: 'OPEN_SHIFT',
          proposedById: member.userId,
          approvedById: access.userId,
          createdById: access.userId,
        },
      });
      const decidedAt = new Date();
      await tx.openShift.update({
        where: { id: r.id },
        data: { filledShiftId: shift.id, filledMembershipId: app.membershipId, filledAt: decidedAt },
      });
      await tx.openShiftApplication.update({ where: { id: app.id }, data: { status: 'SELECTED', decidedAt } });
      const others = r.applications.filter((a) => a.id !== app.id && a.status === 'APPLIED');
      if (others.length) {
        await tx.openShiftApplication.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { status: 'NOT_SELECTED', decidedAt } });
      }
      const range = `${formatShiftRange(r.startsAt, r.endsAt, tz)} · ${r.branch.name}`;
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_OPEN_SELECTED',
        title: (lang) => t(lang, 'Açık vardiya size verildi'),
        body: range,
        entityType: 'SHIFT',
        entityId: shift.id,
        branchId: r.branchId,
        recipients: [app.membershipId],
        exclude: access.membershipId,
      });
      if (others.length) {
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'SHIFT_OPEN_NOT_SELECTED',
          title: (lang) => t(lang, 'Açık vardiya başka birine verildi'),
          body: range,
          entityType: 'OPEN_SHIFT',
          entityId: r.id,
          branchId: r.branchId,
          recipients: others.map((o) => o.membershipId),
          exclude: access.membershipId,
        });
      }
      this.notifications.signal('SHIFTS', await openShiftAudience(tx, access.accountId, r.branchId));
      await audit(tx, access, {
        action: 'open_shift.filled',
        entityType: 'OpenShift',
        entityId: r.id,
        meta: { branch: r.branch.name, person: member.user.fullName, applicants: others.length + 1 },
      });
      const fresh = (await tx.openShift.findUniqueOrThrow({ where: { id: r.id }, include: OPEN_SHIFT_INCLUDE })) as OpenShiftRow;
      return this.managerView(tx, fresh, Date.now());
    });
  }

  async cancel(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const r = await this.loadForManager(tx, access, id);
      if (r.status !== 'OPEN') throw new ConflictException('Yalnız açık durumdaki vardiya yayından kaldırılabilir.');
      const decidedAt = new Date();
      await tx.openShift.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: decidedAt } });
      const waiting = r.applications.filter((a) => a.status === 'APPLIED');
      if (waiting.length) {
        await tx.openShiftApplication.updateMany({ where: { id: { in: waiting.map((a) => a.id) } }, data: { status: 'NOT_SELECTED', decidedAt } });
        if (r.startsAt.getTime() > Date.now()) {
          await this.notifications.notifyLocalized(tx, access.accountId, {
            kind: 'SHIFT_OPEN_CANCELLED',
            title: (lang) => t(lang, 'Başvurduğunuz açık vardiya kaldırıldı'),
            body: `${formatShiftRange(r.startsAt, r.endsAt, branchTimeZone(r.branch))} · ${r.branch.name}`,
            entityType: 'OPEN_SHIFT',
            entityId: r.id,
            branchId: r.branchId,
            recipients: waiting.map((a) => a.membershipId),
            exclude: access.membershipId,
          });
        }
      }
      this.notifications.signal('SHIFTS', await openShiftAudience(tx, access.accountId, r.branchId));
      await audit(tx, access, { action: 'open_shift.cancelled', entityType: 'OpenShift', entityId: r.id, meta: { branch: r.branch.name } });
      const fresh = (await tx.openShift.findUniqueOrThrow({ where: { id }, include: OPEN_SHIFT_INCLUDE })) as OpenShiftRow;
      return this.managerView(tx, fresh, Date.now());
    });
  }

  // ---------------------------------------------------------------------------
  // Personel (SHIFT_VIEW)
  // ---------------------------------------------------------------------------

  /**
   * Kişinin çalıştığı şubelerdeki başvuruya açık vardiyalar ve son 30 günde
   * başvurduğu vardiyaların sonucu.
   */
  async available(access: Access) {
    const now = Date.now();
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const branchIds = wp.branches.map((b) => b.id);
      const rows = (await tx.openShift.findMany({
        where: {
          OR: [
            { branchId: { in: branchIds }, status: 'OPEN', startsAt: { gt: new Date(now), lt: new Date(now + MAX_AHEAD_DAYS * DAY) } },
            { applications: { some: { membershipId: access.membershipId } }, startsAt: { gte: new Date(now - HISTORY_DAYS * DAY) } },
          ],
        },
        include: OPEN_SHIFT_INCLUDE,
        orderBy: { startsAt: 'asc' },
        take: 200,
      })) as OpenShiftRow[];
      const slots = await this.slotsAround(tx, [access.membershipId], rows);
      const mySlots = slots.get(access.membershipId) ?? [];
      const out = [];
      for (const r of rows) {
        const mine = r.applications.find((a) => a.membershipId === access.membershipId) ?? null;
        const state = stateOf(r, now);
        const canApply = state === 'OPEN' && branchIds.includes(r.branchId) && (!mine || mine.status === 'WITHDRAWN');
        const tz = branchTimeZone(r.branch);
        const conflict =
          state === 'OPEN' && (!mine || mine.status === 'APPLIED' || mine.status === 'WITHDRAWN')
            ? await findShiftConflict(tx, access.membershipId, r.startsAt, r.endsAt, tz, [], undefined)
            : null;
        const { applicantCount: _count, filledName: _filled, filledMembershipId: _fm, ...view } = baseView(r, now);
        out.push({
          ...view,
          /** Personele başkasının adı gösterilmez; yalnız kendisinin seçilip seçilmediği. */
          filledByMe: r.filledMembershipId === access.membershipId,
          myApplication: mine ? { id: mine.id, status: mine.status, note: mine.note, createdAt: mine.createdAt, decidedAt: mine.decidedAt } : null,
          canApply: canApply && !conflict,
          conflict: conflict ? replyText(ownConflictText(conflict)) : null,
          availability: checkAvailability(mySlots, r.startsAt, r.endsAt, tz, undefined, true),
        });
      }
      return out;
    });
  }

  async apply(access: Access, id: string, dto: ApplyOpenShiftDto) {
    return this.db.run(access, async (tx) => {
      const r = (await tx.openShift.findUnique({ where: { id }, include: OPEN_SHIFT_INCLUDE })) as OpenShiftRow | null;
      const wp = await workplacesOf(tx, access.membershipId);
      if (!r || !worksAt(wp, r.branchId)) throw new NotFoundException('Açık vardiya bulunamadı.');
      if (r.status !== 'OPEN') throw new ConflictException('Bu vardiya artık başvuruya açık değil.');
      if (r.startsAt.getTime() <= Date.now()) throw new ConflictException('Vardiyanın başlangıç saati geçti.');
      const mine = r.applications.find((a) => a.membershipId === access.membershipId);
      if (mine && mine.status !== 'WITHDRAWN') throw new ConflictException('Bu vardiyaya zaten başvurdunuz.');
      const conflict = await findShiftConflict(tx, access.membershipId, r.startsAt, r.endsAt, branchTimeZone(r.branch));
      if (conflict) throw new ConflictException(ownConflictText(conflict));
      if (mine) {
        await tx.openShiftApplication.update({ where: { id: mine.id }, data: { status: 'APPLIED', note: dto.note || null, decidedAt: null } });
      } else {
        await tx.openShiftApplication.create({
          data: { accountId: access.accountId, openShiftId: r.id, membershipId: access.membershipId, note: dto.note || null },
        });
      }
      const me = await tx.membership.findUniqueOrThrow({ where: { id: access.membershipId }, include: { user: { select: { fullName: true } } } });
      const managers = await membersCoveringBranch(tx, access.accountId, 'SHIFT_MANAGE', r.branch);
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_OPEN_APPLIED',
        title: (lang) => t(lang, '{ad} açık vardiyaya başvurdu', { ad: me.user.fullName }),
        body: `${formatShiftRange(r.startsAt, r.endsAt, branchTimeZone(r.branch))} · ${r.branch.name}`,
        entityType: 'OPEN_SHIFT',
        entityId: r.id,
        branchId: r.branchId,
        recipients: managers,
        exclude: access.membershipId,
      });
      this.notifications.signal('SHIFTS', [access.membershipId]);
      return { applied: true };
    });
  }

  async withdraw(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const app = await tx.openShiftApplication.findUnique({
        where: { openShiftId_membershipId: { openShiftId: id, membershipId: access.membershipId } },
        include: { openShift: { select: { branch: { select: { id: true, businessId: true } } } } },
      });
      if (!app) throw new NotFoundException('Başvuru bulunamadı.');
      if (app.status !== 'APPLIED') throw new ConflictException('Bu başvuru sonuçlanmış; geri çekilemez.');
      await tx.openShiftApplication.update({ where: { id: app.id }, data: { status: 'WITHDRAWN' } });
      this.notifications.signal('SHIFTS', [access.membershipId, ...(await membersCoveringBranch(tx, access.accountId, 'SHIFT_MANAGE', app.openShift.branch))]);
      return { withdrawn: true };
    });
  }

  // ---------------------------------------------------------------------------

  private async loadForManager(tx: Tx, access: Access, id: string): Promise<OpenShiftRow> {
    const r = (await tx.openShift.findUnique({ where: { id }, include: OPEN_SHIFT_INCLUDE })) as OpenShiftRow | null;
    if (!r || !access.coversBranch('SHIFT_MANAGE', r.branch)) throw new NotFoundException('Açık vardiya bulunamadı.');
    return r;
  }

  private async slotsAround(tx: Tx, membershipIds: string[], rows: OpenShiftRow[]): Promise<Map<string, StoredSlot[]>> {
    if (!rows.length) return new Map();
    const min = Math.min(...rows.map((r) => r.startsAt.getTime())) - DAY;
    const max = Math.max(...rows.map((r) => r.endsAt.getTime())) + DAY;
    return loadSlots(tx, membershipIds, new Date(min).toISOString().slice(0, 10), new Date(max).toISOString().slice(0, 10));
  }

  private async managerViews(tx: Tx, rows: OpenShiftRow[], now: number) {
    const ids = [...new Set(rows.flatMap((r) => r.applications.map((a) => a.membershipId)))];
    const slots = await this.slotsAround(tx, ids, rows);
    const out = [];
    for (const r of rows) out.push(await this.managerView(tx, r, now, slots));
    return out;
  }

  private async managerView(tx: Tx, r: OpenShiftRow, now: number, slots?: Map<string, StoredSlot[]>) {
    const all = slots ?? (await this.slotsAround(tx, r.applications.map((a) => a.membershipId), [r]));
    const tz = branchTimeZone(r.branch);
    const live = stateOf(r, now) === 'OPEN';
    const applications = [];
    for (const a of r.applications) {
      const name = a.membership.user.fullName;
      const waiting = live && a.status === 'APPLIED';
      applications.push({
        id: a.id,
        membershipId: a.membershipId,
        fullName: name,
        status: a.status,
        note: a.note,
        createdAt: a.createdAt,
        decidedAt: a.decidedAt,
        /** Seçilirse çakışma çıkar mı (aynı saatte vardiya, onaylı izin, engel kipindeki haftalık ya da günlük sınır)? Varsa seçilemez. */
        conflict: waiting
          ? replyText((await findShiftConflict(tx, a.membershipId, r.startsAt, r.endsAt, tz, [], name)) ?? (await hoursBlock(tx, { membershipId: a.membershipId, name }, r, r.branch)))
          : null,
        availability: waiting ? replyMessage(checkAvailability(all.get(a.membershipId) ?? [], r.startsAt, r.endsAt, tz, name)) : null,
      });
    }
    // Bekleyen başvurular önce, sonra sonuçlananlar.
    applications.sort((x, y) => Number(x.status !== 'APPLIED') - Number(y.status !== 'APPLIED'));
    return { ...baseView(r, now), applications };
  }
}
