/**
 * İşlem geçmişi (54. aşama, G7): hesabın işlem kaydı tam ekran.
 *
 * Süzgeçler: kişi, eylem (tam ad ya da "member." gibi önek), kayıt türü,
 * şube (kaydın kendisi şubeyse ya da ayrıntısında şube geçiyorsa), tarih
 * aralığı ve arama (eylem adı ya da kaydın adı). Sayfalama "daha eskiler"
 * imleciyle. AUDIT_VIEW (hesap kapsamı) ister; hesap sahibinde her zaman var.
 * Dışa aktarma (CSV, Excel) da işlem kaydına yazılır.
 */
import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

import { Access } from '../access/access';
import { PrismaService, type Tx } from '../db/prisma.service';
import { auditMetaFor, costBranches, seesCost } from '../stock/cost-access';
import { toCsv } from '../reports/csv';
import { accountZone, localStamp } from '../reports/local-stamp';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { audit, AUDIT_ACTIONS, publicMeta } from './audit';
import { entityTypeName, entityTypeOptions } from './entity-names';
import { auditChanges, omittedRows } from './changes';
import { requestLanguage, currentLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { escapeLike, foldTr, trWhere } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const LABELS = AUDIT_ACTIONS as Record<string, string>;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

export class AuditTrailQueryDto {
  @IsOptional() @IsUUID() actorUserId?: string;
  /** Tam eylem adı ya da nokta ile biten önek (ör. "member."). */
  @IsOptional() @Matches(/^[a-z_.]{2,80}$/) action?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) entityType?: string;
  @IsOptional() @IsUUID() entityId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsDateString() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class AuditTrailExportDto extends AuditTrailQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

/** En çok bu kadar satır dışa aktarılır. */
export const AUDIT_EXPORT_MAX = 5000;

const PLATFORM_ACTOR = { id: null, fullName: tmsg('Destek ekibi'), email: null };

function isPlatform(meta: unknown) {
  return !!meta && typeof meta === 'object' && (meta as Record<string, unknown>).platform === true;
}

@Injectable()
export class AuditTrailService {
  constructor(private readonly db: PrismaService) {}

  private assert(access: Access) {
    if (!access.isOwner && access.scopeOf('AUDIT_VIEW') !== 'ACCOUNT') {
      throw new ForbiddenException('İşlem geçmişini görme yetkiniz yok.');
    }
  }

  private where(q: AuditTrailQueryDto): Prisma.AuditLogWhereInput {
    const and: Prisma.AuditLogWhereInput[] = [];
    if (q.actorUserId) and.push({ actorUserId: q.actorUserId });
    if (q.action) and.push(q.action.endsWith('.') ? { action: { startsWith: q.action } } : { action: q.action });
    // Aynı kayıt türünün farklı yazımları virgülle birlikte gelir.
    const types = (q.entityType ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (types.length) and.push({ OR: types.map((type) => ({ entityType: { equals: escapeLike(type), mode: 'insensitive' as const } })) });
    if (q.entityId) and.push({ entityId: q.entityId });
    if (q.branchId) {
      and.push({ OR: [{ entityType: { equals: 'branch', mode: 'insensitive' }, entityId: q.branchId }, { meta: { path: ['branchId'], equals: q.branchId } }] });
    }
    const createdAt: Prisma.DateTimeFilter = {};
    if (q.from) createdAt.gte = new Date(q.from);
    if (q.to) createdAt.lt = new Date(q.to);
    if (q.before) createdAt.lt = q.to && new Date(q.to) < new Date(q.before) ? new Date(q.to) : new Date(q.before);
    if (Object.keys(createdAt).length) and.push({ createdAt });
    if (q.q) {
      const needle = foldTr(q.q);
      const actions = Object.entries(LABELS)
        .filter(([key, label]) => foldTr(label).includes(needle) || foldTr(labelText(label)).includes(needle) || key.includes(needle))
        .map(([key]) => key);
      and.push({
        OR: [
          ...(actions.length ? [{ action: { in: actions } }] : []),
          trWhere(q.q, ({ contains, mode }) => ({ meta: { path: ['name'], string_contains: contains, mode } })),
          trWhere(q.q, ({ contains, mode }) => ({ meta: { path: ['title'], string_contains: contains, mode } })),
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  private async decorate(
    tx: Tx,
    rows: { id: string; action: string; actorUserId: string | null; entityType: string | null; entityId: string | null; meta: Prisma.JsonValue; ip: string | null; createdAt: Date }[],
    access: Access,
    lang: Lang = 'tr',
  ) {
    const stock = access.isOwner || seesCost(access, await costBranches(tx));
    const sees = {
      stock,
      invoice: stock || access.scopeOf('FINANCE_VIEW') === 'ACCOUNT',
      leave: access.scopeOf('LEAVE_APPROVE') === 'ACCOUNT' || access.scopeOf('LEAVE_MANAGE') === 'ACCOUNT',
      training: access.scopeOf('PERSONNEL_MANAGE') === 'ACCOUNT' || access.scopeOf('PERSONNEL_VIEW') === 'ACCOUNT',
    };
    const shown = rows.map((r) => {
      // Eski ve yeni değerler süzülmüş ayrıntıdan okunur: gizlenen tutar burada da görünmez.
      const meta = auditMetaFor(r.action, r.meta, sees);
      return { meta, changes: auditChanges(meta, lang) };
    });
    const actorIds = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
    const actors = actorIds.length ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true, email: true } }) : [];
    const byId = new Map(actors.map((a) => [a.id, a]));
    const branchIds = new Set<string>();
    for (const r of rows) {
      const b = branchOf(r);
      if (b) branchIds.add(b);
    }
    for (const { changes } of shown) for (const c of changes) if (c.branchId) branchIds.add(c.branchId);
    const branches = branchIds.size ? await tx.branch.findMany({ where: { id: { in: [...branchIds] } }, select: { id: true, name: true } }) : [];
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    return rows.map((r, i) => {
      const { meta, changes } = shown[i];
      const platform = isPlatform(r.meta);
      const actor = platform
        ? { ...PLATFORM_ACTOR, fullName: t(lang, PLATFORM_ACTOR.fullName) }
        : r.actorUserId
          ? (byId.get(r.actorUserId) ?? { id: r.actorUserId, fullName: t(lang, 'Silinmiş kişi'), email: null })
          : null;
      const b = branchOf(r);
      return {
        id: r.id,
        action: r.action,
        label: LABELS[r.action] ? t(lang, LABELS[r.action]) : r.action,
        entityType: r.entityType,
        entityTypeLabel: labelText(entityTypeName(r.entityType)) ?? null,
        entityId: r.entityId,
        meta: publicMeta(meta),
        changes: changes.map((c) => ({ ...c, branchName: c.branchId ? (branchName.get(c.branchId) ?? null) : null })),
        changesTotal: changes.length + omittedRows(r.meta),
        actor,
        branch: b ? { id: b, name: branchName.get(b) ?? null } : null,
        ip: platform ? null : r.ip,
        createdAt: r.createdAt,
      };
    });
  }

  async list(access: Access, q: AuditTrailQueryDto) {
    this.assert(access);
    const limit = q.limit ?? 50;
    return this.db.run(access, async (tx) => {
      const rows = await tx.auditLog.findMany({ where: this.where(q), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit });
      const items = await this.decorate(tx, rows, access, await requestLanguage());
      return { items, nextBefore: rows.length === limit ? rows[rows.length - 1].createdAt : null };
    });
  }

  /** Süzgeç seçenekleri: kayıtta geçen kişiler, eylemler (adlarıyla) ve kayıt türleri. */
  async facets(access: Access) {
    this.assert(access);
    return this.db.run(access, async (tx) => {
      const [actions, types, actorRows] = await Promise.all([
        tx.auditLog.groupBy({ by: ['action'], _count: { _all: true } }),
        tx.auditLog.groupBy({ by: ['entityType'], _count: { _all: true } }),
        tx.auditLog.groupBy({ by: ['actorUserId'], _count: { _all: true } }),
      ]);
      const actorIds = actorRows.map((a) => a.actorUserId).filter((x): x is string => !!x);
      const users = actorIds.length ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } }) : [];
      const groups = new Map<string, string>();
      for (const a of actions) groups.set(a.action.split('.')[0], a.action.split('.')[0]);
      return {
        actions: actions
          .map((a) => ({ action: a.action, label: labelText(LABELS[a.action]) ?? a.action, count: a._count._all }))
          .sort((x, y) => x.label.localeCompare(y.label, currentLanguage())),
        actionGroups: [...groups.keys()].sort().map((g) => `${g}.`),
        entityTypes: entityTypeOptions(
          types.filter((x) => x.entityType).map((x) => ({ entityType: x.entityType!, count: x._count._all })),
          labelText,
        ).sort((x, y) => x.label.localeCompare(y.label, currentLanguage())),
        actors: users.map((u) => ({ id: u.id, fullName: u.fullName })).sort((x, y) => x.fullName.localeCompare(y.fullName, 'tr')),
      };
    });
  }

  /** Dışa aktarım; `lang`: sütun başlıkları ve sabit metinlerin dili (istek dili). Dosya adı değişmez. */
  async export(access: Access, q: AuditTrailExportDto, now = new Date(), lang: Lang = 'tr') {
    this.assert(access);
    const format = q.format ?? 'csv';
    return this.db.run(access, async (tx) => {
      const rows = await tx.auditLog.findMany({ where: this.where(q), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: AUDIT_EXPORT_MAX });
      const items = await this.decorate(tx, rows, access, lang);
      await audit(tx, access, {
        action: 'audit.exported',
        entityType: 'ACCOUNT',
        entityId: access.accountId,
        meta: { format, rows: items.length, filters: { ...q, format: undefined } },
      });
      const zone = await accountZone(tx);
      type Item = (typeof items)[number];
      const columns: { header: string; value: (r: Item) => string | null }[] = [
        { header: t(lang, 'Zaman'), value: (r) => localStamp(r.createdAt, zone, true) },
        { header: t(lang, 'Kişi'), value: (r) => r.actor?.fullName ?? t(lang, 'Sistem') },
        { header: t(lang, 'E-posta'), value: (r) => r.actor?.email ?? null },
        { header: t(lang, 'İşlem'), value: (r) => r.label },
        { header: t(lang, 'İşlem kodu'), value: (r) => r.action },
        { header: t(lang, 'Kayıt türü'), value: (r) => r.entityTypeLabel ?? r.entityType },
        { header: t(lang, 'Kayıt'), value: (r) => r.entityId },
        { header: t(lang, 'Şube'), value: (r) => r.branch?.name ?? null },
        { header: t(lang, 'Ayrıntı'), value: (r) => (r.meta && Object.keys(r.meta as object).length ? JSON.stringify(r.meta) : null) },
        { header: 'IP', value: (r) => r.ip },
      ];
      const stamp = now.toISOString().slice(0, 10);
      if (format === 'xlsx') {
        const sheet: XlsxCell[][] = [columns.map((c) => c.header), ...items.map((r) => columns.map((c) => c.value(r)))];
        return {
          filename: `islem-gecmisi_${stamp}.xlsx`,
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          body: buildXlsx([{ name: t(lang, 'İşlem geçmişi'), rows: sheet, widths: [22, 22, 26, 40, 28, 14, 38, 18, 60, 16] }]),
          truncated: rows.length === AUDIT_EXPORT_MAX,
        };
      }
      return { filename: `islem-gecmisi_${stamp}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, items), truncated: rows.length === AUDIT_EXPORT_MAX };
    });
  }
}

/** Kaydın şubesi: kayıt şubenin kendisiyse ya da ayrıntısında branchId varsa. */
function branchOf(r: { entityType: string | null; entityId: string | null; meta: Prisma.JsonValue }): string | null {
  if (r.entityType && r.entityType.toLowerCase() === 'branch' && r.entityId) return r.entityId;
  const m = r.meta as Record<string, unknown> | null;
  const b = m && typeof m === 'object' ? m.branchId : null;
  return typeof b === 'string' && /^[0-9a-f-]{36}$/i.test(b) ? b : null;
}
