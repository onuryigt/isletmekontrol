import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { avg1, bucketOf, grainFor, NO_SECTION, pct1, previousRange } from './inspection';
import { dayOf, MANAGE, seesResults, VIEW } from './inspection-common';
import { RepeatQueryDto, ReportQueryDto } from './inspections.dto';
import { repeatFail } from './repeat-fails';
import { t, type Lang } from '../i18n/dictionary';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_RANGE_DAYS = 731;
const TREND_SERIES = 8;
/** Düzelmeyen maddede geriye bakılan gün ve en çok denetim. */
const REPEAT_DAYS = 365;
const REPEAT_LIMIT = 5000;
const MONTHS_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

interface Done {
  id: string;
  branchId: string;
  plannedDay: string;
  scorePct: number | null;
  passed: boolean | null;
  criticalFailed: number;
  failedCount: number;
}

const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const diff = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.round((a - b) * 10) / 10);

function bucketLabel(bucket: string, grain: 'week' | 'month'): string {
  const [, m, d] = bucket.split('-').map(Number);
  return grain === 'month' ? `${MONTHS_TR[m - 1]} ${bucket.slice(0, 4)}` : `${d} ${MONTHS_TR[m - 1]}`;
}

function bucketsBetween(from: string, to: string, grain: 'week' | 'month'): string[] {
  const out: string[] = [];
  let cur = bucketOf(from, grain);
  const last = bucketOf(to, grain);
  while (cur <= last && out.length < 200) {
    out.push(cur);
    if (grain === 'week') cur = new Date(Date.parse(`${cur}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
    else {
      const [y, m] = cur.split('-').map(Number);
      cur = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    }
  }
  return out;
}

/**
 * Denetim raporu: dönem özeti (önceki dönemle), şube karşılaştırması,
 * zaman içindeki eğilim, bölüm puanları ve en çok uygunsuz çıkan sorular.
 * Yalnızca tamamlanmış ve arşivde olmayan denetimler sayılır.
 */
@Injectable()
export class InspectionReportsService {
  constructor(private readonly db: PrismaService) {}

  private range(q: ReportQueryDto, now: Date) {
    const to = q.to ?? dayOf(now);
    const from = q.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - 89 * 86_400_000).toISOString().slice(0, 10);
    if (from > to) throw new BadRequestException('Başlangıç günü bitiş gününden sonra olamaz.');
    if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 > MAX_RANGE_DAYS) throw new BadRequestException('Rapor aralığı en fazla iki yıl olabilir.');
    return { from, to, grain: grainFor(from, to) };
  }

  private requireView(access: Access) {
    if (!access.has(VIEW) && !access.has(MANAGE)) throw new ForbiddenException('Denetim raporlarını görme yetkiniz yok.');
  }

  private async branches(tx: Tx, access: Access, q: { branchId?: string; businessId?: string }) {
    const rows = await tx.branch.findMany({ select: { id: true, name: true, businessId: true, archivedAt: true, business: { select: { name: true } } }, orderBy: { createdAt: 'asc' } });
    return rows
      .filter((b) => seesResults(access, b))
      .filter((b) => (!q.branchId || b.id === q.branchId) && (!q.businessId || b.businessId === q.businessId));
  }

  private async completed(tx: Tx, branchIds: string[], formId: string | undefined, from: string, to: string): Promise<Done[]> {
    const rows = await tx.inspection.findMany({
      where: {
        status: 'COMPLETED',
        archivedAt: null,
        branchId: { in: branchIds },
        ...(formId ? { formId } : {}),
        plannedDay: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
      },
      select: { id: true, branchId: true, plannedDay: true, scorePct: true, passed: true, criticalFailed: true, failedCount: true },
      orderBy: { plannedDay: 'asc' },
    });
    return rows.map((r) => ({ ...r, plannedDay: dayOf(r.plannedDay) }));
  }

  private stats(rows: Done[]) {
    const pcts = rows.map((r) => r.scorePct).filter((p): p is number => p !== null);
    return {
      count: rows.length,
      avgPct: avg1(pcts),
      minPct: pcts.length ? Math.min(...pcts) : null,
      maxPct: pcts.length ? Math.max(...pcts) : null,
      passRate: rate(rows.filter((r) => r.passed).length, rows.length),
      failed: rows.filter((r) => r.passed === false).length,
      criticalFails: rows.filter((r) => r.criticalFailed > 0).length,
      failedItems: rows.reduce((a, r) => a + r.failedCount, 0),
    };
  }

  /**
   * Bir şubede üst üste kalan maddeler: kaç denetimdir, görevi ne durumda, sıradaki denetim ne zaman.
   * Sözleşme: docs/sozlesme/denetimde-duzelmeyen-madde.md
   */
  async repeats(access: Access, q: RepeatQueryDto, now = new Date()) {
    this.requireView(access);
    return this.db.run(access, async (tx) => {
      const branches = (await this.branches(tx, access, q)).filter((b) => !b.archivedAt);
      const done = await tx.inspection.findMany({
        where: {
          status: 'COMPLETED',
          archivedAt: null,
          completedAt: { not: null },
          branchId: { in: branches.map((b) => b.id) },
          ...(q.formId ? { formId: q.formId } : {}),
          plannedDay: { gte: new Date(now.getTime() - REPEAT_DAYS * 86_400_000) },
          form: { archivedAt: null },
        },
        select: { id: true, branchId: true, formId: true, formName: true, plannedDay: true, completedAt: true, form: { select: { questionIds: true } } },
        orderBy: [{ completedAt: 'desc' }, { id: 'asc' }],
        take: REPEAT_LIMIT,
      });
      // Son denetiminde geçen madde düzelmiştir: geçmişi yalnız son denetimlerde kalan ya da uygulanamaz denen sorular için okunur.
      const latest = new Map<string, string>();
      for (const d of done) if (!latest.has(`${d.branchId}:${d.formId}`)) latest.set(`${d.branchId}:${d.formId}`, d.id);
      const failing = await tx.inspectionAnswer.findMany({ where: { inspectionId: { in: [...latest.values()] }, OR: [{ passed: false }, { na: true }], questionId: { not: null } }, select: { questionId: true }, distinct: ['questionId'] });
      if (!failing.length) return { days: REPEAT_DAYS, items: [] };
      const byId = new Map(done.map((d) => [d.id, d]));
      const answers = await tx.inspectionAnswer.findMany({
        where: { inspectionId: { in: [...byId.keys()] }, questionId: { in: failing.map((f) => f.questionId!) }, na: false, passed: { not: null } },
        select: { inspectionId: true, questionId: true, text: true, sectionName: true, critical: true, passed: true, note: true, correctiveTask: { select: { id: true, completedAt: true } } },
      });
      const groups = new Map<string, typeof answers>();
      for (const a of answers) {
        const key = `${byId.get(a.inspectionId)!.branchId}:${a.questionId}`;
        const list = groups.get(key);
        if (list) list.push(a);
        else groups.set(key, [a]);
      }
      const planned = await tx.inspection.findMany({
        where: { status: 'PLANNED', archivedAt: null, branchId: { in: branches.map((b) => b.id) }, plannedDay: { gte: new Date(`${dayOf(now)}T00:00:00Z`) } },
        select: { branchId: true, formId: true, plannedDay: true },
        orderBy: { plannedDay: 'asc' },
      });
      const names = new Map(branches.map((b) => [b.id, b.name]));
      const items = [...groups.values()].flatMap((list) => {
        const r = repeatFail(list.map((a) => ({ inspectionId: a.inspectionId, at: byId.get(a.inspectionId)!.completedAt!, day: dayOf(byId.get(a.inspectionId)!.plannedDay), passed: a.passed!, note: a.note, task: a.correctiveTask })));
        if (!r) return [];
        const insp = byId.get(r.last.inspectionId)!;
        const last = list.find((a) => a.inspectionId === r.last.inspectionId)!;
        // Formdan çıkarılan soru bir daha sorulmaz; düzeldiği hiç görülemeyeceği için listede kalmasın.
        if (!insp.form.questionIds.includes(last.questionId!)) return [];
        const next = planned.find((p) => p.branchId === insp.branchId && p.formId === insp.formId);
        return [{ questionId: last.questionId!, text: last.text, sectionName: last.sectionName, critical: last.critical, branchId: insp.branchId, branchName: names.get(insp.branchId)!, formName: insp.formName, nextDay: next ? dayOf(next.plannedDay) : null, ...r }];
      });
      // Önce kritik olan, sonra düzeltildi denip düzelmeyen, sonra en uzun süren.
      items.sort((a, b) => Number(b.critical) - Number(a.critical) || b.failedFixes - a.failedFixes || b.streak - a.streak || a.text.localeCompare(b.text, 'tr'));
      return { days: REPEAT_DAYS, items };
    });
  }

  async report(access: Access, q: ReportQueryDto, now = new Date()) {
    this.requireView(access);
    return this.db.run(access, (tx) => this.build(tx, access, q, now));
  }

  private async build(tx: Tx, access: Access, q: ReportQueryDto, now: Date) {
    const { from, to, grain } = this.range(q, now);
    const prev = previousRange(from, to);
    const branches = await this.branches(tx, access, q);
    const ids = branches.map((b) => b.id);
    const [rows, prevRows] = await Promise.all([this.completed(tx, ids, q.formId, from, to), this.completed(tx, ids, q.formId, prev.from, prev.to)]);
    const cur = this.stats(rows);
    const before = this.stats(prevRows);

    // Planlanıp yapılmayanlar (dönemde günü geçmiş, tamamlanmamış).
    const today = dayOf(now);
    const missedWhere: Prisma.InspectionWhereInput = {
      archivedAt: null,
      branchId: { in: ids },
      ...(q.formId ? { formId: q.formId } : {}),
      plannedDay: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${(to < today ? to : today)}T00:00:00Z`) },
    };
    const [missed, cancelled, openNow] = await Promise.all([
      tx.inspection.count({ where: { ...missedWhere, status: { in: ['PLANNED', 'IN_PROGRESS'] }, OR: [{ dueAt: { lt: now } }, { dueAt: null, plannedDay: { lt: new Date(`${today}T00:00:00Z`) } }] } }),
      tx.inspection.count({ where: { ...missedWhere, status: 'CANCELLED' } }),
      tx.inspection.count({ where: { archivedAt: null, branchId: { in: ids }, status: { in: ['PLANNED', 'IN_PROGRESS'] } } }),
    ]);

    // Düzeltici görevler (dönemdeki denetimlerden).
    const taskRows = await tx.inspectionAnswer.findMany({
      where: { inspectionId: { in: rows.map((r) => r.id) }, correctiveTaskId: { not: null } },
      select: { inspectionId: true, correctiveTaskId: true, correctiveTask: { select: { status: true, dueAt: true } } },
    });
    const tasks = new Map<string, { status: string; dueAt: Date | null; branchId: string }>();
    const branchOfInsp = new Map(rows.map((r) => [r.id, r.branchId]));
    for (const t of taskRows) if (t.correctiveTask) tasks.set(t.correctiveTaskId!, { ...t.correctiveTask, branchId: branchOfInsp.get(t.inspectionId)! });
    const taskList = [...tasks.values()];

    // Şube karşılaştırması.
    const byBranch = new Map<string, Done[]>();
    for (const r of rows) byBranch.set(r.branchId, [...(byBranch.get(r.branchId) ?? []), r]);
    const prevByBranch = new Map<string, Done[]>();
    for (const r of prevRows) prevByBranch.set(r.branchId, [...(prevByBranch.get(r.branchId) ?? []), r]);
    const branchRows = branches
      .map((b) => {
        const list = byBranch.get(b.id) ?? [];
        const s = this.stats(list);
        const p = this.stats(prevByBranch.get(b.id) ?? []);
        const last = list[list.length - 1];
        const bt = taskList.filter((t) => t.branchId === b.id);
        return {
          branchId: b.id,
          branchName: b.name,
          businessId: b.businessId,
          businessName: b.business.name,
          archived: !!b.archivedAt,
          ...s,
          prevAvgPct: p.avgPct,
          delta: diff(s.avgPct, p.avgPct),
          lastDay: last?.plannedDay ?? null,
          lastPct: last?.scorePct ?? null,
          lastInspectionId: last?.id ?? null,
          tasks: bt.length,
          openTasks: bt.filter((t) => t.status === 'OPEN').length,
          rank: 0,
        };
      })
      .filter((b) => b.count > 0 || !b.archived);
    const ranked = [...branchRows].filter((b) => b.avgPct !== null).sort((a, b) => b.avgPct! - a.avgPct!);
    ranked.forEach((b, i) => (b.rank = i + 1));

    // Eğilim.
    const buckets = bucketsBetween(from, to, grain);
    const trend = buckets.map((bk) => {
      const list = rows.filter((r) => bucketOf(r.plannedDay, grain) === bk);
      const s = this.stats(list);
      return { bucket: bk, label: bucketLabel(bk, grain), count: s.count, avgPct: s.avgPct, passRate: s.passRate, criticalFails: s.criticalFails };
    });
    const seriesBranches = [...branchRows].filter((b) => b.count > 0).sort((a, b) => b.count - a.count).slice(0, TREND_SERIES);
    const series = seriesBranches.map((b) => ({
      branchId: b.branchId,
      branchName: b.branchName,
      points: buckets.map((bk) => avg1((byBranch.get(b.branchId) ?? []).filter((r) => bucketOf(r.plannedDay, grain) === bk).map((r) => r.scorePct).filter((p): p is number => p !== null))),
    }));

    // Bölümler ve sorular (yanıtlardan).
    const answers = rows.length
      ? await tx.inspectionAnswer.findMany({
          where: { inspectionId: { in: rows.map((r) => r.id) }, answered: true },
          select: { inspectionId: true, questionId: true, text: true, sectionName: true, critical: true, weight: true, na: true, earned: true, passed: true, answerType: true, numberMin: true, numberMax: true },
        })
      : [];
    const dayOfInsp = new Map(rows.map((r) => [r.id, r.plannedDay]));
    const sectionAgg = new Map<string, { earned: number; possible: number; byBranch: Map<string, { earned: number; possible: number }> }>();
    const qAgg = new Map<string, { questionId: string | null; text: string; sectionName: string; critical: boolean; answered: number; failed: number; na: number; branches: Set<string>; failBranches: Set<string>; lastFailedDay: string | null; earned: number; possible: number }>();
    for (const a of answers) {
      const branchId = branchOfInsp.get(a.inspectionId)!;
      const sec = a.sectionName ?? NO_SECTION;
      const scored = !a.na && a.earned !== null && a.passed !== null;
      if (scored) {
        const s = sectionAgg.get(sec) ?? { earned: 0, possible: 0, byBranch: new Map() };
        s.earned += a.earned!;
        s.possible += a.weight;
        const sb = s.byBranch.get(branchId) ?? { earned: 0, possible: 0 };
        sb.earned += a.earned!;
        sb.possible += a.weight;
        s.byBranch.set(branchId, sb);
        sectionAgg.set(sec, s);
      }
      const key = a.questionId ?? `t:${a.text}`;
      const qa = qAgg.get(key) ?? { questionId: a.questionId, text: a.text, sectionName: sec, critical: a.critical, answered: 0, failed: 0, na: 0, branches: new Set<string>(), failBranches: new Set<string>(), lastFailedDay: null, earned: 0, possible: 0 };
      qa.text = a.text;
      qa.critical = qa.critical || a.critical;
      if (a.na) qa.na += 1;
      else if (a.passed !== null) {
        qa.answered += 1;
        qa.branches.add(branchId);
        qa.earned += a.earned ?? 0;
        qa.possible += a.weight;
        if (a.passed === false) {
          qa.failed += 1;
          qa.failBranches.add(branchId);
          const d = dayOfInsp.get(a.inspectionId)!;
          if (!qa.lastFailedDay || d > qa.lastFailedDay) qa.lastFailedDay = d;
        }
      }
      qAgg.set(key, qa);
    }
    const sections = [...sectionAgg.entries()]
      .map(([name, s]) => ({
        name,
        pct: pct1(s.earned, s.possible),
        byBranch: Object.fromEntries([...s.byBranch.entries()].map(([b, v]) => [b, pct1(v.earned, v.possible)])),
      }))
      .sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101));
    const questions = [...qAgg.values()]
      .filter((x) => x.answered > 0)
      .map((x) => ({
        questionId: x.questionId,
        text: x.text,
        sectionName: x.sectionName,
        critical: x.critical,
        answered: x.answered,
        failed: x.failed,
        na: x.na,
        failRate: rate(x.failed, x.answered),
        pct: pct1(x.earned, x.possible),
        branchCount: x.branches.size,
        failBranchCount: x.failBranches.size,
        lastFailedDay: x.lastFailedDay,
      }))
      .sort((a, b) => (b.failRate ?? 0) - (a.failRate ?? 0) || b.failed - a.failed || a.text.localeCompare(b.text, 'tr'));

    return {
      range: { from, to, grain, previous: prev },
      summary: {
        ...cur,
        prevCount: before.count,
        prevAvgPct: before.avgPct,
        deltaPct: diff(cur.avgPct, before.avgPct),
        prevPassRate: before.passRate,
        deltaPassRate: diff(cur.passRate, before.passRate),
        prevCriticalFails: before.criticalFails,
        missed,
        cancelled,
        openNow,
        completionRate: rate(cur.count, cur.count + missed),
        tasks: taskList.length,
        openTasks: taskList.filter((t) => t.status === 'OPEN').length,
        overdueTasks: taskList.filter((t) => t.status === 'OPEN' && t.dueAt && t.dueAt < now).length,
        branchCount: branchRows.filter((b) => b.count > 0).length,
        best: ranked[0] ? { branchId: ranked[0].branchId, branchName: ranked[0].branchName, avgPct: ranked[0].avgPct } : null,
        worst: ranked.length > 1 ? { branchId: ranked[ranked.length - 1].branchId, branchName: ranked[ranked.length - 1].branchName, avgPct: ranked[ranked.length - 1].avgPct } : null,
      },
      branches: branchRows.sort((a, b) => (a.rank || 1e6) - (b.rank || 1e6) || a.branchName.localeCompare(b.branchName, 'tr')),
      trend,
      series,
      sections,
      questions: questions.slice(0, 100),
      questionTotal: questions.length,
    };
  }

  async export(access: Access, q: ReportQueryDto, now = new Date(), lang: Lang = 'tr') {
    this.requireView(access);
    return this.db.run(access, async (tx) => {
      const r = await this.build(tx, access, q, now);
      const table = q.table ?? 'branches';
      const sheet = (() => {
        if (table === 'questions') {
          type Row = (typeof r.questions)[number];
          const cols: CsvColumn<Row>[] = [
            { header: t(lang, 'Soru'), value: (x) => x.text },
            { header: t(lang, 'Bölüm'), value: (x) => x.sectionName },
            { header: t(lang, 'Kritik'), value: (x) => (x.critical ? t(lang, 'Evet') : t(lang, 'Hayır')) },
            { header: t(lang, 'Yanıt'), value: (x) => x.answered },
            { header: t(lang, 'Uygunsuz'), value: (x) => x.failed },
            { header: t(lang, 'Uygunsuzluk oranı (%)'), value: (x) => x.failRate },
            { header: t(lang, 'Puan (%)'), value: (x) => x.pct },
            { header: t(lang, 'Uygulanmaz'), value: (x) => x.na },
            { header: t(lang, 'Şube'), value: (x) => x.branchCount },
            { header: t(lang, 'Uygunsuz çıkan şube'), value: (x) => x.failBranchCount },
            { header: t(lang, 'Son uygunsuzluk'), value: (x) => x.lastFailedDay },
          ];
          return { name: t(lang, 'Sorular'), cols, rows: r.questions } as const;
        }
        if (table === 'trend') {
          type Row = (typeof r.trend)[number];
          const cols: CsvColumn<Row>[] = [
            { header: r.range.grain === 'week' ? t(lang, 'Hafta') : t(lang, 'Ay'), value: (x) => x.bucket },
            { header: t(lang, 'Denetim'), value: (x) => x.count },
            { header: t(lang, 'Ortalama puan (%)'), value: (x) => x.avgPct },
            { header: t(lang, 'Geçme oranı (%)'), value: (x) => x.passRate },
            { header: t(lang, 'Kritik uygunsuzluklu denetim'), value: (x) => x.criticalFails },
            ...r.series.map((s): CsvColumn<Row> => ({ header: `${s.branchName} (%)`, value: (x) => s.points[r.trend.indexOf(x)] ?? null })),
          ];
          return { name: t(lang, 'Eğilim'), cols, rows: r.trend } as const;
        }
        if (table === 'sections') {
          type Row = (typeof r.sections)[number];
          const cols: CsvColumn<Row>[] = [
            { header: t(lang, 'Bölüm'), value: (x) => x.name },
            { header: t(lang, 'Puan (%)'), value: (x) => x.pct },
            ...r.branches.filter((b) => b.count > 0).map((b) => ({ header: b.branchName, value: (x: Row) => x.byBranch[b.branchId] ?? null })),
          ];
          return { name: t(lang, 'Bölümler'), cols, rows: r.sections } as const;
        }
        type Row = (typeof r.branches)[number];
        const cols: CsvColumn<Row>[] = [
          { header: t(lang, 'Sıra'), value: (x) => x.rank || null },
          { header: t(lang, 'İşletme'), value: (x) => x.businessName },
          { header: t(lang, 'Şube'), value: (x) => x.branchName },
          { header: t(lang, 'Denetim'), value: (x) => x.count },
          { header: t(lang, 'Ortalama puan (%)'), value: (x) => x.avgPct },
          { header: t(lang, 'Önceki dönem (%)'), value: (x) => x.prevAvgPct },
          { header: t(lang, 'Değişim (puan)'), value: (x) => x.delta },
          { header: t(lang, 'En düşük (%)'), value: (x) => x.minPct },
          { header: t(lang, 'En yüksek (%)'), value: (x) => x.maxPct },
          { header: t(lang, 'Geçme oranı (%)'), value: (x) => x.passRate },
          { header: t(lang, 'Kritik uygunsuzluklu denetim'), value: (x) => x.criticalFails },
          { header: t(lang, 'Uygunsuz madde'), value: (x) => x.failedItems },
          { header: t(lang, 'Düzeltici görev'), value: (x) => x.tasks },
          { header: t(lang, 'Açık görev'), value: (x) => x.openTasks },
          { header: t(lang, 'Son denetim'), value: (x) => x.lastDay },
          { header: t(lang, 'Son puan (%)'), value: (x) => x.lastPct },
        ];
        return { name: t(lang, 'Şubeler'), cols, rows: r.branches } as const;
      })();
      await audit(tx, access, { action: 'inspection.exported', entityType: 'Inspection', meta: { table, format: q.format ?? 'csv', from: r.range.from, to: r.range.to } });
      const base = `denetim-raporu-${table}-${r.range.from}-${r.range.to}`;
      const cols = sheet.cols as CsvColumn<unknown>[];
      const rows = sheet.rows as unknown[];
      if (q.format === 'xlsx') {
        const cells: XlsxCell[][] = [cols.map((c) => c.header), ...rows.map((row) => cols.map((c) => c.value(row) as XlsxCell))];
        return { filename: `${base}.xlsx`, mime: XLSX_MIME, body: buildXlsx([{ name: sheet.name, rows: cells }]) as Buffer | string };
      }
      return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(cols, rows) as Buffer | string };
    });
  }
}
