import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import type { ShiftSource } from '@prisma/client';

import { t } from '../i18n/dictionary';
import { replyMessage } from '../i18n/label-text';
import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow, lockRows } from '../db/row-lock';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { AvailabilityCheck, checkAvailability } from './availability';
import { loadSlots } from './availability.service';
import { DAY, dayIn, parseRange } from './dates';
import { blockingIssues, IssueBranch, loadShiftIssues, PersonIssues, relaxHours, ShiftIssue, unconfirmedWarnings, warningIssues } from './shift-issues';
import { assertCoverStart, assertUncovered } from './shift-cover';
import { parseShiftTimes } from './shift-rules';
import { ShiftOrigin, shiftOrigins, writtenBy } from './shift-source';
import { CheckShiftDto, CreateShiftDto, ShiftQueryDto, UpdateShiftDto } from './dto';
import { activeBranches, assertCoversBranch, branchFilter, branchTimeZone, expandUnits, loadActiveMember, loadBranch, loadShiftMember, visibility, WorkBranch, workplacesOf, worksAt } from './workplace';

const MAX_RANGE_DAYS = 62;

const SHIFT_INCLUDE = {
  membership: { select: { id: true, user: { select: { fullName: true } } } },
  branch: { select: { id: true, name: true, businessId: true, timezone: true, business: { select: { timezone: true } } } },
} as const;

type ShiftRow = {
  id: string;
  branchId: string;
  membershipId: string;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  stationId?: string | null;
  coversShiftId?: string | null;
  confirmedAt?: Date | null;
  source?: ShiftSource | null;
  membership: { user: { fullName: string } };
  branch: { name: string };
};

/** Önizlemede önerilen kişi sayısı ve bakılan en fazla kişi. */
const MAX_ALTERNATIVES = 5;
const MAX_CANDIDATES = 200;

/**
 * Engel varsa 409 `SHIFT_CONFLICT`; onaylanmamış uyarı varsa 409
 * `SHIFT_WARNING`. Tek uyarı müsaitlikse 25. aşamadaki yanıt korunur
 * (`code: 'AVAILABILITY'`), eski istemciler aynı çalışır.
 */
export function assertShiftAllowed(found: PersonIssues, confirm: { allowWarnings?: boolean; allowUnavailable?: boolean }) {
  const blocks = blockingIssues(found.issues);
  if (blocks.length) {
    throw new ConflictException({ statusCode: 409, code: 'SHIFT_CONFLICT', message: blocks[0].message, issues: found.issues.map(replyMessage) });
  }
  const open = unconfirmedWarnings(found.issues, confirm);
  if (!open.length) return;
  if (open.length === 1 && open[0].kind === 'AVAILABILITY') {
    throw new ConflictException({ statusCode: 409, code: 'AVAILABILITY', message: open[0].message, availability: found.availability, issues: found.issues.map(replyMessage) });
  }
  throw new ConflictException({
    statusCode: 409,
    code: 'SHIFT_WARNING',
    message: open.length === 1 ? open[0].message : tmsg('Bu vardiya için {adet} uyarı var. Görüp onaylarsanız kaydedilir.', { adet: open.length }),
    issues: found.issues.map(replyMessage),
  });
}

export interface ShiftAlternative {
  membershipId: string;
  personName: string;
  roleName: string;
  weekMinutes: number;
  warnings: ShiftIssue[];
}

/** Bu saatlerde aynı şubede yazılabilecek, engeli olmayan kişiler. `exceptIds`: sayılmayacak vardiyalar. */
export async function shiftAlternatives(
  tx: Tx,
  q: { start: Date; end: Date; branch: IssueBranch; exceptMemberId: string; stationId?: string | null; exceptIds?: string[]; branches: WorkBranch[]; /** Aynı pencerede seçilmiş, kaydedilmemiş devirler. */ moved?: ReadonlyMap<string, string>; /** Seçilmiş kişi: engeli çıksa ya da sıradan düşse de listede kalır. */ keep?: string; /** Önce yazılacaklar: şu an içeride olanlar. */ first?: ReadonlySet<string>; workDay?: string },
): Promise<(ShiftAlternative & { issues: ShiftIssue[] })[]> {
  const members = await tx.membership.findMany({
    where: { status: 'ACTIVE', shiftEnabled: true, id: { not: q.exceptMemberId } },
    include: { user: { select: { fullName: true } }, role: { select: { name: true } }, units: { select: { businessId: true, branchId: true } } },
    take: MAX_CANDIDATES,
  });
  const candidates = members
    .map((m) => ({ m, wp: expandUnits(m.units, q.branches) }))
    .filter(({ wp }) => wp.branches.some((b) => b.id === q.branch.id))
    // Birimi olmayan (hesabın tamamında çalışan, ör. hesap sahibi) en sona.
    .map(({ m, wp }) => ({ membershipId: m.id, name: m.user.fullName, roleName: m.role.name, wide: wp.all }));
  const all = await loadShiftIssues(tx, candidates, q.start, q.end, q.branch, q.exceptIds ?? [], q.stationId, q.moved, q.workDay);
  const list = candidates
    .map((c) => ({ c, f: all.get(c.membershipId)! }))
    .filter(({ c, f }) => c.membershipId === q.keep || !blockingIssues(f.issues).length)
    // Önce şubenin kendi personeli, sonra hiç uyarısı olmayanlar, sonra o hafta en az planlananlar.
    .sort((a, b) => Number(q.first?.has(b.c.membershipId) ?? false) - Number(q.first?.has(a.c.membershipId) ?? false) || Number(a.c.wide) - Number(b.c.wide) || a.f.issues.length - b.f.issues.length || a.f.weekMinutes - b.f.weekMinutes || a.c.name.localeCompare(b.c.name, 'tr'));
  return list
    .filter(({ c }, i) => i < MAX_ALTERNATIVES || c.membershipId === q.keep)
    .map(({ c, f }) => ({ issues: f.issues, membershipId: c.membershipId, personName: c.name, roleName: c.roleName, weekMinutes: f.weekMinutes, warnings: f.issues.map(replyMessage) }));
}

/** İstasyon verildiyse şubenin işletmesinde ve etkin olmalı (41. aşama). */
async function assertStation(tx: Tx, businessId: string, stationId: string | null | undefined) {
  if (!stationId) return;
  const station = await tx.station.findUnique({ where: { id: stationId } });
  if (!station || station.archivedAt || station.businessId !== businessId) throw new BadRequestException('İstasyon bu işletmede bulunamadı.');
}

export function shiftView(s: ShiftRow, availability?: AvailabilityCheck, warnings?: ShiftIssue[], origin?: ShiftOrigin) {
  return {
    id: s.id,
    branchId: s.branchId,
    branchName: s.branch.name,
    membershipId: s.membershipId,
    personName: s.membership.user.fullName,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    note: s.note,
    /** 41. aşama: vardiyanın istasyonu (yoksa null). */
    stationId: s.stationId ?? null,
    /** Gelmeyen birinin yerine yazıldıysa o vardiya. */
    coversShiftId: s.coversShiftId ?? null,
    /** 42. aşama: çalışanın vardiyayı onayladığı an (onaylamadıysa null). */
    confirmedAt: s.confirmedAt ?? null,
    /** Nereden geldiği; alan eklenmeden önceki kayıtta null. */
    source: s.source ?? null,
    /** Yalnız vardiya planlayanlara: hazırlayan ve yayınlayan. */
    ...(origin ? { proposedByName: origin.proposedByName, approvedByName: origin.approvedByName } : {}),
    /** Yalnız vardiya planlayanlara: kişinin bildirdiği müsaitliğe uyuyor mu (25. aşama). */
    ...(availability ? { availability: replyMessage(availability) } : {}),
    /** Kaydederken onaylanan uyarılar (36. aşama); yalnız kaydetme yanıtında. */
    ...(warnings ? { warnings: warnings.map(replyMessage) } : {}),
  };
}

/** Vardiya planı. Planlama SHIFT_MANAGE, görüntüleme SHIFT_VIEW ister. */
@Injectable()
export class ShiftsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(access: Access, q: ShiftQueryDto) {
    const now = Date.now();
    const range = parseRange(q.from, q.to, { from: new Date(now - DAY), to: new Date(now + 14 * DAY) }, MAX_RANGE_DAYS);
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'SHIFT_VIEW');
      if (vis.kind === 'none') return [];
      const rows = await tx.shift.findMany({
        where: {
          AND: [
            { startsAt: { lt: range.to }, endsAt: { gt: range.from } },
            vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!,
            q.branchId ? { branchId: q.branchId } : {},
            q.membershipId ? { membershipId: q.membershipId } : {},
          ],
        },
        include: SHIFT_INCLUDE,
        orderBy: { startsAt: 'asc' },
        take: 2000,
      });
      if (vis.kind === 'own' || !rows.length || !access.scopeOf('SHIFT_MANAGE')) return rows.map((r) => shiftView(r));
      const fromDay = new Date(range.from.getTime() - DAY).toISOString().slice(0, 10);
      const toDay = new Date(range.to.getTime() + DAY).toISOString().slice(0, 10);
      const slots = await loadSlots(tx, [...new Set(rows.map((r) => r.membershipId))], fromDay, toDay);
      const origins = await shiftOrigins(tx, access, rows);
      return rows.map((r) =>
        shiftView(r, checkAvailability(slots.get(r.membershipId) ?? [], r.startsAt, r.endsAt, branchTimeZone(r.branch), r.membership.user.fullName), undefined, origins.get(r.id)),
      );
    });
  }

  async create(access: Access, dto: CreateShiftDto) {
    const { start, end } = parseShiftTimes(dto.startsAt, dto.endsAt);
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
      const member = await loadShiftMember(tx, dto.membershipId);
      if (!worksAt(await workplacesOf(tx, dto.membershipId), branch.id)) {
        throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
      }
      // Aynı anda yazılan başka vardiya (sabit mesai, ikinci yönetici) görülmeden üst üste yazılmasın.
      await lockRow(tx, 'memberships', member.id);
      const covered = dto.coversShiftId ? await this.lockCovered(tx, dto.coversShiftId, branch.id, member.id, start, end) : null;
      await assertStation(tx, branch.businessId, dto.stationId);
      const found = (await loadShiftIssues(tx, [{ membershipId: dto.membershipId, name: member.user.fullName }], start, end, branch, covered ? [covered.id] : [], dto.stationId, undefined, covered ? dayIn(covered.startsAt, branchTimeZone(branch)) : undefined)).get(dto.membershipId)!;
      assertShiftAllowed(found, dto);
      const availability = found.availability;
      const shift = await tx.shift.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: dto.membershipId,
          startsAt: start,
          endsAt: end,
          note: dto.note || null,
          stationId: dto.stationId ?? null,
          coversShiftId: dto.coversShiftId ?? null,
          ...writtenBy('MANUAL', access.userId),
          createdById: access.userId,
        },
        include: SHIFT_INCLUDE,
      });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_ASSIGNED',
        title: (lang) => t(lang, 'Yeni vardiya'),
        body: `${formatShiftRange(start, end, branchTimeZone(branch))} · ${branch.name}`,
        entityType: 'SHIFT',
        entityId: shift.id,
        branchId: branch.id,
        recipients: [shift.membershipId],
        exclude: access.membershipId,
      });
      return shiftView(shift, availability, warningIssues(found.issues), (await shiftOrigins(tx, access, [shift])).get(shift.id));
    });
  }

  /** Yerine yazılan vardiya kilitlenir: iki yönetici aynı vardiyanın yerine iki kişi yazamaz. */
  private async lockCovered(tx: Tx, id: string, branchId: string, membershipId: string, start: Date, end: Date) {
    await lockRow(tx, 'shifts', id);
    const covered = await tx.shift.findUnique({ where: { id } });
    if (!covered || covered.branchId !== branchId) throw new NotFoundException('Vardiya bulunamadı.');
    if (covered.membershipId === membershipId) throw new BadRequestException('Yerine başka bir kişi seçin.');
    if (end > covered.endsAt) throw new BadRequestException('Yerine yazılan vardiya, asıl vardiyadan sonra bitemez.');
    const now = new Date();
    await assertUncovered(tx, covered, now);
    assertCoverStart(start, now);
    return covered;
  }

  /**
   * Yazmadan önce önizleme: bu kişiye bu saatlerde vardiya yazılırsa hangi
   * engel ve uyarılar çıkar; sorun varsa aynı şubede o saatte engeli olmayan
   * kişiler de önerilir. Hiçbir şey kaydetmez.
   */
  async check(access: Access, dto: CheckShiftDto) {
    const { start, end } = parseShiftTimes(dto.startsAt, dto.endsAt);
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
      const member = await loadShiftMember(tx, dto.membershipId);
      const branches = await activeBranches(tx);
      if (!worksAt(await workplacesOf(tx, dto.membershipId, branches), branch.id)) {
        throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
      }
      await assertStation(tx, branch.businessId, dto.stationId);
      const except = dto.exceptShiftId ? [dto.exceptShiftId] : [];
      const found = (await loadShiftIssues(tx, [{ membershipId: member.id, name: member.user.fullName }], start, end, branch, except, dto.stationId)).get(member.id)!;
      const blocked = blockingIssues(found.issues).length > 0;
      const warnings = warningIssues(found.issues);

      let alternatives: ShiftAlternative[] = [];
      if (found.issues.length) {
        alternatives = (await shiftAlternatives(tx, { start, end, branch, exceptMemberId: member.id, stationId: dto.stationId, branches })).map(({ issues: _, ...a }) => a);
      }
      return {
        ok: !found.issues.length,
        blocked,
        /** Engel yok ama onay gerektiren uyarı var. */
        needsConfirmation: !blocked && warnings.length > 0,
        issues: found.issues.map(replyMessage),
        /** Bu vardiya hariç, kişinin o haftaki planlı süresi (dakika). */
        weekMinutes: found.weekMinutes,
        alternatives,
      };
    });
  }

  async update(access: Access, id: string, dto: UpdateShiftDto) {
    return this.db.run(access, (tx) => this.updateIn(tx, access, id, dto));
  }

  /** Vardiya düzenleme, çağıranın işlemi içinde (izin onayıyla birlikte devir). */
  async updateIn(tx: Tx, access: Access, id: string, dto: UpdateShiftDto) {
    const seen = await tx.shift.findUnique({ where: { id } });
    if (!seen) throw new NotFoundException('Vardiya bulunamadı.');
    const branch = await loadBranch(tx, seen.branchId);
    assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
    const membershipId = dto.membershipId ?? seen.membershipId;
    if (membershipId !== seen.membershipId) {
      await loadShiftMember(tx, membershipId);
      if (!worksAt(await workplacesOf(tx, membershipId), branch.id)) {
        throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
      }
    }
    // Vardiya kilitten sonra yeniden okunur: arada onaylanan talep ya da başka düzenleme geri yazılmasın.
    await lockRows(tx, 'memberships', [seen.membershipId, membershipId]);
    const current = await tx.shift.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Vardiya bulunamadı.');
    if (current.membershipId !== seen.membershipId) {
      throw new ConflictException({ statusCode: 409, code: 'SHIFT_CHANGED', message: 'Vardiya bu arada başka birine geçti. Sayfayı yenileyip yeniden deneyin.' });
    }
    const { start, end } = parseShiftTimes(dto.startsAt ?? current.startsAt.toISOString(), dto.endsAt ?? current.endsAt.toISOString());
    const member = await loadActiveMember(tx, membershipId).catch(() => null);
    if (dto.stationId) await assertStation(tx, branch.businessId, dto.stationId);
    const stationId = dto.stationId === undefined ? current.stationId : dto.stationId;
    let found = (await loadShiftIssues(tx, [{ membershipId, name: member?.user.fullName }], start, end, branch, [id], stationId)).get(membershipId)!;
    if (membershipId === current.membershipId) found = relaxHours(found, current, { startsAt: start, endsAt: end }, branchTimeZone(branch));
    const availability = found.availability;
    const planChanged =
      membershipId !== current.membershipId || start.getTime() !== current.startsAt.getTime() || end.getTime() !== current.endsAt.getTime();
    // Yalnız not değişiyorsa uyarılar yeniden sorulmaz, yalnız istasyon değişiyorsa istasyon uyarısı sorulur; engeller her zaman denetlenir.
    if (!planChanged) found = { ...found, issues: found.issues.filter((i) => i.severity === 'BLOCK' || (i.kind === 'STATION' && stationId !== current.stationId)) };
    assertShiftAllowed(found, dto);
    const shift = await tx.shift.update({
      where: { id },
      data: { membershipId, startsAt: start, endsAt: end, note: dto.note === undefined ? undefined : dto.note || null, ...(dto.stationId !== undefined ? { stationId: dto.stationId } : {}) },
      include: SHIFT_INCLUDE,
    });
    const tz = branchTimeZone(branch);
    const timeChanged = start.getTime() !== current.startsAt.getTime() || end.getTime() !== current.endsAt.getTime();
    if (membershipId !== current.membershipId) {
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_CANCELLED',
        title: (lang) => t(lang, 'Vardiyanız kaldırıldı'),
        body: `${formatShiftRange(current.startsAt, current.endsAt, tz)} · ${branch.name}`,
        entityType: 'SHIFT',
        entityId: shift.id,
        branchId: branch.id,
        recipients: [current.membershipId],
        exclude: access.membershipId,
      });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_ASSIGNED',
        title: (lang) => t(lang, 'Yeni vardiya'),
        body: `${formatShiftRange(start, end, tz)} · ${branch.name}`,
        entityType: 'SHIFT',
        entityId: shift.id,
        branchId: branch.id,
        recipients: [membershipId],
        exclude: access.membershipId,
      });
    } else if (timeChanged) {
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_CHANGED',
        title: (lang) => t(lang, 'Vardiyanız değişti'),
        body: (lang) => t(lang, 'Yeni: {zaman} (önce {zaman2}) · {sube}', { zaman: formatShiftRange(start, end, tz), zaman2: formatShiftRange(current.startsAt, current.endsAt, tz), sube: branch.name }),
        entityType: 'SHIFT',
        entityId: shift.id,
        branchId: branch.id,
        recipients: [membershipId],
        exclude: access.membershipId,
      });
    } else {
      // Yalnız not ya da istasyon değişti: bildirim gitmez, kişinin açık ekranı tazelenir.
      this.notifications.signal('SHIFTS', [membershipId]);
    }
    return shiftView(shift, availability, planChanged || found.issues.length ? warningIssues(found.issues) : undefined, (await shiftOrigins(tx, access, [shift])).get(shift.id));
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = await tx.shift.findUnique({ where: { id }, include: { branch: { include: { business: { select: { timezone: true } } } } } });
      if (!current) throw new NotFoundException('Vardiya bulunamadı.');
      assertCoversBranch(access, 'SHIFT_MANAGE', current.branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
      await tx.shift.delete({ where: { id } });
      if (current.endsAt.getTime() > Date.now()) {
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'SHIFT_CANCELLED',
          title: (lang) => t(lang, 'Vardiyanız kaldırıldı'),
          body: `${formatShiftRange(current.startsAt, current.endsAt, branchTimeZone(current.branch))} · ${current.branch.name}`,
          entityType: 'SHIFT',
          entityId: null,
          branchId: current.branchId,
          recipients: [current.membershipId],
          exclude: access.membershipId,
        });
      } else {
        this.notifications.signal('SHIFTS', [current.membershipId]);
      }
      return { deleted: true };
    });
  }
}
