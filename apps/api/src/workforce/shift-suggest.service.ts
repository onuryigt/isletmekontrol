/**
 * Vardiya önerisi uçları (56. aşama): önizleme, uygulama ve tek adımda geri
 * alma. Öneri kural tabanlıdır (shift-suggest.ts) ve yapay zekâ modülüne
 * bağlı değildir; vardiya yönetimi yetkisi yeter.
 *
 * Önizleme hiçbir şey yazmaz. Uygulamada seçilen öneriler normal vardiya
 * olarak yazılır ve bir "öneri uygulaması" kaydı tutulur; kişilere bildirim
 * yalnızca istenirse gider (varsayılan: sessiz, taslak gibi). Geri alma o
 * kayıttaki vardiyalardan henüz başlamamış ve değişmemiş olanları siler.
 */
import { t } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type ShiftSuggestionRun } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRows } from '../db/row-lock';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { addDays, isoWeekday, localParts } from './availability';
import { loadSlots } from './availability.service';
import { DAY, parseDay } from './dates';
import { SuggestApplyDto, SuggestPreviewDto } from './phase56.dto';
import { businessLimitsOf, loadEffectiveLimits } from './planning-limits';
import { clockOf } from './planning-rules';
import { DraftWriteRow, SkippedDraft, writeShiftDrafts } from './shift-drafts.service';
import { blockingIssues, loadShiftIssues, warningIssues } from './shift-issues';
import { writtenBy } from './shift-source';
import { SuggestPerson, suggestionSummary, suggestWeek, unmetTargets } from './shift-suggest';
import { activeBranches, branchTimeZone, expandUnits, loadBranch } from './workplace';
import { replyText } from '../i18n/label-text';

/** Bir uygulamada en çok bu kadar vardiya. */
const MAX_APPLY = 400;

interface StoredItem {
  shiftId: string;
  membershipId: string;
  startsAt: string;
  endsAt: string;
  /** Yeniden açmak için; alan eklenmeden önceki kayıtta yoktur. */
  stationId?: string | null;
  label?: string | null;
}

/** Taslağa yazılan öneri kalemi (geri alma için). */
interface StoredDraft {
  draftId: string;
  membershipId: string | null;
  startsAt: string;
  endsAt: string;
  /** Yeniden açmak için; alan eklenmeden önceki kayıtta yoktur. */
  stationId?: string | null;
  label?: string | null;
}

type RunSummary = {
  target?: 'draft' | 'publish';
  items?: (StoredItem | StoredDraft)[];
  notified?: boolean;
  minutes?: number;
  warnings?: number;
  kept?: number;
  removed?: number;
  /** Yeniden açılan öneride önceki uygulama. */
  reopenedFrom?: string;
};

/** Bu kadar haftadan eski öneri yeniden açılmaz. */
const REOPEN_WEEKS = 8;
const isRecent = (createdAt: Date, now: Date) => createdAt.getTime() >= now.getTime() - REOPEN_WEEKS * 7 * DAY;

@Injectable()
export class ShiftSuggestService {
  /** Şimdiki an; testler değiştirebilir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private assertWeek(weekStart: string) {
    if (!parseDay(weekStart) || isoWeekday(weekStart) !== 1) throw new BadRequestException('Hafta Pazartesi günüyle başlamalı.');
  }

  private async plannerBranch(tx: Tx, access: Access, branchId: string) {
    const branch = await loadBranch(tx, branchId, { active: true });
    if (!access.coversBranch('SHIFT_MANAGE', branch)) throw new NotFoundException('Şube bulunamadı.');
    return branch;
  }

  /** Şubede çalışan, mesaisi açık aktif kişiler. */
  private async staff(tx: Tx, branchId: string) {
    const branches = await activeBranches(tx);
    const members = await tx.membership.findMany({
      where: { status: 'ACTIVE', shiftEnabled: true },
      select: { id: true, user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
    });
    return members.filter((m) => expandUnits(m.units, branches).branches.some((b) => b.id === branchId)).map((m) => ({ id: m.id, name: m.user.fullName }));
  }

  /** Öneriyi hesaplar (hiçbir şey yazmaz). */
  async preview(access: Access, dto: SuggestPreviewDto) {
    this.assertWeek(dto.weekStart);
    return this.db.run(access, async (tx) => {
      const branch = await this.plannerBranch(tx, access, dto.branchId);
      const tz = branchTimeZone(branch);
      const staff = await this.staff(tx, branch.id);
      const ids = staff.map((s) => s.id);
      const weekFrom = new Date(`${dto.weekStart}T00:00:00.000Z`);
      const windowFrom = new Date(weekFrom.getTime() - 9 * DAY);
      const windowTo = new Date(weekFrom.getTime() + 16 * DAY);
      const business = await businessLimitsOf(tx, branch.businessId);
      const [limits, quickShifts, staffing, shifts, leaves, slots, stations] = await Promise.all([
        loadEffectiveLimits(tx, ids, business),
        tx.quickShift.findMany({ where: { businessId: branch.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.staffingRule.findMany({ where: { branchId: branch.id, archivedAt: null } }),
        ids.length
          ? tx.shift.findMany({ where: { membershipId: { in: ids }, startsAt: { gte: windowFrom, lt: windowTo } }, select: { membershipId: true, branchId: true, startsAt: true, endsAt: true } })
          : [],
        ids.length
          ? tx.leaveRequest.findMany({
              where: { membershipId: { in: ids }, status: 'APPROVED', startDate: { lte: new Date(weekFrom.getTime() + 8 * DAY) }, endDate: { gte: new Date(weekFrom.getTime() - DAY) } },
              select: { membershipId: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
            })
          : [],
        loadSlots(tx, ids, addDays(dto.weekStart, -1), addDays(dto.weekStart, 8)),
        tx.station.findMany({ where: { businessId: branch.businessId }, select: { id: true, name: true } }),
      ]);
      const weekTo = new Date(weekFrom.getTime() + 8 * DAY);
      const branchShifts = await tx.shift.findMany({
        where: { branchId: branch.id, startsAt: { gte: new Date(weekFrom.getTime() - DAY), lt: weekTo } },
        select: { membershipId: true, startsAt: true, endsAt: true },
      });
      const people: SuggestPerson[] = staff.map((s) => ({
        membershipId: s.id,
        name: s.name,
        limits: limits.get(s.id)!,
        shifts: shifts.filter((x) => x.membershipId === s.id),
        leaves: leaves.filter((l) => l.membershipId === s.id),
        availability: (slots.get(s.id) ?? []) as SuggestPerson['availability'],
      }));
      const result = suggestWeek({
        weekStart: dto.weekStart,
        timeZone: tz,
        slots: quickShifts.map((q) => ({ quickShiftId: q.id, name: q.name, startMinute: q.startMinute, endMinute: q.endMinute, stationId: q.stationId })),
        staffing,
        people,
        branchShifts,
        stationNames: new Map(stations.map((s) => [s.id, s.name])),
        fillTargets: dto.fillTargets,
        now: this.now(),
      });
      const local = (d: Date) => localParts(d, tz);
      return {
        branchId: branch.id,
        branchName: branch.name,
        weekStart: dto.weekStart,
        timeZone: tz,
        summary: suggestionSummary(result, quickShifts.length),
        counts: {
          items: result.items.length,
          minutes: result.items.reduce((a, i) => a + i.minutes, 0),
          people: new Set(result.items.map((i) => i.membershipId)).size,
          uncovered: result.uncovered.length,
          staffingRules: staffing.length,
          quickShifts: quickShifts.length,
          staff: staff.length,
          /** Öneriyle de haftalık hedefi dolmayan kişi. */
          unmetTargets: unmetTargets(result),
        },
        items: result.items.map((i) => ({
          ...i,
          startsAt: i.startsAt.toISOString(),
          endsAt: i.endsAt.toISOString(),
          start: clockOf(local(i.startsAt).minute),
          end: clockOf(local(i.endsAt).minute),
        })),
        uncovered: result.uncovered,
        people: result.people,
        skipped: result.skipped,
      };
    });
  }

  /** Seçilen önerileri vardiya olarak (ya da `target: 'draft'` ile taslağa) yazar. */
  async apply(access: Access, dto: SuggestApplyDto) {
    this.assertWeek(dto.weekStart);
    if (!dto.items.length) throw new BadRequestException('Uygulanacak öneri seçilmedi.');
    if (dto.items.length > MAX_APPLY) throw new BadRequestException(tmsg('Bir seferde en çok {adet} vardiya uygulanabilir.', { adet: MAX_APPLY }));
    if (dto.target === 'draft') return this.applyToDraft(access, dto);
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const branch = await this.plannerBranch(tx, access, dto.branchId);
      const tz = branchTimeZone(branch);
      const staff = new Map((await this.staff(tx, branch.id)).map((s) => [s.id, s.name]));
      const weekFrom = new Date(`${dto.weekStart}T00:00:00.000Z`);
      const lastDay = addDays(dto.weekStart, 6);
      const stored: StoredItem[] = [];
      const warnings: { membershipId: string; personName: string; message: string }[] = [];
      await lockRows(tx, 'memberships', dto.items.map((i) => i.membershipId));
      for (const item of dto.items) {
        const startsAt = new Date(item.startsAt);
        const endsAt = new Date(item.endsAt);
        const name = staff.get(item.membershipId);
        if (!name) throw new BadRequestException('Önerideki kişilerden biri bu şubede çalışmıyor ya da mesaisi kapalı.');
        if (endsAt <= startsAt || endsAt.getTime() - startsAt.getTime() > DAY) throw new BadRequestException('Vardiya saatleri geçersiz.');
        if (startsAt <= now) throw new BadRequestException('Geçmiş bir saate vardiya önerisi uygulanamaz.');
        const day = localParts(startsAt, tz).day;
        if (day < dto.weekStart || day > lastDay || startsAt < new Date(weekFrom.getTime() - DAY)) throw new BadRequestException('Önerilerden biri seçilen haftanın dışında.');
        if (item.stationId) {
          const st = await tx.station.findFirst({ where: { id: item.stationId, businessId: branch.businessId }, select: { id: true } });
          if (!st) throw new BadRequestException('Önerideki istasyon bulunamadı.');
        }
        const issues = (await loadShiftIssues(tx, [{ membershipId: item.membershipId, name }], startsAt, endsAt, branch, [], item.stationId)).get(item.membershipId)!.issues;
        const blocks = blockingIssues(issues);
        if (blocks.length) {
          throw new ConflictException({ statusCode: 409, code: 'SUGGESTION_CONFLICT', message: tmsg('Öneri uygulanamadı: {neden} Önizlemeyi yenileyin.', { neden: blocks[0].message }), issues: blocks });
        }
        for (const w of warningIssues(issues)) warnings.push({ membershipId: item.membershipId, personName: name, message: w.message });
        const shift = await tx.shift.create({
          data: {
            accountId: access.accountId,
            branchId: branch.id,
            membershipId: item.membershipId,
            startsAt,
            endsAt,
            stationId: item.stationId ?? null,
            note: item.label?.trim() || null,
            ...writtenBy('SUGGESTION', access.userId),
            createdById: access.userId,
          },
          select: { id: true },
        });
        stored.push({ shiftId: shift.id, membershipId: item.membershipId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), stationId: item.stationId ?? null, label: item.label?.trim() || null });
      }
      const minutes = stored.reduce((a, s) => a + Math.round((new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 60_000), 0);
      const run = await tx.shiftSuggestionRun.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          weekStart: weekFrom,
          shiftIds: stored.map((s) => s.shiftId),
          summary: { items: stored, minutes, notified: !!dto.notify, warnings: warnings.length } as unknown as Prisma.InputJsonValue,
          createdById: access.userId,
        },
      });
      await audit(tx, access, {
        action: 'shift_suggestion.applied',
        entityType: 'SHIFT_SUGGESTION',
        entityId: run.id,
        meta: { branchId: branch.id, weekStart: dto.weekStart, shifts: stored.length, minutes, notified: !!dto.notify },
      });
      if (dto.notify) {
        const byPerson = new Map<string, StoredItem[]>();
        for (const s of stored) byPerson.set(s.membershipId, [...(byPerson.get(s.membershipId) ?? []), s]);
        for (const [membershipId, list] of byPerson) {
          await this.notifications.notifyLocalized(tx, access.accountId, {
            kind: 'SHIFT_ASSIGNED',
            title: (lang) => list.length === 1 ? t(lang, 'Yeni vardiya') : t(lang, '{adet} yeni vardiya', { adet: list.length }),
            body: `${list.map((i) => formatShiftRange(new Date(i.startsAt), new Date(i.endsAt), tz)).slice(0, 3).join(', ')}${list.length > 3 ? '…' : ''} · ${branch.name}`,
            entityType: 'SHIFT',
            entityId: null,
            branchId: branch.id,
            recipients: [membershipId],
            exclude: access.membershipId,
          });
        }
      } else {
        // "Bildirim gönderme" seçildi: zil çalmaz, açık vardiya ekranı tazelenir.
        this.notifications.signal('SHIFTS', stored.map((s) => s.membershipId));
      }
      return { id: run.id, created: stored.length, minutes, notified: !!dto.notify, warnings: warnings.slice(0, 20), warningCount: warnings.length };
    });
  }

  /**
   * Seçilen önerileri taslağa yazar: yayınlanmaz, kimseye bildirim gitmez.
   * Biçimce bozuk öneri (saat, hafta dışı) isteği reddeder; saati geçmiş,
   * çakışan, izinli, mesaisi kapalı ya da şubeden ayrılmış kişinin satırı
   * atlanır ve nedeniyle döner. En az bir taslak yazılırsa bir uygulama kaydı
   * tutulur; geri almak o taslaklardan hâlâ duran ve değişmemiş olanları siler.
   */
  private async applyToDraft(access: Access, dto: SuggestApplyDto) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const branch = await this.plannerBranch(tx, access, dto.branchId);
      const tz = branchTimeZone(branch);
      const weekFrom = new Date(`${dto.weekStart}T00:00:00.000Z`);
      const lastDay = addDays(dto.weekStart, 6);
      const rows: DraftWriteRow[] = [];
      const early: SkippedDraft[] = [];
      for (const item of dto.items) {
        const startsAt = new Date(item.startsAt);
        const endsAt = new Date(item.endsAt);
        if (endsAt <= startsAt || endsAt.getTime() - startsAt.getTime() > DAY) throw new BadRequestException('Vardiya saatleri geçersiz.');
        const day = localParts(startsAt, tz).day;
        if (day < dto.weekStart || day > lastDay || startsAt < new Date(weekFrom.getTime() - DAY)) throw new BadRequestException('Önerilerden biri seçilen haftanın dışında.');
        if (startsAt <= now) {
          early.push({ id: null, membershipId: item.membershipId, personName: '', startsAt, endsAt, reason: 'Saati geçti.' });
          continue;
        }
        rows.push({ membershipId: item.membershipId, startsAt, endsAt, stationId: item.stationId ?? null, note: item.label?.trim() || null });
      }
      return this.writeRun(tx, access, branch, dto.weekStart, rows, early);
    });
  }

  /** Satırları taslağa yazar; en az biri yazıldıysa geri alınabilir bir uygulama kaydı tutar. */
  private async writeRun(tx: Tx, access: Access, branch: Awaited<ReturnType<typeof loadBranch>>, weekStart: string, rows: DraftWriteRow[], early: SkippedDraft[], reopenedFrom?: string) {
    const written = await writeShiftDrafts(tx, access, branch, rows, 'SUGGESTION');
    const skipped = [...early, ...written.skipped].map((s) => ({ ...s, reason: replyText(s.reason) }));
    const minutes = written.created.reduce((a, d) => a + Math.round((d.endsAt.getTime() - d.startsAt.getTime()) / 60_000), 0);
    let runId: string | null = null;
    if (written.created.length) {
      const items: StoredDraft[] = written.created.map((d) => ({
        draftId: d.id,
        membershipId: d.membershipId,
        startsAt: d.startsAt.toISOString(),
        endsAt: d.endsAt.toISOString(),
        stationId: d.stationId,
        label: d.note,
      }));
      const run = await tx.shiftSuggestionRun.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          weekStart: new Date(`${weekStart}T00:00:00.000Z`),
          shiftIds: [],
          summary: {
            target: 'draft',
            items,
            minutes,
            notified: false,
            warnings: written.warnings,
            skipped: skipped.length,
            ...(reopenedFrom ? { reopenedFrom } : {}),
          } as unknown as Prisma.InputJsonValue,
          createdById: access.userId,
        },
      });
      runId = run.id;
    }
    await audit(tx, access, {
      action: reopenedFrom ? 'shift_suggestion.reopened' : 'shift_suggestion.drafted',
      entityType: runId ? 'SHIFT_SUGGESTION' : 'Branch',
      entityId: runId ?? branch.id,
      meta: { branchId: branch.id, weekStart, drafts: written.created.length, skipped: skipped.length, minutes, ...(reopenedFrom ? { reopenedFrom } : {}) },
    });
    return {
      id: runId,
      target: 'draft' as const,
      created: written.created.length,
      minutes,
      notified: false,
      warnings: [],
      warningCount: written.warnings,
      skipped: skipped.slice(0, 100),
      skippedCount: skipped.length,
    };
  }

  /**
   * Son 8 haftada uygulanmış bir öneriyi yeniden taslağa açar. Saati geçmiş ya
   * da bugün artık yazılamayan (izin, çakışma, ayrılan kişi, kapanan istasyon)
   * hücre dışarıda kalır ve nedeniyle döner; önceki kayıt değişmez.
   */
  async reopen(access: Access, id: string) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const run = await tx.shiftSuggestionRun.findUnique({ where: { id } });
      if (!run) throw new NotFoundException('Öneri uygulaması bulunamadı.');
      const branch = await this.plannerBranch(tx, access, run.branchId);
      if (!isRecent(run.createdAt, now)) {
        throw new ConflictException({ statusCode: 409, code: 'SUGGESTION_TOO_OLD', message: tmsg('Yalnız son {hafta} haftanın önerisi yeniden açılabilir.', { hafta: REOPEN_WEEKS }) });
      }
      const items = await this.reopenItems(tx, run.summary as unknown as RunSummary);
      const people = [...new Set(items.flatMap((i) => i.membershipId ?? []))];
      await lockRows(tx, 'memberships', people);
      const names = new Map((await tx.membership.findMany({ where: { id: { in: people } }, select: { id: true, user: { select: { fullName: true } } } })).map((m) => [m.id, m.user.fullName]));
      const rows: DraftWriteRow[] = [];
      const early: SkippedDraft[] = [];
      for (const i of items) {
        const startsAt = new Date(i.startsAt);
        const endsAt = new Date(i.endsAt);
        if (startsAt <= now) early.push({ id: null, membershipId: i.membershipId, personName: names.get(i.membershipId ?? '') ?? '', startsAt, endsAt, reason: 'Saati geçti.' });
        else rows.push({ membershipId: i.membershipId, startsAt, endsAt, stationId: i.stationId ?? null, note: i.label ?? null });
      }
      return { ...(await this.writeRun(tx, access, branch, run.weekStart.toISOString().slice(0, 10), rows, early, id)), reopenedFrom: id };
    });
  }

  /** İstasyon ve etiket eski kayıtta tutulmuyordu; hâlâ duran vardiyadan ya da taslaktan tamamlanır. */
  private async reopenItems(tx: Tx, summary: RunSummary) {
    const items = (summary.items ?? []).map((i) => ({ ...i, sourceId: 'draftId' in i ? i.draftId : i.shiftId }));
    const bare = items.filter((i) => i.stationId === undefined).map((i) => i.sourceId);
    if (!bare.length) return items;
    const query = { where: { id: { in: bare } }, select: { id: true, stationId: true, note: true } };
    const left = new Map((summary.target === 'draft' ? await tx.shiftDraft.findMany(query) : await tx.shift.findMany(query)).map((x) => [x.id, x]));
    return items.map((i) => (i.stationId === undefined ? { ...i, stationId: left.get(i.sourceId)?.stationId ?? null, label: left.get(i.sourceId)?.note ?? null } : i));
  }

  /** Şubenin (ve haftanın) öneri uygulamaları, yeniden eskiye. */
  async runs(access: Access, branchId: string, weekStart?: string) {
    if (weekStart) this.assertWeek(weekStart);
    const now = this.now();
    return this.db.run(access, async (tx) => {
      await this.plannerBranch(tx, access, branchId);
      const rows = await tx.shiftSuggestionRun.findMany({
        where: { branchId, ...(weekStart ? { weekStart: new Date(`${weekStart}T00:00:00.000Z`) } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
      });
      // Geri alınabilir öneri son 20 kaydın gerisinde kaldıysa da listede görünür.
      const weeks = weekStart ? [new Date(`${weekStart}T00:00:00.000Z`).getTime()] : rows.map((r) => r.weekStart.getTime());
      const latest = new Set<string>();
      for (const week of new Set(weeks)) {
        const run = await this.undoable(tx, branchId, new Date(week), now);
        if (!run) continue;
        latest.add(run.id);
        if (!rows.some((r) => r.id === run.id)) rows.push(run);
      }
      rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const userIds = [...new Set(rows.flatMap((r) => [r.createdById, r.undoneById].filter((x): x is string => !!x)))];
      const users = userIds.length ? await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [];
      const nameOf = new Map(users.map((u) => [u.id, u.fullName]));
      return rows.map((r) => {
        const s = r.summary as unknown as RunSummary;
        const draft = s.target === 'draft';
        return {
          id: r.id,
          weekStart: r.weekStart.toISOString().slice(0, 10),
          status: r.status,
          /** draft: öneriler taslağa yazıldı (yayınlanmadı). */
          target: draft ? ('draft' as const) : ('publish' as const),
          shiftCount: draft ? (s.items?.length ?? 0) : r.shiftIds.length,
          minutes: s.minutes ?? 0,
          notified: !!s.notified,
          removed: s.removed ?? null,
          kept: s.kept ?? null,
          createdAt: r.createdAt,
          createdByName: nameOf.get(r.createdById) ?? null,
          undoneAt: r.undoneAt,
          undoneByName: r.undoneById ? (nameOf.get(r.undoneById) ?? null) : null,
          /** Tek adımda geri alma: yalnızca haftanın geri alınacak vardiyası kalan en son önerisi. */
          canUndo: latest.has(r.id),
          /** Son 8 haftanın önerisi ve en az bir hücresi ileride: yeniden taslağa açılabilir. */
          canReopen: isRecent(r.createdAt, now) && (s.items ?? []).some((i) => new Date(i.startsAt) > now),
        };
      });
    });
  }

  /** Önerinin hâlâ duran ve değişmemiş kalemleri; yayınlanmış vardiya başladıysa geri alınmaz. */
  private async removable(tx: Tx, run: ShiftSuggestionRun, now: Date) {
    const s = run.summary as unknown as RunSummary;
    const items = (s.items ?? []).map((i) => ({ ...i, sourceId: 'draftId' in i ? i.draftId : i.shiftId }));
    if (!items.length) return [];
    const query = { where: { id: { in: items.map((i) => i.sourceId) } }, select: { id: true, membershipId: true, startsAt: true, endsAt: true } };
    const left = new Map((s.target === 'draft' ? await tx.shiftDraft.findMany(query) : await tx.shift.findMany(query)).map((x) => [x.id, x]));
    return items.filter((i) => {
      const x = left.get(i.sourceId);
      return !!x && x.membershipId === i.membershipId && x.startsAt.toISOString() === i.startsAt && x.endsAt.toISOString() === i.endsAt && (s.target === 'draft' || x.startsAt > now);
    });
  }

  /** Haftada geri alınacak vardiyası kalan en yeni öneri; liste ve geri alma aynı kuralı kullanır. Boşalmış öneri öncekini kilitlemez. */
  private async undoable(tx: Tx, branchId: string, weekStart: Date, now: Date) {
    const take = 20;
    for (let skip = 0; ; skip += take) {
      const runs = await tx.shiftSuggestionRun.findMany({ where: { branchId, weekStart, status: 'APPLIED' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take });
      for (const run of runs) if ((await this.removable(tx, run, now)).length) return run;
      if (runs.length < take) return null;
    }
  }

  /** Son uygulanan öneriyi geri alır: başlamamış ve değişmemiş vardiyaları siler. */
  async undo(access: Access, id: string) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const run = await tx.shiftSuggestionRun.findUnique({ where: { id } });
      if (!run) throw new NotFoundException('Öneri uygulaması bulunamadı.');
      const branch = await this.plannerBranch(tx, access, run.branchId);
      if (run.status !== 'APPLIED') throw new ConflictException('Bu öneri zaten geri alınmış.');
      const removable = await this.removable(tx, run, now);
      if (!removable.length) throw new ConflictException('Geri alınacak vardiya kalmadı.');
      if ((await this.undoable(tx, run.branchId, run.weekStart, now))?.id !== id) throw new ConflictException('Yalnızca en son uygulanan öneri geri alınabilir.');
      const summary = run.summary as unknown as RunSummary;
      if (summary.target === 'draft') {
        // Taslağa yazılmış öneri: hâlâ duran ve değişmemiş taslaklar silinir. Onaylanıp
        // yayınlanmış ya da elle değiştirilmiş taslaklar yerinde kalır; bildirim yoktur.
        await tx.shiftDraft.deleteMany({ where: { id: { in: removable.map((i) => i.sourceId) } } });
        const kept = (summary.items ?? []).length - removable.length;
        await tx.shiftSuggestionRun.update({
          where: { id },
          data: { status: 'UNDONE', undoneAt: now, undoneById: access.userId, summary: { ...summary, removed: removable.length, kept } as unknown as Prisma.InputJsonValue },
        });
        await audit(tx, access, { action: 'shift_suggestion.undone', entityType: 'SHIFT_SUGGESTION', entityId: id, meta: { branchId: run.branchId, target: 'draft', removed: removable.length, kept } });
        return { id, removed: removable.length, kept };
      }
      await tx.shift.deleteMany({ where: { id: { in: removable.map((i) => i.sourceId) } } });
      const kept = (summary.items ?? []).length - removable.length;
      await tx.shiftSuggestionRun.update({
        where: { id },
        data: { status: 'UNDONE', undoneAt: now, undoneById: access.userId, summary: { ...summary, removed: removable.length, kept } as unknown as Prisma.InputJsonValue },
      });
      await audit(tx, access, { action: 'shift_suggestion.undone', entityType: 'SHIFT_SUGGESTION', entityId: id, meta: { branchId: run.branchId, removed: removable.length, kept } });
      if (summary.notified) {
        const tz = branchTimeZone(branch);
        const byPerson = new Map<string, typeof removable>();
        for (const s of removable) if (s.membershipId) byPerson.set(s.membershipId, [...(byPerson.get(s.membershipId) ?? []), s]);
        for (const [membershipId, list] of byPerson) {
          await this.notifications.notifyLocalized(tx, access.accountId, {
            kind: 'SHIFT_CANCELLED',
            title: (lang) => list.length === 1 ? t(lang, 'Vardiyanız kaldırıldı') : t(lang, '{adet} vardiyanız kaldırıldı', { adet: list.length }),
            body: `${list.map((e) => formatShiftRange(new Date(e.startsAt), new Date(e.endsAt), tz)).slice(0, 3).join(', ')}${list.length > 3 ? '…' : ''} · ${branch.name}`,
            entityType: 'SHIFT',
            entityId: null,
            branchId: branch.id,
            recipients: [membershipId],
            exclude: access.membershipId,
          });
        }
      } else {
        this.notifications.signal('SHIFTS', removable.flatMap((s) => s.membershipId ?? []));
      }
      return { id, removed: removable.length, kept };
    });
  }
}
