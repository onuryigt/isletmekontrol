/**
 * İK karnesi (54. aşama, P47): dönem seçimli, kişi bazlı 0-5 puan.
 *
 * Yönetici REPORT_VIEW ve PERSONNEL_VIEW ile görür; kişiler ikisinin de
 * kapsadığı kişilerdir. Personel kendi karnesini yalnız işletme ayarı
 * açıksa görür (varsayılan kapalı). Ağırlıklar ve geç kalma toleransı
 * işletme ayarıdır (BUSINESS_UPDATE ile değişir, işlem kaydına yazılır).
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { fileSlug, pdfDate, PdfReport } from '../pdf/pdf';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { DEFAULT_HR_WEIGHTS, HR_METRIC_LABELS, HR_METRICS, HrInputs, HrMetric, normalizeWeights, overallScore, scoreMetrics } from './hr-score';
import { reportPeriod } from './period';
import { parseDay } from '../workforce/dates';
import { evaluateShift, recordsFrom, recordsUntil } from './punctuality';
import { t, type Lang } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';

const localDay = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class HrScoreQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @Matches(DAY_RE) from?: string;
  @IsOptional() @Matches(DAY_RE) to?: string;
  @IsOptional() @IsIn(['json', 'xlsx', 'pdf']) format?: 'json' | 'xlsx' | 'pdf';
}

export class HrSelfQueryDto {
  @IsOptional() @Matches(DAY_RE) from?: string;
  @IsOptional() @Matches(DAY_RE) to?: string;
}

export class HrScoreSettingsDto {
  @IsUUID() businessId: string;
  @IsOptional() @IsObject() weights?: Record<string, number>;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(60) graceMinutes?: number;
  @IsOptional() @IsBoolean() staffCanSee?: boolean;
}

/** "Dönemin en iyisi" için kişinin en az bu kadar değerlendirilen vardiyası olmalı. */
export const BEST_MIN_SHIFTS = 3;

interface Scope {
  business: { id: string; name: string; timezone: string };
  branches: { id: string; name: string }[];
  members: { id: string; name: string }[];
}

/** Ölçüt adları, isteği yapanın dilinde. */
const metricLabels = () => Object.fromEntries(HR_METRICS.map((k) => [k, t(currentLanguage(), HR_METRIC_LABELS[k])])) as Record<HrMetric, string>;

@Injectable()
export class HrScoreService {
  constructor(private readonly db: PrismaService) {}

  private async settingsOf(tx: Tx, businessId: string) {
    const s = await tx.hrScoreSettings.findUnique({ where: { businessId } });
    return {
      businessId,
      weights: normalizeWeights(s?.weights),
      graceMinutes: s?.graceMinutes ?? 5,
      staffCanSee: s?.staffCanSee ?? false,
      updatedAt: s?.updatedAt ?? null,
      updatedByName: s?.updatedByName ?? null,
    };
  }

  private async managerScope(tx: Tx, access: Access, q: HrScoreQueryDto): Promise<Scope> {
    if (!access.has('REPORT_VIEW') || !access.has('PERSONNEL_VIEW')) throw new ForbiddenException('İK karnesi için rapor ve personel görme yetkisi gerekir.');
    const where = access.branchWhere('REPORT_VIEW');
    const branches = await tx.branch.findMany({
      where: { AND: [where ?? { id: '00000000-0000-0000-0000-000000000000' }, { archivedAt: null }] },
      include: { business: { select: { id: true, name: true, timezone: true, archivedAt: true } } },
      orderBy: [{ createdAt: 'asc' }],
    });
    const visible = branches.filter((b) => !b.business.archivedAt);
    const businessId = q.businessId ?? visible[0]?.businessId;
    if (!businessId) throw new NotFoundException('Görebildiğiniz işletme yok.');
    let inBiz = visible.filter((b) => b.businessId === businessId);
    if (!inBiz.length) throw new NotFoundException('İşletme bulunamadı.');
    if (q.branchId) {
      inBiz = inBiz.filter((b) => b.id === q.branchId);
      if (!inBiz.length) throw new NotFoundException('Şube bulunamadı.');
    }
    const branchIds = inBiz.map((b) => b.id);
    const memberships = await tx.membership.findMany({
      where: {
        status: 'ACTIVE',
        ...(q.membershipId ? { id: q.membershipId } : {}),
        units: { some: { OR: [{ branchId: { in: branchIds } }, ...(q.branchId ? [] : [{ businessId }])] } },
      },
      include: { user: { select: { fullName: true } }, units: { include: { branch: { select: { businessId: true } } } } },
    });
    const members = memberships
      .filter((m) => m.units.some((u) => access.coversUnit('PERSONNEL_VIEW', { businessId: u.businessId, branchId: u.branchId }, u.branch?.businessId)))
      .map((m) => ({ id: m.id, name: m.user.fullName }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    if (q.membershipId && !members.length) throw new NotFoundException('Kişi bulunamadı.');
    const biz = inBiz[0].business;
    return { business: { id: biz.id, name: biz.name, timezone: biz.timezone }, branches: inBiz.map((b) => ({ id: b.id, name: b.name })), members };
  }

  /** Kişi bazlı karne. */
  async report(access: Access, q: HrScoreQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.managerScope(tx, access, q);
      return this.compute(tx, scope, q.from, q.to, now);
    });
  }

  /** Kişinin kendi karnesi (işletme ayarı açıksa). */
  async mine(access: Access, q: HrSelfQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const m = await tx.membership.findUnique({
        where: { id: access.membershipId },
        include: { user: { select: { fullName: true } }, units: { include: { branch: { select: { id: true, name: true, businessId: true } } } } },
      });
      const businessId = m?.units.map((u) => u.businessId ?? u.branch?.businessId).find((x): x is string => !!x);
      if (!m || !businessId) throw new NotFoundException('Bağlı olduğunuz işletme yok.');
      const settings = await this.settingsOf(tx, businessId);
      if (!settings.staffCanSee) throw new ForbiddenException('İşletmeniz karneyi kişilere açmadı.');
      const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { id: true, name: true, timezone: true } });
      const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true } });
      const r = await this.compute(tx, { business, branches, members: [{ id: m.id, name: m.user.fullName }] }, q.from, q.to, now);
      return { ...r, best: null };
    });
  }

  private async compute(tx: Tx, scope: Scope, from: string | undefined, to: string | undefined, now: Date) {
    const settings = await this.settingsOf(tx, scope.business.id);
    const period = reportPeriod(from, to, scope.business.timezone, now);
    const { start, end } = period;
    const memberIds = scope.members.map((m) => m.id);
    const branchIds = scope.branches.map((b) => b.id);
    const none = { onTime: 0, late: 0, absent: 0, breaks: 0, overrunBreaks: 0, tasksDue: 0, tasksOnTime: 0, ratings: [] as number[], inspections: [] as HrInputs['inspections'], warnings: 0, reprimands: 0, commendations: 0 };
    const inputs = new Map<string, HrInputs & { onLeave: number }>(memberIds.map((id) => [id, { ...none, ratings: [], inspections: [], onLeave: 0 }]));
    if (memberIds.length) {
      const [shifts, records, leaves, breaks, tasks, inspections, memberRecords] = await Promise.all([
        tx.shift.findMany({ where: { membershipId: { in: memberIds }, branchId: { in: branchIds }, startsAt: { gte: start, lt: end } }, select: { id: true, membershipId: true, startsAt: true, endsAt: true } }),
        tx.attendanceRecord.findMany({
          where: { membershipId: { in: memberIds }, clockInAt: { gte: recordsFrom(start), lt: recordsUntil(end) } },
          select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true },
        }),
        tx.leaveRequest.findMany({
          where: { membershipId: { in: memberIds }, status: 'APPROVED', startDate: { lte: period.lastDay }, endDate: { gte: period.firstDay } },
          select: { membershipId: true, startDate: true, endDate: true },
        }),
        tx.attendanceBreak.findMany({
          where: { membershipId: { in: memberIds }, startedAt: { gte: start, lt: end }, endedAt: { not: null } },
          select: { membershipId: true, startedAt: true, endedAt: true, limitMinutes: true },
        }),
        tx.task.findMany({
          where: { assigneeId: { in: memberIds }, dueAt: { gte: start, lt: end }, branchId: { in: branchIds }, NOT: { status: 'OPEN', submittedAt: { not: null } } },
          select: { assigneeId: true, dueAt: true, status: true, completedAt: true, rating: true },
        }),
        tx.inspection.findMany({
          where: { branchId: { in: branchIds }, status: 'COMPLETED', completedAt: { gte: start, lt: end }, scorePct: { not: null } },
          select: { branchId: true, scorePct: true },
        }),
        tx.memberRecord.findMany({
          where: { membershipId: { in: memberIds }, occurredOn: { gte: period.firstDay, lte: period.lastDay }, kind: { in: ['WARNING', 'REPRIMAND', 'COMMENDATION'] } },
          select: { membershipId: true, kind: true },
        }),
      ]);
      for (const sh of shifts) {
        const p = inputs.get(sh.membershipId)!;
        const local = parseDay(localDay(sh.startsAt, period.timeZone))!;
        const onLeave = leaves.some((l) => l.membershipId === sh.membershipId && l.startDate <= local && l.endDate >= local);
        const res = evaluateShift(sh, records, { graceMinutes: settings.graceMinutes, now, onLeave });
        if (res.outcome === 'ON_TIME') p.onTime += 1;
        else if (res.outcome === 'LATE') p.late += 1;
        else if (res.outcome === 'ABSENT') p.absent += 1;
        else if (res.outcome === 'ON_LEAVE') p.onLeave += 1;
      }
      for (const b of breaks) {
        const p = inputs.get(b.membershipId)!;
        p.breaks += 1;
        const minutes = (b.endedAt!.getTime() - b.startedAt.getTime()) / 60_000;
        if (b.limitMinutes > 0 && minutes > b.limitMinutes + 0.5) p.overrunBreaks += 1;
      }
      for (const t of tasks) {
        const p = inputs.get(t.assigneeId!)!;
        if (t.dueAt! > now && t.status !== 'DONE') continue; // süresi henüz dolmadı
        p.tasksDue += 1;
        if (t.status === 'DONE' && t.completedAt && t.completedAt <= t.dueAt!) p.tasksOnTime += 1;
        if (t.rating) p.ratings.push(t.rating);
      }
      // Denetim: şubenin dönem ortalaması, kişinin o şubede çalıştığı dakikayla.
      const branchScore = new Map<string, number>();
      for (const id of new Set(inspections.map((i) => i.branchId))) {
        const list = inspections.filter((i) => i.branchId === id);
        branchScore.set(id, list.reduce((s, i) => s + (i.scorePct ?? 0), 0) / list.length);
      }
      const worked = new Map<string, number>();
      for (const r of records) {
        if (!branchScore.has(r.branchId) || r.clockInAt < start || r.clockInAt >= end) continue;
        const endAt = r.clockOutAt ?? (r.clockInAt < now ? now : r.clockInAt);
        const k = `${r.membershipId}|${r.branchId}`;
        worked.set(k, (worked.get(k) ?? 0) + Math.max(0, (endAt.getTime() - r.clockInAt.getTime()) / 60_000));
      }
      for (const [k, minutes] of worked) {
        const [mid, bid] = k.split('|');
        inputs.get(mid)?.inspections.push({ scorePct: branchScore.get(bid)!, minutes });
      }
      for (const r of memberRecords) {
        const p = inputs.get(r.membershipId)!;
        if (r.kind === 'WARNING') p.warnings += 1;
        if (r.kind === 'REPRIMAND') p.reprimands += 1;
        if (r.kind === 'COMMENDATION') p.commendations += 1;
      }
    }
    const rows = scope.members.map((m) => {
      const i = inputs.get(m.id)!;
      const metrics = scoreMetrics(i);
      return {
        membershipId: m.id,
        personName: m.name,
        score: overallScore(metrics, settings.weights),
        metrics,
        facts: {
          shifts: i.onTime + i.late + i.absent,
          onTime: i.onTime,
          late: i.late,
          absent: i.absent,
          onLeave: i.onLeave,
          breaks: i.breaks,
          overrunBreaks: i.overrunBreaks,
          tasksDue: i.tasksDue,
          tasksOnTime: i.tasksOnTime,
          ratings: i.ratings.length,
          warnings: i.warnings,
          reprimands: i.reprimands,
          commendations: i.commendations,
        },
      };
    });
    const eligible = rows.filter((r) => r.score !== null && r.facts.shifts >= BEST_MIN_SHIFTS);
    const best = eligible.length ? eligible.reduce((a, b) => (b.score! > a.score! ? b : a)) : null;
    return {
      from: period.fromDay,
      to: period.toDay,
      timeZone: period.timeZone,
      business: scope.business,
      branches: scope.branches,
      settings: { weights: settings.weights, graceMinutes: settings.graceMinutes, staffCanSee: settings.staffCanSee },
      metricLabels: metricLabels(),
      rows,
      best: best ? { membershipId: best.membershipId, personName: best.personName, score: best.score } : null,
      bestMinShifts: BEST_MIN_SHIFTS,
    };
  }

  // ---- ayarlar ----

  async settings(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
      if (!b || !access.coversBusiness('BUSINESS_VIEW', businessId)) throw new NotFoundException('İşletme bulunamadı.');
      return { ...(await this.settingsOf(tx, businessId)), defaults: DEFAULT_HR_WEIGHTS, metricLabels: metricLabels(), canEdit: access.coversBusiness('BUSINESS_UPDATE', businessId) };
    });
  }

  async updateSettings(access: Access, dto: HrScoreSettingsDto) {
    if (dto.weights) {
      for (const [k, v] of Object.entries(dto.weights)) {
        if (!(HR_METRICS as readonly string[]).includes(k)) throw new BadRequestException(tmsg('Bilinmeyen ölçüt: {k}', { k }));
        if (!Number.isInteger(v) || v < 0 || v > 100) throw new BadRequestException('Ağırlıklar 0 ile 100 arasında tam sayı olmalı.');
      }
      if (!Object.values({ ...DEFAULT_HR_WEIGHTS, ...dto.weights }).some((v) => v > 0)) throw new BadRequestException('En az bir ölçütün ağırlığı sıfırdan büyük olmalı.');
    }
    return this.db.run(access, async (tx) => {
      const b = await tx.business.findUnique({ where: { id: dto.businessId }, select: { id: true, name: true } });
      if (!b || !access.coversBusiness('BUSINESS_VIEW', b.id)) throw new NotFoundException('İşletme bulunamadı.');
      if (!access.coversBusiness('BUSINESS_UPDATE', b.id)) throw new ForbiddenException('Bu işletmenin ayarlarını değiştiremezsiniz.');
      const prev = await this.settingsOf(tx, b.id);
      const weights = { ...prev.weights, ...(dto.weights ?? {}) } as Record<HrMetric, number>;
      const user = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const data = {
        weights: weights as Prisma.InputJsonValue,
        graceMinutes: dto.graceMinutes ?? prev.graceMinutes,
        staffCanSee: dto.staffCanSee ?? prev.staffCanSee,
        updatedById: access.userId,
        updatedByName: user?.fullName ?? null,
      };
      await tx.hrScoreSettings.upsert({ where: { businessId: b.id }, create: { accountId: access.accountId, businessId: b.id, ...data }, update: data });
      await audit(tx, access, {
        action: 'hr_score.settings_updated',
        entityType: 'Business',
        entityId: b.id,
        meta: { name: b.name, weights, graceMinutes: data.graceMinutes, staffCanSee: data.staffCanSee },
      });
      return this.settingsOf(tx, b.id);
    });
  }
}

type Report = Awaited<ReturnType<HrScoreService['report']>>;

const fmt = (v: number | null) => (v === null ? '' : v.toFixed(1).replace('.', ','));

export function hrScoreFilename(r: Pick<Report, 'business' | 'from' | 'to'>, ext: 'xlsx' | 'pdf') {
  return `ik-karnesi_${fileSlug(r.business.name)}_${r.from}_${r.to}.${ext}`;
}

export function hrScoreXlsx(r: Report, lang: Lang = 'tr'): Buffer {
  const label = (k: HrMetric) => t(lang, HR_METRIC_LABELS[k]);
  const header = [t(lang, 'Kişi'), t(lang, 'Genel puan'), ...HR_METRICS.map(label), t(lang, 'Vardiya'), t(lang, 'Geç'), t(lang, 'Gelmedi'), t(lang, 'Mola aşımı'), t(lang, 'Görev (zamanında / toplam)')];
  const rows: XlsxCell[][] = r.rows.map((x) => [
    x.personName,
    x.score,
    ...HR_METRICS.map((k) => x.metrics[k]),
    x.facts.shifts,
    x.facts.late,
    x.facts.absent,
    x.facts.overrunBreaks,
    `${x.facts.tasksOnTime} / ${x.facts.tasksDue}`,
  ]);
  const weights: XlsxCell[][] = HR_METRICS.map((k) => [label(k), r.settings.weights[k]]);
  return buildXlsx([
    { name: t(lang, 'İK karnesi'), rows: [header, ...rows], widths: [26, 10, 10, 12, 10, 12, 12, 10, 12, 9, 7, 9, 10, 16] },
    { name: t(lang, 'Ağırlıklar'), rows: [[t(lang, 'Ölçüt'), t(lang, 'Ağırlık')], ...weights, [], [t(lang, 'Geç kalma toleransı (dk)'), r.settings.graceMinutes]], widths: [28, 10] },
  ]);
}

export async function hrScorePdf(r: Report, now: Date, lang: Lang = 'tr'): Promise<Buffer> {
  const label = (k: HrMetric) => t(lang, HR_METRIC_LABELS[k]);
  const pdf = new PdfReport({
    title: t(lang, 'İK karnesi'),
    subtitle: `${pdfDate(r.from, true, lang)} – ${pdfDate(r.to, true, lang)}`,
    meta: [
      [t(lang, 'İşletme'), r.business.name],
      [t(lang, 'Şubeler'), r.branches.map((b) => b.name).join(', ') || '–'],
    ],
    landscape: true,
    footerNote: t(lang, 'Puanlar 0-5 arasıdır; verisi olmayan ölçüt genel puana girmez.'),
    generatedAt: now,
    timeZone: r.timeZone,
    lang,
  });
  const scored = r.rows.filter((x) => x.score !== null);
  pdf.stats(
    [
      { label: t(lang, 'Kişi'), value: String(r.rows.length) },
      { label: t(lang, 'Ortalama'), value: scored.length ? fmt(scored.reduce((s, x) => s + x.score!, 0) / scored.length) : '–' },
      { label: t(lang, 'Dönemin en iyisi'), value: r.best ? r.best.personName : '–', note: r.best ? t(lang, '{score} puan', { score: fmt(r.best.score) }) : undefined },
    ],
    3,
  );
  type Row = Report['rows'][number];
  pdf.table<Row>(
    [
      { header: t(lang, 'Kişi'), width: 120, value: (x) => x.personName },
      { header: t(lang, 'Genel'), width: 40, align: 'right', value: (x) => fmt(x.score) },
      ...HR_METRICS.map((k) => ({ header: label(k), width: 48, align: 'right' as const, value: (x: Row) => fmt(x.metrics[k]) })),
    ],
    r.rows,
    { fontSize: 8, cellTone: (x, i) => (i === 1 && x.score !== null ? (x.score >= 4 ? 'good' : x.score < 2.5 ? 'crit' : null) : null), empty: t(lang, 'Bu dönemde karneye giren kişi yok.') },
  );
  pdf.heading(t(lang, 'Ağırlıklar'));
  pdf.keyValues([...HR_METRICS.map((k) => [label(k), String(r.settings.weights[k])] as [string, string]), [t(lang, 'Geç kalma toleransı'), t(lang, '{minutes} dk', { minutes: r.settings.graceMinutes })]]);
  return pdf.toBuffer();
}
