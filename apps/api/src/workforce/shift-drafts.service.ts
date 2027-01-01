import { createHash } from 'node:crypto';

import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import type { ShiftSource } from '@prisma/client';

import { t } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRows } from '../db/row-lock';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { openShiftAudience } from '../notifications/recipients';
import { addDays, isoWeekday, localParts } from './availability';
import { DAY } from './dates';
import { blockingIssues, loadShiftIssues, warningIssues } from './shift-issues';
import { replyText } from '../i18n/label-text';
import { staffingGapsIn } from './planning.service';
import { parseShiftTimes } from './shift-rules';
import { ShiftWeekSummaryService } from './shift-week-summary.service';
import { isMonday } from './shift-template';
import { ApproveShiftDraftsDto, CopyWeekToDraftDto, CreateShiftDraftDto, ListShiftDraftsDto, ShiftDraftRangeDto, UpdateShiftDraftDto } from './shift-drafts.dto';
import { assertCoversBranch, branchTimeZone, loadBranch, loadShiftMember, workplacesOf, worksAt } from './workplace';

/** Bir seferde bakılan en uzun aralık (gün). */
const MAX_RANGE_DAYS = 62;
/** Bir şubede bir aralıkta en fazla bu kadar taslak işlenir. */
const MAX_DRAFTS = 2000;
/** Listede uyarısı yeniden hesaplanan en fazla taslak sayısı. */
const MAX_ISSUE_CHECKS = 400;

type Branch = Awaited<ReturnType<typeof loadBranch>>;

/** Kişisi atanmamış taslağın listede görünen adı. */
export const UNASSIGNED_NAME = 'Atanmamış';

type DraftRow = {
  id: string;
  branchId: string;
  /** Boş: atanmamış taslak (onayda açık vardiya olur). */
  membershipId: string | null;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  stationId: string | null;
  source: ShiftSource | null;
};

/** Taslak tablosu kişiye ilişki taşımaz; adlar tek sorguyla eklenir. */
async function withNames<T extends { membershipId: string | null }>(tx: Tx, rows: T[]): Promise<(T & { personName: string })[]> {
  const ids = [...new Set(rows.map((r) => r.membershipId).filter((x): x is string => !!x))];
  const people = ids.length ? await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, user: { select: { fullName: true } } } }) : [];
  const names = new Map(people.map((p) => [p.id, p.user.fullName]));
  return rows.map((r) => ({ ...r, personName: r.membershipId ? (names.get(r.membershipId) ?? '') : UNASSIGNED_NAME }));
}

const view = (d: DraftRow & { personName: string }) => ({
  id: d.id,
  branchId: d.branchId,
  membershipId: d.membershipId,
  unassigned: !d.membershipId,
  personName: d.personName,
  startsAt: d.startsAt,
  endsAt: d.endsAt,
  note: d.note,
  stationId: d.stationId,
  source: d.source,
});

function range(dto: { from: string; to: string }) {
  const from = new Date(dto.from);
  const to = new Date(dto.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw new BadRequestException('Tarih aralığı geçersiz.');
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY) throw new BadRequestException(tmsg('En fazla {gun} günlük aralık seçilebilir.', { gun: MAX_RANGE_DAYS }));
  return { from, to };
}

/** Atlanan taslak ve nedeni (onaylarken ya da kopyalarken). */
export interface SkippedDraft {
  id: string | null;
  membershipId: string | null;
  personName: string;
  startsAt: Date;
  endsAt: Date;
  reason: string;
}

/** Yayınlanan ama uyarısı olan taslak. */
export interface WarnedDraft extends Omit<SkippedDraft, 'reason'> {
  issues: { kind: string; severity: string; message: string }[];
}

/** Önizleme bitti: işlem bilerek geri alınır. */
class RolledBack extends Error {}

/** Taslaklar tek tek denetlenir: kalabalık haftada varsayılan süre yetmez. */
const APPROVE_TIMEOUT_MS = 20_000;

/**
 * Taslak vardiyalar. Yönetici (SHIFT_MANAGE) haftayı taslak olarak kurar;
 * "Tümünü onayla" engeli olmayan her taslağı gerçek vardiyaya çevirir ve
 * kişiye tek bildirimle haber verir. Engeli çıkan taslak nedeniyle birlikte
 * taslakta kalır. Taslak, personelin görebildiği hiçbir yerde görünmez.
 */
const stampOf = (drafts: { id: string; updatedAt: Date }[]) => createHash('sha256').update(drafts.map((d) => `${d.id}|${d.updatedAt.toISOString()}`).sort().join()).digest('hex').slice(0, 24);

@Injectable()
export class ShiftDraftsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly weeks: ShiftWeekSummaryService,
  ) {}

  private async branch(tx: Tx, access: Access, branchId: string): Promise<Branch> {
    const branch = await loadBranch(tx, branchId, { active: true });
    assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
    return branch;
  }

  private async one(tx: Tx, access: Access, id: string) {
    const d = await tx.shiftDraft.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Taslak vardiya bulunamadı.');
    const branch = await loadBranch(tx, d.branchId);
    assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
    return { d, branch };
  }

  /** Kişi şubede çalışmalı, mesaisi açık olmalı; taslaklar kendi aralarında çakışmamalı; engel (Engelle kuralı) varsa yazılmaz. */
  private async assertWritable(tx: Tx, branch: Branch, membershipId: string, start: Date, end: Date, stationId: string | null | undefined, exceptDraftId?: string) {
    const member = await loadShiftMember(tx, membershipId);
    if (!worksAt(await workplacesOf(tx, membershipId), branch.id)) throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
    const clash = await tx.shiftDraft.findFirst({
      where: { membershipId, startsAt: { lt: end }, endsAt: { gt: start }, ...(exceptDraftId ? { id: { not: exceptDraftId } } : {}) },
    });
    if (clash) throw new ConflictException({ statusCode: 409, code: 'SHIFT_CONFLICT', message: tmsg('{ad} için bu saatlerde başka bir taslak var.', { ad: member.user.fullName }) });
    const found = (await loadShiftIssues(tx, [{ membershipId, name: member.user.fullName }], start, end, branch, [], stationId)).get(membershipId)!;
    const blocks = blockingIssues(found.issues);
    if (blocks.length) throw new ConflictException({ statusCode: 409, code: 'SHIFT_CONFLICT', message: blocks[0].message, issues: found.issues });
    return warningIssues(found.issues);
  }

  private async assertStation(tx: Tx, branch: Branch, stationId: string | null | undefined) {
    if (!stationId) return;
    const s = await tx.station.findUnique({ where: { id: stationId } });
    if (!s || s.archivedAt || s.businessId !== branch.businessId) throw new BadRequestException('İstasyon bu işletmede bulunamadı.');
  }

  /**
   * Aralıktaki taslaklar. `withIssues=true` ise her taslak bugünkü duruma
   * göre yeniden denetlenir (onaylı vardiyalar, izin, müsaitlik, kurallar)
   * ve `issues` alanında engel ve uyarıları döner; planlayıcı hücrede rozet
   * görür. Denetim taslak başına sorgu attığı için ilk MAX_ISSUE_CHECKS
   * taslakla sınırlıdır; ötekilerde `issues` null döner.
   */
  async list(access: Access, dto: ListShiftDraftsDto) {
    const { from, to } = range(dto);
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, dto.branchId);
      const rows = await tx.shiftDraft.findMany({
        where: { branchId: dto.branchId, startsAt: { lt: to }, endsAt: { gt: from } },
        orderBy: { startsAt: 'asc' },
        take: MAX_DRAFTS,
      });
      const named = await withNames(tx, rows);
      if (dto.withIssues !== 'true') return named.map(view);
      const out = [];
      for (const [i, d] of named.entries()) {
        if (i >= MAX_ISSUE_CHECKS) {
          out.push({ ...view(d), issues: null });
          continue;
        }
        // Atanmamış taslakta kişiye bağlı denetim (izin, çakışma, müsaitlik) yoktur.
        if (!d.membershipId) {
          out.push({ ...view(d), issues: [] });
          continue;
        }
        const found = (await loadShiftIssues(tx, [{ membershipId: d.membershipId, name: d.personName }], d.startsAt, d.endsAt, branch, [], d.stationId)).get(d.membershipId)!;
        out.push({ ...view(d), issues: found.issues.map((x) => ({ kind: x.kind, severity: x.severity, message: replyText(x.message) })) });
      }
      return out;
    });
  }

  async create(access: Access, dto: CreateShiftDraftDto) {
    const { start, end } = parseShiftTimes(dto.startsAt, dto.endsAt);
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, dto.branchId);
      const membershipId = dto.membershipId ?? null;
      await this.assertStation(tx, branch, dto.stationId);
      const warnings = membershipId ? await this.assertWritable(tx, branch, membershipId, start, end, dto.stationId) : [];
      const d = await tx.shiftDraft.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          membershipId,
          startsAt: start,
          endsAt: end,
          note: dto.note || null,
          stationId: dto.stationId ?? null,
          source: 'MANUAL',
          createdById: access.userId,
        },
      });
      return { ...view((await withNames(tx, [d]))[0]), warnings };
    });
  }

  async update(access: Access, id: string, dto: UpdateShiftDraftDto) {
    return this.db.run(access, async (tx) => {
      const { d: current, branch } = await this.one(tx, access, id);
      // null: kişiyi kaldırır (atanmamış taslak); undefined: kişi aynı kalır.
      const membershipId = dto.membershipId === undefined ? current.membershipId : dto.membershipId;
      const { start, end } = parseShiftTimes(dto.startsAt ?? current.startsAt.toISOString(), dto.endsAt ?? current.endsAt.toISOString());
      if (dto.stationId) await this.assertStation(tx, branch, dto.stationId);
      const stationId = dto.stationId === undefined ? current.stationId : dto.stationId;
      const warnings = membershipId ? await this.assertWritable(tx, branch, membershipId, start, end, stationId, id) : [];
      const d = await tx.shiftDraft.update({
        where: { id },
        data: {
          membershipId,
          startsAt: start,
          endsAt: end,
          note: dto.note === undefined ? undefined : dto.note || null,
          ...(dto.stationId !== undefined ? { stationId: dto.stationId } : {}),
        },
      });
      return { ...view((await withNames(tx, [d]))[0]), warnings };
    });
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      await this.one(tx, access, id);
      await tx.shiftDraft.delete({ where: { id } });
      return { deleted: true };
    });
  }

  /** Aralıktaki bütün taslakları siler (onaylanmış vardiyalara dokunmaz). */
  async discard(access: Access, dto: ShiftDraftRangeDto) {
    const { from, to } = range(dto);
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, dto.branchId);
      const { count } = await tx.shiftDraft.deleteMany({ where: { branchId: branch.id, startsAt: { lt: to }, endsAt: { gt: from } } });
      if (count) await audit(tx, access, { action: 'shift_draft.discarded', entityType: 'Branch', entityId: branch.id, meta: { branch: branch.name, from: dto.from, to: dto.to, count } });
      return { discarded: count };
    });
  }

  /**
   * Tümünü onayla: aralıktaki taslaklar sırayla gerçek vardiyaya çevrilir.
   * Uyar kuralları onayı engellemez (yönetici onaylıyor); Engelle kuralı,
   * çakışma, izin ya da kapanmış mesai çıkan taslak atlanır ve taslakta kalır.
   * Her kişiye, yayınlanan vardiyaları için tek bildirim gider. Atanmamış
   * taslak açık vardiya olarak yayınlanır (şablonun "Hemen yayınla"sı gibi
   * bildirimsiz); başlangıcı geçmişse atlanır.
   */
  async approve(access: Access, dto: ApproveShiftDraftsDto) {
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, dto.branchId);
      const { drafts, skipped, published, warned, openShifts } = await this.publish(tx, access, branch, dto);
      const warnings = warned.reduce((n, w) => n + w.issues.length, 0);
      const tz = branchTimeZone(branch);
      for (const [membershipId, shifts] of published) {
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'SHIFT_ASSIGNED',
          title: (lang) => shifts.length === 1 ? t(lang, 'Yeni vardiya') : t(lang, '{adet} yeni vardiya', { adet: shifts.length }),
          body: (lang) =>
            shifts
              .slice(0, 3)
              .map((s) => formatShiftRange(s.startsAt, s.endsAt, tz))
              .join(', ') +
            (shifts.length > 3 ? ` ${t(lang, 've {adet} vardiya daha', { adet: shifts.length - 3 })}` : '') +
            ` · ${branch.name}`,
          entityType: 'SHIFT',
          entityId: null,
          branchId: branch.id,
          recipients: [membershipId],
          exclude: access.membershipId,
        });
      }
      if (openShifts) this.notifications.signal('SHIFTS', await openShiftAudience(tx, access.accountId, branch.id));
      const approved = drafts.length - skipped.length;
      if (drafts.length) {
        await audit(tx, access, {
          action: 'shift_draft.approved',
          entityType: 'Branch',
          entityId: branch.id,
          meta: { branch: branch.name, from: dto.from, to: dto.to, approved, skipped: skipped.length, openShifts },
        });
      }
      return { approved, skipped, warnings, people: published.size, openShifts };
    }, { timeoutMs: APPROVE_TIMEOUT_MS });
  }

  /**
   * Onaylanırsa ne olur: aynı onay işlem içinde yapılır, sonucu okunur ve
   * bütünüyle geri alınır. Böylece önizleme ile onay hiçbir kuralda ayrışmaz;
   * bildirim gitmez, kayıt kalmaz.
   */
  async previewApprove(access: Access, dto: ApproveShiftDraftsDto) {
    const done = new RolledBack();
    let out: Awaited<ReturnType<typeof this.previewIn>> | undefined;
    await this.db.run(access, async (tx) => {
      out = await this.previewIn(tx, access, dto);
      throw done;
    }, { timeoutMs: APPROVE_TIMEOUT_MS }).catch((e) => {
      if (e !== done) throw e;
    });
    return out!;
  }

  private async previewIn(tx: Tx, access: Access, dto: ApproveShiftDraftsDto) {
    const branch = await this.branch(tx, access, dto.branchId);
    // Aralığın ortası: cihazın saati şubeninkinden ilerideyse başlangıç bir önceki haftaya düşer.
    const { from, to } = range(dto);
    const day = localParts(new Date((from.getTime() + to.getTime()) / 2), branchTimeZone(branch)).day;
    const weekStart = addDays(day, 1 - isoWeekday(day));
    const read = async () => ({ week: await this.weeks.summaryIn(tx, access, { branchId: branch.id, weekStart }), gaps: await staffingGapsIn(tx, branch, weekStart) });
    const before = await read();
    const { drafts, skipped, published, warned, openShifts, sources } = await this.publish(tx, access, branch, dto);
    const after = await read();
    const minutes = (list: { startsAt: Date; endsAt: Date }[]) => list.reduce((n, s) => n + Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000), 0);
    const names = new Map(drafts.map((d) => [d.membershipId, d.personName]));
    const today = localParts(new Date(), branchTimeZone(branch)).day;
    return {
      weekStart,
      draftIds: drafts.map((d) => d.id),
      /** Taslakların o anki hâli; onayla geri gelir. */
      stamp: stampOf(drafts),
      shifts: drafts.length - skipped.length - openShifts,
      openShifts,
      people: [...published].map(([membershipId, list]) => ({ membershipId, personName: names.get(membershipId) ?? '', shifts: list.length, minutes: minutes(list) })).sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
      sources,
      skipped,
      warned,
      before: before.week.totals,
      /** Onaydan sonraki hafta; `GET /shifts/week-summary` ile aynı biçim. */
      after: after.week,
      /** Onaydan sonra da en az kişi sayısının altında kalan saatler. */
      gaps: after.gaps.items.filter((g) => g.kind === 'UNDER' && g.day >= today).map((g) => ({
        day: g.day,
        start: g.start,
        end: g.end,
        required: g.required,
        before: before.gaps.items.find((b) => b.kind === 'UNDER' && b.ruleId === g.ruleId && b.day === g.day)?.planned ?? g.required,
        planned: g.planned,
      })),
    };
  }

  /** Taslakları sırayla vardiyaya çevirir; engeli çıkan taslak nedeniyle taslakta kalır. Bildirim ve denetim kaydını çağıran yapar. */
  private async publish(tx: Tx, access: Access, branch: Branch, dto: ApproveShiftDraftsDto) {
    const { from, to } = range(dto);
    const drafts = await withNames(
      tx,
      await tx.shiftDraft.findMany({
        where: { branchId: branch.id, startsAt: { lt: to }, endsAt: { gt: from }, ...(dto.draftIds ? { id: { in: dto.draftIds } } : {}) },
        orderBy: { startsAt: 'asc' },
        take: MAX_DRAFTS,
      }),
    );
    if (dto.stamp && dto.stamp !== stampOf(drafts)) throw new ConflictException({ statusCode: 409, code: 'DRAFTS_CHANGED', message: 'Taslaklar bu arada değişti. Yenilenen özete bakıp yeniden onaylayın.' });
    const skipped: SkippedDraft[] = [];
    const published = new Map<string, { startsAt: Date; endsAt: Date }[]>();
    const warned: WarnedDraft[] = [];
    const sources: Partial<Record<ShiftSource, number>> = {};
    let openShifts = 0;
    const now = Date.now();
    await lockRows(tx, 'memberships', drafts.flatMap((d) => d.membershipId ?? []));
    for (const d of drafts) {
      const skip = (reason: string) =>
        skipped.push({ id: d.id, membershipId: d.membershipId, personName: d.personName, startsAt: d.startsAt, endsAt: d.endsAt, reason: replyText(reason) });
      if (!d.membershipId) {
        if (d.startsAt.getTime() <= now) {
          skip('Başlangıcı geçmiş atanmamış taslak açık vardiya olarak yayınlanamaz; kişi atayın ya da silin.');
          continue;
        }
        await tx.openShift.create({
          data: { accountId: access.accountId, branchId: branch.id, startsAt: d.startsAt, endsAt: d.endsAt, note: d.note, createdById: access.userId },
        });
        await tx.shiftDraft.delete({ where: { id: d.id } });
        openShifts++;
        if (d.source) sources[d.source] = (sources[d.source] ?? 0) + 1;
        continue;
      }
      const member = await tx.membership.findUnique({ where: { id: d.membershipId }, select: { status: true, shiftEnabled: true } });
      if (!member || member.status !== 'ACTIVE') {
        skip('Kişi artık etkin değil.');
        continue;
      }
      if (!member.shiftEnabled) {
        skip('Kişinin mesaisi kapalı.');
        continue;
      }
      if (!worksAt(await workplacesOf(tx, d.membershipId), branch.id)) {
        skip('Kişi artık bu şubede çalışmıyor.');
        continue;
      }
      // Daha önce onaylanan taslaklar da artık vardiya: aralarındaki çakışma burada yakalanır.
      const found = (await loadShiftIssues(tx, [{ membershipId: d.membershipId, name: d.personName }], d.startsAt, d.endsAt, branch, [], d.stationId)).get(d.membershipId)!;
      const blocks = blockingIssues(found.issues);
      if (blocks.length) {
        skip(blocks[0].message);
        continue;
      }
      const warns = warningIssues(found.issues);
      if (warns.length) warned.push({ id: d.id, membershipId: d.membershipId, personName: d.personName, startsAt: d.startsAt, endsAt: d.endsAt, issues: warns.map((x) => ({ kind: x.kind, severity: x.severity, message: replyText(x.message) })) });
      if (d.source) sources[d.source] = (sources[d.source] ?? 0) + 1;
      await tx.shift.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: d.membershipId,
          startsAt: d.startsAt,
          endsAt: d.endsAt,
          note: d.note,
          stationId: d.stationId,
          source: d.source,
          ...(d.source ? { proposedById: d.createdById, approvedById: access.userId } : {}),
          createdById: access.userId,
        },
      });
      await tx.shiftDraft.delete({ where: { id: d.id } });
      const list = published.get(d.membershipId) ?? [];
      list.push({ startsAt: d.startsAt, endsAt: d.endsAt });
      published.set(d.membershipId, list);
    }
    return { drafts, skipped, published, warned, openShifts, sources };
  }

  /**
   * Geçen haftayı (ya da herhangi bir haftayı) hedef haftaya taslak olarak
   * kopyalar. Kişinin hedef haftada aynı saatlerde vardiyası ya da taslağı
   * varsa, kişi artık şubede değilse ya da mesaisi kapalıysa satır atlanır.
   */
  async copyWeek(access: Access, dto: CopyWeekToDraftDto) {
    if (!isMonday(dto.fromWeek) || !isMonday(dto.weekStart)) throw new BadRequestException('Hafta Pazartesi günüyle başlamalı.');
    if (dto.fromWeek === dto.weekStart) throw new BadRequestException('Bir hafta kendi üzerine kopyalanamaz.');
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, dto.branchId);
      const tz = branchTimeZone(branch);
      const shifts = await tx.shift.findMany({
        where: { branchId: branch.id, startsAt: { gte: zonedInstant(dto.fromWeek, 0, tz), lt: zonedInstant(addDays(dto.fromWeek, 7), 0, tz) }, coversShiftId: null },
        include: { membership: { select: { user: { select: { fullName: true } } } } },
        orderBy: { startsAt: 'asc' },
        take: MAX_DRAFTS,
      });
      if (!shifts.length) throw new BadRequestException('Kopyalanacak haftada vardiya yok.');
      const shiftDays = Math.round((Date.parse(`${dto.weekStart}T00:00:00Z`) - Date.parse(`${dto.fromWeek}T00:00:00Z`)) / DAY);
      const skipped: SkippedDraft[] = [];
      let created = 0;
      const ok = new Map<string, boolean>();
      for (const s of shifts) {
        const local = localParts(s.startsAt, tz);
        const start = zonedInstant(addDays(local.day, shiftDays), local.minute, tz);
        const end = new Date(start.getTime() + (s.endsAt.getTime() - s.startsAt.getTime()));
        const skip = (reason: string) => skipped.push({ id: null, membershipId: s.membershipId, personName: s.membership.user.fullName, startsAt: start, endsAt: end, reason: replyText(reason) });
        if (!ok.has(s.membershipId)) {
          const m = await tx.membership.findUnique({ where: { id: s.membershipId }, select: { status: true, shiftEnabled: true } });
          ok.set(s.membershipId, !!m && m.status === 'ACTIVE' && m.shiftEnabled && worksAt(await workplacesOf(tx, s.membershipId), branch.id));
        }
        if (!ok.get(s.membershipId)) {
          skip('Kişi artık bu şubede vardiyaya yazılamıyor.');
          continue;
        }
        const overlap = { membershipId: s.membershipId, startsAt: { lt: end }, endsAt: { gt: start } };
        if (await tx.shift.findFirst({ where: overlap, select: { id: true } })) {
          skip('Bu saatlerde onaylı vardiyası var.');
          continue;
        }
        if (await tx.shiftDraft.findFirst({ where: overlap, select: { id: true } })) {
          skip('Bu saatlerde taslağı var.');
          continue;
        }
        await tx.shiftDraft.create({
          data: {
            accountId: access.accountId,
            branchId: branch.id,
            membershipId: s.membershipId,
            startsAt: start,
            endsAt: end,
            note: s.note,
            stationId: s.stationId,
            source: 'COPY',
            createdById: access.userId,
          },
        });
        created++;
      }
      return { created, skipped };
    });
  }
}

// ---------------------------------------------------------------------------
// Başka akışlardan ("Plan öner", şablon uygulama, hafta kopyalama) taslağa yazma
// ---------------------------------------------------------------------------

/** Taslağa yazılacak bir satır. `membershipId` boşsa atanmamış taslak yazılır. */
export interface DraftWriteRow {
  membershipId: string | null;
  personName?: string | null;
  startsAt: Date;
  endsAt: Date;
  note?: string | null;
  stationId?: string | null;
}

/** Yazılan taslak (geri alma için saklanır). */
export interface WrittenDraft {
  id: string;
  membershipId: string | null;
  personName: string;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  stationId: string | null;
}

/**
 * Satırları sırayla taslağa yazar; yazılamayanı hata atmadan nedeniyle döndürür.
 * Denetimler `create` ile aynıdır: kişi etkin, mesaisi açık ve şubede çalışıyor
 * olmalı; aynı saatte başka taslağı (bu çağrıda yazılanlar dahil) olmamalı;
 * onaylı vardiya çakışması, izin ya da Engelle kuralı olmamalı. İstasyon
 * işletmede yoksa satır atlanır. Kişisiz satır (`membershipId: null`) kişi
 * denetimi olmadan atanmamış taslak olarak yazılır. Bildirim göndermez; şube
 * yetkisini ve denetim kaydını çağıran yapar.
 */
export async function writeShiftDrafts(
  tx: Tx,
  access: Access,
  branch: Parameters<typeof loadShiftIssues>[4],
  rows: DraftWriteRow[],
  source: ShiftSource,
): Promise<{ created: WrittenDraft[]; skipped: SkippedDraft[]; warnings: number }> {
  const created: WrittenDraft[] = [];
  const skipped: SkippedDraft[] = [];
  let warnings = 0;
  const people = new Map<string, { ok: string | null; name: string }>();
  const stations = new Map<string, boolean>();
  for (const r of rows.slice(0, MAX_DRAFTS)) {
    if (!r.membershipId) {
      if (r.stationId && !stations.has(r.stationId)) {
        const s = await tx.station.findUnique({ where: { id: r.stationId }, select: { businessId: true, archivedAt: true } });
        stations.set(r.stationId, !!s && !s.archivedAt && s.businessId === branch.businessId);
      }
      if (r.stationId && !stations.get(r.stationId)) {
        skipped.push({ id: null, membershipId: null, personName: UNASSIGNED_NAME, startsAt: r.startsAt, endsAt: r.endsAt, reason: replyText('İstasyon bu işletmede bulunamadı.') });
        continue;
      }
      const d = await tx.shiftDraft.create({
        data: { accountId: access.accountId, branchId: branch.id, membershipId: null, startsAt: r.startsAt, endsAt: r.endsAt, note: r.note || null, stationId: r.stationId ?? null, source, createdById: access.userId },
        select: { id: true },
      });
      created.push({ id: d.id, membershipId: null, personName: UNASSIGNED_NAME, startsAt: r.startsAt, endsAt: r.endsAt, note: r.note || null, stationId: r.stationId ?? null });
      continue;
    }
    const membershipId: string = r.membershipId;
    if (!people.has(membershipId)) {
      const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { status: true, shiftEnabled: true, user: { select: { fullName: true } } } });
      const why = !m || m.status !== 'ACTIVE' ? 'Kişi artık etkin değil.' : !m.shiftEnabled ? 'Kişinin mesaisi kapalı.' : !worksAt(await workplacesOf(tx, membershipId), branch.id) ? 'Kişi bu şubede çalışmıyor.' : null;
      people.set(membershipId, { ok: why, name: m?.user.fullName ?? r.personName ?? '' });
    }
    const person = people.get(membershipId)!;
    const skip = (reason: string) => skipped.push({ id: null, membershipId: membershipId, personName: person.name, startsAt: r.startsAt, endsAt: r.endsAt, reason: replyText(reason) });
    if (person.ok) {
      skip(person.ok);
      continue;
    }
    if (r.stationId && !stations.has(r.stationId)) {
      const s = await tx.station.findUnique({ where: { id: r.stationId }, select: { businessId: true, archivedAt: true } });
      stations.set(r.stationId, !!s && !s.archivedAt && s.businessId === branch.businessId);
    }
    if (r.stationId && !stations.get(r.stationId)) {
      skip('İstasyon bu işletmede bulunamadı.');
      continue;
    }
    if (await tx.shiftDraft.findFirst({ where: { membershipId: membershipId, startsAt: { lt: r.endsAt }, endsAt: { gt: r.startsAt } }, select: { id: true } })) {
      skip('Bu saatlerde taslağı var.');
      continue;
    }
    const found = (await loadShiftIssues(tx, [{ membershipId: membershipId, name: person.name }], r.startsAt, r.endsAt, branch, [], r.stationId)).get(membershipId)!;
    const blocks = blockingIssues(found.issues);
    if (blocks.length) {
      skip(blocks[0].message);
      continue;
    }
    warnings += warningIssues(found.issues).length;
    const d = await tx.shiftDraft.create({
      data: {
        accountId: access.accountId,
        branchId: branch.id,
        membershipId: membershipId,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        note: r.note || null,
        stationId: r.stationId ?? null,
        source,
        createdById: access.userId,
      },
      select: { id: true },
    });
    created.push({ id: d.id, membershipId: membershipId, personName: person.name, startsAt: r.startsAt, endsAt: r.endsAt, note: r.note || null, stationId: r.stationId ?? null });
  }
  return { created, skipped, warnings };
}
