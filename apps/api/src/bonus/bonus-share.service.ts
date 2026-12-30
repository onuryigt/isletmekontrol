import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayStartIn } from '../reports/period';
import { dayIn, parseDay } from '../workforce/dates';
import { activeBranches, expandUnits } from '../workforce/workplace';
import { toKurus } from './bonus';
import { distribute, HOURS_SOURCE_LABEL, HoursSource, METHOD_LABEL, ShareInput, ShareMethod, workedMinutes } from './bonus-share';
import { BonusShareLinesDto, CreateBonusShareDto, MAX_POOL, PlanPoolQueryDto, TipPoolQueryDto, UpdateBonusShareDto } from './bonus-share.dto';
import { BonusService } from './bonus.service';
import { claimTips, collectTips, takenDays, tipConflict, Tips, tipsEnded, TipScope } from './tip-pool';
import { t } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { moduleDisabled } from '../modules/errors';
import { TIP_RULE_LABEL } from '../pos/payment-reports.service';
import { labelText } from '../i18n/label-text';

const MANAGE = 'BONUS_MANAGE';
const DAY_MS = 86_400_000;
const MAX_DAYS = 93;
const MAX_STAFF_AMOUNT = 100_000_000_000;

type ShareRow = Prisma.BonusShareGetPayload<object>;
type LineRow = Prisma.BonusShareLineGetPayload<object>;

const dayStr = (d: Date) => d.toISOString().slice(0, 10);
export const shareSourceKey = (shareId: string, membershipId: string) => `bshare:${shareId}:${membershipId}`;

function roleWeightsOf(v: Prisma.JsonValue): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) if (typeof x === 'number' && Number.isFinite(x)) out[k] = x;
  return out;
}

function cleanWeights(raw: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    if (!/^[0-9a-f-]{36}$/i.test(k)) throw new BadRequestException('Rol katsayısında geçersiz rol.');
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10) throw new BadRequestException('Rol katsayısı 0 ile 10 arasında olmalı.');
    out[k] = Math.round(v * 100) / 100;
  }
  return out;
}

/**
 * Prim paylaşımı (kapanış turu, k-egitim; Kardo `bonus_shares[calculate]`).
 *
 * Yönetici (BONUS_MANAGE) bir dönem ve havuz tutarı seçer (elle ya da bir
 * prim planının dönem sonucundan), dağıtım kuralını belirler; sistem şubede
 * çalışan kişileri ve dönemdeki çalışma sürelerini (giriş-çıkış ya da
 * planlanan vardiya) bulup payları hesaplar. Kişi elle çıkarılabilir, elle
 * yüzde verilebilir. "Aktar" ile her pay kişinin personel ödemeleri
 * defterine hak ediş (prim) olarak yazılır; geri alınabilir.
 */
@Injectable()
export class BonusShareService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly bonus: BonusService,
  ) {}

  private assertScope(access: Access, businessId: string, branch: { id: string; businessId: string } | null) {
    if (!access.has(MANAGE)) throw new ForbiddenException('Prim paylaşımı yetkiniz yok.');
    if (branch ? !access.coversBranch(MANAGE, branch) : !access.coversBusiness(MANAGE, businessId)) throw new ForbiddenException('Bu işletme ya da şube yetki kapsamınızın dışında.');
  }

  /** `lock`: değiştiren istekler sıraya girer; aynı paylaşım iki kez aktarılmaz, kaldırılırken günleri yeniden ayrılmaz. */
  private async load(tx: Tx, access: Access, id: string, lock = false): Promise<ShareRow> {
    if (lock) await tx.$executeRaw`SELECT id FROM bonus_shares WHERE account_id = ${access.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const s = await tx.bonusShare.findUnique({ where: { id } });
    if (!s || s.archivedAt) throw new NotFoundException('Prim paylaşımı bulunamadı.');
    const branch = s.branchId ? await tx.branch.findUnique({ where: { id: s.branchId }, select: { id: true, businessId: true } }) : null;
    if (!access.has(MANAGE) || (branch ? !access.coversBranch(MANAGE, branch) : !access.coversBusiness(MANAGE, s.businessId))) throw new NotFoundException('Prim paylaşımı bulunamadı.');
    return s;
  }

  private async reload(tx: Tx, id: string): Promise<ShareRow> {
    return (await tx.bonusShare.findUnique({ where: { id } }))!;
  }

  private async actorName(tx: Tx, access: Access): Promise<string> {
    const m = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
    return m?.user.fullName ?? 'Yönetici';
  }

  private validatePeriod(start: string, end: string) {
    const s = parseDay(start);
    const e = parseDay(end);
    if (!s || !e) throw new BadRequestException('Tarih biçimi geçersiz.');
    if (e < s) throw new BadRequestException('Bitiş başlangıçtan önce olamaz.');
    if ((e.getTime() - s.getTime()) / DAY_MS + 1 > MAX_DAYS) throw new BadRequestException(tmsg('Dönem en çok {gun} gün olabilir.', { gun: MAX_DAYS }));
  }

  /** Paya girebilecek kişiler ve dönemdeki çalışma süreleri. */
  private async candidates(tx: Tx, s: ShareRow): Promise<ShareInput[]> {
    const biz = await tx.business.findUnique({ where: { id: s.businessId }, select: { timezone: true } });
    const tz = biz?.timezone ?? 'Europe/Istanbul';
    const start = dayStartIn(s.periodStart, tz);
    const end = dayStartIn(new Date(s.periodEnd.getTime() + DAY_MS), tz);
    const all = await activeBranches(tx);
    const branchIds = all.filter((b) => b.businessId === s.businessId && (!s.branchId || b.id === s.branchId)).map((b) => b.id);
    const minutes = new Map<string, number>();
    if (s.hoursSource === 'SHIFTS') {
      const rows = await tx.shift.findMany({ where: { branchId: { in: branchIds }, startsAt: { gte: start, lt: end } }, select: { membershipId: true, startsAt: true, endsAt: true }, take: 50_000 });
      for (const r of rows) minutes.set(r.membershipId, (minutes.get(r.membershipId) ?? 0) + Math.max(0, Math.round((r.endsAt.getTime() - r.startsAt.getTime()) / 60_000)));
    } else {
      const rows = await tx.attendanceRecord.findMany({
        where: { branchId: { in: branchIds }, clockInAt: { gte: start, lt: end }, clockOutAt: { not: null } },
        select: { membershipId: true, clockInAt: true, clockOutAt: true, breaks: { select: { startedAt: true, endedAt: true } } },
        take: 50_000,
      });
      const records = new Map<string, typeof rows>();
      for (const r of rows) {
        const list = records.get(r.membershipId);
        if (list) list.push(r);
        else records.set(r.membershipId, [r]);
      }
      for (const [id, list] of records) minutes.set(id, workedMinutes(list));
    }
    const members = await tx.membership.findMany({
      where: { status: 'ACTIVE' },
      include: { user: { select: { fullName: true } }, role: { select: { isOwner: true } }, units: { select: { businessId: true, branchId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return members
      .filter((m) => !m.role.isOwner)
      .filter((m) => (s.roleIds.length ? s.roleIds.includes(m.roleId) : true))
      .filter((m) => {
        // Şubeye birim kaydıyla bağlı ya da dönemde orada çalışmış kişi.
        if (minutes.has(m.id)) return true;
        const wp = expandUnits(m.units, all);
        return !wp.all && wp.branches.some((b) => branchIds.includes(b.id));
      })
      .map((m) => ({ membershipId: m.id, name: m.user.fullName, roleId: m.roleId, minutes: minutes.get(m.id) ?? 0, excluded: false, manualPercent: null }));
  }

  /** Satırları kurala göre yeniden yazar; elle çıkarma ve yüzdeler korunur. */
  private async recalc(tx: Tx, s: ShareRow): Promise<void> {
    const old = await tx.bonusShareLine.findMany({ where: { shareId: s.id } });
    const keep = new Map(old.map((l) => [l.membershipId, l]));
    const people = (await this.candidates(tx, s)).map((p) => {
      const o = keep.get(p.membershipId);
      return o ? { ...p, excluded: o.excluded, manualPercent: o.manualPercent === null ? null : Number(o.manualPercent) } : p;
    });
    const roles = await tx.role.findMany({ select: { id: true, name: true } });
    const roleName = new Map(roles.map((r) => [r.id, r.name]));
    const d = distribute({ pool: s.poolAmount, method: s.method as ShareMethod, minMinutes: s.minMinutes, roleWeights: roleWeightsOf(s.roleWeights), people });
    await tx.bonusShareLine.deleteMany({ where: { shareId: s.id } });
    if (d.lines.length) {
      await tx.bonusShareLine.createMany({
        data: d.lines.map((l) => ({
          accountId: s.accountId,
          shareId: s.id,
          membershipId: l.membershipId,
          personName: l.name,
          roleId: l.roleId,
          roleName: (l.roleId && roleName.get(l.roleId)) || '',
          minutes: l.minutes,
          weight: new Prisma.Decimal(Math.round(l.weight * 10_000) / 10_000),
          manualPercent: l.manualPercent === null ? null : new Prisma.Decimal(l.manualPercent),
          excluded: l.excluded,
          amount: l.amount,
        })),
      });
    }
    await tx.bonusShare.update({ where: { id: s.id }, data: { calculatedAt: this.now() } });
  }

  private view(s: ShareRow, lines: LineRow[], extra: { businessName?: string; branchName?: string | null; planName?: string | null } = {}) {
    const method = s.method as ShareMethod;
    const percentTotal = method === 'MANUAL' ? Math.round(lines.filter((l) => !l.excluded).reduce((a, l) => a + Number(l.manualPercent ?? 0), 0) * 1000) / 1000 : null;
    const distributed = lines.reduce((a, l) => a + l.amount, 0);
    const warnings: string[] = [];
    if (lines.length === 0) warnings.push('Bu şubede ve dönemde paya girebilecek kimse bulunamadı.');
    else if (distributed === 0) warnings.push('Kimse paya girmedi: süre eşiğini, rol süzgecini ya da elle çıkarılanları kontrol edin.');
    if (percentTotal !== null && percentTotal !== 100) warnings.push(`Elle yüzdelerin toplamı %${percentTotal}; aktarmadan önce %100 olmalı.`);
    const skipped = (l: LineRow) =>
      l.excluded ? 'Elle çıkarıldı' : l.amount === 0 && method !== 'MANUAL' && s.minMinutes > 0 && l.minutes < s.minMinutes ? 'En az süreyi doldurmadı' : l.amount === 0 ? 'Payı yok' : null;
    return {
      id: s.id,
      businessId: s.businessId,
      businessName: extra.businessName ?? null,
      branchId: s.branchId,
      branchName: extra.branchName ?? null,
      name: s.name,
      periodStart: dayStr(s.periodStart),
      periodEnd: dayStr(s.periodEnd),
      poolAmount: s.poolAmount,
      sourcePlanId: s.sourcePlanId,
      sourcePlanName: extra.planName ?? null,
      tipPool: s.tipPool,
      method,
      methodLabel: labelText(METHOD_LABEL[method]),
      hoursSource: s.hoursSource,
      hoursSourceLabel: labelText(HOURS_SOURCE_LABEL[s.hoursSource as HoursSource]),
      minMinutes: s.minMinutes,
      roleWeights: roleWeightsOf(s.roleWeights),
      roleIds: s.roleIds,
      status: s.status,
      note: s.note,
      calculatedAt: s.calculatedAt,
      finalizedAt: s.finalizedAt,
      finalizedByName: s.finalizedByName,
      createdByName: s.createdByName,
      totals: { people: lines.filter((l) => l.amount > 0).length, distributed, minutes: lines.reduce((a, l) => a + l.minutes, 0), percentTotal },
      warnings,
      lines: lines
        .map((l) => ({
          membershipId: l.membershipId,
          personName: l.personName,
          roleId: l.roleId,
          roleName: l.roleName,
          minutes: l.minutes,
          weight: Number(l.weight),
          manualPercent: l.manualPercent === null ? null : Number(l.manualPercent),
          excluded: l.excluded,
          amount: l.amount,
          share: s.poolAmount > 0 ? Math.round((l.amount / s.poolAmount) * 10_000) / 100 : 0,
          skippedReason: skipped(l),
        }))
        .sort((a, b) => b.amount - a.amount || a.personName.localeCompare(b.personName, 'tr')),
    };
  }

  private async detailIn(tx: Tx, s: ShareRow) {
    const [lines, biz, branch, plan] = await Promise.all([
      tx.bonusShareLine.findMany({ where: { shareId: s.id } }),
      tx.business.findUnique({ where: { id: s.businessId }, select: { name: true } }),
      s.branchId ? tx.branch.findUnique({ where: { id: s.branchId }, select: { name: true } }) : null,
      s.sourcePlanId ? tx.bonusPlan.findUnique({ where: { id: s.sourcePlanId }, select: { name: true } }) : null,
    ]);
    const v = this.view(s, lines, { businessName: biz?.name, branchName: branch?.name ?? null, planName: plan?.name ?? null });
    if (!s.tipPool) return { ...v, tips: null };
    const scope = this.tipScope(s);
    const [now, days] = await Promise.all([collectTips(tx, scope), tx.bonusShareTipDay.findMany({ where: { shareId: s.id, amount: { gt: 0 } }, orderBy: [{ businessDate: 'asc' }, { branchId: 'asc' }] })]);
    const ended = await tipsEnded(tx, scope, now.branchIds, this.now());
    const lang = await requestLanguage();
    if (now.total !== s.poolAmount) {
      const text = s.status === 'FINAL'
        ? 'Bu günlerin bahşişi aktarımdan sonra değişti: havuz {havuz}, tahsil edilen {tahsil}. Aktarımı geri alıp yeniden hesaplayın.'
        : 'Bu günlerin bahşişi değişti: havuz {havuz}, tahsil edilen {tahsil}. Yeniden hesaplayın.';
      v.warnings.push(t(lang, text, { havuz: now.money(s.poolAmount), tahsil: now.money(now.total) }));
    } else if (s.status === 'DRAFT' && !ended) v.warnings.push(t(lang, 'Dönemin son günü henüz bitmedi; bahşiş havuzu gün kapanınca aktarılır.'));
    return {
      ...v,
      tips: { collected: now.total, difference: now.total - s.poolAmount, cashPayout: now.cashPayout, ended, days: days.map((d) => ({ branchId: d.branchId, businessDate: dayStr(d.businessDate), amount: d.amount })) },
    };
  }

  private tipScope(s: { accountId: string; businessId: string; branchId: string | null; periodStart: Date; periodEnd: Date }): TipScope {
    return { accountId: s.accountId, businessId: s.businessId, branchId: s.branchId, from: dayStr(s.periodStart), to: dayStr(s.periodEnd) };
  }

  /** Dönemin bahşişi. `known`: ekranın gösterdiği tutar; arada değiştiyse kişi yeni tutarı görmeden kaydedilmez. */
  private async tips(tx: Tx, scope: TipScope, known?: number | null) {
    const tips = await collectTips(tx, scope);
    if (!tips.total) throw new BadRequestException({ statusCode: 400, code: 'TIP_POOL_EMPTY', message: 'Seçilen şube ve günlerde tahsil edilmiş bahşiş yok.' });
    if (tips.total > MAX_POOL) throw new BadRequestException({ statusCode: 400, code: 'TIP_POOL_TOO_LARGE', message: 'Bu bahşiş tek havuza sığmıyor; dönemi kısaltın ya da şube şube paylaşın.' });
    if (known !== undefined && known !== null && known !== tips.total) throw this.tipsChanged(tips);
    return tips;
  }

  private tipsChanged({ total: amount, money }: Tips) {
    return tipConflict('TIP_POOL_CHANGED', tmsg('Bahşiş havuzu tahsil edilen bahşişe eşit olmalı; şu an {tutar}.', { tutar: money(amount) }), { amount });
  }

  /** Bahşiş havuzunun tutarını ve günlerini tahsilata göre yeniler. */
  private async refreshTips(tx: Tx, access: Access, s: ShareRow): Promise<ShareRow> {
    if (!s.tipPool) return s;
    const scope = this.tipScope(s);
    const tips = await this.tips(tx, scope);
    await claimTips(tx, access, scope, s.id, tips);
    return tips.total === s.poolAmount ? s : tx.bonusShare.update({ where: { id: s.id }, data: { poolAmount: tips.total } });
  }

  async list(access: Access, businessId?: string) {
    if (!access.has(MANAGE)) throw new ForbiddenException('Prim paylaşımı yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const rows = await tx.bonusShare.findMany({ where: { archivedAt: null, ...(businessId ? { businessId } : {}) }, orderBy: [{ periodEnd: 'desc' }, { createdAt: 'desc' }], take: 200 });
      const branches = await tx.branch.findMany({ select: { id: true, businessId: true, name: true } });
      const byId = new Map(branches.map((b) => [b.id, b]));
      const visible = rows.filter((s) => {
        const b = s.branchId ? byId.get(s.branchId) : null;
        return b ? access.coversBranch(MANAGE, b) : access.coversBusiness(MANAGE, s.businessId);
      });
      const lines = visible.length
        ? await tx.bonusShareLine.groupBy({ by: ['shareId'], where: { shareId: { in: visible.map((s) => s.id) }, amount: { gt: 0 } }, _count: { _all: true }, _sum: { amount: true } })
        : [];
      const agg = new Map(lines.map((l) => [l.shareId, l]));
      return visible.map((s) => ({
        id: s.id,
        name: s.name,
        branchName: s.branchId ? (byId.get(s.branchId)?.name ?? null) : null,
        periodStart: dayStr(s.periodStart),
        periodEnd: dayStr(s.periodEnd),
        poolAmount: s.poolAmount,
        tipPool: s.tipPool,
        method: s.method,
        methodLabel: labelText(METHOD_LABEL[s.method as ShareMethod]),
        status: s.status,
        people: agg.get(s.id)?._count._all ?? 0,
        distributed: agg.get(s.id)?._sum.amount ?? 0,
        finalizedAt: s.finalizedAt,
      }));
    });
  }

  async detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => this.detailIn(tx, await this.load(tx, access, id)));
  }

  private async checkRefs(tx: Tx, access: Access, businessId: string, branchId: string | null | undefined, planId: string | null | undefined) {
    const biz = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, archivedAt: true } });
    if (!biz || biz.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    const branch = branchId ? await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true } }) : null;
    if (branchId && (!branch || branch.businessId !== businessId)) throw new BadRequestException('Şube bu işletmenin değil.');
    this.assertScope(access, businessId, branch);
    if (planId) {
      const plan = await tx.bonusPlan.findUnique({ where: { id: planId }, select: { businessId: true } });
      if (!plan || plan.businessId !== businessId) throw new BadRequestException('Prim planı bu işletmenin değil.');
    }
  }

  private assertTips(access: Access, planId: string | null | undefined) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    if (planId) throw new BadRequestException('Havuz hem bahşişten hem prim planından alınamaz.');
  }

  async create(access: Access, dto: CreateBonusShareDto) {
    this.validatePeriod(dto.periodStart, dto.periodEnd);
    return this.db.run(access, async (tx) => {
      await this.checkRefs(tx, access, dto.businessId, dto.branchId, dto.sourcePlanId);
      const name = dto.name.trim();
      if (name.length < 2) throw new BadRequestException('Ad en az 2 karakter olmalı.');
      const scope: TipScope = { accountId: access.accountId, businessId: dto.businessId, branchId: dto.branchId ?? null, from: dto.periodStart, to: dto.periodEnd };
      if (dto.tipPool) this.assertTips(access, dto.sourcePlanId);
      const tips = dto.tipPool ? await this.tips(tx, scope, dto.poolAmount) : null;
      const s = await tx.bonusShare.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          branchId: dto.branchId ?? null,
          name,
          periodStart: parseDay(dto.periodStart)!,
          periodEnd: parseDay(dto.periodEnd)!,
          poolAmount: tips ? tips.total : dto.poolAmount!,
          tipPool: !!tips,
          method: dto.method,
          hoursSource: dto.hoursSource ?? 'ATTENDANCE',
          minMinutes: dto.minMinutes ?? 0,
          roleWeights: cleanWeights(dto.roleWeights),
          roleIds: [...new Set(dto.roleIds ?? [])],
          sourcePlanId: dto.sourcePlanId ?? null,
          note: dto.note?.trim() || null,
          createdById: access.membershipId,
          createdByName: await this.actorName(tx, access),
        },
      });
      if (tips) await claimTips(tx, access, scope, s.id, tips);
      await this.recalc(tx, s);
      await audit(tx, access, { action: 'bonus_share.created', entityType: 'BONUS_SHARE', entityId: s.id, meta: { name: s.name, pool: s.poolAmount / 100, method: s.method, ...(tips ? { tipPool: true, periodStart: dto.periodStart, periodEnd: dto.periodEnd } : {}) } });
      return this.detailIn(tx, await this.reload(tx, s.id));
    });
  }

  async update(access: Access, id: string, dto: UpdateBonusShareDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.load(tx, access, id, true);
      if (s.status !== 'DRAFT') throw new ConflictException('Aktarılmış paylaşım değiştirilemez; önce aktarımı geri alın.');
      const start = dto.periodStart ?? dayStr(s.periodStart);
      const end = dto.periodEnd ?? dayStr(s.periodEnd);
      this.validatePeriod(start, end);
      const branchId = dto.branchId === undefined ? s.branchId : dto.branchId;
      const tipPool = dto.tipPool ?? s.tipPool;
      const planId = dto.sourcePlanId === undefined ? (tipPool ? null : s.sourcePlanId) : dto.sourcePlanId;
      await this.checkRefs(tx, access, s.businessId, branchId, planId);
      if (tipPool && (!s.tipPool || planId)) this.assertTips(access, planId);
      const scope: TipScope = { accountId: s.accountId, businessId: s.businessId, branchId, from: start, to: end };
      // Kayıtlı tutarı aynen geri gönderen ekran (dönem değişirken de) tutarı değiştirmek istemiyordur.
      const tips = tipPool ? await this.tips(tx, scope, s.tipPool && dto.poolAmount === s.poolAmount ? null : dto.poolAmount) : null;
      const poolAmount = tips ? tips.total : dto.poolAmount;
      if (tips) await claimTips(tx, access, scope, id, tips);
      else if (s.tipPool) await tx.bonusShareTipDay.deleteMany({ where: { shareId: id } });
      const next = await tx.bonusShare.update({
        where: { id },
        data: {
          branchId,
          tipPool,
          sourcePlanId: planId,
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          periodStart: parseDay(start)!,
          periodEnd: parseDay(end)!,
          ...(poolAmount !== undefined ? { poolAmount } : {}),
          ...(dto.method !== undefined ? { method: dto.method } : {}),
          ...(dto.hoursSource !== undefined ? { hoursSource: dto.hoursSource } : {}),
          ...(dto.minMinutes !== undefined ? { minMinutes: dto.minMinutes } : {}),
          ...(dto.roleWeights !== undefined ? { roleWeights: cleanWeights(dto.roleWeights) } : {}),
          ...(dto.roleIds !== undefined ? { roleIds: [...new Set(dto.roleIds)] } : {}),
          ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
        },
      });
      await this.recalc(tx, next);
      await audit(tx, access, {
        action: 'bonus_share.updated', entityType: 'BONUS_SHARE', entityId: id,
        meta: { name: next.name, before: { poolAmount: s.poolAmount, periodStart: dayStr(s.periodStart), periodEnd: dayStr(s.periodEnd), shareMethod: s.method, tipPool: s.tipPool }, after: { poolAmount: next.poolAmount, periodStart: start, periodEnd: end, shareMethod: next.method, tipPool: next.tipPool } },
      });
      return this.detailIn(tx, await this.reload(tx, id));
    });
  }

  /** Yeniden hesapla (yeni giriş-çıkış kayıtları, yeni katılanlar). */
  async calculate(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const s = await this.load(tx, access, id, true);
      if (s.status !== 'DRAFT') throw new ConflictException('Aktarılmış paylaşım yeniden hesaplanamaz.');
      await this.recalc(tx, await this.refreshTips(tx, access, s));
      return this.detailIn(tx, await this.reload(tx, id));
    });
  }

  /** Elle çıkarma ve elle yüzde. */
  async editLines(access: Access, id: string, dto: BonusShareLinesDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.load(tx, access, id, true);
      if (s.status !== 'DRAFT') throw new ConflictException('Aktarılmış paylaşım değiştirilemez.');
      for (const e of dto.lines) {
        const data: Prisma.BonusShareLineUpdateManyMutationInput = {};
        if (e.excluded !== undefined) data.excluded = e.excluded;
        if (e.manualPercent !== undefined) data.manualPercent = e.manualPercent === null ? null : new Prisma.Decimal(e.manualPercent);
        const r = await tx.bonusShareLine.updateMany({ where: { shareId: id, membershipId: e.membershipId }, data });
        if (r.count === 0) throw new BadRequestException('Kişi bu paylaşımda yok.');
      }
      await this.recalc(tx, s);
      return this.detailIn(tx, await this.reload(tx, id));
    });
  }

  /** Payları personel ödemeleri defterine hak ediş (prim) olarak yazar. */
  async finalize(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const s = await this.load(tx, access, id, true);
      if (s.status !== 'DRAFT') throw new ConflictException('Paylaşım zaten aktarılmış.');
      if (s.tipPool) {
        const scope = this.tipScope(s);
        const tips = await this.tips(tx, scope);
        if (tips.total !== s.poolAmount) throw this.tipsChanged(tips);
        if (!(await tipsEnded(tx, scope, tips.branchIds, this.now()))) throw tipConflict('TIP_PERIOD_OPEN', 'Dönemin son günü henüz bitmedi; bahşiş havuzu gün kapanınca aktarılır.');
        await claimTips(tx, access, scope, id, tips);
      }
      await this.recalc(tx, s);
      const lines = await tx.bonusShareLine.findMany({ where: { shareId: id } });
      const v = this.view(s, lines);
      if (v.totals.percentTotal !== null && v.totals.percentTotal !== 100) throw new BadRequestException(tmsg('Elle yüzdelerin toplamı %{toplam}; %100 olmalı.', { toplam: v.totals.percentTotal }));
      if (v.totals.distributed !== s.poolAmount) throw new BadRequestException('Havuz dağıtılamadı: paya giren kimse yok.');
      const me = await this.actorName(tx, access);
      const biz = await tx.business.findUnique({ where: { id: s.businessId }, select: { timezone: true } });
      const now = this.now();
      const entryDate = parseDay(dayIn(now, biz?.timezone ?? 'Europe/Istanbul'))!;
      const description = `${s.tipPool ? 'Bahşiş havuzu' : 'Prim paylaşımı'}: ${s.name}`.slice(0, 300);
      for (const l of lines.filter((x) => x.amount > 0)) {
        const sourceKey = shareSourceKey(id, l.membershipId);
        const amount = Math.min(l.amount, MAX_STAFF_AMOUNT);
        await tx.staffLedgerEntry.upsert({
          where: { accountId_sourceKey: { accountId: s.accountId, sourceKey } },
          create: {
            accountId: s.accountId,
            membershipId: l.membershipId,
            kind: 'ACCRUAL',
            category: 'BONUS',
            amount,
            entryDate,
            periodStart: s.periodStart,
            periodEnd: s.periodEnd,
            description,
            source: 'BONUS', // defterin kaynak kısıtı: prim; paylaşım sourceKey önekinden (bshare:) ayrılır
            sourceKey,
            createdById: access.membershipId,
            createdByName: me,
          },
          update: { amount, entryDate, periodStart: s.periodStart, periodEnd: s.periodEnd, description, deletedAt: null, deletedById: null, deletedByName: null, updatedById: access.membershipId, updatedByName: me },
        });
      }
      await tx.bonusShare.update({ where: { id }, data: { status: 'FINAL', finalizedAt: now, finalizedById: access.membershipId, finalizedByName: me } });
      await audit(tx, access, { action: 'bonus_share.finalized', entityType: 'BONUS_SHARE', entityId: id, meta: { name: s.name, pool: s.poolAmount / 100, people: v.totals.people } });
      return this.detailIn(tx, await this.reload(tx, id));
    });
  }

  /** Aktarımı geri alır: defterdeki hak edişler silinir (silinenlerde görünür). */
  async reopen(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const s = await this.load(tx, access, id, true);
      if (s.status !== 'FINAL') throw new ConflictException('Paylaşım aktarılmamış.');
      const me = await this.actorName(tx, access);
      await tx.staffLedgerEntry.updateMany({
        where: { sourceKey: { startsWith: `bshare:${id}:` }, deletedAt: null },
        data: { deletedAt: this.now(), deletedById: access.membershipId, deletedByName: me },
      });
      await tx.bonusShare.update({ where: { id }, data: { status: 'DRAFT', finalizedAt: null, finalizedById: null, finalizedByName: null } });
      await audit(tx, access, { action: 'bonus_share.reopened', entityType: 'BONUS_SHARE', entityId: id, meta: { name: s.name } });
      return this.detailIn(tx, await this.reload(tx, id));
    });
  }

  async archive(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const s = await this.load(tx, access, id, true);
      if (s.status !== 'DRAFT') throw new ConflictException('Aktarılmış paylaşım kaldırılamaz; önce aktarımı geri alın.');
      await tx.bonusShare.update({ where: { id }, data: { archivedAt: this.now() } });
      // Kaldırılan havuzun günleri yeni havuza açılır.
      await tx.bonusShareTipDay.deleteMany({ where: { shareId: id } });
      await audit(tx, access, { action: 'bonus_share.archived', entityType: 'BONUS_SHARE', entityId: id, meta: { name: s.name } });
      return { ok: true };
    });
  }

  /** Şube (boşsa bütün işletme) ve dönemin tahsil edilen net bahşişi. */
  async tipPool(access: Access, q: TipPoolQueryDto) {
    this.validatePeriod(q.periodStart, q.periodEnd);
    this.assertTips(access, null);
    return this.db.run(access, async (tx) => {
      await this.checkRefs(tx, access, q.businessId, q.branchId, null);
      const scope: TipScope = { accountId: access.accountId, businessId: q.businessId, branchId: q.branchId ?? null, from: q.periodStart, to: q.periodEnd };
      const tips = await collectTips(tx, scope);
      const policy = await tx.posOpsPolicy.findUnique({ where: { businessId: q.businessId }, select: { tipDistribution: true } });
      const rule = policy?.tipDistribution ?? 'TAKER';
      return {
        periodStart: q.periodStart,
        periodEnd: q.periodEnd,
        amount: tips.total,
        cashPayout: tips.cashPayout,
        ended: await tipsEnded(tx, scope, tips.branchIds, this.now()),
        rule,
        ruleLabel: labelText(TIP_RULE_LABEL[rule]) ?? rule,
        days: tips.days.map(({ branchId, businessDate, amount }) => ({ branchId, businessDate, amount })),
        taken: await takenDays(tx, access, scope, tips.branchIds, q.shareId ?? null),
      };
    });
  }

  /** Prim planının bir dönemindeki toplam prim: havuz olarak önerilir. */
  async planPool(access: Access, q: PlanPoolQueryDto) {
    const r = await this.bonus.results(access, q.planId, { day: q.day });
    if (r.plan.kind !== 'TARGET') throw new BadRequestException('Yalnız prim (hedef) planının sonucu havuz olabilir.');
    const amount = r.members.reduce((a, m) => a + toKurus(m.amount ?? 0), 0);
    return { planId: q.planId, planName: r.plan.name, periodStart: r.period.start, periodEnd: r.period.end, label: r.period.label, ended: r.period.ended, amount, members: r.members.length };
  }
}
