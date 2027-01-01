import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { t } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRows } from '../db/row-lock';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { openShiftAudience } from '../notifications/recipients';
import { addDays, AvailabilityCheck, checkAvailability, formatClock, localParts } from './availability';
import { loadSlots, needsConfirmation } from './availability.service';
import { DAY, parseDay } from './dates';
import { businessLimitsOf, loadEffectiveLimits } from './planning-limits';
import { DraftWriteRow, writeShiftDrafts } from './shift-drafts.service';
import { hoursText, plannedWeekMinutes, weekOf } from './shift-issues';
import { ApplyShiftTemplateDto, CopyShiftWeekDto, CreateShiftTemplateDto, ShiftTemplateFromHistoryDto, ShiftTemplateFromWeekDto, ShiftTemplateQueryDto, UpdateShiftTemplateDto } from './dto';
import {
  expandTemplate,
  historyThreshold,
  isMonday,
  MAX_WEEKS_AHEAD,
  mondayOf,
  normalizeSlots,
  SlotError,
  SlotInput,
  slotsFromHistory,
  slotsFromShifts,
  TemplateSlot,
} from './shift-template';
import { writtenBy } from './shift-source';
import { activeBranches, assertCoversBranch, branchFilter, branchTimeZone, expandUnits, loadBranch, visibility } from './workplace';
import { escapeLike } from '../db/tr-search';
import { replyMessage, replyText } from '../i18n/label-text';

/** Bir şubede en fazla bu kadar şablon. */
const MAX_TEMPLATES_PER_BRANCH = 20;

const BRANCH_SELECT = {
  id: true,
  name: true,
  businessId: true,
  timezone: true,
  archivedAt: true,
  business: { select: { name: true, timezone: true, archivedAt: true } },
} as const;

const INCLUDE = {
  branch: { select: BRANCH_SELECT },
  slots: {
    include: { membership: { select: { id: true, status: true, user: { select: { fullName: true } } } } },
    orderBy: { position: 'asc' as const },
  },
} as const;

type TemplateRow = Prisma.ShiftTemplateGetPayload<{ include: typeof INCLUDE }>;

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function slotRows(t: TemplateRow): TemplateSlot[] {
  return t.slots.map((s) => ({
    weekday: s.weekday,
    startMinute: s.startMinute,
    endMinute: s.endMinute,
    headcount: s.headcount,
    label: s.label,
    membershipId: s.membershipId,
  }));
}

function badSlots(fn: () => TemplateSlot[]): TemplateSlot[] {
  try {
    return fn();
  } catch (e) {
    if (e instanceof SlotError) throw new BadRequestException(e.message);
    throw e;
  }
}

/** Önizleme/uygulama kalemi: şablonun bir kişilik satırı ve bu haftaya ne olacağı. */
export interface PlanItem {
  day: string;
  weekday: number;
  startsAt: Date;
  endsAt: Date;
  label: string | null;
  membershipId: string | null;
  personName: string | null;
  /** SHIFT: kişiye vardiya yazılır. OPEN: açık vardiya yayınlanır. SKIP: bir şey yapılmaz. */
  action: 'SHIFT' | 'OPEN' | 'SKIP';
  /** Kişili satır açık vardiyaya döndüyse ya da atlandıysa nedeni. */
  reason: string | null;
  availability: AvailabilityCheck | null;
}

export interface PlanExisting {
  id: string;
  membershipId: string;
  personName: string;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  action: 'KEEP' | 'REMOVE';
  /** Temizleyip yeniden kurarken neden korunduğu. */
  protectedReason: string | null;
}

export interface PlanOpen {
  id: string;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  applicantCount: number;
  action: 'KEEP' | 'CANCEL';
}

export interface TemplatePlan {
  /** Geçen haftayı kopyalarken null. */
  templateId: string | null;
  templateName: string;
  /** Kopyalamada kaynak haftanın Pazartesisi. */
  fromWeek?: string;
  branchId: string;
  branchName: string;
  weekStart: string;
  mode: 'ADD' | 'REPLACE';
  items: PlanItem[];
  existing: PlanExisting[];
  existingOpen: PlanOpen[];
  counts: { shifts: number; openShifts: number; skipped: number; removed: number; kept: number; cancelledOpen: number; warnings: number };
  /** Uygun olmadığını bildiren birine vardiya yazılacaksa true: uygulamak için onay gerekir. */
  needsConfirmation: boolean;
}

/** Kayıtlı şablondan mı, başka haftanın kopyasından mı. */
const planSource = (plan: TemplatePlan) => (plan.templateId ? 'TEMPLATE' : 'COPY');

type PlanBranch = TemplateRow['branch'];

/** Plan kaynağı: kayıtlı şablon ya da başka bir haftanın vardiyaları. */
interface PlanSource {
  id: string | null;
  name: string;
  branch: PlanBranch;
  slots: TemplateSlot[];
  names: Map<string, string>;
  fromWeek?: string;
}

type ExistingShift = {
  id: string;
  membershipId: string;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  membership: { user: { fullName: string } };
  openShift: { id: string } | null;
  changeRequests: { status: string }[];
  swapRequests: { status: string }[];
};

const ACTIVE_REQUEST = ['PENDING_PEER', 'PENDING'];

/** Taslağa yazarken yazılamayan satır ve nedeni (kişisiz satırda kişi yoktur). */
export interface DraftPlanSkip {
  membershipId: string | null;
  personName: string | null;
  startsAt: Date;
  endsAt: Date;
  reason: string;
}

function assertDraftMode(dto: ApplyShiftTemplateDto) {
  if (dto.target === 'draft' && dto.mode === 'REPLACE') {
    throw new BadRequestException('Taslağa yazarken haftadaki vardiyalar silinmez; "Üzerine ekle"yi seçin.');
  }
}

/**
 * Vardiya şablonları (32. aşama). Yönetici (SHIFT_MANAGE) bir şube için bir
 * ya da birkaç haftalık şablon kaydeder ve bir haftaya uygular. Kişili
 * satırlar o kişiye vardiya olarak yazılır, kişisiz satırlar açık vardiya
 * (25. aşama) olarak yayınlanır. Çakışma ve müsaitlik kuralları vardiya
 * planındakiyle aynıdır.
 */
@Injectable()
export class ShiftTemplatesService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Şablonlar
  // ---------------------------------------------------------------------------

  private view(access: Access, t: TemplateRow) {
    const slots = t.slots.map((s) => ({
      id: s.id,
      weekday: s.weekday,
      start: formatClock(s.startMinute),
      end: formatClock(s.endMinute),
      overnight: s.endMinute <= s.startMinute,
      headcount: s.headcount,
      label: s.label,
      membershipId: s.membershipId,
      personName: s.membership?.user.fullName ?? null,
      personActive: s.membership ? s.membership.status === 'ACTIVE' : null,
    }));
    const minutes = t.slots.reduce((sum, s) => sum + s.headcount * (s.endMinute > s.startMinute ? s.endMinute - s.startMinute : s.endMinute + 1440 - s.startMinute), 0);
    return {
      id: t.id,
      branchId: t.branchId,
      branchName: t.branch.name,
      name: t.name,
      note: t.note,
      slots,
      shiftCount: t.slots.reduce((n, s) => n + s.headcount, 0),
      openCount: t.slots.filter((s) => !s.membershipId).reduce((n, s) => n + s.headcount, 0),
      totalHours: Math.round((minutes / 60) * 10) / 10,
      lastAppliedWeek: day(t.lastAppliedWeek),
      lastAppliedAt: t.lastAppliedAt,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      canManage: access.coversBranch('SHIFT_MANAGE', { id: t.branchId, businessId: t.branch.businessId }),
    };
  }

  async list(access: Access, q: ShiftTemplateQueryDto) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'SHIFT_MANAGE');
      if (vis.kind !== 'branches') return [];
      const rows = await tx.shiftTemplate.findMany({
        where: { AND: [branchFilter(vis) ?? {}, q.branchId ? { branchId: q.branchId } : {}] },
        include: INCLUDE,
        orderBy: [{ name: 'asc' }],
        take: 500,
      });
      return rows.map((r) => this.view(access, r));
    });
  }

  private async one(tx: Tx, access: Access, id: string): Promise<TemplateRow> {
    const t = await tx.shiftTemplate.findUnique({ where: { id }, include: INCLUDE });
    if (!t || !access.coversBranch('SHIFT_MANAGE', { id: t.branchId, businessId: t.branch.businessId })) {
      throw new NotFoundException('Vardiya şablonu bulunamadı.');
    }
    return t;
  }

  /** Kişili satırlardaki kişiler aktif olmalı ve şubede çalışmalı. */
  private async assertPeople(tx: Tx, slots: TemplateSlot[], branchId: string) {
    const ids = [...new Set(slots.map((s) => s.membershipId).filter((x): x is string => !!x))];
    if (!ids.length) return;
    const staff = await this.branchStaff(tx, branchId);
    const members = await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, shiftEnabled: true, user: { select: { fullName: true } } } });
    for (const id of ids) {
      const m = members.find((x) => x.id === id);
      if (!m || m.status !== 'ACTIVE') throw new BadRequestException('Şablondaki kişilerden biri bulunamadı.');
      if (!m.shiftEnabled) throw new BadRequestException(tmsg('{ad} için mesai kapalı. Vardiya yazmak için kişi kartından mesaiyi açın.', { ad: m.user.fullName }));
      if (!staff.has(id)) throw new BadRequestException(tmsg('{ad} bu şubede çalışmıyor.', { ad: m.user.fullName }));
    }
  }

  /** Şubede çalışan, mesaisi açık aktif kişiler (üyelik kimlikleri). */
  private async branchStaff(tx: Tx, branchId: string): Promise<Set<string>> {
    const branches = await activeBranches(tx);
    const members = await tx.membership.findMany({ where: { status: 'ACTIVE', shiftEnabled: true }, select: { id: true, units: { select: { businessId: true, branchId: true } } } });
    return new Set(members.filter((m) => expandUnits(m.units, branches).branches.some((b) => b.id === branchId)).map((m) => m.id));
  }

  private slotData(accountId: string, slots: TemplateSlot[]) {
    return slots.map((s, position) => ({
      accountId,
      weekday: s.weekday,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
      headcount: s.headcount,
      label: s.label,
      membershipId: s.membershipId,
      position,
    }));
  }

  private async assertNameFree(tx: Tx, branchId: string, name: string, exceptId?: string) {
    const clash = await tx.shiftTemplate.findFirst({ where: { branchId, name: { equals: escapeLike(name), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (clash) throw new ConflictException('Bu şubede aynı adla bir şablon var.');
  }

  private async createRow(tx: Tx, access: Access, branchId: string, name: string, note: string | null, slots: TemplateSlot[]) {
    await this.assertNameFree(tx, branchId, name);
    const count = await tx.shiftTemplate.count({ where: { branchId } });
    if (count >= MAX_TEMPLATES_PER_BRANCH) throw new BadRequestException(tmsg('Bir şubede en fazla {adet} şablon olabilir.', { adet: MAX_TEMPLATES_PER_BRANCH }));
    const created = await tx.shiftTemplate.create({
      data: {
        accountId: access.accountId,
        branchId,
        name,
        note,
        createdById: access.userId,
      },
    });
    if (slots.length) await tx.shiftTemplateSlot.createMany({ data: this.slotData(access.accountId, slots).map((s) => ({ ...s, templateId: created.id })) });
    const t = await tx.shiftTemplate.findUniqueOrThrow({ where: { id: created.id }, include: INCLUDE });
    await audit(tx, access, {
      action: 'shift_template.created',
      entityType: 'ShiftTemplate',
      entityId: t.id,
      meta: { name, branchId, slots: slots.length },
    });
    return t;
  }

  async create(access: Access, dto: CreateShiftTemplateDto) {
    const slots = badSlots(() => normalizeSlots(dto.slots as SlotInput[]));
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
      await this.assertPeople(tx, slots, branch.id);
      const t = await this.createRow(tx, access, branch.id, dto.name, dto.note || null, slots);
      return this.view(access, t);
    });
  }

  async update(access: Access, id: string, dto: UpdateShiftTemplateDto) {
    const slots = dto.slots ? badSlots(() => normalizeSlots(dto.slots as SlotInput[])) : null;
    return this.db.run(access, async (tx) => {
      const current = await this.one(tx, access, id);
      if (dto.name !== undefined && dto.name !== current.name) await this.assertNameFree(tx, current.branchId, dto.name, id);
      if (slots) {
        // Değişmeyen kişileri yeniden denetleme: şablon eski bir kişiyle kalabilir, uygulanırken açık vardiyaya döner.
        const known = new Set(current.slots.map((s) => s.membershipId).filter(Boolean));
        await this.assertPeople(tx, slots.filter((s) => s.membershipId && !known.has(s.membershipId)), current.branchId);
        await tx.shiftTemplateSlot.deleteMany({ where: { templateId: id } });
        await tx.shiftTemplateSlot.createMany({ data: this.slotData(access.accountId, slots).map((s) => ({ ...s, templateId: id })) });
      }
      const t = await tx.shiftTemplate.update({
        where: { id },
        data: {
          name: dto.name,
          note: dto.note === undefined ? undefined : dto.note || null,
          // Satırlar ayrı tabloda; şablonun güncellenme anı yine değişsin.
          updatedAt: new Date(),
        },
        include: INCLUDE,
      });
      await audit(tx, access, {
        action: 'shift_template.updated',
        entityType: 'ShiftTemplate',
        entityId: id,
        meta: { name: t.name, ...(slots ? { slots: slots.length } : {}) },
      });
      return this.view(access, t);
    });
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const t = await this.one(tx, access, id);
      await tx.shiftTemplate.delete({ where: { id } });
      await audit(tx, access, { action: 'shift_template.deleted', entityType: 'ShiftTemplate', entityId: id, meta: { name: t.name } });
      return { deleted: true };
    });
  }

  /** Planlanmış bir haftayı şablon olarak kaydeder. */
  async fromWeek(access: Access, dto: ShiftTemplateFromWeekDto) {
    if (!parseDay(dto.weekStart) || !isMonday(dto.weekStart)) throw new BadRequestException('Hafta Pazartesi günüyle başlamalı.');
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
      const tz = branchTimeZone(branch);
      const shifts = await tx.shift.findMany({
        where: { branchId: branch.id, startsAt: { gte: zonedInstant(dto.weekStart, 0, tz), lt: zonedInstant(addDays(dto.weekStart, 7), 0, tz) }, coversShiftId: null },
        orderBy: { startsAt: 'asc' },
      });
      const staff = await this.branchStaff(tx, branch.id);
      const slots = slotsFromShifts(
        shifts.filter((s) => staff.has(s.membershipId)),
        dto.weekStart,
        tz,
        localParts,
      );
      if (!slots.length) throw new BadRequestException('Bu haftada şablona alınacak vardiya yok.');
      const t = await this.createRow(tx, access, branch.id, dto.name, null, slots.slice(0, 200));
      return this.view(access, t);
    });
  }

  /**
   * Geçmişi analiz eder: son N haftada en az yarısında tekrarlanan
   * kişi-gün-saat satırlarından şablon kurar. `preview` ile yalnız sonucu
   * döndürür; aksi halde şablonu kaydeder.
   */
  async fromHistory(access: Access, dto: ShiftTemplateFromHistoryDto, now = new Date()) {
    if (dto.lastWeek && (!parseDay(dto.lastWeek) || !isMonday(dto.lastWeek))) throw new BadRequestException('Hafta Pazartesi günüyle başlamalı.');
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
      const tz = branchTimeZone(branch);
      const lastWeek = dto.lastWeek ?? addDays(mondayOf(localParts(now, tz).day), -7);
      const firstWeek = addDays(lastWeek, -7 * (dto.weeks - 1));
      const weekStarts = Array.from({ length: dto.weeks }, (_, i) => addDays(firstWeek, 7 * i));
      const shifts = await tx.shift.findMany({
        where: { branchId: branch.id, startsAt: { gte: zonedInstant(firstWeek, 0, tz), lt: zonedInstant(addDays(lastWeek, 7), 0, tz) }, coversShiftId: null },
        include: { membership: { select: { user: { select: { fullName: true } } } } },
        orderBy: { startsAt: 'asc' },
        take: 10_000,
      });
      const staff = await this.branchStaff(tx, branch.id);
      const names = new Map(shifts.map((s) => [s.membershipId, s.membership.user.fullName]));
      const found = slotsFromHistory(shifts.filter((s) => staff.has(s.membershipId)), weekStarts, tz, localParts).slice(0, 200);
      const summary = {
        firstWeek,
        lastWeek,
        weeks: dto.weeks,
        threshold: historyThreshold(dto.weeks),
        shiftsAnalyzed: shifts.length,
        slots: found.map((s) => ({
          weekday: s.weekday,
          start: formatClock(s.startMinute),
          end: formatClock(s.endMinute),
          membershipId: s.membershipId,
          personName: s.membershipId ? (names.get(s.membershipId) ?? null) : null,
          label: s.label,
          weeksSeen: s.weeks,
        })),
      };
      if (dto.preview) return { saved: false, ...summary };
      if (!found.length) throw new BadRequestException('Bu dönemde düzenli tekrarlanan vardiya bulunamadı.');
      const t = await this.createRow(
        tx,
        access,
        branch.id,
        dto.name,
        `Son ${dto.weeks} haftanın düzenli planından üretildi.`,
        found.map(({ weeks: _w, ...slot }) => slot),
      );
      return { saved: true, ...summary, template: this.view(access, t) };
    });
  }

  // ---------------------------------------------------------------------------
  // Bir haftaya uygulama
  // ---------------------------------------------------------------------------

  async preview(access: Access, id: string, dto: ApplyShiftTemplateDto, now = new Date()) {
    return this.db.run(access, async (tx) => (await this.buildPlan(tx, access, id, dto, now)).plan);
  }

  async apply(access: Access, id: string, dto: ApplyShiftTemplateDto, now = new Date()) {
    assertDraftMode(dto);
    return this.db.run(access, async (tx) => {
      const { plan, template, timeZone } = await this.buildPlan(tx, access, id, dto, now, true);
      if (dto.target === 'draft') {
        const result = await this.writeDraftPlan(tx, access, plan, template.branch);
        await audit(tx, access, {
          action: 'shift_template.drafted',
          entityType: 'ShiftTemplate',
          entityId: template.id,
          meta: { name: template.name, branch: template.branch.name, weekStart: plan.weekStart, drafts: result.drafted, skipped: result.draftSkipped.length },
        });
        return { applied: true, ...plan, ...result };
      }
      await this.writePlan(tx, access, plan, template.branch, timeZone, dto, now);
      await tx.shiftTemplate.update({ where: { id: template.id }, data: { lastAppliedWeek: new Date(`${plan.weekStart}T00:00:00.000Z`), lastAppliedAt: now } });
      await audit(tx, access, {
        action: 'shift_template.applied',
        entityType: 'ShiftTemplate',
        entityId: template.id,
        meta: { name: template.name, branch: template.branch.name, weekStart: plan.weekStart, mode: plan.mode, ...plan.counts },
      });
      return { applied: true, ...plan };
    });
  }

  // ---------------------------------------------------------------------------
  // Başka bir haftayı kopyalama (şablon kaydetmeden)
  // ---------------------------------------------------------------------------

  /** Kaynak haftanın vardiyalarından geçici bir şablon kurar. */
  private async weekSource(tx: Tx, access: Access, dto: CopyShiftWeekDto): Promise<PlanSource> {
    if (!parseDay(dto.fromWeek) || !isMonday(dto.fromWeek)) throw new BadRequestException('Kopyalanacak hafta Pazartesi günüyle başlamalı.');
    if (dto.fromWeek === dto.weekStart) throw new BadRequestException('Bir hafta kendi üzerine kopyalanamaz.');
    const branch = await tx.branch.findUnique({ where: { id: dto.branchId }, select: BRANCH_SELECT });
    if (!branch || !access.coversBranch('SHIFT_MANAGE', branch)) throw new NotFoundException('Şube bulunamadı.');
    const tz = branchTimeZone(branch);
    const shifts = await tx.shift.findMany({
      where: { branchId: branch.id, startsAt: { gte: zonedInstant(dto.fromWeek, 0, tz), lt: zonedInstant(addDays(dto.fromWeek, 7), 0, tz) }, coversShiftId: null },
      include: { membership: { select: { user: { select: { fullName: true } } } } },
      orderBy: { startsAt: 'asc' },
    });
    const slots = slotsFromShifts(shifts, dto.fromWeek, tz, localParts).slice(0, 2000);
    if (!slots.length) throw new BadRequestException('Kopyalanacak haftada vardiya yok.');
    const [, mm, dd] = dto.fromWeek.split('-');
    return {
      id: null,
      name: `${Number(dd)}.${mm} haftası`,
      branch,
      slots,
      names: new Map(shifts.map((s) => [s.membershipId, s.membership.user.fullName])),
      fromWeek: dto.fromWeek,
    };
  }

  async copyPreview(access: Access, dto: CopyShiftWeekDto, now = new Date()) {
    return this.db.run(access, async (tx) => (await this.planFrom(tx, await this.weekSource(tx, access, dto), dto, now)).plan);
  }

  async copyApply(access: Access, dto: CopyShiftWeekDto, now = new Date()) {
    assertDraftMode(dto);
    return this.db.run(access, async (tx) => {
      const source = await this.weekSource(tx, access, dto);
      const { plan, timeZone } = await this.planFrom(tx, source, dto, now, true);
      if (dto.target === 'draft') {
        const result = await this.writeDraftPlan(tx, access, plan, source.branch);
        await audit(tx, access, {
          action: 'shift_week.drafted',
          entityType: 'Branch',
          entityId: source.branch.id,
          meta: { branch: source.branch.name, fromWeek: dto.fromWeek, weekStart: plan.weekStart, drafts: result.drafted, skipped: result.draftSkipped.length },
        });
        return { applied: true, ...plan, ...result };
      }
      await this.writePlan(tx, access, plan, source.branch, timeZone, dto, now);
      await audit(tx, access, {
        action: 'shift_week.copied',
        entityType: 'Branch',
        entityId: source.branch.id,
        meta: { branch: source.branch.name, fromWeek: dto.fromWeek, weekStart: plan.weekStart, mode: plan.mode, ...plan.counts },
      });
      return { applied: true, ...plan };
    });
  }

  /**
   * Planı taslağa yazar. Hiçbir vardiya silinmez, açık vardiya yayınlanmaz,
   * bildirim gitmez. Kişili satır kişiye, açık vardiya olacak satır (kişisiz
   * ya da kişisi artık yazılamayan) "atanmamış" taslak olarak yazılır; onayda
   * açık vardiya olarak yayınlanır ya da önce kişi atanır. Atlanan satır ve
   * taslak denetimine takılan satır nedeniyle döner. Uygun olmadığını
   * bildiren kişiye taslak yazılır (yayınlamadan önce görülür).
   */
  private async writeDraftPlan(tx: Tx, access: Access, plan: TemplatePlan, branch: PlanBranch) {
    const skipped: DraftPlanSkip[] = [];
    const rows: DraftWriteRow[] = [];
    for (const it of plan.items) {
      if (it.action === 'SHIFT') {
        rows.push({ membershipId: it.membershipId!, personName: it.personName, startsAt: it.startsAt, endsAt: it.endsAt, note: it.label });
        continue;
      }
      if (it.action === 'OPEN') {
        rows.push({ membershipId: null, startsAt: it.startsAt, endsAt: it.endsAt, note: it.label });
        continue;
      }
      skipped.push({ membershipId: it.membershipId, personName: it.personName, startsAt: it.startsAt, endsAt: it.endsAt, reason: it.reason ?? replyText('Atlandı.') });
    }
    const written = await writeShiftDrafts(tx, access, branch, rows, planSource(plan));
    for (const s of written.skipped) skipped.push({ membershipId: s.membershipId, personName: s.personName, startsAt: s.startsAt, endsAt: s.endsAt, reason: replyText(s.reason) });
    const unassigned = written.created.filter((d) => !d.membershipId).length;
    return { target: 'draft' as const, drafted: written.created.length, draftUnassigned: unassigned, draftSkipped: skipped, draftWarnings: written.warnings };
  }

  /** Önizlenen planı yazar: silinecekleri siler, vardiya ve açık vardiyaları açar, kişilere haber verir. */
  private async writePlan(
    tx: Tx,
    access: Access,
    plan: TemplatePlan,
    branch: PlanBranch,
    timeZone: string,
    dto: { allowUnavailable?: boolean },
    now: Date,
  ) {
    if (plan.needsConfirmation && !dto.allowUnavailable) {
      const first = plan.items.find((i) => i.action === 'SHIFT' && i.availability && needsConfirmation(i.availability));
      throw new ConflictException({
        statusCode: 409,
        code: 'AVAILABILITY',
        message:
          plan.counts.warnings === 1
            ? (first?.availability?.message ?? tmsg('Bir kişi bu saatlerde uygun olmadığını bildirdi.'))
            : tmsg('{adet} vardiyada kişi uygun olmadığını bildirdi. {ayrinti}', { adet: plan.counts.warnings, ayrinti: first?.availability?.message ?? '' }).trim(),
        availability: first?.availability ?? null,
        plan,
      });
    }
    const removeIds = plan.existing.filter((e) => e.action === 'REMOVE').map((e) => e.id);
    if (removeIds.length) await tx.shift.deleteMany({ where: { id: { in: removeIds } } });
    // Saati geçmiş vardiya bildirimsiz kalkar.
    this.notifications.signal('SHIFTS', plan.existing.filter((e) => e.action === 'REMOVE').map((e) => e.membershipId));
    const cancelIds = plan.existingOpen.filter((o) => o.action === 'CANCEL').map((o) => o.id);
    if (cancelIds.length) {
      await tx.openShift.updateMany({ where: { id: { in: cancelIds }, status: 'OPEN' }, data: { status: 'CANCELLED', cancelledAt: now } });
      // Başvurusu olmayanlar kaldırılıyor; geri çekilmiş başvurular varsa sonuçlansın.
      await tx.openShiftApplication.updateMany({ where: { openShiftId: { in: cancelIds }, status: 'APPLIED' }, data: { status: 'NOT_SELECTED', decidedAt: now } });
      this.notifications.signal('SHIFTS', await openShiftAudience(tx, access.accountId, branch.id));
    }
    const shiftItems = plan.items.filter((i) => i.action === 'SHIFT');
    if (shiftItems.length) {
      await tx.shift.createMany({
        data: shiftItems.map((i) => ({
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: i.membershipId!,
          startsAt: i.startsAt,
          endsAt: i.endsAt,
          note: i.label,
          ...writtenBy(planSource(plan), access.userId),
          createdById: access.userId,
        })),
      });
    }
    const openItems = plan.items.filter((i) => i.action === 'OPEN');
    if (openItems.length) {
      await tx.openShift.createMany({
        data: openItems.map((i) => ({
          accountId: access.accountId,
          branchId: branch.id,
          startsAt: i.startsAt,
          endsAt: i.endsAt,
          note: i.label,
          createdById: access.userId,
        })),
      });
    }
    await this.notifyApplied(tx, access, plan, branch, timeZone);
  }

  private async notifyApplied(tx: Tx, access: Access, plan: TemplatePlan, branch: { id: string; name: string }, tz: string) {
    const [, mm, dd] = plan.weekStart.split('-');
    const weekText = `${Number(dd)}.${mm} haftası`;
    const added = new Map<string, PlanItem[]>();
    for (const i of plan.items) if (i.action === 'SHIFT') added.set(i.membershipId!, [...(added.get(i.membershipId!) ?? []), i]);
    const removed = new Map<string, PlanExisting[]>();
    for (const e of plan.existing) if (e.action === 'REMOVE' && e.endsAt.getTime() > Date.now()) removed.set(e.membershipId, [...(removed.get(e.membershipId) ?? []), e]);
    for (const [membershipId, list] of removed) {
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_CANCELLED',
        title: (lang) => list.length === 1 ? t(lang, 'Vardiyanız kaldırıldı') : t(lang, '{adet} vardiyanız kaldırıldı', { adet: list.length }),
        body: `${list.map((e) => formatShiftRange(e.startsAt, e.endsAt, tz)).slice(0, 3).join(', ')}${list.length > 3 ? '…' : ''} · ${branch.name}`,
        entityType: 'SHIFT',
        entityId: null,
        branchId: branch.id,
        recipients: [membershipId],
        exclude: access.membershipId,
      });
    }
    for (const [membershipId, list] of added) {
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_ASSIGNED',
        title: (lang) => list.length === 1 ? t(lang, 'Yeni vardiya') : t(lang, '{adet} yeni vardiya', { adet: list.length }),
        body: `${list.map((i) => formatShiftRange(i.startsAt, i.endsAt, tz)).slice(0, 3).join(', ')}${list.length > 3 ? '…' : ''} · ${branch.name}`,
        entityType: 'SHIFT',
        entityId: null,
        branchId: branch.id,
        recipients: [membershipId],
        exclude: access.membershipId,
      });
    }
    const opens = plan.items.filter((i) => i.action === 'OPEN');
    if (opens.length) {
      const staff = await openShiftAudience(tx, access.accountId, branch.id);
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_OPEN_POSTED',
        title: (lang) => opens.length === 1 ? t(lang, 'Açık vardiya: başvurabilirsiniz') : t(lang, '{adet} açık vardiya: başvurabilirsiniz', { adet: opens.length }),
        body: `${opens.length === 1 ? formatShiftRange(opens[0].startsAt, opens[0].endsAt, tz) : weekText} · ${branch.name}`,
        entityType: 'OPEN_SHIFT',
        entityId: null,
        branchId: branch.id,
        recipients: staff,
        exclude: access.membershipId,
      });
    }
  }

  /**
   * Şablonun verilen haftaya uygulanınca ne olacağını hesaplar; hiçbir şey
   * yazmaz. Uygulama aynı hesabı aynı işlem içinde yeniden yapar.
   */
  private async buildPlan(tx: Tx, access: Access, id: string, dto: ApplyShiftTemplateDto, now: Date, lock = false) {
    if (!parseDay(dto.weekStart) || !isMonday(dto.weekStart)) throw new BadRequestException('Hafta Pazartesi günüyle başlamalı.');
    const template = await this.one(tx, access, id);
    const source: PlanSource = {
      id: template.id,
      name: template.name,
      branch: template.branch,
      slots: slotRows(template),
      names: new Map(template.slots.filter((s) => s.membership).map((s) => [s.membershipId!, s.membership!.user.fullName])),
    };
    return { ...(await this.planFrom(tx, source, dto, now, lock)), template };
  }

  /** `lock`: plan uygulanacak; bu sırada kişilere başka vardiya yazılmaz (önizleme salt okunurdur). */
  private async planFrom(tx: Tx, source: PlanSource, dto: ApplyShiftTemplateDto, now: Date, lock = false) {
    if (!parseDay(dto.weekStart) || !isMonday(dto.weekStart)) throw new BadRequestException('Hafta Pazartesi günüyle başlamalı.');
    if (source.branch.archivedAt || source.branch.business.archivedAt) throw new BadRequestException('Bu şube arşivlenmiş.');
    const branch = source.branch;
    const tz = branchTimeZone(branch);
    const thisMonday = mondayOf(localParts(now, tz).day);
    if (dto.weekStart < thisMonday) throw new BadRequestException(source.id ? 'Şablon geçmiş bir haftaya uygulanamaz.' : 'Hafta geçmiş bir haftaya uygulanamaz.');
    if (dto.weekStart > addDays(thisMonday, 7 * MAX_WEEKS_AHEAD)) {
      throw new BadRequestException(
        source.id
          ? tmsg('Şablon en fazla {hafta} hafta sonrasına uygulanabilir.', { hafta: MAX_WEEKS_AHEAD })
          : tmsg('Hafta en fazla {hafta} hafta sonrasına uygulanabilir.', { hafta: MAX_WEEKS_AHEAD }),
      );
    }
    if (!source.slots.length) throw new BadRequestException(source.id ? 'Şablonda hiç satır yok.' : 'Kopyalanacak haftada vardiya yok.');

    if (lock) await lockRows(tx, 'memberships', [...new Set(source.slots.flatMap((s) => s.membershipId ?? []))]);
    const weekFrom = zonedInstant(dto.weekStart, 0, tz);
    const weekTo = zonedInstant(addDays(dto.weekStart, 7), 0, tz);
    const keep = new Set(dto.keepShiftIds ?? []);

    // 1) Haftanın mevcut vardiyaları: üzerine eklerken hepsi kalır; temizlerken korunanlar dışındakiler silinir.
    const existingRows = (await tx.shift.findMany({
      where: { branchId: branch.id, startsAt: { gte: weekFrom, lt: weekTo } },
      include: {
        membership: { select: { user: { select: { fullName: true } } } },
        openShift: { select: { id: true } },
        changeRequests: { select: { status: true } },
        swapRequests: { select: { status: true } },
      },
      orderBy: { startsAt: 'asc' },
    })) as ExistingShift[];
    const planned = expandTemplate(source.slots, dto.weekStart, tz);
    const sameTimes = (a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }) =>
      a.startsAt.getTime() === b.startsAt.getTime() && a.endsAt.getTime() === b.endsAt.getTime();
    const existing: PlanExisting[] = existingRows.map((s) => {
      let reason = protectedReason(s, now, keep);
      // Şablonda birebir aynısı olan vardiya silinip yeniden yazılmaz; kişiye boşuna bildirim gitmez.
      if (!reason && planned.some((p) => p.membershipId === s.membershipId && sameTimes(p, s))) reason = 'Şablondaki vardiyayla aynı.';
      return {
        id: s.id,
        membershipId: s.membershipId,
        personName: s.membership.user.fullName,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        note: s.note,
        action: dto.mode === 'REPLACE' && !reason ? 'REMOVE' : 'KEEP',
        protectedReason: dto.mode === 'REPLACE' ? reason : null,
      };
    });
    const removing = new Set(existing.filter((e) => e.action === 'REMOVE').map((e) => e.id));

    // 2) Haftanın yayındaki açık vardiyaları. Şablondaki aynı saatli açık
    // vardiyalar yeniden açılmaz; temizlerken eşi olmayan, başvurusu
    // olmayan ileri tarihliler kaldırılır (aşağıda, kalemlerden sonra).
    const openRows = await tx.openShift.findMany({
      where: { branchId: branch.id, status: 'OPEN', startsAt: { gte: weekFrom, lt: weekTo } },
      include: { applications: { select: { status: true } } },
      orderBy: { startsAt: 'asc' },
    });
    const existingOpen: PlanOpen[] = openRows.map((o) => ({
      id: o.id,
      startsAt: o.startsAt,
      endsAt: o.endsAt,
      note: o.note,
      applicantCount: o.applications.filter((a) => a.status === 'APPLIED').length,
      action: 'KEEP',
    }));

    // 3) Şablon kalemleri.
    const people = [...new Set(planned.map((p) => p.membershipId).filter((x): x is string => !!x))];
    const staff = people.length ? await this.branchStaff(tx, branch.id) : new Set<string>();
    const names = source.names;
    // Kişilerin bu hafta çevresindeki bütün vardiyaları (her şubede), silinecekler hariç.
    const busy = people.length
      ? (
          await tx.shift.findMany({
            where: { membershipId: { in: people }, startsAt: { lt: new Date(weekTo.getTime() + DAY) }, endsAt: { gt: new Date(weekFrom.getTime() - DAY) } },
            select: { id: true, membershipId: true, startsAt: true, endsAt: true },
          })
        ).filter((s) => !removing.has(s.id))
      : [];
    const leaves = people.length
      ? await tx.leaveRequest.findMany({
          where: {
            membershipId: { in: people },
            status: 'APPROVED',
            startDate: { lte: new Date(`${addDays(dto.weekStart, 7)}T00:00:00.000Z`) },
            endDate: { gte: new Date(`${addDays(dto.weekStart, -1)}T00:00:00.000Z`) },
          },
          select: { membershipId: true, startDate: true, endDate: true },
        })
      : [];
    const slots = await loadSlots(tx, people, addDays(dto.weekStart, -1), addDays(dto.weekStart, 8));
    // Haftalık ya da günlük sınır engel kipindeyse sınırı aşan satır kişiye yazılmaz.
    const business = await businessLimitsOf(tx, branch.businessId);
    const limits = business.rules.weeklyMode === 'BLOCK' || business.rules.dailyMode === 'BLOCK' ? await loadEffectiveLimits(tx, people, business) : null;
    const openPool = existingOpen.map((o) => ({ ref: o, used: false }));
    const takenByPlan: { membershipId: string; startsAt: Date; endsAt: Date }[] = [];

    const items: PlanItem[] = [];
    for (const p of planned) {
      const base = { day: p.day, weekday: p.weekday, startsAt: p.startsAt, endsAt: p.endsAt, label: p.label };
      const person = p.membershipId ? (names.get(p.membershipId) ?? 'Kişi') : null;
      if (p.startsAt.getTime() <= now.getTime()) {
        items.push({ ...base, membershipId: p.membershipId, personName: person, action: 'SKIP', reason: replyText('Saati geçti.'), availability: null });
        continue;
      }
      let reason: string | null = null;
      if (p.membershipId) {
        const who = person!;
        if (!staff.has(p.membershipId)) {
          reason = tmsg('{ad} artık bu şubede vardiyaya yazılamıyor (şubesi değişti ya da mesaisi kapalı); açık vardiya olarak yayınlanır.', { ad: who });
        } else {
          const same = busy.find((s) => s.membershipId === p.membershipId && sameTimes(s, p));
          if (same) {
            items.push({ ...base, membershipId: p.membershipId, personName: who, action: 'SKIP', reason: replyText('Bu vardiya zaten planda.'), availability: null });
            continue;
          }
          const overlap =
            busy.some((s) => s.membershipId === p.membershipId && s.startsAt < p.endsAt && s.endsAt > p.startsAt) ||
            takenByPlan.some((s) => s.membershipId === p.membershipId && s.startsAt < p.endsAt && s.endsAt > p.startsAt);
          const firstDay = localParts(p.startsAt, tz).day;
          const lastDay = localParts(new Date(p.endsAt.getTime() - 1), tz).day;
          const onLeave = leaves.some((l) => l.membershipId === p.membershipId && day(l.startDate)! <= lastDay && day(l.endDate)! >= firstDay);
          if (overlap) reason = tmsg('{ad}: aynı saatlerde başka bir vardiyası var; açık vardiya olarak yayınlanır.', { ad: who });
          else if (onLeave) reason = tmsg('{ad} o tarihte onaylı izinde; açık vardiya olarak yayınlanır.', { ad: who });
          else {
            const lim = limits?.get(p.membershipId);
            const max = (lim?.rules.weeklyMode === 'BLOCK' && lim.weeklyMaxMinutes.value) || null;
            const dayMax = (lim?.rules.dailyMode === 'BLOCK' && lim.dailyMaxMinutes.value) || null;
            const mine = [...busy, ...takenByPlan].filter((s) => s.membershipId === p.membershipId);
            const total = max === null ? 0 : plannedWeekMinutes([...mine, p], weekOf(p.startsAt, tz), tz);
            if (max !== null && total > max) {
              reason = tmsg('{ad} bu vardiyayla o hafta {plan} planlanmış oluyor; haftada en fazla {sinir} yazılabilir. Açık vardiya olarak yayınlanır.', { ad: who, plan: hoursText(total), sinir: hoursText(max) });
            } else if (dayMax !== null) {
              const dayTotal = [...mine, p].filter((s) => localParts(s.startsAt, tz).day === firstDay).reduce((a, s) => a + (s.endsAt.getTime() - s.startsAt.getTime()) / 60_000, 0);
              if (dayTotal > dayMax) reason = tmsg('{ad} bu vardiyayla o gün {sure} çalışmış oluyor; günde en fazla {sinir} yazılabilir. Açık vardiya olarak yayınlanır.', { ad: who, sure: hoursText(dayTotal), sinir: hoursText(dayMax) });
            }
          }
        }
        if (!reason) {
          const availability = checkAvailability(slots.get(p.membershipId) ?? [], p.startsAt, p.endsAt, tz, who);
          takenByPlan.push({ membershipId: p.membershipId, startsAt: p.startsAt, endsAt: p.endsAt });
          items.push({ ...base, membershipId: p.membershipId, personName: who, action: 'SHIFT', reason: null, availability: replyMessage(availability) });
          continue;
        }
      }
      // Kişisiz satır (ya da kişiye yazılamayan satır): aynı saatteki yayında bir açık vardiya varsa yenisi açılmaz.
      const match = openPool.find((o) => !o.used && sameTimes(o.ref, p));
      if (match) {
        match.used = true;
        items.push({ ...base, membershipId: p.membershipId, personName: person, action: 'SKIP', reason: replyText('Bu saatte yayında bir açık vardiya zaten var.'), availability: null });
        continue;
      }
      items.push({ ...base, membershipId: p.membershipId, personName: person, action: 'OPEN', reason: replyText(reason), availability: null });
    }

    if (dto.mode === 'REPLACE') {
      for (const o of openPool) {
        if (!o.used && o.ref.applicantCount === 0 && o.ref.startsAt.getTime() > now.getTime()) o.ref.action = 'CANCEL';
      }
    }

    const warnings = items.filter((i) => i.action === 'SHIFT' && i.availability && needsConfirmation(i.availability)).length;
    const plan: TemplatePlan = {
      templateId: source.id,
      templateName: source.name,
      ...(source.fromWeek ? { fromWeek: source.fromWeek } : {}),
      branchId: branch.id,
      branchName: branch.name,
      weekStart: dto.weekStart,
      mode: dto.mode,
      items,
      existing,
      existingOpen,
      counts: {
        shifts: items.filter((i) => i.action === 'SHIFT').length,
        openShifts: items.filter((i) => i.action === 'OPEN').length,
        skipped: items.filter((i) => i.action === 'SKIP').length,
        removed: existing.filter((e) => e.action === 'REMOVE').length,
        kept: existing.filter((e) => e.action === 'KEEP').length,
        cancelledOpen: existingOpen.filter((o) => o.action === 'CANCEL').length,
        warnings,
      },
      needsConfirmation: warnings > 0,
    };
    return { plan, timeZone: tz };
  }
}

/** Temizleyip yeniden kurarken bir vardiyanın neden silinmeyeceği (silinecekse null). */
export function protectedReason(
  s: Pick<ExistingShift, 'id' | 'startsAt' | 'openShift' | 'changeRequests' | 'swapRequests'>,
  now: Date,
  keep: Set<string>,
): string | null {
  if (s.startsAt.getTime() <= now.getTime()) return 'Başladı ya da geçti.';
  if (s.openShift) return 'Açık vardiyadan verildi.';
  const requests = [...s.changeRequests, ...s.swapRequests];
  if (requests.some((r) => ACTIVE_REQUEST.includes(r.status))) return 'Bekleyen bir talep var.';
  if (requests.some((r) => r.status === 'APPROVED')) return 'Onaylı bir talepten geldi.';
  if (keep.has(s.id)) return 'Korunmasını seçtiniz.';
  return null;
}

