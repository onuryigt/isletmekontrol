import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import { TasksService } from '../workforce/tasks.service';
import { activeBranches, WorkBranch, workplacesOf } from '../workforce/workplace';
import { ANY, memberNames } from './inspection-common';
import { daysBetween, matchAnswers, MAX_SUMMARY_DAYS, summarize, SurveyAnswer, withWeights } from './daily-survey';
import { SubmitSurveyDto, SurveyIssuesQueryDto, SurveySummaryQueryDto, SurveyTaskDto } from './daily-survey.dto';
import { ISSUE_DAYS, IssueAnswer, sortIssues, surveyIssue } from './survey-issues';
import { tmsg } from '../i18n/msg';

/**
 * Günlük anket (üstünlük turu, u-personel). Denetim altyapısının soru bankası
 * ve formları kullanılır: formda "günlük anket" açıksa (yalnız evet/hayır
 * soruları) personel çalıştığı şubede vardiya başında doldurur. Kişi başına
 * form ve gün için tek yanıt (veritabanında tekil). Doldurmak izin istemez;
 * özet denetim izinlerinden biri şubeyi kapsıyorsa görülür.
 */
@Injectable()
export class DailySurveyService {
  constructor(
    private readonly db: PrismaService,
    private readonly tasks: TasksService,
  ) {}

  private static questionsOf(form: { questionIds: string[] }, rows: { id: string; text: string; guidance: string | null; answerType: string; archivedAt: Date | null; weight: number }[]) {
    const byId = new Map(rows.map((q) => [q.id, q]));
    return form.questionIds
      .map((id) => byId.get(id))
      .filter((q): q is NonNullable<typeof q> => !!q && !q.archivedAt && q.answerType === 'YES_NO')
      .map((q) => ({ id: q.id, text: q.text, guidance: q.guidance, weight: q.weight }));
  }

  private async forms(tx: Tx) {
    const forms = await tx.inspectionForm.findMany({ where: { dailySurvey: true, archivedAt: null }, orderBy: { name: 'asc' } });
    const qs = await tx.inspectionQuestion.findMany({
      where: { id: { in: [...new Set(forms.flatMap((f) => f.questionIds))] } },
      select: { id: true, text: true, guidance: true, answerType: true, archivedAt: true, weight: true },
    });
    return forms.map((f) => ({ ...f, questions: DailySurveyService.questionsOf(f, qs) })).filter((f) => f.questions.length > 0);
  }

  private static applies(f: { businessIds: string[] }, b: WorkBranch) {
    return f.businessIds.length === 0 || f.businessIds.includes(b.businessId);
  }

  /** Personel: bugün doldurması gereken anketler (çalıştığı her şube için). */
  async my(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const forms = await this.forms(tx);
      const pairs = wp.branches.flatMap((b) => forms.filter((f) => DailySurveyService.applies(f, b)).map((f) => ({ f, b, day: dayIn(now, b.timezone) })));
      if (!pairs.length) return { acceptsReason: true, items: [] };
      const done = await tx.inspectionSurveyResponse.findMany({
        where: { membershipId: access.membershipId, formId: { in: [...new Set(pairs.map((p) => p.f.id))] }, day: { in: [...new Set(pairs.map((p) => new Date(`${p.day}T00:00:00Z`)))] } },
        select: { formId: true, branchId: true, day: true, yesCount: true, total: true, createdAt: true, answers: true },
      });
      return {
        /** Yanıtta `reason` gönderilebilir (eski sunucu bilinmeyen alanı reddeder). */
        acceptsReason: true,
        items: pairs.map(({ f, b, day }) => {
          // Aynı form aynı gün tek kez doldurulur (kişi iki şubede çalışsa da).
          const r = done.find((d) => d.formId === f.id && d.day.toISOString().slice(0, 10) === day);
          return {
            formId: f.id,
            formName: f.name,
            description: f.description,
            branchId: b.id,
            branchName: b.name,
            businessName: b.businessName,
            day,
            questions: f.questions,
            answered: !!r,
            answeredBranchId: r?.branchId ?? null,
            answeredAt: r?.createdAt ?? null,
            yesCount: r?.yesCount ?? null,
            total: r?.total ?? null,
            answers: r ? ((r.answers ?? []) as unknown as SurveyAnswer[]).map((a) => ({ questionId: a.questionId, yes: a.yes, reason: a.reason ?? null })) : null,
          };
        }),
      };
    });
  }

  /** Personel: anketi gönderir. Her soru yanıtlanmalı; gün şubenin yerel günüdür. */
  async submit(access: Access, dto: SubmitSurveyDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const b = wp.branches.find((x) => x.id === dto.branchId);
      if (!b) throw new ForbiddenException('Bu şubede çalışmıyorsunuz.');
      const f = (await this.forms(tx)).find((x) => x.id === dto.formId);
      if (!f || !DailySurveyService.applies(f, b)) throw new NotFoundException('Anket bulunamadı.');
      const matched = matchAnswers(f.questions, dto.answers);
      if (typeof matched === 'string') throw new BadRequestException(matched);
      const day = dayIn(now, b.timezone);
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
      const yesCount = matched.filter((a) => a.yes).length;
      try {
        const row = await tx.inspectionSurveyResponse.create({
          data: {
            accountId: access.accountId,
            formId: f.id,
            branchId: b.id,
            membershipId: access.membershipId,
            personName: me?.user.fullName ?? '',
            day: new Date(`${day}T00:00:00Z`),
            answers: matched as unknown as Prisma.InputJsonValue,
            yesCount,
            total: matched.length,
          },
        });
        await audit(tx, access, { action: 'inspection.survey_answered', entityType: 'InspectionForm', entityId: f.id, meta: { branchId: b.id, day, yesCount, total: matched.length } });
        return { id: row.id, day, yesCount, total: matched.length, no: matched.filter((a) => !a.yes).map((a) => a.text) };
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Bu anketi bugün doldurdunuz.');
        throw e;
      }
    });
  }

  /** Yönetici: tarih başına evet yüzdesi, soru ve kişi kırılımı, vardiyası olup yanıt vermeyen sayısı. */
  async summary(access: Access, q: SurveySummaryQueryDto) {
    if (!ANY.some((p) => access.has(p))) throw new ForbiddenException('Anket sonuçlarını görme yetkiniz yok.');
    const days = daysBetween(q.from, q.to);
    if (!days.length) throw new BadRequestException('Bitiş başlangıçtan önce olamaz.');
    if (days.length > MAX_SUMMARY_DAYS) throw new BadRequestException(tmsg('En fazla {sayi} günlük özet alınabilir.', { sayi: MAX_SUMMARY_DAYS }));
    return this.db.run(access, async (tx) => {
      const form = await tx.inspectionForm.findUnique({ where: { id: q.formId }, select: { id: true, name: true, dailySurvey: true } });
      if (!form) throw new NotFoundException('Anket bulunamadı.');
      const branches = (await activeBranches(tx)).filter((b) => ANY.some((p) => access.coversBranch(p, b)) && (!q.branchId || b.id === q.branchId));
      if (q.branchId && !branches.length) throw new ForbiddenException('Bu şubenin anket sonuçlarını görme yetkiniz yok.');
      const branchIds = branches.map((b) => b.id);
      const rows = await tx.inspectionSurveyResponse.findMany({
        where: { formId: form.id, branchId: { in: branchIds }, day: { gte: new Date(`${q.from}T00:00:00Z`), lte: new Date(`${q.to}T00:00:00Z`) } },
        orderBy: [{ day: 'desc' }, { createdAt: 'desc' }],
        take: 20_000,
      });
      // Ağırlığı kaydedilmemiş (eski) yanıtlar için sorunun bugünkü ağırlığı.
      const qIds = [...new Set(rows.flatMap((r) => ((r.answers ?? []) as unknown as SurveyAnswer[]).filter((a) => a.weight === undefined).map((a) => a.questionId)))];
      const current = new Map(
        qIds.length ? (await tx.inspectionQuestion.findMany({ where: { id: { in: qIds } }, select: { id: true, weight: true } })).map((x) => [x.id, x.weight] as const) : [],
      );
      const list = rows.map((r) => ({
        day: r.day.toISOString().slice(0, 10),
        membershipId: r.membershipId,
        personName: r.personName,
        branchId: r.branchId,
        answers: withWeights((r.answers ?? []) as unknown as SurveyAnswer[], current),
        yesCount: r.yesCount,
        total: r.total,
        createdAt: r.createdAt,
      }));
      const s = summarize(days, list);
      // Vardiyası olup anketi doldurmayan: o gün şubede vardiyası başlayan kişi sayısından yanıt verenler düşülür.
      const tzOf = new Map(branches.map((b) => [b.id, b.timezone]));
      const shifts = await tx.shift.findMany({
        where: { branchId: { in: branchIds }, startsAt: { gte: new Date(Date.parse(`${q.from}T00:00:00Z`) - 86_400_000), lt: new Date(Date.parse(`${q.to}T00:00:00Z`) + 2 * 86_400_000) } },
        select: { membershipId: true, branchId: true, startsAt: true },
        take: 50_000,
      });
      const expected = new Map<string, Set<string>>();
      for (const sh of shifts) {
        const d = dayIn(sh.startsAt, tzOf.get(sh.branchId) ?? 'Europe/Istanbul');
        if (d < q.from || d > q.to) continue;
        (expected.get(d) ?? expected.set(d, new Set()).get(d)!).add(sh.membershipId);
      }
      const answered = new Map<string, Set<string>>();
      for (const r of list) (answered.get(r.day) ?? answered.set(r.day, new Set()).get(r.day)!).add(r.membershipId);
      const branchName = new Map(branches.map((b) => [b.id, b.name]));
      return {
        form: { id: form.id, name: form.name, dailySurvey: form.dailySurvey },
        from: q.from,
        to: q.to,
        ...s,
        days: s.days.map((d) => {
          const exp = expected.get(d.day) ?? new Set<string>();
          const ans = answered.get(d.day) ?? new Set<string>();
          return { ...d, shiftPeople: exp.size, missing: [...exp].filter((m) => !ans.has(m)).length };
        }),
        responses: list.slice(0, 300).map((r) => ({
          day: r.day,
          personName: r.personName,
          branchName: branchName.get(r.branchId) ?? '',
          yesCount: r.yesCount,
          total: r.total,
          no: r.answers.filter((a) => !a.yes).map((a) => a.text),
          reasons: r.answers.filter((a) => a.reason).map((a) => ({ questionId: a.questionId, text: a.text, yes: a.yes, reason: a.reason! })),
          createdAt: r.createdAt,
        })),
      };
    });
  }

  private static readable(access: Access, b: WorkBranch) {
    return ANY.some((p) => access.coversBranch(p, b));
  }

  /** Yönetici: şube şube tekrar eden "Hayır"lar; görevi varsa durumu ve işe yarayıp yaramadığı. */
  async issues(access: Access, q: SurveyIssuesQueryDto, now = new Date()) {
    if (!ANY.some((p) => access.has(p))) throw new ForbiddenException('Anket sonuçlarını görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branches = (await activeBranches(tx)).filter((b) => DailySurveyService.readable(access, b) && (!q.branchId || b.id === q.branchId));
      if (q.branchId && !branches.length) throw new ForbiddenException('Bu şubenin anket sonuçlarını görme yetkiniz yok.');
      const forms = (await this.forms(tx)).filter((f) => !q.formId || f.id === q.formId);
      const branchIds = branches.map((b) => b.id);
      const from = new Date(Date.parse(`${dayIn(now, 'UTC')}T00:00:00Z`) - ISSUE_DAYS * 86_400_000);
      const [rows, links] = await Promise.all([
        tx.inspectionSurveyResponse.findMany({
          where: { formId: { in: forms.map((f) => f.id) }, branchId: { in: branchIds }, day: { gt: from } },
          select: { formId: true, branchId: true, membershipId: true, personName: true, day: true, createdAt: true, answers: true },
          orderBy: { createdAt: 'desc' },
          take: 20_000,
        }),
        tx.inspectionSurveyTask.findMany({
          where: { formId: { in: forms.map((f) => f.id) }, branchId: { in: branchIds } },
          orderBy: { createdAt: 'desc' },
          select: { formId: true, questionId: true, branchId: true, task: { select: { id: true, title: true, status: true, assigneeId: true, dueAt: true, completedAt: true, createdAt: true } } },
        }),
      ]);
      const answers = new Map<string, IssueAnswer[]>();
      for (const r of rows) {
        for (const a of (r.answers ?? []) as unknown as SurveyAnswer[]) {
          const key = `${r.formId}|${r.branchId}|${a.questionId}`;
          (answers.get(key) ?? answers.set(key, []).get(key)!).push({ day: r.day.toISOString().slice(0, 10), at: r.createdAt, membershipId: r.membershipId, personName: r.personName, yes: a.yes, reason: a.reason });
        }
      }
      // Açık olan önce gelir (yeniden açılan eski görev de); hepsi bittiyse son bitirilen.
      const doneAt = (x: (typeof links)[number]['task']) => (x.completedAt ?? x.createdAt).getTime();
      const taskOf = new Map<string, (typeof links)[number]['task']>();
      for (const l of links) {
        const key = `${l.formId}|${l.branchId}|${l.questionId}`;
        const have = taskOf.get(key);
        if (!have || (have.status === 'DONE' && (l.task.status !== 'DONE' || doneAt(l.task) > doneAt(have)))) taskOf.set(key, l.task);
      }
      const names = await memberNames(tx, links.map((l) => l.task.assigneeId));
      const items = forms.flatMap((f) =>
        branches.filter((b) => DailySurveyService.applies(f, b)).flatMap((b) =>
          // Formdan çıkarılan ve arşivlenen soru artık sorulmuyor: burada da yer almaz.
          f.questions.flatMap((x) => {
            const key = `${f.id}|${b.id}|${x.id}`;
            const task = taskOf.get(key) ?? null;
            const issue = surveyIssue(answers.get(key) ?? [], task && { createdAt: task.createdAt, completedAt: task.completedAt, done: task.status === 'DONE' }, dayIn(now, b.timezone));
            if (!issue) return [];
            return [{
              ...issue,
              formId: f.id,
              formName: f.name,
              questionId: x.id,
              text: x.text,
              weight: x.weight,
              branchId: b.id,
              branchName: b.name,
              task: task && { id: task.id, title: task.title, done: task.status === 'DONE', assigneeName: task.assigneeId ? (names.get(task.assigneeId) ?? null) : null, dueAt: task.dueAt, overdue: task.status !== 'DONE' && !!task.dueAt && task.dueAt < now, completedAt: task.completedAt },
              canTask: access.coversBranch('TASK_MANAGE', b),
            }];
          }),
        ),
      );
      return { days: ISSUE_DAYS, items: sortIssues(items) };
    });
  }

  /** Tekrar eden soru için görev açar ve soruya bağlar; açık görevi olan soruya ikincisi açılmaz. */
  async createTask(access: Access, dto: SurveyTaskDto) {
    const { formId, questionId, task } = dto;
    return this.tasks.create(access, task, {
      link: {
        before: async (tx) => {
          const b = (await activeBranches(tx)).find((x) => x.id === task.branchId);
          if (!b || !DailySurveyService.readable(access, b)) throw new ForbiddenException('Bu şubenin anket sonuçlarını görme yetkiniz yok.');
          const f = (await this.forms(tx)).find((x) => x.id === formId);
          if (!f || !DailySurveyService.applies(f, b)) throw new NotFoundException('Anket bulunamadı.');
          if (!f.questions.some((x) => x.id === questionId)) throw new NotFoundException('Soru bulunamadı.');
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`survey-task|${b.id}|${formId}|${questionId}`}, 0))::text`;
          const open = await tx.inspectionSurveyTask.findFirst({ where: { formId, questionId, branchId: b.id, task: { status: { not: 'DONE' } } }, select: { id: true } });
          if (open) throw new ConflictException({ statusCode: 409, code: 'TASK_EXISTS', message: 'Bu soru için açık bir görev zaten var.' });
        },
        after: async (tx, made) => {
          await tx.inspectionSurveyTask.create({ data: { accountId: access.accountId, formId, questionId, branchId: task.branchId, taskId: made.id } });
          await audit(tx, access, { action: 'inspection.survey_task_created', entityType: 'Task', entityId: made.id, meta: { branchId: task.branchId, formId, questionId } });
        },
      },
    });
  }
}
