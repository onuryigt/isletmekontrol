/**
 * Planlama ayarları (41. aşama, 6): istasyonlar, hazır vardiyalar, kadro
 * kuralları ve dinlenme / ardışık gün kuralları.
 *
 * İstasyon, hazır vardiya ve planlama kuralları işletmeye bağlıdır: işletmenin
 * vardiyasını planlayan herkes görür, işletme genelinde planlama yetkisi olan
 * değiştirir (kural değerleri için işletme ayarı yetkisi gerekir). Kadro
 * kuralları şubeye bağlıdır: o şubenin vardiyasını planlayan görür ve değiştirir.
 */
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { zonedInstant } from '../common/clock';
import { dayStartIn } from '../reports/period';
import { addDays, isoWeekday, localParts } from './availability';
import { parseDay } from './dates';
import {
  CreateQuickShiftDto,
  CreateStaffingRuleDto,
  CreateStaffingRulesDto,
  CreateStationDto,
  UpdatePlanningRulesDto,
  UpdateQuickShiftDto,
  UpdateStaffingRuleDto,
  UpdateStationDto,
} from './phase41.dto';
import { clockOf, DEFAULT_PLANNING_RULES, headcountIn, MODE_LABEL, ruleValues, ruleWindow, staffingLabel } from './planning-rules';
import { PastDay, suggestStaffing, tooFewDays, workPerPerson } from './staffing-suggest';
import { currencyCode } from '../sales/currency';
import { branchTimeZone, loadBranch, visibility } from './workplace';
import { escapeLike } from '../db/tr-search';
import { labelText, replyText } from '../i18n/label-text';

/** Hazır vardiya önerisi: bakılan hafta, sayılacak en az tekrar ve önerilen en çok saat aralığı. */
const SUGGEST_WEEKS = 8;
const SUGGEST_MIN_COUNT = 2;
const SUGGEST_MAX_ITEMS = 5;
/** Kadro ihtiyacı önerisi: bakılan hafta. Bir saatte en az yarım saat işte olan kişi o saatte sayılır. */
const STAFFING_WEEKS = 8;
const COVER_MS = 30 * 60_000;

type StationRow = { id: string; businessId: string; name: string; color: string | null; sortOrder: number; archivedAt: Date | null };
type QuickShiftRow = { id: string; businessId: string; name: string; startMinute: number; endMinute: number; stationId: string | null; sortOrder: number; archivedAt: Date | null };
type StaffingRow = {
  id: string;
  branchId: string;
  weekday: number | null;
  startMinute: number;
  endMinute: number;
  minPeople: number;
  maxPeople: number | null;
  mode: 'WARN' | 'BLOCK';
  note: string | null;
  archivedAt: Date | null;
};

const stationView = (s: StationRow) => ({ id: s.id, businessId: s.businessId, name: s.name, color: s.color, sortOrder: s.sortOrder, archived: !!s.archivedAt });
const quickShiftView = (q: QuickShiftRow, stations: Map<string, string>) => {
  const minutes = (q.endMinute - q.startMinute + 1440) % 1440;
  return {
    id: q.id,
    businessId: q.businessId,
    name: q.name,
    startMinute: q.startMinute,
    endMinute: q.endMinute,
    start: clockOf(q.startMinute),
    end: clockOf(q.endMinute),
    /** Bitiş başlangıçtan küçükse vardiya ertesi gün biter. */
    overnight: q.endMinute < q.startMinute,
    durationMinutes: minutes,
    stationId: q.stationId,
    stationName: q.stationId ? (stations.get(q.stationId) ?? null) : null,
    sortOrder: q.sortOrder,
    archived: !!q.archivedAt,
  };
};
const staffingView = (r: StaffingRow) => ({
  id: r.id,
  branchId: r.branchId,
  weekday: r.weekday,
  startMinute: r.startMinute,
  endMinute: r.endMinute,
  start: clockOf(r.startMinute),
  end: clockOf(r.endMinute),
  minPeople: r.minPeople,
  maxPeople: r.maxPeople,
  mode: r.mode,
  modeLabel: labelText(MODE_LABEL[r.mode]),
  note: r.note,
  label: staffingLabel(r),
  archived: !!r.archivedAt,
});

/** Haftanın kadro kurallarına uymayan saatleri; şube yetkisini çağıran denetler. */
export async function staffingGapsIn(tx: Tx, branch: Awaited<ReturnType<typeof loadBranch>>, weekStart: string) {
  const branchId = branch.id;
  const timeZone = branchTimeZone(branch);
  const rules = await tx.staffingRule.findMany({ where: { branchId, archivedAt: null }, orderBy: [{ startMinute: 'asc' }, { createdAt: 'asc' }] });
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const from = dayStartIn(new Date(`${weekStart}T00:00:00.000Z`), timeZone);
  const to = dayStartIn(new Date(`${addDays(weekStart, 7)}T00:00:00.000Z`), timeZone);
  const shifts = rules.length
    ? await tx.shift.findMany({ where: { branchId, startsAt: { lt: to }, endsAt: { gt: from } }, select: { membershipId: true, startsAt: true, endsAt: true } })
    : [];
  const items: { ruleId: string; day: string; kind: 'UNDER' | 'OVER'; start: string; end: string; required: number; planned: number; mode: 'WARN' | 'BLOCK'; message: string }[] = [];
  for (const day of days) {
    const dayStart = dayStartIn(new Date(`${day}T00:00:00.000Z`), timeZone);
    for (const rule of rules) {
      const w = ruleWindow(rule, day, isoWeekday(day), dayStart);
      if (!w) continue;
      const count = headcountIn(shifts, w.from, w.to);
      const span = `${clockOf(rule.startMinute)}–${clockOf(rule.endMinute)}`;
      if (rule.minPeople > 0 && count.min < rule.minPeople) {
        items.push({ ruleId: rule.id, day, kind: 'UNDER', start: clockOf(rule.startMinute), end: clockOf(rule.endMinute), required: rule.minPeople, planned: count.min, mode: rule.mode, message: replyText(tmsg('{saat} arasında en az {gerekli} kişi gerekli; planlanan en az {planlanan} kişi.', { saat: span, gerekli: rule.minPeople, planlanan: count.min })) });
      }
      if (rule.maxPeople !== null && count.max > rule.maxPeople) {
        items.push({ ruleId: rule.id, day, kind: 'OVER', start: clockOf(rule.startMinute), end: clockOf(rule.endMinute), required: rule.maxPeople, planned: count.max, mode: rule.mode, message: replyText(tmsg('{saat} arasında en çok {sinir} kişi çalışabilir; planlanan {planlanan} kişi.', { saat: span, sinir: rule.maxPeople, planlanan: count.max })) });
      }
    }
  }
  return { branchId, weekStart, ruleCount: rules.length, under: items.filter((i) => i.kind === 'UNDER').length, over: items.filter((i) => i.kind === 'OVER').length, items };
}

@Injectable()
export class PlanningService {
  constructor(private readonly db: PrismaService) {}

  private canSee(access: Access, businessId: string): boolean {
    const visible = access.visibleBusinessIds('SHIFT_MANAGE');
    return !!visible && (visible === 'ALL' || visible.includes(businessId));
  }

  /** `message`: yetki yoksa verilecek ileti. */
  private assertPlanner(access: Access, businessId: string, message: string) {
    if (!access.coversBusiness('SHIFT_MANAGE', businessId)) throw new ForbiddenException(message);
  }

  private async loadBusiness(tx: Tx, businessId: string) {
    const business = await tx.business.findUnique({ where: { id: businessId } });
    if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return business;
  }

  private async assertUniqueName(tx: Tx, kind: 'station' | 'quickShift', businessId: string, name: string, exceptId?: string) {
    const where = { businessId, archivedAt: null, name: { equals: escapeLike(name), mode: 'insensitive' as const }, ...(exceptId ? { id: { not: exceptId } } : {}) };
    const hit = kind === 'station' ? await tx.station.findFirst({ where, select: { id: true } }) : await tx.quickShift.findFirst({ where, select: { id: true } });
    if (hit) {
      throw new ConflictException({
        statusCode: 409,
        code: 'NAME_TAKEN',
        message: kind === 'station' ? 'Bu adda bir istasyon zaten var.' : 'Bu adda bir hazır vardiya zaten var.',
      });
    }
  }

  // ---- İstasyonlar ----

  async stations(access: Access, businessId: string, archived = false) {
    if (!this.canSee(access, businessId)) return [];
    return this.db.run(access, async (tx) => {
      const rows = await tx.station.findMany({ where: { businessId, archivedAt: archived ? { not: null } : null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
      return rows.map(stationView);
    });
  }

  async createStation(access: Access, dto: CreateStationDto) {
    return this.db.run(access, async (tx) => {
      await this.loadBusiness(tx, dto.businessId);
      this.assertPlanner(access, dto.businessId, tmsg('Bu işletmenin istasyonlarını düzenleme yetkiniz yok.'));
      await this.assertUniqueName(tx, 'station', dto.businessId, dto.name);
      const count = await tx.station.count({ where: { businessId: dto.businessId } });
      const row = await tx.station.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, color: dto.color ?? null, sortOrder: count } });
      await audit(tx, access, { action: 'station.created', entityType: 'STATION', entityId: row.id, meta: { name: row.name, businessId: row.businessId } });
      return stationView(row);
    });
  }

  async updateStation(access: Access, id: string, dto: UpdateStationDto) {
    return this.db.run(access, async (tx) => {
      const current = await tx.station.findUnique({ where: { id } });
      if (!current || current.archivedAt) throw new NotFoundException('İstasyon bulunamadı.');
      this.assertPlanner(access, current.businessId, tmsg('Bu işletmenin istasyonlarını düzenleme yetkiniz yok.'));
      if (dto.name !== undefined && dto.name !== current.name) await this.assertUniqueName(tx, 'station', current.businessId, dto.name, id);
      const row = await tx.station.update({
        where: { id },
        data: { ...(dto.name !== undefined ? { name: dto.name } : {}), ...(dto.color !== undefined ? { color: dto.color } : {}), ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}) },
      });
      await audit(tx, access, { action: 'station.updated', entityType: 'STATION', entityId: id, meta: { before: { name: current.name, color: current.color }, after: { name: row.name, color: row.color } } });
      return stationView(row);
    });
  }

  async archiveStation(access: Access, id: string, archive: boolean) {
    return this.db.run(access, async (tx) => {
      const current = await tx.station.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('İstasyon bulunamadı.');
      this.assertPlanner(access, current.businessId, tmsg('Bu işletmenin istasyonlarını düzenleme yetkiniz yok.'));
      if (!archive) await this.assertUniqueName(tx, 'station', current.businessId, current.name, id);
      const row = await tx.station.update({ where: { id }, data: { archivedAt: archive ? (current.archivedAt ?? new Date()) : null } });
      await audit(tx, access, { action: archive ? 'station.archived' : 'station.restored', entityType: 'STATION', entityId: id, meta: { name: row.name } });
      return stationView(row);
    });
  }

  // ---- Hazır vardiyalar ----

  private async stationNames(tx: Tx, businessId: string) {
    const rows = await tx.station.findMany({ where: { businessId }, select: { id: true, name: true } });
    return new Map(rows.map((s) => [s.id, s.name]));
  }

  private async assertStation(tx: Tx, businessId: string, stationId: string | null | undefined) {
    if (!stationId) return;
    const station = await tx.station.findUnique({ where: { id: stationId } });
    if (!station || station.archivedAt || station.businessId !== businessId) throw new BadRequestException('İstasyon bu işletmede bulunamadı.');
  }

  async quickShifts(access: Access, businessId: string, archived = false) {
    if (!this.canSee(access, businessId)) return [];
    return this.db.run(access, async (tx) => {
      const rows = await tx.quickShift.findMany({ where: { businessId, archivedAt: archived ? { not: null } : null }, orderBy: [{ sortOrder: 'asc' }, { startMinute: 'asc' }, { name: 'asc' }] });
      const names = await this.stationNames(tx, businessId);
      return rows.map((r) => quickShiftView(r, names));
    });
  }

  /**
   * Son 8 haftada en sık yazılmış saat aralıkları; tanımlı hazır vardiyayla
   * aynı saatte olanlar çıkarılır. Yalnız kişinin vardiyasını planladığı
   * şubelerin vardiyaları sayılır; saatler şubenin yerel saatidir.
   */
  async quickShiftSuggestions(access: Access, businessId: string, now = new Date()) {
    const empty = { businessId, weeks: SUGGEST_WEEKS, since: null as string | null, items: [] };
    if (!this.canSee(access, businessId)) return empty;
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: businessId }, select: { timezone: true } });
      const vis = await visibility(tx, access, 'SHIFT_MANAGE');
      if (!business || vis.kind !== 'branches') return empty;
      const since = addDays(localParts(now, business.timezone).day, -7 * SUGGEST_WEEKS);
      const inScope = vis.branchIds === 'ALL' ? Prisma.empty : Prisma.sql`AND b.id = ANY(${vis.branchIds}::uuid[])`;
      const rows = await tx.$queryRaw<{ start_minute: number; end_minute: number; count: number }[]>`
        SELECT start_minute, end_minute, count(*)::int AS count FROM (
          SELECT (extract(hour FROM l.s) * 60 + extract(minute FROM l.s))::int AS start_minute,
                 (extract(hour FROM l.e) * 60 + extract(minute FROM l.e))::int AS end_minute
          FROM shifts x
          JOIN branches b ON b.id = x.branch_id
          CROSS JOIN LATERAL (SELECT
            x.starts_at AT TIME ZONE 'UTC' AT TIME ZONE COALESCE(b.timezone, ${business.timezone}) AS s,
            x.ends_at AT TIME ZONE 'UTC' AT TIME ZONE COALESCE(b.timezone, ${business.timezone}) AS e) l
          WHERE x.account_id = ${access.accountId}::uuid AND b.business_id = ${businessId}::uuid ${inScope}
            AND x.starts_at >= (${zonedInstant(since, 0, business.timezone).toISOString()}::timestamptz AT TIME ZONE 'UTC') AND x.starts_at < (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        ) t
        WHERE start_minute <> end_minute AND NOT EXISTS (
          SELECT 1 FROM quick_shifts q
          WHERE q.account_id = ${access.accountId}::uuid AND q.business_id = ${businessId}::uuid AND q.archived_at IS NULL
            AND q.start_minute = t.start_minute AND q.end_minute = t.end_minute)
        GROUP BY start_minute, end_minute
        HAVING count(*) >= ${SUGGEST_MIN_COUNT}
        ORDER BY count(*) DESC, start_minute, end_minute
        LIMIT ${SUGGEST_MAX_ITEMS}`;
      return {
        ...empty,
        since,
        items: rows.map((r) => ({
          startMinute: r.start_minute,
          endMinute: r.end_minute,
          start: clockOf(r.start_minute),
          end: clockOf(r.end_minute),
          overnight: r.end_minute < r.start_minute,
          durationMinutes: (r.end_minute - r.start_minute + 1440) % 1440,
          /** Son 8 haftada bu saatlerde kaç vardiya yazıldı. */
          count: r.count,
        })),
      };
    });
  }

  async createQuickShift(access: Access, dto: CreateQuickShiftDto) {
    if (dto.startMinute === dto.endMinute) throw new BadRequestException('Başlangıç ve bitiş aynı olamaz.');
    return this.db.run(access, async (tx) => {
      await this.loadBusiness(tx, dto.businessId);
      this.assertPlanner(access, dto.businessId, tmsg('Bu işletmenin hazır vardiyalarını düzenleme yetkiniz yok.'));
      await this.assertUniqueName(tx, 'quickShift', dto.businessId, dto.name);
      await this.assertStation(tx, dto.businessId, dto.stationId);
      const count = await tx.quickShift.count({ where: { businessId: dto.businessId } });
      const row = await tx.quickShift.create({
        data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, startMinute: dto.startMinute, endMinute: dto.endMinute, stationId: dto.stationId ?? null, sortOrder: count },
      });
      await audit(tx, access, { action: 'quick_shift.created', entityType: 'QUICK_SHIFT', entityId: row.id, meta: { name: row.name, start: clockOf(row.startMinute), end: clockOf(row.endMinute) } });
      return quickShiftView(row, await this.stationNames(tx, dto.businessId));
    });
  }

  async updateQuickShift(access: Access, id: string, dto: UpdateQuickShiftDto) {
    return this.db.run(access, async (tx) => {
      const current = await tx.quickShift.findUnique({ where: { id } });
      if (!current || current.archivedAt) throw new NotFoundException('Hazır vardiya bulunamadı.');
      this.assertPlanner(access, current.businessId, tmsg('Bu işletmenin hazır vardiyalarını düzenleme yetkiniz yok.'));
      const next = { startMinute: dto.startMinute ?? current.startMinute, endMinute: dto.endMinute ?? current.endMinute };
      if (next.startMinute === next.endMinute) throw new BadRequestException('Başlangıç ve bitiş aynı olamaz.');
      if (dto.name !== undefined && dto.name !== current.name) await this.assertUniqueName(tx, 'quickShift', current.businessId, dto.name, id);
      if (dto.stationId) await this.assertStation(tx, current.businessId, dto.stationId);
      const row = await tx.quickShift.update({
        where: { id },
        data: {
          ...next,
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.stationId !== undefined ? { stationId: dto.stationId } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });
      await audit(tx, access, {
        action: 'quick_shift.updated',
        entityType: 'QUICK_SHIFT',
        entityId: id,
        meta: { before: { name: current.name, start: clockOf(current.startMinute), end: clockOf(current.endMinute) }, after: { name: row.name, start: clockOf(row.startMinute), end: clockOf(row.endMinute) } },
      });
      return quickShiftView(row, await this.stationNames(tx, current.businessId));
    });
  }

  async archiveQuickShift(access: Access, id: string, archive: boolean) {
    return this.db.run(access, async (tx) => {
      const current = await tx.quickShift.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Hazır vardiya bulunamadı.');
      this.assertPlanner(access, current.businessId, tmsg('Bu işletmenin hazır vardiyalarını düzenleme yetkiniz yok.'));
      if (!archive) await this.assertUniqueName(tx, 'quickShift', current.businessId, current.name, id);
      const row = await tx.quickShift.update({ where: { id }, data: { archivedAt: archive ? (current.archivedAt ?? new Date()) : null } });
      await audit(tx, access, { action: archive ? 'quick_shift.archived' : 'quick_shift.restored', entityType: 'QUICK_SHIFT', entityId: id, meta: { name: row.name } });
      return quickShiftView(row, await this.stationNames(tx, current.businessId));
    });
  }

  // ---- Kadro kuralları ----

  private async planningBranch(tx: Tx, access: Access, branchId: string) {
    const branch = await loadBranch(tx, branchId, { active: true });
    if (!access.coversBranch('SHIFT_MANAGE', branch)) throw new ForbiddenException('Bu şubenin kadro kurallarını düzenleme yetkiniz yok.');
    return branch;
  }

  private validateStaffing(r: { startMinute: number; endMinute: number; minPeople: number; maxPeople: number | null }) {
    if (r.endMinute <= r.startMinute) throw new BadRequestException('Bitiş saati başlangıçtan sonra olmalı. Gece yarısını aşan aralığı iki kural olarak girin.');
    if (r.minPeople <= 0 && r.maxPeople === null) throw new BadRequestException('En az ya da en çok kişi sayısından biri girilmeli.');
    if (r.maxPeople !== null && r.maxPeople < r.minPeople) throw new BadRequestException('En çok kişi sayısı en az kişi sayısından küçük olamaz.');
  }

  async staffingRules(access: Access, branchId: string, archived = false) {
    return this.db.run(access, async (tx) => {
      await this.planningBranch(tx, access, branchId);
      const rows = await tx.staffingRule.findMany({ where: { branchId, archivedAt: archived ? { not: null } : null }, orderBy: [{ weekday: { sort: 'asc', nulls: 'first' } }, { startMinute: 'asc' }, { createdAt: 'asc' }] });
      return rows.map(staffingView);
    });
  }

  async createStaffingRule(access: Access, dto: CreateStaffingRuleDto) {
    const values = { startMinute: dto.startMinute, endMinute: dto.endMinute, minPeople: dto.minPeople ?? 0, maxPeople: dto.maxPeople ?? null };
    this.validateStaffing(values);
    return this.db.run(access, async (tx) => {
      const branch = await this.planningBranch(tx, access, dto.branchId);
      const row = await tx.staffingRule.create({
        data: { accountId: access.accountId, branchId: branch.id, weekday: dto.weekday ?? null, ...values, mode: dto.mode ?? 'WARN', note: dto.note || null },
      });
      await audit(tx, access, { action: 'staffing_rule.created', entityType: 'STAFFING_RULE', entityId: row.id, meta: { branchId: branch.id, rule: staffingLabel(row), mode: row.mode } });
      return staffingView(row);
    });
  }

  /** Seçilen önerileri birlikte yazar; aynısı zaten yürürlükteyse ikinci kez yazılmaz. */
  async createStaffingRules(access: Access, dto: CreateStaffingRulesDto) {
    const items = dto.items.map((i) => ({ weekday: i.weekday ?? null, startMinute: i.startMinute, endMinute: i.endMinute, minPeople: i.minPeople, maxPeople: null }));
    items.forEach((i) => this.validateStaffing(i));
    return this.db.run(access, async (tx) => {
      const branch = await this.planningBranch(tx, access, dto.branchId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`staffing_rules:${branch.id}`}))`;
      const key = (r: { weekday: number | null; startMinute: number; endMinute: number; minPeople: number }) => `${r.weekday}|${r.startMinute}|${r.endMinute}|${r.minPeople}`;
      const have = new Set((await tx.staffingRule.findMany({ where: { branchId: branch.id, archivedAt: null } })).map(key));
      const created: ReturnType<typeof staffingView>[] = [];
      for (const i of items) {
        if (have.has(key(i))) continue;
        have.add(key(i));
        const row = await tx.staffingRule.create({ data: { accountId: access.accountId, branchId: branch.id, ...i, mode: 'WARN' } });
        await audit(tx, access, { action: 'staffing_rule.created', entityType: 'STAFFING_RULE', entityId: row.id, meta: { branchId: branch.id, rule: staffingLabel(row), mode: row.mode, suggested: true } });
        created.push(staffingView(row));
      }
      return { created, skipped: items.length - created.length };
    });
  }

  /**
   * Hangi gün ve saatte en az kaç kişi gerektiği: son 8 haftanın biten günlerinde
   * saat saat ciro ile planda olan kişi. Ciroyu göremeyen kişiye hesaplanmaz.
   */
  async staffingSuggestions(access: Access, branchId: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branch = await this.planningBranch(tx, access, branchId);
      const business = await tx.business.findUniqueOrThrow({ where: { id: branch.businessId }, select: { currency: true } });
      const currency = currencyCode(business.currency);
      const result = (status: 'OK' | 'NO_SALES_ACCESS' | 'NO_SALES' | 'FEW_DAYS' | 'NO_SHIFTS', rest: object = {}) => ({ branchId, weeks: STAFFING_WEEKS, currency, status, perPersonHour: null as number | null, items: [] as ReturnType<typeof suggestStaffing>, ...rest });
      if (!access.coversBranch('SALES_VIEW', branch)) return result('NO_SALES_ACCESS');
      const tz = branchTimeZone(branch);
      const today = localParts(now, tz).day;
      const dates = Array.from({ length: STAFFING_WEEKS * 7 }, (_, i) => addDays(today, i - STAFFING_WEEKS * 7));
      const from = zonedInstant(dates[0], 0, tz);
      const to = zonedInstant(today, 0, tz);
      const rows = await tx.$queryRaw<{ day: string; hour: number; net: number }[]>(Prisma.sql`
        SELECT to_char((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day,
          EXTRACT(HOUR FROM (s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::int AS hour,
          COALESCE(SUM((CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END) * (s.total - s.non_revenue_total)), 0)::float8 AS net
        FROM sales s
        WHERE s.branch_id = ${branch.id}::uuid AND s.status = 'COMPLETED' AND s.sold_at >= ${from} AND s.sold_at < ${to} AND upper(trim(s.currency)) = ${currency}
        GROUP BY 1, 2`);
      const past = new Map<string, PastDay & { start: number }>();
      for (const r of rows) {
        const d = past.get(r.day) ?? { weekday: isoWeekday(r.day), start: zonedInstant(r.day, 0, tz).getTime(), net: new Array(24).fill(0), people: new Array(24).fill(0) };
        d.net[r.hour] += Number(r.net);
        past.set(r.day, d);
      }
      if (!past.size) return result('NO_SALES');
      const shifts = await tx.shift.findMany({ where: { branchId, startsAt: { lt: to }, endsAt: { gt: from } }, select: { startsAt: true, endsAt: true } });
      for (const s of shifts) {
        // Gece yarısını geçen vardiya ertesi günün saatlerine de girer.
        const first = localParts(s.startsAt, tz).day;
        for (const day of [first, addDays(first, 1)]) {
          const d = past.get(day);
          if (!d) continue;
          for (let h = 0; h < 24; h++) {
            const a = d.start + h * 3_600_000;
            if (Math.min(s.endsAt.getTime(), a + 3_600_000) - Math.max(s.startsAt.getTime(), a) >= COVER_MS) d.people[h] += 1;
          }
        }
      }
      const days = [...past.values()];
      if (tooFewDays(days)) return result('FEW_DAYS');
      const perPerson = workPerPerson(days);
      if (!perPerson) return result('NO_SHIFTS');
      const rules = await tx.staffingRule.findMany({ where: { branchId, archivedAt: null } });
      return result('OK', { perPersonHour: Math.round(perPerson), items: suggestStaffing(days, rules) });
    });
  }

  async updateStaffingRule(access: Access, id: string, dto: UpdateStaffingRuleDto) {
    return this.db.run(access, async (tx) => {
      const current = await tx.staffingRule.findUnique({ where: { id } });
      if (!current || current.archivedAt) throw new NotFoundException('Kadro kuralı bulunamadı.');
      await this.planningBranch(tx, access, current.branchId);
      const next = {
        weekday: dto.weekday !== undefined ? dto.weekday : current.weekday,
        startMinute: dto.startMinute ?? current.startMinute,
        endMinute: dto.endMinute ?? current.endMinute,
        minPeople: dto.minPeople ?? current.minPeople,
        maxPeople: dto.maxPeople !== undefined ? dto.maxPeople : current.maxPeople,
        mode: dto.mode ?? current.mode,
        note: dto.note !== undefined ? dto.note || null : current.note,
      };
      this.validateStaffing(next);
      const row = await tx.staffingRule.update({ where: { id }, data: next });
      await audit(tx, access, { action: 'staffing_rule.updated', entityType: 'STAFFING_RULE', entityId: id, meta: { before: { rule: staffingLabel(current), mode: current.mode }, after: { rule: staffingLabel(row), mode: row.mode } } });
      return staffingView(row);
    });
  }

  async archiveStaffingRule(access: Access, id: string, archive: boolean) {
    return this.db.run(access, async (tx) => {
      const current = await tx.staffingRule.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Kadro kuralı bulunamadı.');
      await this.planningBranch(tx, access, current.branchId);
      const row = await tx.staffingRule.update({ where: { id }, data: { archivedAt: archive ? (current.archivedAt ?? new Date()) : null } });
      await audit(tx, access, { action: archive ? 'staffing_rule.archived' : 'staffing_rule.restored', entityType: 'STAFFING_RULE', entityId: id, meta: { rule: staffingLabel(row) } });
      return staffingView(row);
    });
  }

  /**
   * Haftanın kadro kurallarıyla karşılaştırması: en az kişi sayısının
   * karşılanmadığı ve en çok kişi sayısının aşıldığı gün ve saat aralıkları.
   */
  async staffingGaps(access: Access, branchId: string, weekStart: string) {
    if (!parseDay(weekStart)) throw new BadRequestException('Hafta başlangıcı geçersiz.');
    return this.db.run(access, async (tx) => {
      return staffingGapsIn(tx, await this.planningBranch(tx, access, branchId), weekStart);
    });
  }

  // ---- Dinlenme ve ardışık gün kuralları ----

  async rules(access: Access, businessId: string) {
    if (!this.canSee(access, businessId)) throw new ForbiddenException('Bu işletmenin planlama kurallarını göremezsiniz.');
    return this.db.run(access, async (tx) => {
      await this.loadBusiness(tx, businessId);
      const row = await tx.planningRule.findUnique({ where: { businessId } });
      return { businessId, saved: !!row, canManage: access.coversBusiness('BUSINESS_UPDATE', businessId), defaults: DEFAULT_PLANNING_RULES, ...ruleValues(row) };
    });
  }

  async updateRules(access: Access, dto: UpdatePlanningRulesDto) {
    return this.db.run(access, async (tx) => {
      await this.loadBusiness(tx, dto.businessId);
      if (!access.coversBusiness('BUSINESS_UPDATE', dto.businessId)) throw new ForbiddenException('Bu işletmenin planlama kurallarını düzenleme yetkiniz yok.');
      const before = await tx.planningRule.findUnique({ where: { businessId: dto.businessId } });
      // Haftalık ya da günlük kipi bilmeyen ekran alanı göndermez; kayıtlı kip korunur.
      const { weeklyMode, dailyMode } = { ...ruleValues(before), ...(dto.weeklyMode && { weeklyMode: dto.weeklyMode }), ...(dto.dailyMode && { dailyMode: dto.dailyMode }) };
      const data = { minRestHours: dto.minRestHours, restMode: dto.restMode, maxConsecutiveDays: dto.maxConsecutiveDays ?? null, consecutiveMode: dto.consecutiveMode, weeklyMode, dailyMode, updatedById: access.userId };
      const row = await tx.planningRule.upsert({ where: { businessId: dto.businessId }, create: { accountId: access.accountId, businessId: dto.businessId, ...data }, update: data });
      await audit(tx, access, { action: 'planning_rule.updated', entityType: 'PLANNING_RULE', entityId: row.id, meta: { businessId: dto.businessId, before: ruleValues(before), after: ruleValues(row) } });
      return { businessId: dto.businessId, saved: true, canManage: true, defaults: DEFAULT_PLANNING_RULES, ...ruleValues(row) };
    });
  }
}
