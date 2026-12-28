/**
 * Veri API'si okuma ve yazma uçları (52. aşama, `/v1/...`).
 *
 * Her uç anahtarın hesabında, RLS altında çalışır; şube kapsamı olan
 * anahtar yalnızca o şubelerin verisini görür. Uç, ilgili modül kapalıysa
 * 403 MODULE_DISABLED döner. Liste uçları sayfalıdır (`limit` en çok 200,
 * `nextCursor`), tarih aralığı en çok 93 gündür. Hassas alanlar (e-posta,
 * telefon, kimlik numarası, konum, ücret) dönmez.
 */
import { BadRequestException, ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { resolve } from '../sales/currency';
import { addDays, zonedInstant } from '../common/clock';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { branchBlocks } from '../modules/branch-policy';
import { moduleDisabled } from '../modules/errors';
import { isModuleEnabled } from '../modules/module-state';
import type { ModuleKey } from '../modules/modules';
import { NotificationsService } from '../notifications/notifications.service';
import { auditExternalWrite, countOf, describeError, recordSourceEvent, validateBody, wantsDryRun } from '../pos-hub/source-events';
import { PushSalesDto } from '../sales/dto';
import { normalizePush } from '../sales/ingest';
import { notifySuspicious } from '../sales/sale-alerts.service';
import { existingIds, upsert } from '../sales/sales-writer';
import { V1BranchQueryDto, V1PageQueryDto, V1RangeQueryDto, V1StaffQueryDto } from './api-access.dto';
import { ApiKeyContext, assertBranchInScope } from './api-key.guard';
import { effectiveLevels, levelKey, loadBranchLevels } from '../stock/stock-branch-levels';
import { tmsg } from '../i18n/msg';

export const V1_MAX_RANGE_DAYS = 93;
export const V1_DEFAULT_LIMIT = 100;
/** /v1 ile yazılan satışlar işletmede bu adlı kaynağa düşer. */
export const DATA_API_SOURCE_NAME = "Veri API'si";
const WRITE_TIMEOUT_MS = 60_000;

const DAY_MS = 86_400_000;

export function range(q: V1RangeQueryDto) {
  const from = new Date(`${q.from}T00:00:00Z`);
  const to = new Date(`${q.to}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from.toISOString().slice(0, 10) !== q.from || to.toISOString().slice(0, 10) !== q.to) {
    throw new BadRequestException({ statusCode: 400, code: 'BAD_RANGE', message: 'Tarihler YYYY-AA-GG biçiminde olmalı.' });
  }
  if (from > to) throw new BadRequestException({ statusCode: 400, code: 'BAD_RANGE', message: 'from, to tarihinden sonra olamaz.' });
  if ((to.getTime() - from.getTime()) / DAY_MS + 1 > V1_MAX_RANGE_DAYS) {
    throw new BadRequestException({ statusCode: 400, code: 'BAD_RANGE', message: tmsg('En çok {gun} günlük aralık istenebilir; daha uzun dönemi parça parça çekin.', { gun: V1_MAX_RANGE_DAYS }) });
  }
  return { from, to };
}

/**
 * İstenen günlerin her şubenin kendi saatindeki başı ve sonu. Farklı saat
 * dilimindeki şubeler ayrı koşuldur; süzgeç hep şube kimliğiyle birliktedir.
 */
export async function localDays<K extends 'startsAt' | 'clockInAt' | 'createdAt'>(tx: Tx, accountId: string, field: K, q: V1RangeQueryDto, scope: string[] | null) {
  const rows = await tx.branch.findMany({
    where: { accountId, ...(scope ? { id: { in: scope } } : {}) },
    select: { id: true, timezone: true, business: { select: { timezone: true } } },
  });
  const zones = new Map<string, string[]>();
  for (const b of rows) {
    const tz = b.timezone ?? b.business.timezone;
    zones.set(tz, [...(zones.get(tz) ?? []), b.id]);
  }
  return [...zones].map(([tz, ids]) => ({
    branchId: { in: ids },
    [field]: { gte: zonedInstant(q.from, 0, tz), lt: zonedInstant(addDays(q.to, 1), 0, tz) },
  })) as ({ branchId: { in: string[] } } & Record<K, { gte: Date; lt: Date }>)[];
}

export function decodeCursor(c?: string): { at: Date | null; id: string } | null {
  if (!c) return null;
  const s = Buffer.from(c, 'base64url').toString('utf8');
  const [a, id] = s.includes('|') ? s.split('|') : ['', s];
  if (s.split('|').length > 2 || Buffer.from(s).toString('base64url') !== c || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id ?? '')) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'Geçersiz sayfa imleci.' });
  const at = a ? new Date(a) : null;
  if (at && Number.isNaN(at.getTime())) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'Geçersiz sayfa imleci.' });
  return { at, id };
}

const encodeCursor = (id: string, at?: Date) => Buffer.from(at ? `${at.toISOString()}|${id}` : id, 'utf8').toString('base64url');

export function page<T extends { id: string }>(rows: T[], limit: number, at?: (r: T) => Date) {
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return { items, nextCursor: more && last ? encodeCursor(last.id, at?.(last)) : null };
}

export const tl = (kurus: number | null | undefined) => (kurus === null || kurus === undefined ? null : Math.round(kurus) / 100);

@Injectable()
export class DataApiService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  run<T>(key: ApiKeyContext, modules: ModuleKey[], fn: (tx: Tx) => Promise<T>, timeoutMs?: number) {
    return this.db.run(
      { accountId: key.accountId },
      async (tx) => {
        for (const m of modules) if (!(await isModuleEnabled(tx, m))) throw moduleDisabled(m);
        return fn(tx);
      },
      timeoutMs ? { timeoutMs } : undefined,
    );
  }

  // null means unrestricted. An empty list must remain an explicit deny-all filter.
  async branchFilter(tx: Tx, key: ApiKeyContext, branchId?: string, feature?: ModuleKey): Promise<string[] | null> {
    if (branchId) assertBranchInScope(key, branchId);
    const excluded = (await branchBlocks(tx, key.accountId))
      .filter(({ blocked }) => blocked.includes('API_ACCESS') || (feature && blocked.includes(feature)))
      .map(row => row.branchId);
    if (branchId) {
      if (excluded.includes(branchId.toLowerCase())) throw moduleDisabled('API_ACCESS');
      return [branchId];
    }
    if (!excluded.length) return key.branchIds.length ? key.branchIds : null;
    const denied = new Set(excluded);
    if (key.branchIds.length) return key.branchIds.filter(id => !denied.has(id.toLowerCase()));
    const rows = await tx.branch.findMany({ where: { accountId: key.accountId, id: { notIn: excluded } }, select: { id: true } });
    return rows.map(row => row.id);
  }

  me(key: ApiKeyContext) {
    return this.run(key, [], async (tx) => {
      const account = await tx.account.findUnique({ where: { id: key.accountId }, select: { name: true } });
      const mods: Record<string, boolean> = {};
      for (const m of ['SALES', 'STOCK'] as ModuleKey[]) mods[m] = await isModuleEnabled(tx, m);
      return {
        account: { name: account?.name ?? '' },
        key: { prefix: key.prefix, scope: key.scope, branchIds: key.branchIds, allBranches: key.branchIds.length === 0, dataGroups: key.dataGroups.length ? key.dataGroups : null },
        readOnly: key.readOnly,
        modules: mods,
        limits: { maxPageSize: 200, maxRangeDays: V1_MAX_RANGE_DAYS },
        serverTime: new Date().toISOString(),
      };
    });
  }

  branches(key: ApiKeyContext, q: V1PageQueryDto) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    return this.run(key, [], async (tx) => {
      const scope = await this.branchFilter(tx, key);
      const rows = await tx.branch.findMany({
        where: { id: { ...(scope ? { in: scope } : {}), ...(cursor ? { gt: cursor.id } : {}) } },
        orderBy: { id: 'asc' },
        take: limit + 1,
        select: { id: true, name: true, businessId: true, timezone: true, archivedAt: true, business: { select: { name: true, timezone: true, currency: true } } },
      });
      const p = page(rows, limit);
      return {
        items: p.items.map((b) => ({
          id: b.id,
          name: b.name,
          businessId: b.businessId,
          businessName: b.business.name,
          timezone: b.timezone ?? b.business.timezone,
          currency: b.business.currency,
          archived: !!b.archivedAt,
        })),
        nextCursor: p.nextCursor,
      };
    });
  }

  staff(key: ApiKeyContext, q: V1StaffQueryDto) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    return this.run(key, [], async (tx) => {
      const scope = await this.branchFilter(tx, key, q.branchId);
      let visibleUnits: Prisma.MembershipUnitWhereInput | undefined;
      if (scope) {
        const businesses = await tx.branch.findMany({ where: { id: { in: scope } }, select: { businessId: true } });
        const businessIds = [...new Set(businesses.map((b) => b.businessId))];
        visibleUnits = { OR: [{ branchId: { in: scope } }, { branchId: null, businessId: { in: businessIds } }] };
      }
      const rows = await tx.membership.findMany({
        where: {
          ...(visibleUnits ? { units: { some: visibleUnits } } : {}),
          ...(q.status === 'ALL' ? {} : { status: 'ACTIVE' }),
          ...(cursor ? { id: { gt: cursor.id } } : {}),
        },
        orderBy: { id: 'asc' },
        take: limit + 1,
        select: {
          id: true,
          status: true,
          hiredOn: true,
          leftOn: true,
          shiftEnabled: true,
          user: { select: { fullName: true } },
          role: { select: { name: true } },
          externalCode: { select: { code: true } },
          units: { where: visibleUnits, select: { businessId: true, branchId: true } },
        },
      });
      const p = page(rows, limit);
      return {
        items: p.items.map((m) => ({
          id: m.id,
          /** Dış programın koduyla yazıldıysa o kod. */
          externalId: m.externalCode?.code ?? null,
          fullName: m.user.fullName,
          role: m.role.name,
          status: m.status,
          shiftEnabled: m.shiftEnabled,
          hiredOn: m.hiredOn?.toISOString().slice(0, 10) ?? null,
          leftOn: m.leftOn?.toISOString().slice(0, 10) ?? null,
          units: m.units.map((u) => ({ businessId: u.businessId, branchId: u.branchId })),
        })),
        nextCursor: p.nextCursor,
      };
    });
  }

  shifts(key: ApiKeyContext, q: V1RangeQueryDto) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    range(q);
    return this.run(key, [], async (tx) => {
      const scope = await this.branchFilter(tx, key, q.branchId);
      const rows = await tx.shift.findMany({
        where: {
          AND: [
            { OR: await localDays(tx, key.accountId, 'startsAt', q, scope) },
            ...(cursor?.at ? [{ OR: [{ startsAt: { gt: cursor.at } }, { startsAt: cursor.at, id: { gt: cursor.id } }] }] : []),
          ],
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        select: { id: true, branchId: true, membershipId: true, startsAt: true, endsAt: true, stationId: true, confirmedAt: true },
      });
      const p = page(rows, limit, (s) => s.startsAt);
      return { items: p.items, nextCursor: p.nextCursor };
    });
  }

  attendance(key: ApiKeyContext, q: V1RangeQueryDto) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    range(q);
    return this.run(key, [], async (tx) => {
      const scope = await this.branchFilter(tx, key, q.branchId);
      const rows = await tx.attendanceRecord.findMany({
        where: {
          AND: [
            { OR: await localDays(tx, key.accountId, 'clockInAt', q, scope) },
            ...(cursor?.at ? [{ OR: [{ clockInAt: { gt: cursor.at } }, { clockInAt: cursor.at, id: { gt: cursor.id } }] }] : []),
          ],
        },
        orderBy: [{ clockInAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        // Konum ve cihaz alanları dönmez.
        select: { id: true, branchId: true, membershipId: true, clockInAt: true, clockOutAt: true, clockInMethod: true, clockOutMethod: true, clockOutMissing: true, source: true },
      });
      const p = page(rows, limit, (a) => a.clockInAt);
      return { items: p.items, nextCursor: p.nextCursor };
    });
  }

  salesSummary(key: ApiKeyContext, q: V1RangeQueryDto) {
    const r = range(q);
    return this.run(key, ['SALES'], async (tx) => {
      const scope = await this.branchFilter(tx, key, q.branchId, 'SALES');
      const rows = await tx.$queryRaw<
        { branch_id: string; day: Date; currency: string; receipts: number; gross: number; returns: number; return_count: number; discount: number; cancelled: number; cancelled_total: number; guests: number }[]
      >(Prisma.sql`
        SELECT s.branch_id::text AS branch_id, s.business_date AS day, UPPER(BTRIM(s.currency)) AS currency,
          COUNT(*) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE')::int AS receipts,
          COALESCE(SUM(s.total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE'), 0)::float8 AS gross,
          COALESCE(SUM(s.total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'RETURN'), 0)::float8 AS returns,
          COUNT(*) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'RETURN')::int AS return_count,
          COALESCE(SUM(s.discount_total) FILTER (WHERE s.status = 'COMPLETED'), 0)::float8 AS discount,
          COUNT(*) FILTER (WHERE s.status = 'CANCELLED')::int AS cancelled,
          COALESCE(SUM(s.total) FILTER (WHERE s.status = 'CANCELLED'), 0)::float8 AS cancelled_total,
          COALESCE(SUM(s.guest_count) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE'), 0)::int AS guests
        FROM sales s
        WHERE s.business_date >= ${r.from}::date AND s.business_date <= ${r.to}::date
          ${scope ? Prisma.sql`AND s.branch_id = ANY(${scope}::uuid[])` : Prisma.empty}
        GROUP BY s.branch_id, s.business_date, UPPER(BTRIM(s.currency))
        ORDER BY s.business_date, s.branch_id, UPPER(BTRIM(s.currency))`);
      // Birim satışın saklanan kodudur; satış yoksa anahtarın gördüğü işletmelerin ortak ayarı.
      const settings = rows.length ? [] : await tx.business.findMany({ where: { accountId: key.accountId, branches: { some: scope ? { id: { in: scope } } : {} } }, select: { currency: true } });
      const money = resolve(rows.map((x) => x.currency), settings.map((b) => b.currency));
      return {
        from: q.from,
        to: q.to,
        // Birden çok birim varsa null: satırlar toplanmadan önce `items[].currency` ile ayrılmalıdır.
        currency: money.currency,
        currencies: money.currencies,
        items: rows.map((x) => ({
          branchId: x.branch_id,
          businessDate: x.day.toISOString().slice(0, 10),
          currency: x.currency,
          receipts: x.receipts,
          grossTotal: tl(x.gross),
          returnsTotal: tl(x.returns),
          returnCount: x.return_count,
          netTotal: tl(x.gross - x.returns),
          discountTotal: tl(x.discount),
          cancelledCount: x.cancelled,
          cancelledTotal: tl(x.cancelled_total),
          guests: x.guests,
        })),
      };
    });
  }

  receipts(key: ApiKeyContext, q: V1RangeQueryDto) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    const r = range(q);
    return this.run(key, ['SALES'], async (tx) => {
      const scope = await this.branchFilter(tx, key, q.branchId, 'SALES');
      const rows = await tx.sale.findMany({
        where: {
          // Fişin kayıtlı iş günü: `/v1/sales/summary` ile aynı fişler.
          businessDate: { gte: r.from, lte: r.to },
          ...(scope ? { branchId: { in: scope } } : {}),
          ...(cursor?.at ? { OR: [{ soldAt: { gt: cursor.at } }, { soldAt: cursor.at, id: { gt: cursor.id } }] } : {}),
        },
        orderBy: [{ soldAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        select: {
          id: true,
          branchId: true,
          sourceId: true,
          externalId: true,
          receiptNo: true,
          soldAt: true,
          businessDate: true,
          type: true,
          status: true,
          total: true,
          discountTotal: true,
          taxTotal: true,
          currency: true,
          tableName: true,
          guestCount: true,
          channel: true,
          orderType: true,
          staffName: true,
          items: { select: { name: true, category: true, productCode: true, quantity: true, unitPrice: true, total: true, taxRateBp: true, discountTotal: true } },
          payments: { select: { method: true, label: true, amount: true } },
        },
      });
      const p = page(rows, limit, (s) => s.soldAt);
      return {
        items: p.items.map((s) => ({
          id: s.id,
          branchId: s.branchId,
          sourceId: s.sourceId,
          externalId: s.externalId,
          receiptNo: s.receiptNo,
          soldAt: s.soldAt,
          businessDate: s.businessDate?.toISOString().slice(0, 10) ?? null,
          type: s.type,
          status: s.status,
          total: tl(s.total),
          discountTotal: tl(s.discountTotal),
          taxTotal: tl(s.taxTotal),
          currency: s.currency,
          tableName: s.tableName,
          guestCount: s.guestCount,
          channel: s.channel,
          orderType: s.orderType,
          staffName: s.staffName,
          items: s.items.map((i) => ({
            name: i.name,
            category: i.category,
            code: i.productCode,
            quantity: Number(i.quantity),
            unitPrice: tl(i.unitPrice),
            total: tl(i.total),
            discountTotal: tl(i.discountTotal),
            taxRate: i.taxRateBp === null ? null : i.taxRateBp / 100,
          })),
          payments: s.payments.map((x) => ({ method: x.method, label: x.label, amount: tl(x.amount) })),
        })),
        nextCursor: p.nextCursor,
      };
    });
  }

  stockLevels(key: ApiKeyContext, q: V1BranchQueryDto) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    return this.run(key, ['STOCK'], async (tx) => {
      const scope = await this.branchFilter(tx, key, q.branchId, 'STOCK');
      const rows = await tx.stockLevel.findMany({
        where: {
          warehouse: { archivedAt: null, ...(scope ? { branchId: { in: scope } } : {}) },
          ...(cursor ? { id: { gt: cursor.id } } : {}),
        },
        orderBy: { id: 'asc' },
        take: limit + 1,
        select: {
          id: true,
          quantity: true,
          updatedAt: true,
          warehouse: { select: { id: true, name: true, branchId: true } },
          product: { select: { id: true, code: true, name: true, archivedAt: true, criticalLevel: true, maxLevel: true, unit: { select: { abbreviation: true } } } },
        },
      });
      const p = page(rows, limit);
      // Kritik seviye şubenin etkin eşiğidir (şube ezmesi ?? kart değeri; 0 izlenmiyor).
      const overrides = await loadBranchLevels(tx, { productIds: [...new Set(p.items.map((l) => l.product.id))], branchIds: [...new Set(p.items.map((l) => l.warehouse.branchId))] });
      return {
        items: p.items.map((l) => {
          const eff = effectiveLevels({ criticalLevel: l.product.criticalLevel, maxLevel: l.product.maxLevel }, overrides.get(levelKey(l.warehouse.branchId, l.product.id)));
          return {
          id: l.id,
          branchId: l.warehouse.branchId,
          warehouseId: l.warehouse.id,
          warehouseName: l.warehouse.name,
          productId: l.product.id,
          productCode: l.product.code,
          productName: l.product.name,
          productArchived: !!l.product.archivedAt,
          quantity: l.quantity.toString(),
          unit: l.product.unit.abbreviation,
          criticalLevel: eff.critical?.toString() ?? null,
          criticalLevelSource: eff.criticalSource,
          cardCriticalLevel: l.product.criticalLevel?.toString() ?? null,
          maxLevel: eff.max?.toString() ?? null,
          updatedAt: l.updatedAt,
          };
        }),
        nextCursor: p.nextCursor,
      };
    });
  }

  /**
   * Satış yazma (okuma ve yazma anahtarı): gövde kasa bağlantısıyla aynı
   * biçimdir; `branchId` sorguda verilir. Satışlar işletmenin "Veri API'si"
   * kaynağına yazılır (yoksa açılır), her yazım olay günlüğüne ve işlem
   * geçmişine düşer.
   */
  writeSales(key: ApiKeyContext, branchId: string | undefined, body: unknown, dryRunParam?: string) {
    if (!branchId || !/^[0-9a-f-]{36}$/i.test(branchId)) {
      throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'branchId sorgu parametresi gerekli.' });
    }
    assertBranchInScope(key, branchId);
    const dryRun = wantsDryRun(dryRunParam);
    const started = Date.now();
    return this.run(
      key,
      ['SALES'],
      async (tx) => {
        await this.branchFilter(tx, key, branchId, 'SALES');
        const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, archivedAt: true, business: { select: { currency: true, archivedAt: true } } } });
        if (!branch) throw new HttpException({ statusCode: 404, code: 'NOT_FOUND', message: 'Şube bulunamadı.' }, 404);
        if (branch.archivedAt || branch.business.archivedAt) throw new ForbiddenException({ statusCode: 403, code: 'BRANCH_ARCHIVED', message: 'Şube kapatılmış; kayıt kabul edilmiyor.' });
        let source = await tx.salesSource.findFirst({ where: { businessId: branch.businessId, kind: 'API', name: DATA_API_SOURCE_NAME, archivedAt: null }, orderBy: { createdAt: 'asc' } });
        if (source?.pausedAt) throw new HttpException({ statusCode: 423, code: 'SOURCE_PAUSED', message: tmsg('"{kaynak}" kaynağı panelden duraklatılmış.', { kaynak: DATA_API_SOURCE_NAME }) }, 423);
        const dto = await validateBody(PushSalesDto, body);
        const sales = dto.sales.map((s) => normalizePush(s, branchId));
        if (!source && !dryRun) {
          source = await tx.salesSource.create({ data: { accountId: key.accountId, businessId: branch.businessId, name: DATA_API_SOURCE_NAME, kind: 'API' } });
          await audit(tx, { accountId: key.accountId, userId: null }, { action: 'sales.source_created', entityType: 'SALES_SOURCE', entityId: source.id, meta: { name: source.name, kind: 'API', via: 'API', keyPrefix: key.prefix } });
        }
        if (dryRun) {
          const existing = source ? await existingIds(tx, source.id, sales.map((s) => s.externalId)) : new Map<string, string>();
          const unique = new Set(sales.map((s) => s.externalId));
          const wouldUpdate = [...unique].filter((id) => existing.has(id)).length;
          if (source) {
            await recordSourceEvent(tx, { accountId: key.accountId, sourceId: source.id, branchId, keyId: key.keyId, keyPrefix: key.prefix, kind: 'API_WRITE', outcome: 'DRY_RUN', rowCount: dto.sales.length, createdCount: unique.size - wouldUpdate, updatedCount: wouldUpdate, httpStatus: 200, durationMs: Date.now() - started });
          }
          return { received: dto.sales.length, dryRun: true, created: unique.size - wouldUpdate, updated: wouldUpdate };
        }
        const { watch, ...result } = await upsert(tx, { accountId: key.accountId, businessId: branch.businessId, sourceId: source!.id, currency: branch.business.currency }, sales);
        await notifySuspicious(tx, this.notifications, key.accountId, watch);
        await tx.salesSource.update({ where: { id: source!.id }, data: { lastDataAt: new Date(), staleNotifiedAt: null, downNotifiedAt: null } });
        await recordSourceEvent(tx, {
          accountId: key.accountId,
          sourceId: source!.id,
          branchId,
          keyId: key.keyId,
          keyPrefix: key.prefix,
          kind: 'API_WRITE',
          outcome: 'ACCEPTED',
          rowCount: dto.sales.length,
          createdCount: result.created,
          updatedCount: result.updated,
          httpStatus: 200,
          durationMs: Date.now() - started,
        });
        await auditExternalWrite(tx, {
          accountId: key.accountId,
          keyType: 'API_KEY',
          keyId: key.keyId,
          keyPrefix: key.prefix,
          kind: 'API_WRITE',
          sourceId: source!.id,
          branchId,
          received: dto.sales.length,
          created: result.created,
          updated: result.updated,
        });
        return { received: dto.sales.length, sourceId: source!.id, ...result };
      },
      WRITE_TIMEOUT_MS,
    ).catch(async (e: unknown) => {
      // Ret, kaynak varsa olay günlüğüne de düşer (istek kaydına zaten düşüyor).
      await this.rejectEvent(key, branchId, countOf(body, 'sales'), e, started);
      throw e;
    });
  }

  private async rejectEvent(key: ApiKeyContext, branchId: string, rows: number, e: unknown, started: number) {
    try {
      const d = describeError(e);
      await this.db.run({ accountId: key.accountId }, async (tx) => {
        await this.branchFilter(tx, key, branchId, 'SALES');
        const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { businessId: true } });
        if (!branch) return;
        const source = await tx.salesSource.findFirst({ where: { businessId: branch.businessId, kind: 'API', name: DATA_API_SOURCE_NAME, archivedAt: null }, select: { id: true } });
        if (!source) return;
        await recordSourceEvent(tx, { accountId: key.accountId, sourceId: source.id, branchId, keyId: key.keyId, keyPrefix: key.prefix, kind: 'API_WRITE', outcome: 'REJECTED', rowCount: rows, errorCode: d.code, message: d.message, httpStatus: d.status, durationMs: Date.now() - started });
      });
    } catch {
      // Günlüğe yazılamaması asıl yanıtı değiştirmez.
    }
  }
}
