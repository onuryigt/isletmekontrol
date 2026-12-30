import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import { activeBranches, loadBranch } from '../workforce/workplace';
import { ANSWER_TYPE_LABEL, ANSWER_TYPES, describeSchedule, isScorable, MAX_PHOTOS_PER_ANSWER, MAX_PHOTOS_PER_INSPECTION, MAX_QUESTIONS_PER_FORM, nextOccurrence, normalizeSchedule, PHOTO_RULES, STATUS_LABEL } from './inspection';
import { canEditLibrary, canManageBranch, canStartAt, hasAny, MANAGE, memberNames, PERFORM, requireAny, requireLibrary, scopedBranches, seesResults } from './inspection-common';
import { BulkQuestionsDto, QuestionQueryDto, ReorderDto, SaveFormDto, SaveQuestionDto, SaveScheduleDto, SaveSectionDto, ScheduleQueryDto } from './inspections.dto';
import { InspectionsService } from './inspections.service';
import { tmsg } from '../i18n/msg';
import { escapeLike, trContains } from '../db/tr-search';

const MAX_SECTIONS = 60;
const MAX_QUESTIONS = 2000;
const MAX_FORMS = 200;
const MAX_SCHEDULES = 500;

type QuestionRow = Prisma.InspectionQuestionGetPayload<{ include: { section: { select: { name: true; archivedAt: true } } } }>;

function questionView(q: QuestionRow, usage: { forms: number; answered: number; failed: number }) {
  return {
    id: q.id,
    text: q.text,
    guidance: q.guidance,
    sectionId: q.sectionId,
    sectionName: q.section?.name ?? null,
    answerType: q.answerType,
    answerTypeLabel: ANSWER_TYPE_LABEL[q.answerType],
    weight: q.weight,
    scored: isScorable(q),
    critical: q.critical,
    photoRule: q.photoRule,
    noteOnFail: q.noteOnFail,
    allowNa: q.allowNa,
    numberMin: q.numberMin,
    numberMax: q.numberMax,
    numberUnit: q.numberUnit,
    sortOrder: q.sortOrder,
    archived: !!q.archivedAt,
    archivedAt: q.archivedAt,
    formCount: usage.forms,
    answeredCount: usage.answered,
    failedCount: usage.failed,
    failRate: usage.answered ? Math.round((usage.failed / usage.answered) * 1000) / 10 : null,
    updatedAt: q.updatedAt,
  };
}

/**
 * Denetim kütüphanesi: bölümler, soru bankası, formlar ve şubeye zamanlanmış
 * denetimler. Silme yoktur; her tanım onayla arşive alınır ve geri alınır.
 * Arşivdeki soru yeni denetimlere girmez; eski denetimler sorunun kopyasını
 * taşıdığı için puanları değişmez.
 */
@Injectable()
export class InspectionLibraryService {
  constructor(
    private readonly db: PrismaService,
    private readonly inspections: InspectionsService,
  ) {}

  /** Seçenekler ve kişinin yetkileri: arayüz düğmeleri buna göre çizer. */
  async meta(access: Access) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const branches = await scopedBranches(tx, access);
      const businesses = await tx.business.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } });
      const visibleBiz = new Set(branches.map((b) => b.businessId));
      return {
        answerTypes: ANSWER_TYPES,
        photoRules: PHOTO_RULES,
        statuses: Object.entries(STATUS_LABEL).map(([key, label]) => ({ key, label })),
        maxPhotosPerAnswer: MAX_PHOTOS_PER_ANSWER,
        maxPhotosPerInspection: MAX_PHOTOS_PER_INSPECTION,
        acceptsAppeals: true,
        acceptsResponses: true,
        canEditLibrary: canEditLibrary(access),
        canPlan: branches.some((b) => b.canManage),
        canPerform: access.has(PERFORM) || branches.some((b) => b.canStart),
        canViewReports: branches.some((b) => b.canView),
        branches: branches.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.businessName, timezone: b.timezone, canManage: b.canManage, canStart: b.canStart, canView: b.canView })),
        businesses: businesses.filter((b) => canEditLibrary(access) || visibleBiz.has(b.id)),
      };
    });
  }

  /** Kişi atanabilecek denetçiler: şubeyi denetim izniyle kapsayan aktif kişiler. */
  async auditors(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, branchId, { active: true });
      if (!canManageBranch(access, branch)) throw new ForbiddenException('Bu şubeye denetim planlama yetkiniz yok.');
      return this.inspections.auditorsFor(tx, access.accountId, branch);
    });
  }

  // -------------------------------------------------------------------------
  // Bölümler
  // -------------------------------------------------------------------------

  async sections(access: Access, includeArchived = false) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const rows = await tx.inspectionSection.findMany({ where: includeArchived ? {} : { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      const counts = await tx.inspectionQuestion.groupBy({ by: ['sectionId'], where: { archivedAt: null }, _count: { _all: true } });
      const byId = new Map(counts.map((c) => [c.sectionId, c._count._all]));
      return {
        canEdit: canEditLibrary(access),
        unsectioned: byId.get(null) ?? 0,
        items: rows.map((s) => ({ id: s.id, name: s.name, sortOrder: s.sortOrder, archived: !!s.archivedAt, questionCount: byId.get(s.id) ?? 0 })),
      };
    });
  }

  async createSection(access: Access, dto: SaveSectionDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('Bölüm adını yazın.');
      const active = await tx.inspectionSection.findMany({ where: { archivedAt: null }, select: { name: true, sortOrder: true } });
      if (active.length >= MAX_SECTIONS) throw new BadRequestException(tmsg('En fazla {sayi} bölüm olabilir.', { sayi: MAX_SECTIONS }));
      if (active.some((s) => s.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) throw new ConflictException('Bu adda bir bölüm zaten var.');
      const row = await tx.inspectionSection.create({ data: { accountId: access.accountId, name, sortOrder: Math.max(0, ...active.map((s) => s.sortOrder)) + 1 } });
      await audit(tx, access, { action: 'inspection.section_saved', entityType: 'InspectionSection', entityId: row.id, meta: { name } });
      return { id: row.id, name: row.name, sortOrder: row.sortOrder, archived: false, questionCount: 0 };
    });
  }

  async updateSection(access: Access, id: string, dto: SaveSectionDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.inspectionSection.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Bölüm bulunamadı.');
      const name = dto.name.trim();
      const clash = await tx.inspectionSection.findFirst({ where: { archivedAt: null, id: { not: id }, name: { equals: escapeLike(name), mode: 'insensitive' } } });
      if (clash) throw new ConflictException('Bu adda bir bölüm zaten var.');
      await tx.inspectionSection.update({ where: { id }, data: { name } });
      await audit(tx, access, { action: 'inspection.section_saved', entityType: 'InspectionSection', entityId: id, meta: { name, before: row.name } });
      return { ok: true };
    });
  }

  async archiveSection(access: Access, id: string, archived: boolean) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.inspectionSection.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Bölüm bulunamadı.');
      if (archived) {
        const active = await tx.inspectionQuestion.count({ where: { sectionId: id, archivedAt: null } });
        if (active > 0) throw new ConflictException({ statusCode: 409, code: 'SECTION_IN_USE', message: tmsg('Bu bölümde {active} etkin soru var. Önce soruları başka bölüme taşıyın ya da arşivleyin.', { active }) });
      }
      await tx.inspectionSection.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'inspection.section_archived', entityType: 'InspectionSection', entityId: id, meta: { name: row.name, archived } });
      return { ok: true };
    });
  }

  async reorderSections(access: Access, dto: ReorderDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      for (const [i, id] of dto.ids.entries()) await tx.inspectionSection.updateMany({ where: { id }, data: { sortOrder: i + 1 } });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Sorular
  // -------------------------------------------------------------------------

  private async usage(tx: Tx) {
    const forms = await tx.inspectionForm.findMany({ where: { archivedAt: null }, select: { questionIds: true } });
    const formCount = new Map<string, number>();
    for (const f of forms) for (const q of new Set(f.questionIds)) formCount.set(q, (formCount.get(q) ?? 0) + 1);
    const answered = await tx.inspectionAnswer.groupBy({
      by: ['questionId', 'passed'],
      where: { questionId: { not: null }, answered: true, na: false, inspection: { status: 'COMPLETED', archivedAt: null } },
      _count: { _all: true },
    });
    const stats = new Map<string, { answered: number; failed: number }>();
    for (const r of answered) {
      if (!r.questionId || r.passed === null) continue;
      const s = stats.get(r.questionId) ?? { answered: 0, failed: 0 };
      s.answered += r._count._all;
      if (r.passed === false) s.failed += r._count._all;
      stats.set(r.questionId, s);
    }
    return (id: string) => ({ forms: formCount.get(id) ?? 0, ...(stats.get(id) ?? { answered: 0, failed: 0 }) });
  }

  async questions(access: Access, q: QuestionQueryDto) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const where: Prisma.InspectionQuestionWhereInput = {
        ...(q.includeArchived ? {} : { archivedAt: null }),
        ...(q.sectionId ? { sectionId: q.sectionId } : {}),
        ...(q.q?.trim() ? { OR: [trContains('text', q.q.trim()), trContains('guidance', q.q.trim())] } : {}),
      };
      const rows = await tx.inspectionQuestion.findMany({ where, include: { section: { select: { name: true, archivedAt: true } } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      const use = await this.usage(tx);
      const items = rows.map((r) => questionView(r, use(r.id)));
      const active = items.filter((i) => !i.archived);
      return {
        canEdit: canEditLibrary(access),
        totals: {
          count: active.length,
          archived: items.length - active.length,
          critical: active.filter((i) => i.critical).length,
          weight: active.filter((i) => i.scored).reduce((a, i) => a + i.weight, 0),
          photo: active.filter((i) => i.photoRule !== 'NONE').length,
          unused: active.filter((i) => i.formCount === 0).length,
        },
        items,
      };
    });
  }

  private async checkQuestion(tx: Tx, dto: SaveQuestionDto, prev?: QuestionRow) {
    const type = dto.answerType ?? prev?.answerType ?? 'YES_NO';
    const min = dto.numberMin !== undefined ? dto.numberMin : (prev?.numberMin ?? null);
    const max = dto.numberMax !== undefined ? dto.numberMax : (prev?.numberMax ?? null);
    if (type === 'NUMBER' && min !== null && max !== null && min > max) throw new BadRequestException('Uygun aralığın alt sınırı üst sınırından büyük olamaz.');
    const sectionId = dto.sectionId !== undefined ? dto.sectionId : (prev?.sectionId ?? null);
    if (sectionId && sectionId !== prev?.sectionId) {
      const s = await tx.inspectionSection.findUnique({ where: { id: sectionId } });
      if (!s) throw new BadRequestException('Bölüm bulunamadı.');
      if (s.archivedAt) throw new BadRequestException('Arşivdeki bölüme soru eklenemez.');
    }
    const critical = dto.critical ?? prev?.critical ?? false;
    const scorable = isScorable({ answerType: type, numberMin: type === 'NUMBER' ? min : null, numberMax: type === 'NUMBER' ? max : null });
    if (critical && !scorable) throw new BadRequestException('Kritik soru puanlanabilir olmalı (metin sorusu ya da aralıksız sayı sorusu kritik olamaz).');
    return {
      text: dto.text.trim(),
      guidance: dto.guidance !== undefined ? dto.guidance?.trim() || null : (prev?.guidance ?? null),
      sectionId,
      answerType: type,
      weight: dto.weight ?? prev?.weight ?? 1,
      critical,
      photoRule: dto.photoRule ?? prev?.photoRule ?? 'NONE',
      noteOnFail: dto.noteOnFail ?? prev?.noteOnFail ?? false,
      allowNa: dto.allowNa ?? prev?.allowNa ?? true,
      numberMin: type === 'NUMBER' ? min : null,
      numberMax: type === 'NUMBER' ? max : null,
      numberUnit: type === 'NUMBER' ? (dto.numberUnit !== undefined ? dto.numberUnit?.trim() || null : (prev?.numberUnit ?? null)) : null,
    };
  }

  async createQuestion(access: Access, dto: SaveQuestionDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      if ((await tx.inspectionQuestion.count({ where: { archivedAt: null } })) >= MAX_QUESTIONS) throw new BadRequestException(tmsg('Soru bankasında en fazla {sayi} etkin soru olabilir.', { sayi: MAX_QUESTIONS }));
      const data = await this.checkQuestion(tx, dto);
      const last = await tx.inspectionQuestion.aggregate({ _max: { sortOrder: true } });
      const row = await tx.inspectionQuestion.create({
        data: { ...data, accountId: access.accountId, sortOrder: (last._max.sortOrder ?? 0) + 1, createdById: access.userId },
        include: { section: { select: { name: true, archivedAt: true } } },
      });
      await audit(tx, access, { action: 'inspection.question_saved', entityType: 'InspectionQuestion', entityId: row.id, meta: { text: row.text, weight: row.weight, critical: row.critical } });
      return questionView(row, { forms: 0, answered: 0, failed: 0 });
    });
  }

  /** Toplu ekleme: her satır bir soru; boş ve bankada zaten olan satırlar atlanır. */
  async bulkQuestions(access: Access, dto: BulkQuestionsDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const lines = dto.text.split(/\r?\n/).map((l) => l.trim().replace(/^[-*•\d.)\s]+(?=\S)/, '').trim()).filter((l) => l.length >= 3);
      const existing = await tx.inspectionQuestion.findMany({ where: { archivedAt: null }, select: { text: true } });
      const seen = new Set(existing.map((e) => e.text.toLocaleLowerCase('tr')));
      const fresh: string[] = [];
      let skipped = 0;
      for (const l of lines) {
        const text = l.slice(0, 300);
        const key = text.toLocaleLowerCase('tr');
        if (seen.has(key)) {
          skipped += 1;
          continue;
        }
        seen.add(key);
        fresh.push(text);
      }
      if (existing.length + fresh.length > MAX_QUESTIONS) throw new BadRequestException(tmsg('Soru bankasında en fazla {sayi} etkin soru olabilir.', { sayi: MAX_QUESTIONS }));
      if (dto.sectionId) await this.checkQuestion(tx, { text: 'xxx', sectionId: dto.sectionId });
      const last = await tx.inspectionQuestion.aggregate({ _max: { sortOrder: true } });
      let order = last._max.sortOrder ?? 0;
      await tx.inspectionQuestion.createMany({
        data: fresh.map((text) => ({ accountId: access.accountId, text, sectionId: dto.sectionId ?? null, weight: dto.weight ?? 1, sortOrder: ++order, createdById: access.userId })),
      });
      if (fresh.length) await audit(tx, access, { action: 'inspection.question_saved', entityType: 'InspectionQuestion', meta: { bulk: fresh.length } });
      return { created: fresh.length, skipped };
    });
  }

  async updateQuestion(access: Access, id: string, dto: SaveQuestionDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const prev = await tx.inspectionQuestion.findUnique({ where: { id }, include: { section: { select: { name: true, archivedAt: true } } } });
      if (!prev) throw new NotFoundException('Soru bulunamadı.');
      if (prev.archivedAt) throw new BadRequestException('Arşivdeki soru düzenlenemez. Önce arşivden geri alın.');
      const data = await this.checkQuestion(tx, dto, prev);
      const row = await tx.inspectionQuestion.update({ where: { id }, data, include: { section: { select: { name: true, archivedAt: true } } } });
      await audit(tx, access, { action: 'inspection.question_saved', entityType: 'InspectionQuestion', entityId: id, meta: { text: row.text, weight: row.weight, before: { text: prev.text, weight: prev.weight, critical: prev.critical } } });
      return questionView(row, (await this.usage(tx))(id));
    });
  }

  async archiveQuestion(access: Access, id: string, archived: boolean) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.inspectionQuestion.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Soru bulunamadı.');
      if (!archived && row.sectionId) {
        const s = await tx.inspectionSection.findUnique({ where: { id: row.sectionId } });
        if (s?.archivedAt) await tx.inspectionSection.update({ where: { id: s.id }, data: { archivedAt: null } });
      }
      await tx.inspectionQuestion.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'inspection.question_archived', entityType: 'InspectionQuestion', entityId: id, meta: { text: row.text, archived } });
      return { ok: true };
    });
  }

  async reorderQuestions(access: Access, dto: ReorderDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      for (const [i, id] of dto.ids.entries()) await tx.inspectionQuestion.updateMany({ where: { id }, data: { sortOrder: i + 1 } });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Formlar
  // -------------------------------------------------------------------------

  private async formViews(tx: Tx, forms: Prisma.InspectionFormGetPayload<object>[]) {
    const ids = forms.map((f) => f.id);
    const qIds = [...new Set(forms.flatMap((f) => f.questionIds))];
    const questions = await tx.inspectionQuestion.findMany({ where: { id: { in: qIds } }, select: { id: true, weight: true, critical: true, archivedAt: true, answerType: true, numberMin: true, numberMax: true, photoRule: true } });
    const qById = new Map(questions.map((q) => [q.id, q]));
    const [stats, schedules] = await Promise.all([
      tx.inspection.groupBy({ by: ['formId'], where: { formId: { in: ids }, status: 'COMPLETED', archivedAt: null }, _count: { _all: true }, _avg: { scorePct: true }, _max: { completedAt: true } }),
      tx.inspectionSchedule.groupBy({ by: ['formId'], where: { formId: { in: ids }, archivedAt: null }, _count: { _all: true } }),
    ]);
    const statOf = new Map(stats.map((s) => [s.formId, s]));
    const schedOf = new Map(schedules.map((s) => [s.formId, s._count._all]));
    const businesses = await tx.business.findMany({ select: { id: true, name: true } });
    const bizName = new Map(businesses.map((b) => [b.id, b.name]));
    return forms.map((f) => {
      const qs = f.questionIds.map((id) => qById.get(id)).filter((q): q is NonNullable<typeof q> => !!q);
      const active = qs.filter((q) => !q.archivedAt);
      const st = statOf.get(f.id);
      return {
        id: f.id,
        name: f.name,
        description: f.description,
        questionIds: f.questionIds,
        questionCount: active.length,
        archivedQuestionCount: qs.length - active.length,
        criticalCount: active.filter((q) => q.critical).length,
        photoCount: active.filter((q) => q.photoRule !== 'NONE').length,
        totalWeight: active.filter((q) => isScorable(q)).reduce((a, q) => a + q.weight, 0),
        passPct: f.passPct,
        businessIds: f.businessIds,
        businessNames: f.businessIds.map((id) => bizName.get(id) ?? 'İşletme'),
        autoTasks: f.autoTasks,
        taskDueDays: f.taskDueDays,
        dailySurvey: f.dailySurvey,
        archived: !!f.archivedAt,
        completedCount: st?._count._all ?? 0,
        avgPct: st?._avg.scorePct === null || st?._avg.scorePct === undefined ? null : Math.round(st._avg.scorePct * 10) / 10,
        lastCompletedAt: st?._max.completedAt ?? null,
        scheduleCount: schedOf.get(f.id) ?? 0,
        updatedAt: f.updatedAt,
      };
    });
  }

  async forms(access: Access, includeArchived = false) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const rows = await tx.inspectionForm.findMany({ where: includeArchived ? {} : { archivedAt: null }, orderBy: [{ archivedAt: 'asc' }, { name: 'asc' }] });
      return { canEdit: canEditLibrary(access), items: await this.formViews(tx, rows) };
    });
  }

  async form(access: Access, id: string) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.inspectionForm.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Form bulunamadı.');
      const [view] = await this.formViews(tx, [row]);
      const qs = await tx.inspectionQuestion.findMany({ where: { id: { in: row.questionIds } }, include: { section: { select: { name: true, archivedAt: true } } } });
      const byId = new Map(qs.map((q) => [q.id, q]));
      const use = await this.usage(tx);
      return { ...view, canEdit: canEditLibrary(access), questions: row.questionIds.map((id) => byId.get(id)).filter((q): q is QuestionRow => !!q).map((q) => questionView(q, use(q.id))) };
    });
  }

  async createForm(access: Access, dto: SaveFormDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      if ((await tx.inspectionForm.count({ where: { archivedAt: null } })) >= MAX_FORMS) throw new BadRequestException(tmsg('En fazla {sayi} etkin form olabilir.', { sayi: MAX_FORMS }));
      const data = await this.checkFormLoose(tx, dto, []);
      const clash = await tx.inspectionForm.findFirst({ where: { archivedAt: null, name: { equals: escapeLike(data.name), mode: 'insensitive' } } });
      if (clash) throw new ConflictException('Bu adda bir form zaten var.');
      const row = await tx.inspectionForm.create({ data: { ...data, accountId: access.accountId, createdById: access.userId } });
      await audit(tx, access, { action: 'inspection.form_saved', entityType: 'InspectionForm', entityId: row.id, meta: { name: row.name, questions: row.questionIds.length, passPct: row.passPct } });
      return (await this.formViews(tx, [row]))[0];
    });
  }

  async updateForm(access: Access, id: string, dto: SaveFormDto) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const prev = await tx.inspectionForm.findUnique({ where: { id } });
      if (!prev) throw new NotFoundException('Form bulunamadı.');
      if (prev.archivedAt) throw new BadRequestException('Arşivdeki form düzenlenemez. Önce arşivden geri alın.');
      // Formda zaten olup sonradan arşivlenen sorular formda kalabilir (yeni denetime girmezler).
      const data = await this.checkFormLoose(tx, dto, prev.questionIds, prev.dailySurvey);
      const clash = await tx.inspectionForm.findFirst({ where: { archivedAt: null, id: { not: id }, name: { equals: escapeLike(data.name), mode: 'insensitive' } } });
      if (clash) throw new ConflictException('Bu adda bir form zaten var.');
      const row = await tx.inspectionForm.update({ where: { id }, data });
      await audit(tx, access, { action: 'inspection.form_saved', entityType: 'InspectionForm', entityId: id, meta: { name: row.name, questions: row.questionIds.length, passPct: row.passPct, before: { questions: prev.questionIds.length, passPct: prev.passPct } } });
      return (await this.formViews(tx, [row]))[0];
    });
  }

  /** Güncellemede: formda önceden olan (sonradan arşivlenmiş) sorular kalabilir. */
  private async checkFormLoose(tx: Tx, dto: SaveFormDto, kept: string[], keptDaily = false) {
    const ids = [...new Set(dto.questionIds)];
    if (ids.length > MAX_QUESTIONS_PER_FORM) throw new BadRequestException(tmsg('Bir formda en fazla {sayi} soru olabilir.', { sayi: MAX_QUESTIONS_PER_FORM }));
    const qs = await tx.inspectionQuestion.findMany({ where: { id: { in: ids } }, select: { id: true, archivedAt: true, answerType: true } });
    const dailySurvey = dto.dailySurvey ?? keptDaily;
    // Günlük anket kısa ve tek dokunuşluk: yalnız evet/hayır soruları.
    if (dailySurvey && qs.some((q) => !q.archivedAt && q.answerType !== 'YES_NO')) throw new BadRequestException('Günlük ankette yalnız evet/hayır soruları olabilir.');
    if (qs.length !== ids.length) throw new BadRequestException('Seçilen sorulardan biri bulunamadı.');
    if (qs.some((q) => q.archivedAt && !kept.includes(q.id))) throw new BadRequestException('Arşivdeki soru forma eklenemez.');
    if (!qs.some((q) => !q.archivedAt)) throw new BadRequestException('Formda en az bir etkin soru olmalı.');
    const bizIds = [...new Set(dto.businessIds ?? [])];
    if (bizIds.length && (await tx.business.count({ where: { id: { in: bizIds } } })) !== bizIds.length) throw new BadRequestException('Seçilen işletmelerden biri bulunamadı.');
    return {
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      questionIds: ids,
      passPct: dto.passPct ?? 80,
      businessIds: bizIds,
      autoTasks: dto.autoTasks ?? true,
      taskDueDays: dto.taskDueDays ?? 3,
      dailySurvey,
    };
  }

  async duplicateForm(access: Access, id: string) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const prev = await tx.inspectionForm.findUnique({ where: { id } });
      if (!prev) throw new NotFoundException('Form bulunamadı.');
      const active = await tx.inspectionQuestion.findMany({ where: { id: { in: prev.questionIds }, archivedAt: null }, select: { id: true } });
      const activeIds = new Set(active.map((q) => q.id));
      const names = new Set((await tx.inspectionForm.findMany({ where: { archivedAt: null }, select: { name: true } })).map((f) => f.name.toLocaleLowerCase('tr')));
      let name = `${prev.name} (kopya)`.slice(0, 80);
      for (let i = 2; names.has(name.toLocaleLowerCase('tr')); i++) name = `${prev.name} (kopya ${i})`.slice(0, 80);
      const row = await tx.inspectionForm.create({
        data: { accountId: access.accountId, name, description: prev.description, questionIds: prev.questionIds.filter((q) => activeIds.has(q)), passPct: prev.passPct, businessIds: prev.businessIds, autoTasks: prev.autoTasks, taskDueDays: prev.taskDueDays, dailySurvey: prev.dailySurvey, createdById: access.userId },
      });
      await audit(tx, access, { action: 'inspection.form_saved', entityType: 'InspectionForm', entityId: row.id, meta: { name, copiedFrom: id } });
      return (await this.formViews(tx, [row]))[0];
    });
  }

  async archiveForm(access: Access, id: string, archived: boolean) {
    requireLibrary(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.inspectionForm.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Form bulunamadı.');
      let schedulesArchived = 0;
      if (archived) {
        // Formun zamanlamaları da durur; planlanmış ama başlamamış denetimler yerinde kalır.
        schedulesArchived = (await tx.inspectionSchedule.updateMany({ where: { formId: id, archivedAt: null }, data: { archivedAt: new Date() } })).count;
      }
      await tx.inspectionForm.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'inspection.form_archived', entityType: 'InspectionForm', entityId: id, meta: { name: row.name, archived, schedulesArchived } });
      return { ok: true, schedulesArchived };
    });
  }

  // -------------------------------------------------------------------------
  // Zamanlanmış denetimler
  // -------------------------------------------------------------------------

  async schedules(access: Access, q: ScheduleQueryDto) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const visible = branches.filter((b) => seesResults(access, b) || canManageBranch(access, b));
      const ids = visible.map((b) => b.id);
      const rows = await tx.inspectionSchedule.findMany({
        where: { branchId: q.branchId ? { in: ids.includes(q.branchId) ? [q.branchId] : [] } : { in: ids }, ...(q.includeArchived ? {} : { archivedAt: null }) },
        include: { form: { select: { name: true, archivedAt: true } } },
        orderBy: [{ archivedAt: 'asc' }, { createdAt: 'asc' }],
      });
      const names = await memberNames(tx, rows.map((r) => r.auditorId));
      const byBranch = new Map(branches.map((b) => [b.id, b]));
      const now = new Date();
      const recent = await tx.inspection.findMany({
        where: { scheduleId: { in: rows.map((r) => r.id) } },
        select: { scheduleId: true, status: true, scorePct: true, passed: true, plannedDay: true, dueAt: true },
        orderBy: { plannedDay: 'desc' },
        take: 2000,
      });
      const bySchedule = new Map<string, typeof recent>();
      for (const r of recent) bySchedule.set(r.scheduleId!, [...(bySchedule.get(r.scheduleId!) ?? []), r]);
      return {
        items: rows.map((r) => {
          const b = byBranch.get(r.branchId);
          const tz = b?.timezone ?? 'Europe/Istanbul';
          const rule = { frequency: r.frequency, weekdays: r.weekdays, monthDays: r.monthDays };
          const list = bySchedule.get(r.id) ?? [];
          const done = list.filter((x) => x.status === 'COMPLETED');
          const missed = list.filter((x) => x.status !== 'COMPLETED' && x.status !== 'CANCELLED' && x.dueAt && x.dueAt < now).length;
          const last = done[0];
          return {
            id: r.id,
            formId: r.formId,
            formName: r.form.name,
            formArchived: !!r.form.archivedAt,
            branchId: r.branchId,
            branchName: b?.name ?? 'Şube',
            businessName: b?.businessName ?? '',
            frequency: r.frequency,
            weekdays: r.weekdays,
            monthDays: r.monthDays,
            dueTime: r.dueTime,
            description: describeSchedule({ ...rule, dueTime: r.dueTime }),
            auditorId: r.auditorId,
            auditorName: r.auditorId ? (names.get(r.auditorId) ?? 'Kişi') : null,
            archived: !!r.archivedAt,
            nextDay: r.archivedAt ? null : nextOccurrence(rule, dayIn(now, tz)),
            generated: list.length,
            completed: done.length,
            missed,
            lastPct: last?.scorePct ?? null,
            lastPassed: last?.passed ?? null,
            canManage: b ? canManageBranch(access, b) : false,
          };
        }),
      };
    });
  }

  private async checkSchedule(tx: Tx, access: Access, dto: SaveScheduleDto) {
    const branch = await loadBranch(tx, dto.branchId, { active: true });
    if (!canManageBranch(access, branch)) throw new ForbiddenException('Bu şubeye denetim planlama yetkiniz yok.');
    const form = await tx.inspectionForm.findUnique({ where: { id: dto.formId } });
    if (!form) throw new BadRequestException('Form bulunamadı.');
    if (form.archivedAt) throw new BadRequestException('Arşivdeki formla denetim zamanlanamaz.');
    if (form.businessIds.length && !form.businessIds.includes(branch.businessId)) throw new BadRequestException('Bu form seçilen şubenin işletmesinde kullanılmıyor.');
    const rule = normalizeSchedule(dto);
    if (typeof rule === 'string') throw new BadRequestException(rule);
    if (dto.auditorId) {
      const ok = (await this.inspections.auditorsFor(tx, access.accountId, branch)).some((a) => a.id === dto.auditorId);
      if (!ok) throw new BadRequestException('Seçilen kişi bu şubede denetim yapamıyor (denetim izni yok).');
    }
    return { branch, data: { formId: form.id, branchId: branch.id, ...rule, dueTime: dto.dueTime ?? '18:00', auditorId: dto.auditorId ?? null } };
  }

  async createSchedule(access: Access, dto: SaveScheduleDto, now = new Date()) {
    if (!access.has(MANAGE)) throw new ForbiddenException('Denetim planlama yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      if ((await tx.inspectionSchedule.count({ where: { archivedAt: null } })) >= MAX_SCHEDULES) throw new BadRequestException(tmsg('En fazla {sayi} etkin zamanlama olabilir.', { sayi: MAX_SCHEDULES }));
      const { data } = await this.checkSchedule(tx, access, dto);
      const row = await tx.inspectionSchedule.create({ data: { ...data, accountId: access.accountId, createdById: access.userId } });
      await audit(tx, access, { action: 'inspection.schedule_saved', entityType: 'InspectionSchedule', entityId: row.id, meta: { formId: row.formId, branchId: row.branchId, frequency: row.frequency } });
      // Bugün kurala uyuyorsa bugünün denetimi hemen açılır.
      const created = await this.inspections.generateIn(tx, access.accountId, now, [row.id]);
      return { id: row.id, createdToday: created };
    });
  }

  async updateSchedule(access: Access, id: string, dto: SaveScheduleDto) {
    return this.db.run(access, async (tx) => {
      const prev = await tx.inspectionSchedule.findUnique({ where: { id }, include: { branch: { select: { businessId: true } } } });
      if (!prev) throw new NotFoundException('Zamanlama bulunamadı.');
      if (!canManageBranch(access, { id: prev.branchId, businessId: prev.branch.businessId })) throw new ForbiddenException('Bu zamanlamayı değiştirme yetkiniz yok.');
      if (prev.archivedAt) throw new BadRequestException('Arşivdeki zamanlama düzenlenemez. Önce arşivden geri alın.');
      const { data } = await this.checkSchedule(tx, access, dto);
      await tx.inspectionSchedule.update({ where: { id }, data });
      await audit(tx, access, { action: 'inspection.schedule_saved', entityType: 'InspectionSchedule', entityId: id, meta: { formId: data.formId, branchId: data.branchId, frequency: data.frequency } });
      return { ok: true };
    });
  }

  async archiveSchedule(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.inspectionSchedule.findUnique({ where: { id }, include: { branch: { select: { businessId: true, archivedAt: true } }, form: { select: { archivedAt: true } } } });
      if (!row) throw new NotFoundException('Zamanlama bulunamadı.');
      if (!canManageBranch(access, { id: row.branchId, businessId: row.branch.businessId })) throw new ForbiddenException('Bu zamanlamayı değiştirme yetkiniz yok.');
      if (!archived && row.form.archivedAt) throw new BadRequestException('Formu arşivde olan zamanlama geri alınamaz. Önce formu arşivden geri alın.');
      if (!archived && row.branch.archivedAt) throw new BadRequestException('Şube arşivde olduğu için zamanlama geri alınamaz.');
      await tx.inspectionSchedule.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'inspection.schedule_archived', entityType: 'InspectionSchedule', entityId: id, meta: { archived } });
      return { ok: true };
    });
  }

  /** Arayüz için: kişi bir şubede denetim başlatabilir ya da planlayabilir mi? */
  static flags(access: Access, b: { id: string; businessId: string }) {
    return { canManage: canManageBranch(access, b), canStart: canStartAt(access, b), anyAccess: hasAny(access) };
  }
}
