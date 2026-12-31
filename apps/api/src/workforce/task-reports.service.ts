import { t, type Lang } from '../i18n/dictionary';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { tmsg } from '../i18n/msg';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { dayStartIn } from '../reports/period';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { DAY, dayIn, parseDay } from './dates';
import { SingleTaskStatsQueryDto, TaskStatsQueryDto } from './dto';
import { average, finishedOnTime, pct, readChecklist, TARGET_LABEL, TargetKind } from './task-model';
import { describeRule, RecurrenceFrequency } from './task-recurrence';
import { roleNames } from './task-targets';
import { branchFilter, visibility } from './workplace';
import { labelText, replyText } from '../i18n/label-text';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_RANGE_DAYS = 366;
const DEFAULT_RANGE_DAYS = 30;

export interface TaskExportFile {
  filename: string;
  mime: string;
  body: string | Buffer;
  meta: Record<string, unknown>;
}

const REPORT_INCLUDE = {
  branch: { select: { name: true, business: { select: { name: true } } } },
  assignee: { select: { user: { select: { fullName: true } } } },
  recurrence: { select: { title: true, frequency: true, weekdays: true, dueTime: true, dayTimes: true, monthDays: true, times: true, archivedAt: true, pausedAt: true } },
  _count: { select: { photos: true } },
} as const;

type ReportTask = Prisma.TaskGetPayload<{ include: typeof REPORT_INCLUDE }>;

interface Counter {
  total: number;
  done: number;
  onTime: number;
  late: number;
  open: number;
  overdue: number;
  reviewed: number;
  ratings: number[];
  photos: number;
}

const counter = (): Counter => ({ total: 0, done: 0, onTime: 0, late: 0, open: 0, overdue: 0, reviewed: 0, ratings: [], photos: 0 });

function count(c: Counter, t: ReportTask, now: Date) {
  c.total += 1;
  c.photos += t._count.photos;
  if (t.status === 'DONE') {
    c.done += 1;
    if (finishedOnTime(t)) c.onTime += 1;
    else c.late += 1;
    if (t.rating) {
      c.reviewed += 1;
      c.ratings.push(t.rating);
    }
  } else {
    c.open += 1;
    if (!t.submittedAt && t.dueAt && t.dueAt < now) c.overdue += 1;
  }
}

const rates = (c: Counter) => ({
  total: c.total,
  done: c.done,
  open: c.open,
  overdue: c.overdue,
  onTime: c.onTime,
  late: c.late,
  completionRate: pct(c.done, c.total),
  /** Tamamlananların zamanında bitenleri. Tamamlanan yoksa null. */
  onTimeRate: c.done ? pct(c.onTime, c.done) : null,
  reviewed: c.reviewed,
  reviewPending: c.done - c.reviewed,
  /** Tamamlananların değerlendirilenleri. */
  reviewRate: c.done ? pct(c.reviewed, c.done) : null,
  averageRating: average(c.ratings),
  photos: c.photos,
});

/** Görevin rapordaki günü: tekrarlı görevde o gün, yoksa son zamanı, o da yoksa açıldığı an. */
const anchorOf = (t: { occurrenceDate: Date | null; dueAt: Date | null; createdAt: Date }) => t.occurrenceDate ?? t.dueAt ?? t.createdAt;

function toFile<T>(format: 'csv' | 'xlsx' | undefined, base: string, sheet: string, columns: CsvColumn<T>[], rows: T[], meta: Record<string, unknown>, widths?: number[], lang: Lang = 'tr'): TaskExportFile {
  if (format === 'csv') return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows), meta };
  const cells: XlsxCell[][] = [
    columns.map((c) => c.header),
    ...rows.map((r) =>
      columns.map((c) => {
        const v = c.value(r);
        return typeof v === 'boolean' ? (v ? t(lang, 'Evet') : t(lang, 'Hayır')) : (v as XlsxCell);
      }),
    ),
  ];
  return { filename: `${base}.xlsx`, mime: XLSX_MIME, body: buildXlsx([{ name: t(lang, sheet), rows: cells, widths, freezeFirstColumn: true }]), meta };
}

const fmtTime = (d: Date | null, tz: string) =>
  d ? new Intl.DateTimeFormat('tr-TR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d) : '';

/**
 * Görev raporları (43. aşama): genel görev raporu (kişi, görev, şube ve
 * değerlendiren eksenleri; önceki dönemle kıyas) ve tek görev raporu (bir
 * görevin gün gün geçmişi: kim, ne zaman, fotoğraf, not, puan). Raporu görev
 * yöneticisi (TASK_MANAGE) kapsadığı şubeler için görür.
 */
@Injectable()
export class TaskReportsService {
  constructor(private readonly db: PrismaService) {}

  private async base(tx: Tx, access: Access, q: { branchId?: string }) {
    const vis = await visibility(tx, access, 'TASK_MANAGE');
    if (vis.kind !== 'branches') return null;
    const branches = await tx.branch.findMany({
      where: { AND: [vis.branchIds === 'ALL' ? {} : { id: { in: vis.branchIds } }, q.branchId ? { id: q.branchId } : {}] },
      select: { id: true, name: true, timezone: true, business: { select: { name: true, timezone: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (q.branchId && branches.length === 0) throw new NotFoundException('Şube bulunamadı.');
    const tz = branches[0] ? (branches[0].timezone ?? branches[0].business.timezone) : 'Europe/Istanbul';
    const scope: Prisma.TaskWhereInput = { AND: [branchFilter(vis) ?? {}, q.branchId ? { branchId: q.branchId } : {}] };
    return { branches, tz, scope };
  }

  /** Rapor aralığı. Verilmezse `fallbackDays` gün (bugün dahil); o da yoksa bütün zamanlar. */
  private range(q: { from?: string; to?: string }, tz: string, now: Date, fallbackDays: number | null) {
    const today = dayIn(now, tz);
    if (!q.from && !q.to && fallbackDays === null) return { from: null, to: null, start: null, end: null, days: null };
    const to = q.to ?? today;
    const toDate = parseDay(to);
    if (!toDate) throw new BadRequestException('Bitiş günü geçersiz.');
    const from = q.from ?? new Date(toDate.getTime() - ((fallbackDays ?? DEFAULT_RANGE_DAYS) - 1) * DAY).toISOString().slice(0, 10);
    const fromDate = parseDay(from);
    if (!fromDate) throw new BadRequestException('Başlangıç günü geçersiz.');
    if (from > to) throw new BadRequestException('Başlangıç günü bitişten sonra olamaz.');
    const days = Math.round((toDate.getTime() - fromDate.getTime()) / DAY) + 1;
    if (days > MAX_RANGE_DAYS) throw new BadRequestException(tmsg('Rapor aralığı en fazla {gun} gün olabilir.', { gun: MAX_RANGE_DAYS }));
    return { from, to, start: dayStartIn(fromDate, tz), end: dayStartIn(new Date(toDate.getTime() + DAY), tz), fromDate, toDate, days };
  }

  /** Görevin günü aralığa düşüyor mu (bkz. `anchorOf`). */
  private inRange(r: { start: Date | null; end: Date | null; fromDate?: Date; toDate?: Date }): Prisma.TaskWhereInput {
    if (!r.start || !r.end) return {};
    return {
      OR: [
        { occurrenceDate: { gte: r.fromDate, lte: r.toDate } },
        { occurrenceDate: null, dueAt: { gte: r.start, lt: r.end } },
        { occurrenceDate: null, dueAt: null, createdAt: { gte: r.start, lt: r.end } },
      ],
    };
  }

  private async userNames(tx: Tx, userIds: (string | null)[]) {
    const ids = [...new Set(userIds.filter((id): id is string => !!id))];
    const rows = ids.length ? await tx.membership.findMany({ where: { userId: { in: ids } }, select: { id: true, userId: true, user: { select: { fullName: true } } } }) : [];
    return new Map(rows.map((m) => [m.userId, { membershipId: m.id, name: m.user.fullName }]));
  }

  // ---------------------------------------------------------------------------
  // Genel görev raporu
  // ---------------------------------------------------------------------------

  async general(access: Access, q: TaskStatsQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const base = await this.base(tx, access, q);
      const tz = base?.tz ?? 'Europe/Istanbul';
      const range = this.range(q, tz, now, DEFAULT_RANGE_DAYS);
      const head = { from: range.from!, to: range.to!, days: range.days!, branchId: q.branchId ?? null, timeZone: tz };
      if (!base) {
        return { ...head, totals: { ...rates(counter()), definitions: 0 }, previous: null, people: [], tasks: [], branches: [], reviewers: [] };
      }
      const prevTo = new Date(range.fromDate!.getTime() - DAY);
      const prevFrom = new Date(prevTo.getTime() - (range.days! - 1) * DAY);
      const prevRange = { start: dayStartIn(prevFrom, tz), end: range.start!, fromDate: prevFrom, toDate: prevTo };
      const [rows, prevRows] = await Promise.all([
        tx.task.findMany({ where: { AND: [base.scope, this.inRange(range)] }, include: REPORT_INCLUDE, take: 20_000 }),
        tx.task.findMany({ where: { AND: [base.scope, this.inRange(prevRange)] }, include: REPORT_INCLUDE, take: 20_000 }),
      ]);
      const users = await this.userNames(tx, [...rows.map((r) => r.completedById), ...rows.map((r) => r.reviewedById)]);
      const roles = await roleNames(tx, rows.flatMap((r) => r.roleIds));

      const totals = counter();
      const prev = counter();
      for (const t of rows) count(totals, t, now);
      for (const t of prevRows) count(prev, t, now);

      // Kişi: kendisine atananlar (başarı oranı) ve tamamladıkları (ekip ve rol görevleri dahil).
      type Person = { membershipId: string; name: string; assigned: number; assignedDone: number; completed: number; onTime: number; late: number; ratings: number[]; photos: number };
      const people = new Map<string, Person>();
      const person = (id: string, name: string) => {
        let p = people.get(id);
        if (!p) {
          p = { membershipId: id, name, assigned: 0, assignedDone: 0, completed: 0, onTime: 0, late: 0, ratings: [], photos: 0 };
          people.set(id, p);
        }
        return p;
      };
      // Görev (tanım): tekrar kuralı, birlikte açılan grup ya da tek görev.
      type Def = { key: string; title: string; typeLabel: string; targetKind: TargetKind; targetLabel: string; branchName: string; archived: boolean; c: Counter; lastCompletedAt: Date | null };
      const defs = new Map<string, Def>();
      const byBranch = new Map<string, Counter>();
      type Reviewer = { name: string; ratings: number[] };
      const reviewers = new Map<string, Reviewer>();

      for (const t of rows) {
        if (t.assigneeId && t.assignee) {
          const p = person(t.assigneeId, t.assignee.user.fullName);
          p.assigned += 1;
          if (t.status === 'DONE') p.assignedDone += 1;
        }
        const completer = t.completedById ? users.get(t.completedById) : undefined;
        if (t.status === 'DONE' && completer) {
          const p = person(completer.membershipId, completer.name);
          p.completed += 1;
          if (finishedOnTime(t)) p.onTime += 1;
          else p.late += 1;
          if (t.rating) p.ratings.push(t.rating);
          p.photos += t._count.photos;
        }
        const key = t.recurrenceId ? `recurrence:${t.recurrenceId}` : t.groupId ? `group:${t.groupId}` : `task:${t.id}`;
        let d = defs.get(key);
        if (!d) {
          const kind = t.targetKind as TargetKind;
          d = {
            key,
            title: t.recurrence?.title ?? t.title,
            typeLabel: t.recurrence ? describeRule({ ...t.recurrence, frequency: t.recurrence.frequency as RecurrenceFrequency }) : labelText('Tek seferlik'),
            targetKind: kind,
            targetLabel:
              kind === 'ROLE'
                ? t.roleIds.map((id) => roles.get(id)).filter(Boolean).join(', ') || labelText('Rol (kaldırılmış)')
                : kind === 'PERSON'
                  ? t.groupId || t.recurrenceId
                    ? labelText('Birden çok kişi')
                    : (t.assignee?.user.fullName ?? labelText('Kişi (ayrılmış)'))
                  : labelText('Şubedeki herkes'),
            branchName: t.branch.name,
            archived: !!t.recurrence?.archivedAt,
            c: counter(),
            lastCompletedAt: null,
          };
          defs.set(key, d);
        }
        count(d.c, t, now);
        if (t.completedAt && (!d.lastCompletedAt || t.completedAt > d.lastCompletedAt)) d.lastCompletedAt = t.completedAt;
        let b = byBranch.get(t.branchId);
        if (!b) {
          b = counter();
          byBranch.set(t.branchId, b);
        }
        count(b, t, now);
        const reviewer = t.rating && t.reviewedById ? users.get(t.reviewedById) : undefined;
        if (reviewer && t.rating) {
          const r = reviewers.get(reviewer.membershipId) ?? { name: reviewer.name, ratings: [] };
          r.ratings.push(t.rating);
          reviewers.set(reviewer.membershipId, r);
        }
      }
      // Bireysel kuralda tek kişi varsa görev satırında adı yazsın.
      for (const d of defs.values()) {
        if (d.targetLabel !== labelText('Birden çok kişi')) continue;
        const names = [...new Set(rows.filter((t) => (t.recurrenceId ? `recurrence:${t.recurrenceId}` : `group:${t.groupId}`) === d.key && t.assignee).map((t) => t.assignee!.user.fullName))];
        if (names.length === 1) d.targetLabel = names[0];
        else if (names.length > 1) d.targetLabel = replyText(tmsg('{n} personel', { n: names.length }));
      }

      return {
        ...head,
        totals: { ...rates(totals), definitions: defs.size },
        /** Önceki eş uzunluktaki dönem (kıyas için). Görev yoksa null. */
        previous: prev.total
          ? { from: prevFrom.toISOString().slice(0, 10), to: prevTo.toISOString().slice(0, 10), total: prev.total, done: prev.done, completionRate: pct(prev.done, prev.total), onTimeRate: prev.done ? pct(prev.onTime, prev.done) : null, averageRating: average(prev.ratings) }
          : null,
        people: [...people.values()]
          .map((p) => ({
            membershipId: p.membershipId,
            name: p.name,
            assigned: p.assigned,
            assignedDone: p.assignedDone,
            completed: p.completed,
            /** Kendisine atanan görevlerin tamamlananları. Atanan görev yoksa null. */
            successRate: p.assigned ? pct(p.assignedDone, p.assigned) : null,
            onTime: p.onTime,
            late: p.late,
            onTimeRate: p.completed ? pct(p.onTime, p.completed) : null,
            /** Bütün tamamlanan görevler içindeki payı. */
            share: pct(p.completed, totals.done),
            reviewed: p.ratings.length,
            averageRating: average(p.ratings),
            photos: p.photos,
          }))
          .sort((a, b) => b.completed - a.completed || a.name.localeCompare(b.name, 'tr')),
        tasks: [...defs.values()]
          .map((d) => ({
            key: d.key,
            title: d.title,
            typeLabel: d.typeLabel,
            targetKind: d.targetKind,
            targetKindLabel: labelText(TARGET_LABEL[d.targetKind]),
            targetLabel: d.targetLabel,
            branchName: d.branchName,
            archived: d.archived,
            ...rates(d.c),
            lastCompletedAt: d.lastCompletedAt,
          }))
          .sort((a, b) => a.completionRate - b.completionRate || b.total - a.total || a.title.localeCompare(b.title, 'tr')),
        branches: base.branches
          .filter((b) => byBranch.has(b.id))
          .map((b) => ({ branchId: b.id, name: base.branches.some((x) => x.business.name !== b.business.name) ? `${b.business.name} / ${b.name}` : b.name, ...rates(byBranch.get(b.id)!) })),
        reviewers: [...reviewers.entries()]
          .map(([membershipId, r]) => {
            const distribution = [1, 2, 3, 4, 5].map((n) => r.ratings.filter((x) => x === n).length);
            return {
              membershipId,
              name: r.name,
              count: r.ratings.length,
              averageRating: average(r.ratings),
              distribution,
              /** En az 5 değerlendirmenin hepsine aynı puanı vermiş. */
              sameScore: r.ratings.length >= 5 && new Set(r.ratings).size === 1,
            };
          })
          .sort((a, b) => b.count - a.count),
      };
    });
  }

  generalExport(r: Awaited<ReturnType<TaskReportsService['general']>>, q: TaskStatsQueryDto, lang: Lang = 'tr'): TaskExportFile {
    const meta = { from: r.from, to: r.to, branchId: r.branchId, table: q.table ?? 'people' };
    const base = `gorev-raporu_${r.from}_${r.to}`;
    const rate = (n: number | null) => (n === null ? '' : n);
    if (q.table === 'tasks') {
      const cols: CsvColumn<(typeof r.tasks)[number]>[] = [
        { header: t(lang, 'Görev'), value: (x) => x.title },
        { header: t(lang, 'Plan'), value: (x) => x.typeLabel },
        { header: t(lang, 'Hedef türü'), value: (x) => x.targetKindLabel },
        { header: t(lang, 'Hedef'), value: (x) => x.targetLabel },
        { header: t(lang, 'Şube'), value: (x) => x.branchName },
        { header: t(lang, 'Toplam'), value: (x) => x.total },
        { header: t(lang, 'Tamamlanan'), value: (x) => x.done },
        { header: t(lang, 'Zamanında'), value: (x) => x.onTime },
        { header: t(lang, 'Geç'), value: (x) => x.late },
        { header: t(lang, 'Açık'), value: (x) => x.open },
        { header: t(lang, 'Süresi geçmiş'), value: (x) => x.overdue },
        { header: t(lang, 'Tamamlanma (%)'), value: (x) => x.completionRate },
        { header: t(lang, 'Zamanında (%)'), value: (x) => rate(x.onTimeRate) },
        { header: t(lang, 'Ortalama puan'), value: (x) => rate(x.averageRating) },
        { header: t(lang, 'Fotoğraf'), value: (x) => x.photos },
      ];
      return toFile(q.format, `${base}_gorevler`, tmsg('Görevler'), cols, r.tasks, meta, [36, 28, 14, 24, 20, 10, 12, 11, 8, 8, 13, 15, 14, 14, 10], lang);
    }
    if (q.table === 'branches') {
      const cols: CsvColumn<(typeof r.branches)[number]>[] = [
        { header: t(lang, 'Şube'), value: (x) => x.name },
        { header: t(lang, 'Toplam'), value: (x) => x.total },
        { header: t(lang, 'Tamamlanan'), value: (x) => x.done },
        { header: t(lang, 'Tamamlanma (%)'), value: (x) => x.completionRate },
        { header: t(lang, 'Zamanında (%)'), value: (x) => rate(x.onTimeRate) },
        { header: t(lang, 'Değerlendirilen (%)'), value: (x) => rate(x.reviewRate) },
        { header: t(lang, 'Ortalama puan'), value: (x) => rate(x.averageRating) },
        { header: t(lang, 'Fotoğraf'), value: (x) => x.photos },
      ];
      return toFile(q.format, `${base}_subeler`, tmsg('Şubeler'), cols, r.branches, meta, [30, 10, 12, 15, 14, 18, 14, 10], lang);
    }
    if (q.table === 'reviewers') {
      const cols: CsvColumn<(typeof r.reviewers)[number]>[] = [
        { header: t(lang, 'Değerlendiren'), value: (x) => x.name },
        { header: t(lang, 'Adet'), value: (x) => x.count },
        { header: t(lang, 'Verdiği ortalama'), value: (x) => rate(x.averageRating) },
        ...[1, 2, 3, 4, 5].map((n) => ({ header: t(lang, '{puan} puan', { puan: n }), value: (x: (typeof r.reviewers)[number]) => x.distribution[n - 1] })),
      ];
      return toFile(q.format, `${base}_degerlendirenler`, tmsg('Değerlendirenler'), cols, r.reviewers, meta, [28, 8, 16, 8, 8, 8, 8, 8], lang);
    }
    const cols: CsvColumn<(typeof r.people)[number]>[] = [
      { header: t(lang, 'Kişi'), value: (x) => x.name },
      { header: t(lang, 'Atanan görev'), value: (x) => x.assigned },
      { header: t(lang, 'Atananlardan tamamlanan'), value: (x) => x.assignedDone },
      { header: t(lang, 'Başarı oranı (%)'), value: (x) => rate(x.successRate) },
      { header: t(lang, 'Tamamladığı görev'), value: (x) => x.completed },
      { header: t(lang, 'Zamanında'), value: (x) => x.onTime },
      { header: t(lang, 'Geç'), value: (x) => x.late },
      { header: t(lang, 'Zamanında (%)'), value: (x) => rate(x.onTimeRate) },
      { header: t(lang, 'Değerlendirilen'), value: (x) => x.reviewed },
      { header: t(lang, 'Ortalama puan'), value: (x) => rate(x.averageRating) },
      { header: t(lang, 'Fotoğraf'), value: (x) => x.photos },
    ];
    return toFile(q.format, `${base}_kisiler`, tmsg('Kişiler'), cols, r.people, meta, [28, 13, 22, 16, 17, 11, 8, 14, 15, 14, 10], lang);
  }

  // ---------------------------------------------------------------------------
  // Tek görev raporu
  // ---------------------------------------------------------------------------

  /**
   * Bir görevin geçmişi: tekrar kuralının açtığı bütün görevler, birlikte
   * açılan görev grubu ya da tek bir görev. Aralık verilmezse bütün zamanlar.
   */
  async single(access: Access, q: SingleTaskStatsQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const base = await this.base(tx, access, {});
      if (!base) throw new NotFoundException('Görev bulunamadı.');
      const [kind, id] = q.key.toLowerCase().split(':') as ['recurrence' | 'group' | 'task', string];
      const keyWhere: Prisma.TaskWhereInput = kind === 'recurrence' ? { recurrenceId: id } : kind === 'group' ? { groupId: id } : { id };
      const range = this.range(q, base.tz, now, null);
      const rule =
        kind === 'recurrence'
          ? await tx.taskRecurrence.findFirst({ where: { AND: [{ id }, base.scope as Prisma.TaskRecurrenceWhereInput] }, include: { branch: { select: { name: true } } } })
          : null;
      const any = rule ? null : await tx.task.findFirst({ where: { AND: [base.scope, keyWhere] }, include: REPORT_INCLUDE, orderBy: { createdAt: 'desc' } });
      if (!rule && !any) throw new NotFoundException('Görev bulunamadı.');
      const rows = await tx.task.findMany({
        where: { AND: [base.scope, keyWhere, this.inRange(range)] },
        include: { ...REPORT_INCLUDE, photos: { select: { id: true, itemId: true }, orderBy: { createdAt: 'asc' } } },
        orderBy: [{ createdAt: 'desc' }],
        take: 5000,
      });
      const users = await this.userNames(tx, [...rows.map((r) => r.completedById), ...rows.map((r) => r.reviewedById)]);
      const sample = rows[0] ?? any;
      const targetKind = ((rule?.targetKind ?? sample?.targetKind) as TargetKind) ?? 'TEAM';
      const roles = await roleNames(tx, rule ? rule.roleIds : (sample?.roleIds ?? []));
      const assigneeNames = [...new Set(rows.filter((t) => t.assignee).map((t) => t.assignee!.user.fullName))];

      const totals = counter();
      type P = { membershipId: string; name: string; completed: number; onTime: number; late: number; ratings: number[] };
      const people = new Map<string, P>();
      const days = new Map<string, { day: string; total: number; done: number }>();
      const sorted = [...rows].sort((a, b) => anchorOf(b).getTime() - anchorOf(a).getTime());
      for (const t of sorted) {
        count(totals, t, now);
        const completer = t.completedById ? users.get(t.completedById) : undefined;
        if (t.status === 'DONE' && completer) {
          const p = people.get(completer.membershipId) ?? { membershipId: completer.membershipId, name: completer.name, completed: 0, onTime: 0, late: 0, ratings: [] };
          p.completed += 1;
          if (finishedOnTime(t)) p.onTime += 1;
          else p.late += 1;
          if (t.rating) p.ratings.push(t.rating);
          people.set(completer.membershipId, p);
        }
        const day = t.occurrenceDate ? t.occurrenceDate.toISOString().slice(0, 10) : dayIn(anchorOf(t), base.tz);
        const d = days.get(day) ?? { day, total: 0, done: 0 };
        d.total += 1;
        if (t.status === 'DONE') d.done += 1;
        days.set(day, d);
      }

      return {
        key: q.key.toLowerCase(),
        kind,
        title: rule?.title ?? sample!.title,
        description: rule?.description ?? sample?.description ?? null,
        typeLabel: rule
          ? describeRule({ ...rule, frequency: rule.frequency as RecurrenceFrequency })
          : sample?.recurrence
            ? describeRule({ ...sample.recurrence, frequency: sample.recurrence.frequency as RecurrenceFrequency })
            : labelText('Tek seferlik'),
        targetKind,
        targetKindLabel: labelText(TARGET_LABEL[targetKind]),
        targetLabel:
          targetKind === 'ROLE'
            ? [...roles.values()].join(', ') || labelText('Rol (kaldırılmış)')
            : targetKind === 'PERSON'
              ? assigneeNames.join(', ') || labelText('Kişi (ayrılmış)')
              : labelText('Şubedeki herkes'),
        branchName: rule?.branch.name ?? sample!.branch.name,
        archived: !!rule?.archivedAt,
        paused: !!rule?.pausedAt,
        photoRequired: rule?.photoRequired ?? sample?.photoRequired ?? false,
        noteRequired: rule?.noteRequired ?? sample?.noteRequired ?? false,
        urgent: rule?.urgent ?? sample?.urgent ?? false,
        from: range.from,
        to: range.to,
        timeZone: base.tz,
        totals: { ...rates(totals), notDone: totals.total - totals.done },
        people: [...people.values()]
          .map((p) => ({ membershipId: p.membershipId, name: p.name, completed: p.completed, onTime: p.onTime, late: p.late, share: pct(p.completed, totals.done), averageRating: average(p.ratings) }))
          .sort((a, b) => b.completed - a.completed || a.name.localeCompare(b.name, 'tr')),
        days: [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, 120),
        occurrences: sorted.slice(0, 500).map((t) => {
          const items = readChecklist(t.checklist);
          return {
            id: t.id,
            day: t.occurrenceDate ? t.occurrenceDate.toISOString().slice(0, 10) : dayIn(anchorOf(t), base.tz),
            dueAt: t.dueAt,
            status: t.status,
            targetLabel: t.assignee?.user.fullName ?? (t.targetKind === 'ROLE' ? labelText('Rol') : labelText('Şubedeki herkes')),
            completedByName: t.completedById ? (users.get(t.completedById)?.name ?? null) : null,
            completedAt: t.completedAt,
            onTime: t.status === 'DONE' ? finishedOnTime(t) : null,
            overdue: t.status === 'OPEN' && !t.submittedAt && !!t.dueAt && t.dueAt < now,
            note: t.completionNote,
            itemsDone: items.filter((i) => i.done).length,
            itemsTotal: items.length,
            itemNotes: items.filter((i) => i.note).map((i) => ({ text: i.text, note: i.note! })),
            photos: t.photos.map((p) => ({ id: p.id, itemId: p.itemId })),
            rating: t.rating,
            reviewComment: t.reviewComment,
            reviewedByName: t.reviewedById ? (users.get(t.reviewedById)?.name ?? null) : null,
            reviewedAt: t.reviewedAt,
          };
        }),
        occurrencesTruncated: sorted.length > 500,
      };
    });
  }

  singleExport(r: Awaited<ReturnType<TaskReportsService['single']>>, q: SingleTaskStatsQueryDto, lang: Lang = 'tr'): TaskExportFile {
    type Row = (typeof r.occurrences)[number];
    const cols: CsvColumn<Row>[] = [
      { header: t(lang, 'Gün'), value: (x) => x.day },
      { header: t(lang, 'Son zaman'), value: (x) => fmtTime(x.dueAt, r.timeZone) },
      { header: t(lang, 'Kime'), value: (x) => x.targetLabel },
      { header: t(lang, 'Durum'), value: (x) => (x.status === 'DONE' ? (x.onTime ? t(lang, 'Tamamlandı') : t(lang, 'Geç tamamlandı')) : x.overdue ? t(lang, 'Süresi geçti') : t(lang, 'Açık')) },
      { header: t(lang, 'Tamamlayan'), value: (x) => x.completedByName ?? '' },
      { header: t(lang, 'Tamamlanma zamanı'), value: (x) => fmtTime(x.completedAt, r.timeZone) },
      { header: t(lang, 'Kontrol listesi'), value: (x) => (x.itemsTotal ? `${x.itemsDone}/${x.itemsTotal}` : '') },
      { header: t(lang, 'Fotoğraf'), value: (x) => x.photos.length },
      { header: t(lang, 'Açıklama'), value: (x) => x.note ?? '' },
      { header: t(lang, 'Madde notları'), value: (x) => x.itemNotes.map((n) => `${n.text}: ${n.note}`).join(' | ') },
      { header: t(lang, 'Puan'), value: (x) => x.rating ?? '' },
      { header: t(lang, 'Yönetici yorumu'), value: (x) => x.reviewComment ?? '' },
      { header: t(lang, 'Değerlendiren'), value: (x) => x.reviewedByName ?? '' },
    ];
    // Dosya adı üstbilgide gider: yalnızca ASCII.
    const ascii: Record<string, string> = { ğ: 'g', ü: 'u', ş: 's', ı: 'i', ö: 'o', ç: 'c' };
    const slug =
      r.title
        .toLocaleLowerCase('tr')
        .replace(/[ğüşıöç]/g, (ch) => ascii[ch])
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'gorev';
    const span = r.from && r.to ? `${r.from}_${r.to}` : 'tum-zamanlar';
    return toFile(q.format, `gorev-gecmisi_${slug}_${span}`, tmsg('Görev geçmişi'), cols, r.occurrences, { key: r.key, from: r.from, to: r.to }, [12, 18, 22, 16, 22, 18, 14, 10, 40, 40, 8, 40, 22], lang);
  }
}
