import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access, BranchRef } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses, membersCoveringBranch } from '../notifications/recipients';
import { toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { dayIn } from '../workforce/dates';
import { detectImage, maxPhotoBytes } from '../workforce/task-photo-storage';
import { dueAtFor } from '../workforce/task-recurrence';
import { branchPeople } from '../workforce/task-targets';
import { activeBranches, branchTimeZone, expandUnits, loadBranch } from '../workforce/workplace';
import {
  AnswerValue,
  answerError,
  completionGap,
  GAP_TEXT,
  MAX_PHOTOS_PER_ANSWER,
  MAX_PHOTOS_PER_INSPECTION,
  passes,
  QuestionDef,
  scheduleOccursOn,
  scoreAnswer,
  STATUS_LABEL,
  summarize,
} from './inspection';
import { appealState, isAuditorOf, ofThisResult, ownAudit, requireNoPending } from './inspection-appeals';
import { branchNames, canManageBranch, canOversee, canPerform, canSee, canStartAt, dayOf, fmtDayTr, hasAny, memberNames, PERFORM, requireAny, seesResults, VIEW } from './inspection-common';
import { requireOwnResponse, requireResponder, responseState } from './inspection-responses';
import { InspectionPhotoStorage } from './inspection-photo-storage';
import { AnswerDto, CompleteInspectionDto, CorrectiveTaskDto, CreateInspectionDto, InspectionListQueryDto, UpdateInspectionDto } from './inspections.dto';
import { tmsg } from '../i18n/msg';
import { trContains } from '../db/tr-search';

const PAGE_SIZE = 50;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const OPEN: ('PLANNED' | 'IN_PROGRESS')[] = ['PLANNED', 'IN_PROGRESS'];

const INSP_INCLUDE = {
  branch: { select: { name: true, businessId: true, timezone: true, archivedAt: true, business: { select: { name: true, timezone: true } } } },
  auditor: { select: { user: { select: { fullName: true } } } },
} satisfies Prisma.InspectionInclude;

type InspRow = Prisma.InspectionGetPayload<{ include: typeof INSP_INCLUDE }>;
type AnswerRow = Prisma.InspectionAnswerGetPayload<object>;

export interface UploadedPhoto {
  buffer: Buffer;
  size: number;
}

export const refOf = (i: { branchId: string; branch: { businessId: string } }): BranchRef => ({ id: i.branchId, businessId: i.branch.businessId });
const tzOf = (i: InspRow) => branchTimeZone(i.branch);

function isOverdue(i: { status: string; dueAt: Date | null; plannedDay: Date }, now: Date, today: string): boolean {
  if (!OPEN.includes(i.status as 'PLANNED')) return false;
  if (i.dueAt) return i.dueAt < now;
  return dayOf(i.plannedDay) < today;
}

export function defOf(a: AnswerRow): QuestionDef {
  return { answerType: a.answerType, weight: a.weight, critical: a.critical, photoRule: a.photoRule, noteOnFail: a.noteOnFail, allowNa: a.allowNa, numberMin: a.numberMin, numberMax: a.numberMax };
}
export function valueOf(a: Pick<AnswerRow, 'answered' | 'na' | 'yes' | 'scale' | 'number' | 'textValue' | 'note'>): AnswerValue {
  return { answered: a.answered, na: a.na, yes: a.yes, scale: a.scale, number: a.number, textValue: a.textValue, note: a.note };
}

/**
 * Tarihli operasyon denetimleri (44. aşama). Denetim bir formdan açılır;
 * sorular o anki halleriyle kopyalanır. Denetçi soruları telefondan ya da
 * panelden yanıtlar, fotoğraf ekler; puan her yanıtta yeniden hesaplanır.
 * Tamamlanınca sonuç kesinleşir, uygunsuz maddeler için düzeltici görev
 * açılır ve şube yöneticilerine sonuç bildirilir.
 */
@Injectable()
export class InspectionsService {
  private readonly logger = new Logger('Inspections');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: InspectionPhotoStorage,
  ) {}

  // -------------------------------------------------------------------------
  // Ortak
  // -------------------------------------------------------------------------

  /** Şubede denetim yapabilecek aktif kişiler (atama seçenekleri). */
  async auditorsFor(tx: Tx, accountId: string, branch: BranchRef) {
    const [accesses, branches] = await Promise.all([memberAccesses(tx, accountId), activeBranches(tx)]);
    const units = await tx.membershipUnit.findMany({ select: { membershipId: true, businessId: true, branchId: true } });
    const unitsOf = new Map<string, { businessId: string | null; branchId: string | null }[]>();
    for (const u of units) unitsOf.set(u.membershipId, [...(unitsOf.get(u.membershipId) ?? []), u]);
    const ok = accesses.filter((a) => {
      if (canStartAt(a, branch)) return true;
      // Kendi kapsamında denetim izni olan kişi (ör. vardiya sorumlusu) şubede çalışıyorsa atanabilir.
      if (a.scopeOf(PERFORM) !== 'OWN') return false;
      return expandUnits(unitsOf.get(a.membershipId) ?? [], branches).branches.some((b) => b.id === branch.id);
    });
    const names = await tx.membership.findMany({ where: { id: { in: ok.map((a) => a.membershipId) } }, select: { id: true, user: { select: { fullName: true } }, role: { select: { name: true } } } });
    return names.map((m) => ({ id: m.id, name: m.user.fullName, roleName: m.role.name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  /** `lock`: denetimi değiştiren işler aynı kayıtta sırayla yürür (son fotoğraf yeri, tamamlama, itiraz kararı). */
  async load(tx: Tx, access: Access, id: string, lock = false): Promise<InspRow> {
    requireAny(access);
    if (lock) await tx.$queryRaw(Prisma.sql`SELECT id FROM inspections WHERE id = ${id}::uuid FOR NO KEY UPDATE`);
    const row = await tx.inspection.findUnique({ where: { id }, include: INSP_INCLUDE });
    if (!row || !canSee(access, row, refOf(row))) throw new NotFoundException('Denetim bulunamadı.');
    return row;
  }

  async myName(tx: Tx, access: Access): Promise<string> {
    const m = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
    return m?.user.fullName ?? 'Kişi';
  }

  /** Görülebilen şubeler (arşivdekiler dahil, geçmiş kayıtlar için). */
  private async visibleBranchIds(tx: Tx, access: Access): Promise<string[]> {
    const rows = await tx.branch.findMany({ select: { id: true, businessId: true } });
    return rows.filter((b) => seesResults(access, b)).map((b) => b.id);
  }

  /** Yanıtlardan anlık puanı hesaplar ve denetime yazar. */
  async refreshScore(tx: Tx, inspectionId: string) {
    const answers = await tx.inspectionAnswer.findMany({ where: { inspectionId } });
    const s = summarize(answers.map((a) => ({ ...defOf(a), ...valueOf(a), sectionName: a.sectionName })));
    await tx.inspection.update({
      where: { id: inspectionId },
      data: { earned: s.earned, possible: s.possible, scorePct: s.pct, criticalFailed: s.criticalFailed, failedCount: s.failedCount, questionCount: s.total },
    });
    return s;
  }

  private rowView(i: InspRow, extra: { answered?: number; openTasks?: number; tasks?: number; appeal?: { status: string; createdAt: Date } }, access: Access, now: Date) {
    const tz = tzOf(i);
    const today = dayIn(now, tz);
    const overdue = isOverdue(i, now, today);
    const ref = refOf(i);
    return {
      id: i.id,
      branchId: i.branchId,
      branchName: i.branch.name,
      businessId: i.branch.businessId,
      businessName: i.branch.business.name,
      formId: i.formId,
      formName: i.formName,
      scheduled: !!i.scheduleId,
      status: i.status,
      statusLabel: overdue ? 'Gecikti' : STATUS_LABEL[i.status],
      overdue,
      plannedDay: dayOf(i.plannedDay),
      dueAt: i.dueAt,
      auditorId: i.auditorId,
      auditorName: i.auditor?.user.fullName ?? null,
      startedAt: i.startedAt,
      completedAt: i.completedAt,
      completedByName: i.completedByName,
      passPct: i.passPct,
      earned: i.earned,
      possible: i.possible,
      scorePct: i.scorePct,
      passed: i.passed,
      criticalFailed: i.criticalFailed,
      failedCount: i.failedCount,
      questionCount: i.questionCount,
      answeredCount: extra.answered ?? 0,
      taskCount: extra.tasks ?? 0,
      openTaskCount: extra.openTasks ?? 0,
      summary: i.summary,
      cancelReason: i.cancelReason,
      archived: !!i.archivedAt,
      /** Bu sonuca yapılan son itirazın durumu (yeniden açılıp bitirilen denetimde eski itiraz sayılmaz). */
      appealStatus: extra.appeal && ofThisResult(extra.appeal, i) ? extra.appeal.status : null,
      canPerform: OPEN.includes(i.status as 'PLANNED') && !i.archivedAt && canPerform(access, i, ref),
      canManage: canManageBranch(access, ref),
      canOversee: canOversee(access, ref),
    };
  }

  private async extras(tx: Tx, ids: string[]) {
    if (!ids.length) return () => ({ answered: 0, tasks: 0, openTasks: 0, appeal: undefined });
    const [answered, tasks, appeals] = await Promise.all([
      tx.inspectionAnswer.groupBy({ by: ['inspectionId'], where: { inspectionId: { in: ids }, answered: true }, _count: { _all: true } }),
      tx.inspectionAnswer.findMany({ where: { inspectionId: { in: ids }, correctiveTaskId: { not: null } }, select: { inspectionId: true, correctiveTaskId: true, correctiveTask: { select: { status: true } } } }),
      tx.inspectionAppeal.findMany({ where: { inspectionId: { in: ids } }, select: { inspectionId: true, status: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    const lastAppeal = new Map(appeals.map((a) => [a.inspectionId, a]));
    const ans = new Map(answered.map((a) => [a.inspectionId, a._count._all]));
    const taskSets = new Map<string, Map<string, boolean>>();
    for (const t of tasks) {
      const m = taskSets.get(t.inspectionId) ?? new Map<string, boolean>();
      m.set(t.correctiveTaskId!, t.correctiveTask?.status === 'OPEN');
      taskSets.set(t.inspectionId, m);
    }
    return (id: string) => {
      const m = taskSets.get(id);
      return { answered: ans.get(id) ?? 0, tasks: m?.size ?? 0, openTasks: m ? [...m.values()].filter(Boolean).length : 0, appeal: lastAppeal.get(id) };
    };
  }

  // -------------------------------------------------------------------------
  // Liste
  // -------------------------------------------------------------------------

  private async zones(tx: Tx) {
    const rows = await tx.branch.findMany({ select: { id: true, timezone: true, business: { select: { timezone: true } } } });
    return new Map(rows.map((b) => [b.id, b.timezone ?? b.business.timezone]));
  }

  private async listWhere(tx: Tx, access: Access, q: InspectionListQueryDto, now: Date): Promise<Prisma.InspectionWhereInput> {
    const visible = await this.visibleBranchIds(tx, access);
    const and: Prisma.InspectionWhereInput[] = [{ OR: [{ branchId: { in: visible } }, ...(access.has(PERFORM) ? [{ auditorId: access.membershipId }] : [])] }];
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.businessId) and.push({ branch: { businessId: q.businessId } });
    if (q.formId) and.push({ formId: q.formId });
    if (q.auditorId) and.push({ auditorId: q.auditorId });
    if (q.from) and.push({ plannedDay: { gte: new Date(`${q.from}T00:00:00Z`) } });
    if (q.to) and.push({ plannedDay: { lte: new Date(`${q.to}T00:00:00Z`) } });
    and.push({ archivedAt: q.archived ? { not: null } : null });
    if (q.status === 'OPEN') and.push({ status: { in: OPEN } });
    else if (q.status === 'OVERDUE') {
      and.push({ status: { in: OPEN } });
      // Son saati olmayan denetim, planlandığı gün şubenin saatinde bitince gecikir.
      const zones = new Map<string, string[]>();
      for (const [id, tz] of await this.zones(tx)) zones.set(tz, [...(zones.get(tz) ?? []), id]);
      and.push({ OR: [{ dueAt: { lt: now } }, ...[...zones].map(([tz, ids]) => ({ dueAt: null, branchId: { in: ids }, plannedDay: { lt: new Date(`${dayIn(now, tz)}T00:00:00Z`) } }))] });
    } else if (q.status) and.push({ status: q.status });
    if (q.result === 'passed') and.push({ status: 'COMPLETED', passed: true });
    if (q.result === 'failed') and.push({ status: 'COMPLETED', passed: false });
    if (q.result === 'critical') and.push({ status: 'COMPLETED', criticalFailed: { gt: 0 } });
    if (q.appeal) and.push({ appeals: { some: q.appeal === 'PENDING' ? { status: 'PENDING' } : {} } });
    if (q.q?.trim()) {
      const t = q.q.trim();
      and.push({ OR: [trContains('formName', t), { branch: trContains('name', t) }, trContains('summary', t)] });
    }
    return { AND: and };
  }

  async list(access: Access, q: InspectionListQueryDto, now = new Date()) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const where = await this.listWhere(tx, access, q, now);
      const page = q.page ?? 1;
      const [count, rows, all] = await Promise.all([
        tx.inspection.count({ where }),
        tx.inspection.findMany({ where, include: INSP_INCLUDE, orderBy: [{ plannedDay: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
        tx.inspection.findMany({ where, select: { id: true, status: true, scorePct: true, passed: true, criticalFailed: true, dueAt: true, plannedDay: true, branchId: true }, take: 10_000 }),
      ]);
      const ex = await this.extras(tx, rows.map((r) => r.id));
      const completed = all.filter((r) => r.status === 'COMPLETED');
      const pcts = completed.map((r) => r.scorePct).filter((p): p is number => p !== null);
      const openTasks = await tx.inspectionAnswer.findMany({
        where: { inspectionId: { in: completed.map((r) => r.id) }, correctiveTask: { status: 'OPEN' } },
        select: { correctiveTaskId: true },
        distinct: ['correctiveTaskId'],
      });
      const zones = await this.zones(tx);
      return {
        page,
        pageSize: PAGE_SIZE,
        count,
        totals: {
          count: all.length,
          completed: completed.length,
          open: all.filter((r) => OPEN.includes(r.status as 'PLANNED')).length,
          overdue: all.filter((r) => isOverdue(r, now, dayIn(now, zones.get(r.branchId)!))).length,
          cancelled: all.filter((r) => r.status === 'CANCELLED').length,
          avgPct: pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : null,
          passRate: completed.length ? Math.round((completed.filter((r) => r.passed).length / completed.length) * 1000) / 10 : null,
          failed: completed.filter((r) => r.passed === false).length,
          criticalFails: completed.filter((r) => r.criticalFailed > 0).length,
          openTasks: openTasks.length,
        },
        items: rows.map((r) => this.rowView(r, ex(r.id), access, now)),
      };
    });
  }

  async exportList(access: Access, q: InspectionListQueryDto, now = new Date()) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const where = await this.listWhere(tx, access, q, now);
      const rows = await tx.inspection.findMany({ where, include: INSP_INCLUDE, orderBy: [{ plannedDay: 'desc' }, { createdAt: 'desc' }], take: 10_000 });
      const ex = await this.extras(tx, rows.map((r) => r.id));
      const views = rows.map((r) => this.rowView(r, ex(r.id), access, now));
      const columns: { header: string; value: (v: (typeof views)[number]) => string | number | null }[] = [
        { header: 'Gün', value: (v) => v.plannedDay },
        { header: 'İşletme', value: (v) => v.businessName },
        { header: 'Şube', value: (v) => v.branchName },
        { header: 'Form', value: (v) => v.formName },
        { header: 'Durum', value: (v) => v.statusLabel },
        { header: 'Denetçi', value: (v) => v.completedByName ?? v.auditorName },
        { header: 'Puan (%)', value: (v) => v.scorePct },
        { header: 'Geçme eşiği (%)', value: (v) => v.passPct },
        { header: 'Sonuç', value: (v) => (v.status !== 'COMPLETED' ? '' : v.passed ? 'Geçti' : 'Kaldı') },
        { header: 'Kazanılan puan', value: (v) => v.earned },
        { header: 'Alınabilecek puan', value: (v) => v.possible },
        { header: 'Uygunsuz madde', value: (v) => v.failedCount },
        { header: 'Kritik uygunsuzluk', value: (v) => v.criticalFailed },
        { header: 'Soru', value: (v) => v.questionCount },
        { header: 'Düzeltici görev', value: (v) => v.taskCount },
        { header: 'Açık görev', value: (v) => v.openTaskCount },
        { header: 'Tamamlanma', value: (v) => (v.completedAt ? new Date(v.completedAt).toISOString() : null) },
        { header: 'Not', value: (v) => v.summary },
      ];
      await audit(tx, access, { action: 'inspection.exported', entityType: 'Inspection', meta: { table: 'list', format: q.format ?? 'csv', rows: views.length } });
      const base = `denetimler-${dayOf(now)}`;
      if (q.format === 'xlsx') {
        const cells: XlsxCell[][] = [columns.map((c) => c.header), ...views.map((v) => columns.map((c) => c.value(v) as XlsxCell))];
        return { filename: `${base}.xlsx`, mime: XLSX_MIME, body: buildXlsx([{ name: 'Denetimler', rows: cells }]) as Buffer | string };
      }
      return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, views) as Buffer | string };
    });
  }

  /**
   * Personel ekranı: bana atanmış ya da şubemde başlatabileceğim açık
   * denetimler, son 30 günde tamamladıklarım ve başlatabileceğim formlar.
   */
  async my(access: Access, now = new Date()) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const startable = branches.filter((b) => canStartAt(access, b));
      const since = new Date(now.getTime() - 30 * 86_400_000);
      const rows = await tx.inspection.findMany({
        where: {
          archivedAt: null,
          OR: [
            { status: { in: OPEN }, OR: [{ auditorId: access.membershipId }, { branchId: { in: startable.map((b) => b.id) } }] },
            { status: 'COMPLETED', completedAt: { gte: since }, OR: [{ auditorId: access.membershipId }, { completedById: access.userId }] },
          ],
        },
        include: INSP_INCLUDE,
        orderBy: [{ plannedDay: 'asc' }, { createdAt: 'asc' }],
        take: 200,
      });
      const visibleRows = rows.filter((r) => canSee(access, r, refOf(r)));
      const ex = await this.extras(tx, visibleRows.map((r) => r.id));
      const forms = startable.length ? await tx.inspectionForm.findMany({ where: { archivedAt: null }, orderBy: { name: 'asc' } }) : [];
      const activeQ = new Set((await tx.inspectionQuestion.findMany({ where: { archivedAt: null }, select: { id: true } })).map((q) => q.id));
      const views = visibleRows.map((r) => this.rowView(r, ex(r.id), access, now));
      return {
        open: views.filter((v) => OPEN.includes(v.status as 'PLANNED')),
        recent: views.filter((v) => v.status === 'COMPLETED').reverse(),
        branches: startable.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.businessName })),
        forms: forms
          .map((f) => ({ id: f.id, name: f.name, description: f.description, businessIds: f.businessIds, questionCount: f.questionIds.filter((q) => activeQ.has(q)).length, passPct: f.passPct }))
          .filter((f) => f.questionCount > 0),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Açma
  // -------------------------------------------------------------------------

  /**
   * Formdan denetim açar: soruların o anki hali kopyalanır. Arşivdeki
   * sorular girmez. `actorUserId`: açan kişi (zamanlayıcıda kuralı kuran).
   */
  private async openFromForm(
    tx: Tx,
    accountId: string,
    input: { branch: BranchRef; tz: string; formId: string; plannedDay: string; dueTime: string | null; auditorId: string | null; scheduleId: string | null; start: boolean; actorUserId: string },
    now: Date,
  ) {
    const form = await tx.inspectionForm.findUnique({ where: { id: input.formId } });
    if (!form) throw new BadRequestException('Form bulunamadı.');
    if (form.archivedAt) throw new BadRequestException('Arşivdeki formla denetim açılamaz. Önce formu arşivden geri alın.');
    if (form.businessIds.length && !form.businessIds.includes(input.branch.businessId)) throw new BadRequestException('Bu form seçilen şubenin işletmesinde kullanılmıyor.');
    const qs = await tx.inspectionQuestion.findMany({ where: { id: { in: form.questionIds }, archivedAt: null }, include: { section: { select: { name: true } } } });
    const byId = new Map(qs.map((q) => [q.id, q]));
    const ordered = form.questionIds.map((id) => byId.get(id)).filter((q): q is (typeof qs)[number] => !!q);
    if (!ordered.length) throw new BadRequestException('Formda etkin soru yok. Forma soru ekleyin.');
    const tz = input.tz;
    const id = randomUUID();
    const insp = await tx.inspection.create({
      data: {
        id,
        accountId,
        branchId: input.branch.id,
        formId: form.id,
        formName: form.name,
        scheduleId: input.scheduleId,
        status: input.start ? 'IN_PROGRESS' : 'PLANNED',
        plannedDay: new Date(`${input.plannedDay}T00:00:00Z`),
        dueAt: dueAtFor(input.plannedDay, input.dueTime, tz),
        auditorId: input.auditorId,
        startedAt: input.start ? now : null,
        startedById: input.start ? input.actorUserId : null,
        passPct: form.passPct,
        autoTasks: form.autoTasks,
        taskDueDays: form.taskDueDays,
        questionCount: ordered.length,
        possible: 0,
        createdById: input.actorUserId,
      },
    });
    await tx.inspectionAnswer.createMany({
      data: ordered.map((q, i) => ({
        accountId,
        inspectionId: id,
        questionId: q.id,
        sortOrder: i + 1,
        sectionName: q.section?.name ?? null,
        text: q.text,
        guidance: q.guidance,
        answerType: q.answerType,
        weight: q.weight,
        critical: q.critical,
        photoRule: q.photoRule,
        noteOnFail: q.noteOnFail,
        allowNa: q.allowNa,
        numberMin: q.numberMin,
        numberMax: q.numberMax,
        numberUnit: q.numberUnit,
      })),
    });
    return insp;
  }

  async create(access: Access, dto: CreateInspectionDto, now = new Date()) {
    requireAny(access);
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      const manage = canManageBranch(access, branch);
      const start = dto.start ?? false;
      if (!manage) {
        // Denetim izniyle yalnızca kendisi için hemen başlatabilir.
        if (!canStartAt(access, branch)) throw new ForbiddenException('Bu şubede denetim yapma yetkiniz yok.');
        if (!start) throw new ForbiddenException('İleri tarihli denetim planlamak için yönetici yetkisi gerekir. Denetimi hemen başlatabilirsiniz.');
        if (dto.auditorId && dto.auditorId !== access.membershipId) throw new ForbiddenException('Başkası adına denetim başlatamazsınız.');
      }
      const tz = branchTimeZone(branch);
      const today = dayIn(now, tz);
      const plannedDay = start ? today : (dto.plannedDay ?? today);
      if (!start && plannedDay < today) throw new BadRequestException('Geçmiş güne denetim planlanamaz.');
      let auditorId = start ? access.membershipId : (dto.auditorId ?? null);
      if (start && dto.auditorId && manage) auditorId = dto.auditorId;
      if (auditorId && auditorId !== access.membershipId) {
        const ok = (await this.auditorsFor(tx, access.accountId, branch)).some((a) => a.id === auditorId);
        if (!ok) throw new BadRequestException('Seçilen kişi bu şubede denetim yapamıyor (denetim izni yok).');
      }
      const insp = await this.openFromForm(tx, access.accountId, { branch, tz, formId: dto.formId, plannedDay, dueTime: dto.dueTime ?? null, auditorId, scheduleId: null, start, actorUserId: access.userId }, now);
      await audit(tx, access, { action: 'inspection.created', entityType: 'Inspection', entityId: insp.id, meta: { branchId: branch.id, formId: dto.formId, plannedDay, start } });
      if (auditorId && auditorId !== access.membershipId) {
        await this.notifications.notify(tx, access.accountId, {
          kind: 'INSPECTION_ASSIGNED',
          title: `Size denetim atandı: ${insp.formName}`,
          body: `${branch.name} · ${fmtDayTr(plannedDay)}`,
          entityType: 'INSPECTION',
          entityId: insp.id,
          branchId: branch.id,
          recipients: [auditorId],
          exclude: access.membershipId,
        });
      }
      return { id: insp.id, status: insp.status };
    });
  }

  async update(access: Access, id: string, dto: UpdateInspectionDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id);
      if (!canManageBranch(access, refOf(insp))) throw new ForbiddenException('Bu denetimi değiştirme yetkiniz yok.');
      if (!OPEN.includes(insp.status as 'PLANNED')) throw new BadRequestException('Yalnızca planlanmış ya da süren denetim değiştirilebilir.');
      const tz = tzOf(insp);
      const day = dto.plannedDay ?? dayOf(insp.plannedDay);
      if (dto.plannedDay && insp.status === 'PLANNED' && dto.plannedDay < dayIn(now, tz)) throw new BadRequestException('Geçmiş güne denetim planlanamaz.');
      if (dto.plannedDay && insp.status === 'IN_PROGRESS') throw new BadRequestException('Başlamış denetimin günü değiştirilemez.');
      const prevDueTime = insp.dueAt ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(insp.dueAt) : null;
      const dueTime = dto.dueTime !== undefined ? dto.dueTime : prevDueTime;
      const data: Prisma.InspectionUncheckedUpdateInput = { plannedDay: new Date(`${day}T00:00:00Z`), dueAt: dueAtFor(day, dueTime, tz), overdueNotifiedAt: null };
      if (dto.auditorId !== undefined) {
        if (dto.auditorId) {
          const ok = (await this.auditorsFor(tx, access.accountId, refOf(insp))).some((a) => a.id === dto.auditorId);
          if (!ok) throw new BadRequestException('Seçilen kişi bu şubede denetim yapamıyor (denetim izni yok).');
        }
        data.auditorId = dto.auditorId;
      }
      await tx.inspection.update({ where: { id }, data });
      if (dto.auditorId && dto.auditorId !== insp.auditorId && dto.auditorId !== access.membershipId) {
        await this.notifications.notify(tx, access.accountId, {
          kind: 'INSPECTION_ASSIGNED',
          title: `Size denetim atandı: ${insp.formName}`,
          body: `${insp.branch.name} · ${fmtDayTr(day)}`,
          entityType: 'INSPECTION',
          entityId: id,
          branchId: insp.branchId,
          recipients: [dto.auditorId],
        });
      }
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Ayrıntı
  // -------------------------------------------------------------------------

  async detail(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id);
      const answers = await tx.inspectionAnswer.findMany({
        where: { inspectionId: id },
        include: { photos: { select: { id: true, createdAt: true, uploadedById: true, source: true }, orderBy: { createdAt: 'asc' } }, correctiveTask: { select: { id: true, title: true, status: true, dueAt: true, completedAt: true, assigneeId: true, urgent: true } } },
        orderBy: { sortOrder: 'asc' },
      });
      const ex = await this.extras(tx, [id]);
      const s = summarize(answers.map((a) => ({ ...defOf(a), ...valueOf(a), sectionName: a.sectionName })));
      const names = await memberNames(tx, answers.map((a) => a.correctiveTask?.assigneeId));
      const answerers = await tx.user.findMany({ where: { id: { in: [...new Set(answers.map((a) => a.answeredById).filter((x): x is string => !!x))] } }, select: { id: true, fullName: true } });
      const answererName = new Map(answerers.map((u) => [u.id, u.fullName]));
      const view = this.rowView(insp, ex(id), access, now);
      const appeals = await appealState(tx, access, insp, answers);
      const responses = await responseState(tx, access, insp, answers.map((a) => a.answeredById));
      // Önceki denetim (aynı şube ve form): fark gösterimi için.
      const prev = await tx.inspection.findFirst({
        where: { branchId: insp.branchId, formId: insp.formId, status: 'COMPLETED', archivedAt: null, id: { not: id }, plannedDay: { lte: insp.plannedDay } },
        orderBy: [{ plannedDay: 'desc' }, { completedAt: 'desc' }],
        select: { id: true, plannedDay: true, scorePct: true, passed: true },
      });
      const prevAnswers = prev ? await tx.inspectionAnswer.findMany({ where: { inspectionId: prev.id }, select: { questionId: true, passed: true } }) : [];
      const prevPassed = new Map(prevAnswers.filter((a) => a.questionId).map((a) => [a.questionId!, a.passed]));
      return {
        ...view,
        ...appeals,
        ...responses.view,
        live: { earned: s.earned, possible: s.possible, pct: s.pct, answered: s.answered, total: s.total, passedCount: s.passedCount, failedCount: s.failedCount, naCount: s.naCount, criticalFailed: s.criticalFailed, wouldPass: passes(s, insp.passPct) },
        sections: s.sections,
        previous: prev ? { id: prev.id, plannedDay: dayOf(prev.plannedDay), scorePct: prev.scorePct, passed: prev.passed } : null,
        answers: answers.map((a) => {
          const sc = scoreAnswer(defOf(a), valueOf(a));
          const auditPhotos = a.photos.filter((p) => p.source === 'AUDIT');
          const gap = completionGap(defOf(a), valueOf(a), auditPhotos.length);
          return {
            id: a.id,
            questionId: a.questionId,
            sortOrder: a.sortOrder,
            sectionName: a.sectionName,
            text: a.text,
            guidance: a.guidance,
            answerType: a.answerType,
            weight: a.weight,
            critical: a.critical,
            photoRule: a.photoRule,
            noteOnFail: a.noteOnFail,
            allowNa: a.allowNa,
            numberMin: a.numberMin,
            numberMax: a.numberMax,
            numberUnit: a.numberUnit,
            answered: a.answered,
            na: a.na,
            yes: a.yes,
            scale: a.scale,
            number: a.number,
            textValue: a.textValue,
            note: a.note,
            earned: sc.scored ? sc.earned : null,
            possible: sc.scored ? sc.possible : null,
            passed: sc.passed,
            gap,
            gapText: gap ? GAP_TEXT[gap] : null,
            answeredAt: a.answeredAt,
            answeredByName: a.answeredById ? (answererName.get(a.answeredById) ?? null) : null,
            previousPassed: a.questionId ? (prevPassed.get(a.questionId) ?? null) : null,
            photos: auditPhotos.map((p) => ({ id: p.id, createdAt: p.createdAt, mine: p.uploadedById === access.userId })),
            response: responses.byAnswer.get(a.id) ?? null,
            branchPhotos: a.photos.filter((p) => p.source === 'BRANCH').map((p) => ({ id: p.id, createdAt: p.createdAt, canRemove: responses.mayEdit(p.uploadedById) })),
            task: a.correctiveTask
              ? { id: a.correctiveTask.id, title: a.correctiveTask.title, status: a.correctiveTask.status, dueAt: a.correctiveTask.dueAt, completedAt: a.correctiveTask.completedAt, urgent: a.correctiveTask.urgent, assigneeName: a.correctiveTask.assigneeId ? (names.get(a.correctiveTask.assigneeId) ?? null) : null }
              : null,
          };
        }),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Yanıtlama
  // -------------------------------------------------------------------------

  /** Planlı denetim ilk yanıtla kendiliğinden başlar. */
  private async ensureStarted(tx: Tx, access: Access, insp: InspRow, now: Date) {
    if (insp.archivedAt) throw new BadRequestException('Arşivdeki denetim değiştirilemez.');
    if (!OPEN.includes(insp.status as 'PLANNED')) throw new BadRequestException({ statusCode: 400, code: 'INSPECTION_CLOSED', message: insp.status === 'COMPLETED' ? 'Denetim tamamlandı; yanıtlar değiştirilemez.' : 'Denetim iptal edildi.' });
    if (!canPerform(access, insp, refOf(insp))) throw new ForbiddenException('Bu denetimi yapma yetkiniz yok.');
    if (insp.status === 'PLANNED') {
      await tx.inspection.update({ where: { id: insp.id }, data: { status: 'IN_PROGRESS', startedAt: now, startedById: access.userId, auditorId: insp.auditorId ?? access.membershipId } });
    }
  }

  async start(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id, true);
      await this.ensureStarted(tx, access, insp, now);
      return { ok: true };
    });
  }

  async answer(access: Access, id: string, answerId: string, dto: AnswerDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id, true);
      await this.ensureStarted(tx, access, insp, now);
      const a = await tx.inspectionAnswer.findFirst({ where: { id: answerId, inspectionId: id } });
      if (!a) throw new NotFoundException('Soru bulunamadı.');
      const def = defOf(a);
      let value = valueOf(a);
      if (dto.clear) {
        value = { answered: false, na: false, yes: null, scale: null, number: null, textValue: null, note: value.note };
      } else {
        const setsValue = dto.na !== undefined || dto.yes !== undefined || dto.scale !== undefined || dto.number !== undefined || dto.textValue !== undefined;
        if (setsValue) {
          const na = dto.na === true;
          value = {
            answered: true,
            na,
            yes: na || def.answerType !== 'YES_NO' ? null : (dto.yes ?? null),
            scale: na || def.answerType !== 'SCALE' ? null : (dto.scale ?? null),
            number: na || def.answerType !== 'NUMBER' ? null : (dto.number ?? null),
            textValue: na || def.answerType !== 'TEXT' ? null : (dto.textValue?.trim() || null),
            note: value.note,
          };
          const err = answerError(def, value);
          if (err) throw new BadRequestException(err);
        }
      }
      if (dto.note !== undefined) value.note = dto.note?.trim() || null;
      const sc = scoreAnswer(def, value);
      await tx.inspectionAnswer.update({
        where: { id: a.id },
        data: {
          answered: value.answered,
          na: value.na,
          yes: value.yes,
          scale: value.scale,
          number: value.number,
          textValue: value.textValue,
          note: value.note,
          earned: sc.scored ? sc.earned : null,
          passed: sc.passed,
          answeredAt: value.answered ? now : null,
          answeredById: value.answered ? access.userId : null,
        },
      });
      const s = await this.refreshScore(tx, id);
      const photos = await tx.inspectionPhoto.count({ where: { answerId: a.id, source: 'AUDIT' } });
      const gap = completionGap(def, value, photos);
      return {
        answer: { id: a.id, ...value, earned: sc.scored ? sc.earned : null, possible: sc.scored ? sc.possible : null, passed: sc.passed, gap, gapText: gap ? GAP_TEXT[gap] : null },
        live: { earned: s.earned, possible: s.possible, pct: s.pct, answered: s.answered, total: s.total, failedCount: s.failedCount, criticalFailed: s.criticalFailed, wouldPass: passes(s, insp.passPct) },
      };
    });
  }

  addPhoto(access: Access, id: string, answerId: string, file: UploadedPhoto | undefined, now = new Date()) {
    return this.savePhoto(access, id, answerId, file, 'AUDIT', (tx, insp) => this.ensureStarted(tx, access, insp, now), now);
  }

  /** Fotoğrafı saklar; sınırlar denetçi ve şube için ayrı sayılır. `guard` yetkiyi ve denetimin durumunu denetler. */
  async savePhoto(access: Access, id: string, answerId: string, file: UploadedPhoto | undefined, source: 'AUDIT' | 'BRANCH', guard: (tx: Tx, insp: InspRow) => Promise<void>, now?: Date) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Fotoğraf seçin.');
    if (file.size > maxPhotoBytes()) throw new BadRequestException(tmsg('Fotoğraf en fazla {mb} MB olabilir.', { mb: Math.round(maxPhotoBytes() / 1024 / 1024) }));
    const image = detectImage(file.buffer);
    if (!image) throw new BadRequestException({ statusCode: 400, code: 'PHOTO_TYPE', message: 'Yalnızca JPEG, PNG ya da WebP fotoğraf yüklenebilir.' });
    const photoId = randomUUID();
    const key = InspectionPhotoStorage.keyFor(access.accountId, id, photoId, image.ext);
    let written = false;
    try {
      return await this.db.run(access, async (tx) => {
        const insp = await this.load(tx, access, id, true);
        await guard(tx, insp);
        const a = await tx.inspectionAnswer.findFirst({ where: { id: answerId, inspectionId: id }, include: { _count: { select: { photos: { where: { source } } } } } });
        if (!a) throw new NotFoundException('Soru bulunamadı.');
        if (a._count.photos >= MAX_PHOTOS_PER_ANSWER) throw new BadRequestException(tmsg('Bir soruya en fazla {sayi} fotoğraf eklenebilir.', { sayi: MAX_PHOTOS_PER_ANSWER }));
        if ((await tx.inspectionPhoto.count({ where: { inspectionId: id, source } })) >= MAX_PHOTOS_PER_INSPECTION) throw new BadRequestException(tmsg('Bir denetimde en fazla {sayi} fotoğraf olabilir.', { sayi: MAX_PHOTOS_PER_INSPECTION }));
        // Şube fotoğrafında saat kilitten sonra alınır: eklendiği sonuçtan önce görünmesin.
        const createdAt = now ?? new Date();
        await tx.inspectionPhoto.create({ data: { id: photoId, accountId: access.accountId, inspectionId: id, answerId, storageKey: key, mimeType: image.mime, sizeBytes: file.size, uploadedById: access.userId, source, createdAt } });
        await this.storage.save(key, file.buffer);
        written = true;
        return { id: photoId, answerId, createdAt };
      });
    } catch (e) {
      if (written) await this.storage.remove([key]);
      throw e;
    }
  }

  async removePhoto(access: Access, id: string, photoId: string) {
    let key: string | null = null;
    const res = await this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id, true);
      const photo = await tx.inspectionPhoto.findFirst({ where: { id: photoId, inspectionId: id } });
      if (!photo) throw new NotFoundException('Fotoğraf bulunamadı.');
      const branchPhoto = photo.source === 'BRANCH';
      if (branchPhoto) {
        await requireResponder(tx, access, insp);
        requireOwnResponse(access, insp, photo.uploadedById);
      } else if (!OPEN.includes(insp.status as 'PLANNED')) throw new BadRequestException('Tamamlanan ya da iptal edilen denetimin fotoğrafı kaldırılamaz.');
      const manager = canManageBranch(access, refOf(insp));
      if (!branchPhoto && !manager && (photo.uploadedById !== access.userId || !canPerform(access, insp, refOf(insp)))) throw new ForbiddenException('Bu fotoğrafı yalnızca yükleyen kişi ya da yönetici kaldırabilir.');
      await tx.inspectionPhoto.delete({ where: { id: photoId } });
      key = photo.storageKey;
      return { ok: true };
    });
    if (key) await this.storage.remove([key]);
    return res;
  }

  async photoFile(access: Access, id: string, photoId: string) {
    const photo = await this.db.run(access, async (tx) => {
      await this.load(tx, access, id);
      const p = await tx.inspectionPhoto.findFirst({ where: { id: photoId, inspectionId: id }, select: { storageKey: true, mimeType: true } });
      if (!p) throw new NotFoundException('Fotoğraf bulunamadı.');
      return p;
    });
    try {
      return { data: await this.storage.read(photo.storageKey), mimeType: photo.mimeType };
    } catch {
      throw new NotFoundException('Fotoğraf dosyası bulunamadı.');
    }
  }

  // -------------------------------------------------------------------------
  // Tamamlama, yeniden açma, iptal, arşiv
  // -------------------------------------------------------------------------

  async complete(access: Access, id: string, dto: CompleteInspectionDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id, true);
      await this.ensureStarted(tx, access, insp, now);
      const answers = await tx.inspectionAnswer.findMany({ where: { inspectionId: id }, include: { _count: { select: { photos: { where: { source: 'AUDIT' } } } } }, orderBy: { sortOrder: 'asc' } });
      const gaps = answers
        .map((a) => ({ a, gap: completionGap(defOf(a), valueOf(a), a._count.photos) }))
        .filter((x) => x.gap)
        .map((x) => ({ answerId: x.a.id, sortOrder: x.a.sortOrder, text: x.a.text, gap: x.gap!, gapText: GAP_TEXT[x.gap!] }));
      if (gaps.length) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'INSPECTION_INCOMPLETE',
          message: tmsg('{sayi} soru eksik: {liste}{deger}', { sayi: gaps.length, liste: gaps.slice(0, 3).map((g) => `${g.sortOrder}. soru ${g.gapText}`).join(', '), deger: gaps.length > 3 ? ' …' : '' }),
          gaps,
        });
      }
      const s = await this.refreshScore(tx, id);
      const passed = passes(s, insp.passPct);
      const name = await this.myName(tx, access);
      await tx.inspection.update({
        where: { id },
        data: { status: 'COMPLETED', completedAt: now, completedById: access.userId, completedByName: name, passed, summary: dto.summary?.trim() || null, auditorId: insp.auditorId ?? access.membershipId },
      });
      let taskId: string | null = null;
      const failed = answers.filter((a) => scoreAnswer(defOf(a), valueOf(a)).passed === false && !a.correctiveTaskId);
      if (insp.autoTasks && failed.length) taskId = await this.autoTask(tx, access, insp, failed, now);
      await audit(tx, access, { action: 'inspection.completed', entityType: 'Inspection', entityId: id, meta: { scorePct: s.pct, passed, criticalFailed: s.criticalFailed, failed: s.failedCount, taskId } });
      const pctText = s.pct === null ? 'puansız' : `%${String(s.pct).replace('.', ',')}`;
      const recipients = [
        ...(await membersCoveringBranch(tx, access.accountId, VIEW, refOf(insp))),
        ...(await membersCoveringBranch(tx, access.accountId, 'INSPECTION_MANAGE', refOf(insp))),
      ];
      await this.notifications.notify(tx, access.accountId, {
        kind: passed ? 'INSPECTION_COMPLETED' : 'INSPECTION_FAILED',
        title: passed ? `Denetim tamamlandı: ${insp.branch.name} ${pctText}` : `Denetim başarısız: ${insp.branch.name} ${pctText}`,
        body: [insp.formName, s.criticalFailed ? `${s.criticalFailed} kritik uygunsuzluk` : null, s.failedCount ? `${s.failedCount} uygunsuz madde` : null, taskId ? 'düzeltici görev açıldı' : null, name].filter(Boolean).join(' · '),
        entityType: 'INSPECTION',
        entityId: id,
        branchId: insp.branchId,
        recipients,
        exclude: access.membershipId,
      });
      return { ok: true, scorePct: s.pct, passed, criticalFailed: s.criticalFailed, failedCount: s.failedCount, taskId };
    });
  }

  /** Tamamlanınca uygunsuz maddeler için tek düzeltici görev: her madde bir kontrol listesi satırı. */
  private async autoTask(tx: Tx, access: Access, insp: InspRow, failed: AnswerRow[], now: Date): Promise<string> {
    const tz = tzOf(insp);
    const today = dayIn(now, tz);
    const dueDay = new Date(Date.parse(`${today}T00:00:00Z`) + insp.taskDueDays * 86_400_000).toISOString().slice(0, 10);
    const urgent = failed.some((a) => a.critical);
    const checklist = failed.map((a) => ({
      id: randomUUID().slice(0, 8),
      text: `${a.critical ? 'KRİTİK: ' : ''}${a.text}`.slice(0, 200),
      done: false,
      photoRequired: a.photoRule !== 'NONE',
      note: a.note ? `Denetim notu: ${a.note}`.slice(0, 500) : null,
      doneAt: null,
      doneByName: null,
    }));
    const task = await tx.task.create({
      data: {
        accountId: access.accountId,
        branchId: insp.branchId,
        targetKind: 'TEAM',
        title: `Düzeltici işlem: ${insp.formName} (${fmtDayTr(dayOf(insp.plannedDay))})`.slice(0, 160),
        description: `Operasyon denetiminde uygunsuz bulunan ${failed.length} madde. Her maddeyi düzeltip işaretleyin${checklist.some((c) => c.photoRequired) ? '; fotoğraf istenen maddelere düzeltildiğini gösteren fotoğraf ekleyin' : ''}.`,
        checklist: checklist as unknown as Prisma.InputJsonValue,
        dueAt: dueAtFor(dueDay, '23:59', tz),
        urgent,
        createdById: access.userId,
      },
    });
    await tx.inspectionAnswer.updateMany({ where: { id: { in: failed.map((a) => a.id) } }, data: { correctiveTaskId: task.id } });
    await audit(tx, access, { action: 'inspection.task_created', entityType: 'Task', entityId: task.id, meta: { inspectionId: insp.id, items: failed.length, auto: true } });
    if (urgent) {
      const people = await branchPeople(tx, insp.branchId);
      await this.notifications.notify(tx, access.accountId, {
        kind: 'TASK_URGENT',
        title: `Acil görev: ${task.title}`,
        body: `${insp.branch.name} · kritik denetim maddesi`,
        entityType: 'TASK',
        entityId: task.id,
        branchId: insp.branchId,
        recipients: people.map((p) => p.id),
        exclude: access.membershipId,
      });
    }
    return task.id;
  }

  /** Düzeltici görev verilebilecek kişiler: denetimin şubesinde çalışan aktif kişiler. */
  async people(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id);
      if (!canManageBranch(access, refOf(insp))) throw new ForbiddenException('Düzeltici görev açma yetkiniz yok.');
      const people = await branchPeople(tx, insp.branchId);
      return people.map((p) => ({ id: p.id, name: p.fullName, roleName: p.roleName })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    });
  }

  async correctiveTask(access: Access, id: string, answerId: string, dto: CorrectiveTaskDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id);
      if (!canManageBranch(access, refOf(insp))) throw new ForbiddenException('Düzeltici görev açma yetkiniz yok.');
      if (insp.status === 'CANCELLED') throw new BadRequestException('İptal edilen denetimden görev açılamaz.');
      const a = await tx.inspectionAnswer.findFirst({ where: { id: answerId, inspectionId: id }, include: { correctiveTask: { select: { status: true } } } });
      if (!a) throw new NotFoundException('Soru bulunamadı.');
      if (!a.answered) throw new BadRequestException('Yanıtlanmamış soru için görev açılamaz.');
      if (a.correctiveTask?.status === 'OPEN') throw new ConflictException({ statusCode: 409, code: 'TASK_EXISTS', message: 'Bu madde için açık bir düzeltici görev zaten var.' });
      let assigneeId: string | null = null;
      if (dto.assigneeId) {
        const people = await branchPeople(tx, insp.branchId);
        if (!people.some((p) => p.id === dto.assigneeId)) throw new BadRequestException('Seçilen kişi bu şubede çalışmıyor.');
        assigneeId = dto.assigneeId;
      }
      const tz = tzOf(insp);
      const dueAt = dto.dueAt ? new Date(dto.dueAt) : dueAtFor(new Date(Date.parse(`${dayIn(now, tz)}T00:00:00Z`) + insp.taskDueDays * 86_400_000).toISOString().slice(0, 10), '23:59', tz);
      const title = (dto.title?.trim() || `Düzelt: ${a.text}`).slice(0, 160);
      const task = await tx.task.create({
        data: {
          accountId: access.accountId,
          branchId: insp.branchId,
          assigneeId,
          targetKind: assigneeId ? 'PERSON' : 'TEAM',
          title,
          description: [`${insp.formName} denetiminde (${fmtDayTr(dayOf(insp.plannedDay))}) uygunsuz bulunan madde: ${a.text}`, a.note ? `Denetim notu: ${a.note}` : null].filter(Boolean).join('\n').slice(0, 2000),
          checklist: [],
          dueAt,
          urgent: dto.urgent ?? a.critical,
          photoRequired: dto.photoRequired ?? a.photoRule !== 'NONE',
          createdById: access.userId,
        },
      });
      await tx.inspectionAnswer.update({ where: { id: a.id }, data: { correctiveTaskId: task.id } });
      await audit(tx, access, { action: 'inspection.task_created', entityType: 'Task', entityId: task.id, meta: { inspectionId: id, answerId, auto: false } });
      const recipients = assigneeId ? [assigneeId] : task.urgent ? (await branchPeople(tx, insp.branchId)).map((p) => p.id) : [];
      if (recipients.length) {
        await this.notifications.notify(tx, access.accountId, {
          kind: task.urgent ? 'TASK_URGENT' : 'TASK_ASSIGNED',
          title: task.urgent ? `Acil görev: ${task.title}` : `Size görev verildi: ${task.title}`,
          body: insp.branch.name,
          entityType: 'TASK',
          entityId: task.id,
          branchId: insp.branchId,
          recipients,
          exclude: access.membershipId,
        });
      }
      return { taskId: task.id };
    });
  }

  async reopen(access: Access, id: string, dto: { reason: string }) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id, true);
      if (!canOversee(access, refOf(insp))) throw new ForbiddenException('Tamamlanan denetimi yalnızca işletme ya da hesap düzeyindeki yönetici yeniden açabilir.');
      if (insp.status !== 'COMPLETED') throw new BadRequestException('Yalnızca tamamlanan denetim yeniden açılır.');
      const appeals = await requireNoPending(tx, id);
      // İtirazı karara bağlanan sonucu denetimi yapan kişi eski hâline döndüremez.
      if (appeals.some((a) => a.status !== 'WITHDRAWN' && ofThisResult(a, insp)) && (await isAuditorOf(tx, access, insp))) throw ownAudit('İtirazı karara bağlanan denetimi, denetimi yapan kişi yeniden açamaz.');
      if (insp.archivedAt) throw new BadRequestException('Arşivdeki denetim yeniden açılamaz.');
      await tx.inspection.update({ where: { id }, data: { status: 'IN_PROGRESS', completedAt: null, completedById: null, completedByName: null, passed: null } });
      await audit(tx, access, { action: 'inspection.reopened', entityType: 'Inspection', entityId: id, meta: { reason: dto.reason, scorePct: insp.scorePct, passed: insp.passed } });
      return { ok: true };
    });
  }

  async cancel(access: Access, id: string, dto: { reason: string }) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id, true);
      if (!canManageBranch(access, refOf(insp))) throw new ForbiddenException('Bu denetimi iptal etme yetkiniz yok.');
      if (!OPEN.includes(insp.status as 'PLANNED')) throw new BadRequestException('Yalnızca planlanmış ya da süren denetim iptal edilir.');
      await tx.inspection.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: dto.reason.trim() } });
      await audit(tx, access, { action: 'inspection.cancelled', entityType: 'Inspection', entityId: id, meta: { reason: dto.reason } });
      return { ok: true };
    });
  }

  async archive(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const insp = await this.load(tx, access, id, true);
      const ref = refOf(insp);
      const allowed = insp.status === 'COMPLETED' ? canOversee(access, ref) : canManageBranch(access, ref);
      if (!allowed) {
        throw new ForbiddenException(insp.status === 'COMPLETED' ? 'Tamamlanan denetimi yalnızca işletme ya da hesap düzeyindeki yönetici arşivleyebilir.' : 'Bu denetimi arşivleme yetkiniz yok.');
      }
      if (archived && OPEN.includes(insp.status as 'PLANNED')) throw new BadRequestException('Süren ya da planlanmış denetim arşivlenmez; önce iptal edin.');
      if (archived) await requireNoPending(tx, id);
      await tx.inspection.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'inspection.archived', entityType: 'Inspection', entityId: id, meta: { archived } });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Zamanlanmış denetimler (zamanlayıcı)
  // -------------------------------------------------------------------------

  /**
   * Bugün kurala uyan zamanlamalar için denetim açar (zamanlama + gün tekil;
   * ikinci çalışmada yeni kayıt oluşmaz) ve denetçiye ya da şube
   * yöneticisine bildirir. Döner: açılan denetim sayısı.
   */
  async generateIn(tx: Tx, accountId: string, now: Date, scheduleIds?: string[]): Promise<number> {
    const schedules = await tx.inspectionSchedule.findMany({
      where: { archivedAt: null, form: { archivedAt: null }, branch: { archivedAt: null, business: { archivedAt: null } }, ...(scheduleIds ? { id: { in: scheduleIds } } : {}) },
      include: { branch: { select: { id: true, name: true, businessId: true, timezone: true, business: { select: { timezone: true } } } } },
    });
    let created = 0;
    for (const s of schedules) {
      const tz = branchTimeZone(s.branch);
      const today = dayIn(now, tz);
      if (!scheduleOccursOn(s, today)) continue;
      const exists = await tx.inspection.findFirst({ where: { scheduleId: s.id, plannedDay: new Date(`${today}T00:00:00Z`) }, select: { id: true } });
      if (exists) continue;
      let insp;
      try {
        insp = await this.openFromForm(tx, accountId, { branch: s.branch, tz, formId: s.formId, plannedDay: today, dueTime: s.dueTime, auditorId: s.auditorId, scheduleId: s.id, start: false, actorUserId: s.createdById }, now);
      } catch (e) {
        this.logger.warn(`Zamanlanmış denetim açılamadı (${s.id}): ${(e as Error).message}`);
        continue;
      }
      created += 1;
      const recipients = s.auditorId ? [s.auditorId] : await this.branchPerformers(tx, accountId, s.branch);
      await this.notifications.notify(tx, accountId, {
        kind: 'INSPECTION_ASSIGNED',
        title: s.auditorId ? `Bugün denetiminiz var: ${insp.formName}` : `Bugün şubede denetim var: ${insp.formName}`,
        body: `${s.branch.name} · ${s.dueTime}'e kadar`,
        entityType: 'INSPECTION',
        entityId: insp.id,
        branchId: s.branchId,
        recipients,
      });
    }
    return created;
  }

  /** Şubede çalışan ve şubede denetim yapabilen kişiler (atanmamış zamanlama bildirimi). */
  private async branchPerformers(tx: Tx, accountId: string, branch: BranchRef): Promise<string[]> {
    const people = new Set((await branchPeople(tx, branch.id)).map((p) => p.id));
    return (await this.auditorsFor(tx, accountId, branch)).map((a) => a.id).filter((id) => people.has(id));
  }

  /** Süresi geçen açık denetimler: denetçiye ve şube yöneticilerine bir kez bildirilir. */
  async overdueIn(tx: Tx, accountId: string, now: Date): Promise<number> {
    const rows = await tx.inspection.findMany({
      where: { status: { in: OPEN }, archivedAt: null, overdueNotifiedAt: null, dueAt: { lt: now } },
      include: INSP_INCLUDE,
      take: 500,
    });
    for (const r of rows) {
      const managers = await membersCoveringBranch(tx, accountId, 'INSPECTION_MANAGE', refOf(r));
      await this.notifications.notify(tx, accountId, {
        kind: 'INSPECTION_OVERDUE',
        title: `Denetim gecikti: ${r.branch.name}`,
        body: `${r.formName} · ${fmtDayTr(dayOf(r.plannedDay))}${r.auditor ? ` · ${r.auditor.user.fullName}` : ''}`,
        entityType: 'INSPECTION',
        entityId: r.id,
        branchId: r.branchId,
        recipients: [...managers, ...(r.auditorId ? [r.auditorId] : [])],
      });
      await tx.inspection.update({ where: { id: r.id }, data: { overdueNotifiedAt: now } });
    }
    return rows.length;
  }

  async generateDue(now = new Date()): Promise<{ created: number; overdue: number }> {
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT inspection_schedule_account_ids AS id FROM inspection_schedule_account_ids()`));
    const total = { created: 0, overdue: 0 };
    for (const { id } of rows) {
      try {
        const r = await this.db.run({ accountId: id }, async (tx) => ({ created: await this.generateIn(tx, id, now), overdue: await this.overdueIn(tx, id, now) }), { timeoutMs: 30_000 });
        total.created += r.created;
        total.overdue += r.overdue;
      } catch (e) {
        this.logger.error(`Zamanlanmış denetimler açılamadı (${id}): ${(e as Error).message}`);
      }
    }
    return total;
  }

  /** Arayüz için: kişinin bu modülde bir şeye erişimi var mı? */
  static any(access: Access) {
    return hasAny(access);
  }

  static branchNames = branchNames;
}
