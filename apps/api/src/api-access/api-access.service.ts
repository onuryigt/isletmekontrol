/**
 * Veri API'si yönetimi (52. aşama): hesap düzeyindeki API anahtarları,
 * kullanım (günlük istek ve ret), istek kaydı ve dış yazma kayıtları.
 *
 * Yetki: API_MANAGE (hesap kapsamı; şablonlarda yalnızca hesap sahibi).
 * Satış gönderme (kasa) anahtarları bu sayfada salt okunur listelenir;
 * yönetimi satış kaynakları sayfasında kalır.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { guideFor } from '../pos-hub/error-guide';
import { hashApiKey } from '../sales/sources.service';
import { ApiKeysQueryDto, ApiRequestsQueryDto, ApiUsageQueryDto, ApiWritesQueryDto, CreateApiKeyDto, ORDER_GROUPS, RotateApiKeyDto, UpdateApiKeyDto } from './api-access.dto';
import { apiRateLimitPerMinute, DATA_API_KEY_PREFIX, keyPrefixFor, newDataApiKey, usageDay } from './api-key.guard';
import { mayWriteStaff } from './staff-write.service';

export const API_LOG_RETENTION_DAYS = 90;
const WRITE_KINDS = ['PUSH', 'PRICE_CHANGES', 'Z_REPORTS', 'ROWS', 'API_WRITE'] as const;

export type ApiKeyStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

export function apiKeyStatus(k: { revokedAt: Date | null; expiresAt: Date | null }, now = new Date()): ApiKeyStatus {
  if (k.revokedAt) return 'REVOKED';
  if (k.expiresAt && k.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return 'ACTIVE';
}

/** Ret nedenlerinin panelde görünen adı. */
export const API_REASON_LABEL: Record<string, string> = {
  KEY_REVOKED: 'Anahtar iptal edilmiş',
  KEY_EXPIRED: 'Anahtarın süresi dolmuş',
  MODULE_DISABLED: 'Modül kapalı',
  ACCOUNT_SUSPENDED: 'Hesap askıda',
  ACCOUNT_READ_ONLY: 'Hesap salt okunur',
  RATE_LIMIT: 'İstek sınırı aşıldı',
  DAILY_LIMIT: 'Günlük istek tavanı doldu',
  SCOPE: 'Anahtarın yetkisi yetmiyor',
  BRANCH_SCOPE: 'Şube anahtarın kapsamında değil',
  VALIDATION: 'İstek doğrulanamadı',
  BAD_RANGE: 'Tarih aralığı geçersiz',
  NOT_FOUND: 'Kayıt bulunamadı',
  IDEMPOTENCY_REQUIRED: 'Tekrar kimliği gönderilmedi',
  IDEMPOTENCY_CONFLICT: 'Tekrar kimliği başka istekte kullanılmış',
  PRICE_NOT_ALLOWED: 'Dışarıdan fiyat gönderildi',
  SERVER_ERROR: 'Sunucu hatası',
};

export function reasonLabel(code: string | null): string {
  if (!code) return '';
  return API_REASON_LABEL[code] ?? guideFor(code)?.title ?? code;
}

const DAY_MS = 86_400_000;
const monitorEnd = (days: number | null | undefined, now: Date) => (days ? new Date(now.getTime() + days * DAY_MS) : null);

function decodeCursor(c?: string): { at: Date; id: string } | null {
  if (!c) return null;
  const [at, id] = Buffer.from(c, 'base64url').toString('utf8').split('|');
  const d = new Date(at);
  if (!id || Number.isNaN(d.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('Geçersiz sayfa imleci.');
  return { at: d, id };
}

const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`, 'utf8').toString('base64url');

/** Personel yazan anahtar açanın yetkisiyle çalışır (`staff-write.service`): yetkisi olmayan açamaz, yenileyemez. */
function assertMayOpen(access: Access, dataGroups: readonly string[]) {
  if (dataGroups.includes('STAFF_WRITE') && !mayWriteStaff(access)) {
    throw new ForbiddenException({ statusCode: 403, code: 'KEY_ABOVE_YOUR_RIGHTS', message: 'Personel yazan anahtarı yalnız kişileri ve satış ekranını yönetebilen biri açabilir.' });
  }
  if (dataGroups.includes('TRANSFERS') && !access.has('STOCK_TRANSFER')) {
    throw new ForbiddenException({ statusCode: 403, code: 'KEY_ABOVE_YOUR_RIGHTS', message: 'Transferleri teslim alan anahtarı yalnız depo transferi yapabilen biri açabilir.' });
  }
}

@Injectable()
export class ApiAccessService {
  constructor(private readonly db: PrismaService) {}

  private async branchNames(tx: Tx, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await tx.branch.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    return new Map(rows.map((b) => [b.id, b.name]));
  }

  // -------------------------------------------------------------------------
  // Anahtarlar
  // -------------------------------------------------------------------------

  list(access: Access, q: ApiKeysQueryDto, now = new Date()) {
    const withArchived = q.archived === '1';
    return this.db.run(access, async (tx) => {
      const keys = await tx.apiKey.findMany({
        where: withArchived ? {} : { archivedAt: null },
        orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
      });
      const branchIds = [...new Set(keys.flatMap((k) => k.branchIds))];
      const names = await this.branchNames(tx, branchIds);
      const today = usageDay(now);
      const usage = keys.length
        ? await tx.apiUsageDaily.findMany({ where: { keyId: { in: keys.map((k) => k.id) }, day: new Date(`${today}T00:00:00Z`) } })
        : [];
      const usageBy = new Map(usage.map((u) => [u.keyId, u]));
      const salesKeys = await tx.salesApiKey.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          prefix: true,
          lastUsedAt: true,
          revokedAt: true,
          createdAt: true,
          branch: { select: { id: true, name: true } },
          source: { select: { id: true, name: true, archivedAt: true } },
        },
      });
      const archivable = await tx.apiKey.count({ where: { archivedAt: null, OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: now } }] } });
      const successors = await tx.apiKey.findMany({ where: { rotatedFromId: { in: keys.map((k) => k.id) } }, select: { id: true, rotatedFromId: true } });
      const successorOf = new Map(successors.map((s) => [s.rotatedFromId, s.id]));
      return {
        acceptsDataGroups: true,
        acceptsRotation: true,
        acceptsCatalogGroups: true,
        acceptsOrderGroups: true,
        acceptsTicketCancel: true,
        acceptsPurchases: true,
        acceptsStaffWrite: true,
        acceptsPosActivity: true,
        acceptsTransfers: true,
        acceptsMonitoring: true,
        limits: { perMinute: apiRateLimitPerMinute(), retentionDays: API_LOG_RETENTION_DAYS, prefix: DATA_API_KEY_PREFIX },
        archivable,
        keys: keys.map((k) => ({
          id: k.id,
          name: k.name,
          note: k.note,
          prefix: k.prefix,
          scope: k.scope,
          dataGroups: k.dataGroups.length ? k.dataGroups : null,
          rotatedFromId: k.rotatedFromId,
          rotatedToId: successorOf.get(k.id) ?? null,
          branches: k.branchIds.map((id) => ({ id, name: names.get(id) ?? '' })),
          allBranches: k.branchIds.length === 0,
          expiresAt: k.expiresAt,
          lastUsedAt: k.lastUsedAt,
          revokedAt: k.revokedAt,
          archivedAt: k.archivedAt,
          createdAt: k.createdAt,
          createdByName: k.createdByName,
          status: apiKeyStatus(k, now),
          dailyLimit: k.dailyLimit,
          monitorUntil: k.monitorUntil && k.monitorUntil > now ? k.monitorUntil : null,
          today: { requests: usageBy.get(k.id)?.requests ?? 0, rejected: usageBy.get(k.id)?.rejected ?? 0 },
        })),
        salesKeys: salesKeys.map((k) => ({
          id: k.id,
          name: k.name,
          prefix: k.prefix,
          scope: 'SALES_PUSH' as const,
          branch: k.branch,
          source: { id: k.source.id, name: k.source.name, archived: !!k.source.archivedAt },
          lastUsedAt: k.lastUsedAt,
          revokedAt: k.revokedAt,
          createdAt: k.createdAt,
          status: k.revokedAt || k.source.archivedAt ? ('REVOKED' as const) : ('ACTIVE' as const),
        })),
      };
    });
  }

  create(access: Access, dto: CreateApiKeyDto, now = new Date()) {
    const branchIds = [...new Set(dto.branchIds ?? [])];
    if (dto.scope === 'POS_READ' && !branchIds.length) {
      throw new BadRequestException('POS okuma anahtarı için en az bir şube seçin.');
    }
    if (dto.scope === 'POS_READ' && dto.dataGroups) throw new BadRequestException('POS okuma anahtarında veri grubu seçilmez.');
    const dataGroups = dto.dataGroups ?? [];
    if (dataGroups.includes('CATALOG_WRITE') && dto.scope !== 'READ_WRITE') throw new BadRequestException('Katalog yazma izni yalnız "okuma ve yazma" anahtarına verilir.');
    if (dataGroups.some((g) => (ORDER_GROUPS as readonly string[]).includes(g)) && dto.scope !== 'READ_WRITE') throw new BadRequestException('Sipariş, müşteri ve adisyon izinleri yalnız "okuma ve yazma" anahtarına verilir.');
    if (dataGroups.includes('STAFF_WRITE') && dto.scope !== 'READ_WRITE') throw new BadRequestException('Personel yazma izni yalnız "okuma ve yazma" anahtarına verilir.');
    assertMayOpen(access, dataGroups);
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= now.getTime() + 60_000) throw new BadRequestException('Son kullanma tarihi ileri bir tarih olmalı.');
    const monitorUntil = monitorEnd(dto.monitorDays, now);
    return this.db.run(access, async (tx) => {
      if (branchIds.length) {
        const found = await tx.branch.findMany({ where: { id: { in: branchIds }, archivedAt: null }, select: { id: true } });
        if (found.length !== branchIds.length) throw new BadRequestException('Seçilen şubelerden biri bulunamadı ya da kapatılmış.');
      }
      const user = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const head = keyPrefixFor(dto.scope, dataGroups.length > 0);
      const key = newDataApiKey(head);
      const prefix = key.slice(0, head.length + 6);
      const row = await tx.apiKey.create({
        data: {
          accountId: access.accountId,
          name: dto.name.trim(),
          note: dto.note?.trim() || null,
          prefix,
          keyHash: hashApiKey(key),
          scope: dto.scope,
          branchIds,
          dataGroups,
          expiresAt,
          dailyLimit: dto.dailyLimit ?? null,
          monitorUntil,
          createdById: access.userId,
          createdByName: user?.fullName ?? null,
        },
      });
      await audit(tx, access, {
        action: 'api.key_created',
        entityType: 'API_KEY',
        entityId: row.id,
        meta: { name: row.name, prefix: row.prefix, scope: row.scope, branchCount: branchIds.length, dataGroups, expiresAt: expiresAt?.toISOString() ?? null, dailyLimit: row.dailyLimit, ...(monitorUntil ? { monitorUntil: monitorUntil.toISOString() } : {}) },
      });
      return { id: row.id, name: row.name, prefix: row.prefix, scope: row.scope, expiresAt: row.expiresAt, createdAt: row.createdAt, key };
    });
  }

  private async load(tx: Tx, id: string) {
    const k = await tx.apiKey.findUnique({ where: { id } });
    if (!k) throw new NotFoundException('API anahtarı bulunamadı.');
    return k;
  }

  update(access: Access, id: string, dto: UpdateApiKeyDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const k = await this.load(tx, id);
      const data: Prisma.ApiKeyUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name.trim();
      if (dto.note !== undefined) data.note = dto.note?.trim() || null;
      if (dto.dailyLimit !== undefined) data.dailyLimit = dto.dailyLimit;
      const monitorUntil = monitorEnd(dto.monitorDays, now);
      if (dto.monitorDays !== undefined) data.monitorUntil = monitorUntil;
      if (!Object.keys(data).length) return { ok: true };
      await tx.apiKey.update({ where: { id }, data });
      await audit(tx, access, {
        action: 'api.key_updated',
        entityType: 'API_KEY',
        entityId: id,
        meta: {
          prefix: k.prefix,
          name: dto.name?.trim() ?? k.name,
          ...(dto.dailyLimit !== undefined ? { dailyLimit: { from: k.dailyLimit, to: dto.dailyLimit } } : {}),
          ...(dto.monitorDays !== undefined ? { monitorUntil: { from: k.monitorUntil?.toISOString() ?? null, to: monitorUntil?.toISOString() ?? null } } : {}),
        },
      });
      return { ok: true };
    });
  }

  revoke(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const k = await this.load(tx, id);
      if (k.revokedAt) return { ok: true };
      await tx.apiKey.update({ where: { id }, data: { revokedAt: new Date(), revokedById: access.userId } });
      await audit(tx, access, { action: 'api.key_revoked', entityType: 'API_KEY', entityId: id, meta: { name: k.name, prefix: k.prefix } });
      return { ok: true };
    });
  }

  /**
   * Yenileme: aynı ayarlarla yeni anahtar açılır, eskisi seçilen anda kendiliğinden kapanır.
   * O ana kadar ikisi de çalışır; istek kaydı her isteği geldiği anahtarın altında gösterir.
   */
  rotate(access: Access, id: string, dto: RotateApiKeyDto, now = new Date()) {
    const closeAt = dto.closeOldAt ? new Date(dto.closeOldAt) : new Date(now.getTime() + DAY_MS);
    if (closeAt.getTime() > now.getTime() + 30 * DAY_MS) throw new BadRequestException('Eski anahtar en çok 30 gün daha açık kalabilir.');
    return this.db.run(access, async (tx) => {
      // Aynı anda iki yenileme isteği: ikincisi ilkinin sonucunu görür.
      await tx.$queryRaw`SELECT id FROM api_keys WHERE account_id = ${access.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const k = await this.load(tx, id);
      if (apiKeyStatus(k, now) !== 'ACTIVE') throw new ConflictException({ statusCode: 409, code: 'KEY_NOT_ACTIVE', message: 'Yalnız çalışan anahtar yenilenir.' });
      assertMayOpen(access, k.dataGroups);
      if (await tx.apiKey.count({ where: { rotatedFromId: id } })) throw new ConflictException({ statusCode: 409, code: 'KEY_ALREADY_ROTATED', message: 'Bu anahtar zaten yenilenmiş.' });
      const expiresAt = dto.expiresAt === undefined ? k.expiresAt : dto.expiresAt ? new Date(dto.expiresAt) : null;
      if (expiresAt && expiresAt.getTime() <= now.getTime() + 60_000) throw new BadRequestException('Son kullanma tarihi ileri bir tarih olmalı.');
      const user = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const head = keyPrefixFor(k.scope, k.dataGroups.length > 0);
      const key = newDataApiKey(head);
      const prefix = key.slice(0, head.length + 6);
      const row = await tx.apiKey.create({
        data: {
          accountId: access.accountId, name: k.name, note: k.note, prefix, keyHash: hashApiKey(key), scope: k.scope, branchIds: k.branchIds, dataGroups: k.dataGroups,
          expiresAt, dailyLimit: k.dailyLimit, monitorUntil: k.monitorUntil, rotatedFromId: id, createdById: access.userId, createdByName: user?.fullName ?? null,
        },
      });
      // Geçiş süresi eski anahtarın kendi süresini uzatmaz; geçmiş bir an verilirse hemen kapanır.
      const closes = new Date(Math.min(Math.max(closeAt.getTime(), now.getTime()), k.expiresAt?.getTime() ?? Infinity));
      await tx.apiKey.update({ where: { id }, data: { expiresAt: closes } });
      await audit(tx, access, { action: 'api.key_rotated', entityType: 'API_KEY', entityId: row.id, meta: { name: k.name, prefix, oldPrefix: k.prefix, oldClosesAt: closes.toISOString() } });
      return { id: row.id, name: row.name, prefix, scope: row.scope, expiresAt: row.expiresAt, createdAt: row.createdAt, key, old: { id, prefix: k.prefix, closesAt: closes } };
    });
  }

  /** "İptal edilenleri arşivle": iptal edilmiş ve süresi dolmuş anahtarlar listeden kalkar (geri alınabilir). */
  archiveRevoked(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.apiKey.findMany({ where: { archivedAt: null, OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: now } }] }, select: { id: true } });
      if (!rows.length) return { archived: 0 };
      await tx.apiKey.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { archivedAt: now } });
      await audit(tx, access, { action: 'api.keys_archived', entityType: 'API_KEY', entityId: null, meta: { count: rows.length } });
      return { archived: rows.length };
    });
  }

  restore(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const k = await this.load(tx, id);
      if (!k.archivedAt) return { ok: true };
      await tx.apiKey.update({ where: { id }, data: { archivedAt: null } });
      await audit(tx, access, { action: 'api.key_restored', entityType: 'API_KEY', entityId: id, meta: { name: k.name, prefix: k.prefix } });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Kullanım
  // -------------------------------------------------------------------------

  usage(access: Access, q: ApiUsageQueryDto, now = new Date()) {
    const days = q.days ?? 7;
    const today = usageDay(now);
    const end = new Date(`${today}T00:00:00Z`);
    const start = new Date(end.getTime() - (days - 1) * DAY_MS);
    return this.db.run(access, async (tx) => {
      const rows = await tx.apiUsageDaily.findMany({
        where: { day: { gte: start, lte: end }, ...(q.keyId ? { keyId: q.keyId } : {}) },
        select: { keyId: true, day: true, requests: true, rejected: true, writes: true },
      });
      const series: { day: string; requests: number; rejected: number; writes: number }[] = [];
      const byDay = new Map<string, { requests: number; rejected: number; writes: number }>();
      for (const r of rows) {
        const d = r.day.toISOString().slice(0, 10);
        const c = byDay.get(d) ?? { requests: 0, rejected: 0, writes: 0 };
        c.requests += r.requests;
        c.rejected += r.rejected;
        c.writes += r.writes;
        byDay.set(d, c);
      }
      for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
        const d = new Date(t).toISOString().slice(0, 10);
        series.push({ day: d, ...(byDay.get(d) ?? { requests: 0, rejected: 0, writes: 0 }) });
      }
      const totals = series.reduce((a, s) => ({ requests: a.requests + s.requests, rejected: a.rejected + s.rejected, writes: a.writes + s.writes }), { requests: 0, rejected: 0, writes: 0 });
      const perKey = new Map<string, { requests: number; rejected: number; writes: number }>();
      for (const r of rows) {
        const c = perKey.get(r.keyId) ?? { requests: 0, rejected: 0, writes: 0 };
        c.requests += r.requests;
        c.rejected += r.rejected;
        c.writes += r.writes;
        perKey.set(r.keyId, c);
      }
      // s-ai: kullanım özeti anahtar başına; dönemde hiç istek almamış (arşivde olmayan) anahtarlar da sıfırla görünür.
      const keys = q.keyId
        ? await tx.apiKey.findMany({ where: { id: q.keyId }, select: { id: true, name: true, prefix: true, scope: true, lastUsedAt: true, revokedAt: true, expiresAt: true, archivedAt: true } })
        : await tx.apiKey.findMany({
            where: { OR: [{ archivedAt: null }, ...(perKey.size ? [{ id: { in: [...perKey.keys()] } }] : [])] },
            select: { id: true, name: true, prefix: true, scope: true, lastUsedAt: true, revokedAt: true, expiresAt: true, archivedAt: true },
          });
      // Ret nedenleri satır kaydından (90 gün).
      const since = new Date(Math.max(start.getTime() - 3 * 3_600_000, now.getTime() - API_LOG_RETENTION_DAYS * DAY_MS));
      const reasons = await tx.apiRequestLog.groupBy({
        by: ['reason'],
        where: { createdAt: { gte: since }, status: { gte: 400 }, ...(q.keyId ? { keyId: q.keyId } : {}) },
        _count: { _all: true },
      });
      const watched = await tx.apiRequestLog.groupBy({
        by: ['reason'],
        where: { createdAt: { gte: since }, status: { lt: 400 }, reason: { not: null }, ...(q.keyId ? { keyId: q.keyId } : {}) },
        _count: { _all: true },
      });
      return {
        days,
        series,
        totals,
        byKey: keys
          .map((k) => ({
            keyId: k.id,
            name: k.name,
            prefix: k.prefix,
            scope: k.scope,
            status: apiKeyStatus(k, now),
            archived: !!k.archivedAt,
            lastUsedAt: k.lastUsedAt,
            ...(perKey.get(k.id) ?? { requests: 0, rejected: 0, writes: 0 }),
          }))
          .sort((a, b) => b.requests - a.requests || (b.lastUsedAt?.getTime() ?? 0) - (a.lastUsedAt?.getTime() ?? 0)),
        reasons: reasons
          .map((r) => ({ code: r.reason ?? 'ERROR', label: reasonLabel(r.reason), count: r._count._all }))
          .sort((a, b) => b.count - a.count),
        /** İzleme kipi olmasa engellenecek, ama geçen istekler. */
        watched: watched.map((r) => ({ code: r.reason!, label: reasonLabel(r.reason), count: r._count._all })).sort((a, b) => b.count - a.count),
      };
    });
  }

  requests(access: Access, q: ApiRequestsQueryDto, now = new Date()) {
    const limit = q.limit ?? 100;
    const cursor = decodeCursor(q.cursor);
    const floor = new Date(now.getTime() - API_LOG_RETENTION_DAYS * DAY_MS);
    const from = q.from ? new Date(Math.max(new Date(q.from).getTime(), floor.getTime())) : floor;
    const to = q.to ? new Date(q.to) : now;
    return this.db.run(access, async (tx) => {
      const where: Prisma.ApiRequestLogWhereInput = {
        createdAt: { gte: from, lte: to },
        ...(q.keyId ? { keyId: q.keyId } : {}),
        ...(q.result === 'ok' ? { status: { lt: 400 } } : q.result === 'rejected' ? { status: { gte: 400 } } : q.result === 'watched' ? { status: { lt: 400 }, reason: { not: null } } : {}),
        ...(q.reason ? { reason: q.reason } : {}),
        ...(cursor ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {}),
      };
      const rows = await tx.apiRequestLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include: { key: { select: { name: true, prefix: true } } },
      });
      const more = rows.length > limit;
      const page = more ? rows.slice(0, limit) : rows;
      return {
        items: page.map((r) => ({
          id: r.id,
          at: r.createdAt,
          keyId: r.keyId,
          keyName: r.key.name,
          keyPrefix: r.key.prefix,
          method: r.method,
          path: r.path,
          status: r.status,
          ok: r.status < 400,
          watched: r.status < 400 && !!r.reason,
          durationMs: r.durationMs,
          reason: r.reason,
          reasonLabel: reasonLabel(r.reason),
          isWrite: r.isWrite,
        })),
        nextCursor: more ? encodeCursor(page[page.length - 1].createdAt, page[page.length - 1].id) : null,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Yazma kayıtları: dış bağlantıların (kasa anahtarı, veri API'si) yazdığı her şey
  // -------------------------------------------------------------------------

  writes(access: Access, q: ApiWritesQueryDto, now = new Date()) {
    const limit = q.limit ?? 100;
    const cursor = decodeCursor(q.cursor);
    const to = q.to ? new Date(q.to) : now;
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * DAY_MS);
    if (from > to) throw new BadRequestException('Başlangıç, bitişten sonra olamaz.');
    return this.db.run(access, async (tx) => {
      let keyFilter: string[] | null = q.keyId ? [q.keyId] : null;
      if (q.approvedById) {
        const [a, b] = await Promise.all([
          tx.salesApiKey.findMany({ where: { createdById: q.approvedById }, select: { id: true } }),
          tx.apiKey.findMany({ where: { createdById: q.approvedById }, select: { id: true } }),
        ]);
        const ids = [...a, ...b].map((k) => k.id);
        keyFilter = keyFilter ? keyFilter.filter((id) => ids.includes(id)) : ids;
      }
      const where: Prisma.SalesSourceEventWhereInput = {
        outcome: 'ACCEPTED',
        kind: q.kind ? (q.kind as (typeof WRITE_KINDS)[number]) : { in: [...WRITE_KINDS] },
        keyId: keyFilter ? { in: keyFilter } : { not: null },
        createdAt: { gte: from, lte: to },
        ...(q.branchId ? { branchId: q.branchId } : {}),
        ...(cursor ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {}),
      };
      const rows = await tx.salesSourceEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include: { source: { select: { name: true } } },
      });
      const more = rows.length > limit;
      const page = more ? rows.slice(0, limit) : rows;
      const keyIds = [...new Set(page.map((r) => r.keyId!))];
      const [salesKeys, dataKeys] = await Promise.all([
        tx.salesApiKey.findMany({ where: { id: { in: keyIds } }, select: { id: true, name: true, prefix: true, createdById: true } }),
        tx.apiKey.findMany({ where: { id: { in: keyIds } }, select: { id: true, name: true, prefix: true, createdById: true, createdByName: true } }),
      ]);
      const userIds = [...new Set(salesKeys.map((k) => k.createdById).filter((x): x is string => !!x))];
      const users = userIds.length ? await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [];
      const userName = new Map(users.map((u) => [u.id, u.fullName]));
      const tool = new Map<string, { name: string; prefix: string; type: 'SALES_PUSH' | 'DATA_API'; approvedById: string | null; approvedByName: string | null }>();
      for (const k of salesKeys) tool.set(k.id, { name: k.name, prefix: k.prefix, type: 'SALES_PUSH', approvedById: k.createdById, approvedByName: k.createdById ? (userName.get(k.createdById) ?? null) : null });
      for (const k of dataKeys) tool.set(k.id, { name: k.name, prefix: k.prefix, type: 'DATA_API', approvedById: k.createdById, approvedByName: k.createdByName });
      const branches = await this.branchNames(tx, [...new Set(page.map((r) => r.branchId).filter((b): b is string => !!b))]);
      // Süzgeç seçenekleri: araçlar ve onaylayanlar.
      const [allSales, allData] = await Promise.all([
        tx.salesApiKey.findMany({ select: { id: true, name: true, prefix: true, createdById: true } }),
        tx.apiKey.findMany({ select: { id: true, name: true, prefix: true, createdById: true, createdByName: true } }),
      ]);
      const approverIds = [...new Set([...allSales, ...allData].map((k) => k.createdById).filter((x): x is string => !!x))];
      const approvers = approverIds.length ? await tx.user.findMany({ where: { id: { in: approverIds } }, select: { id: true, fullName: true } }) : [];
      return {
        items: page.map((r) => {
          const t = tool.get(r.keyId!);
          return {
            id: r.id,
            at: r.createdAt,
            kind: r.kind,
            tool: t ? { keyId: r.keyId, name: t.name, prefix: t.prefix, type: t.type } : { keyId: r.keyId, name: r.keyPrefix ?? '', prefix: r.keyPrefix ?? '', type: 'SALES_PUSH' as const },
            rows: r.rowCount,
            created: r.createdCount,
            updated: r.updatedCount,
            sourceId: r.sourceId,
            sourceName: r.source.name,
            approvedById: t?.approvedById ?? null,
            approvedByName: t?.approvedByName ?? null,
            branchId: r.branchId,
            branchName: r.branchId ? (branches.get(r.branchId) ?? null) : null,
            via: 'API' as const,
          };
        }),
        nextCursor: more ? encodeCursor(page[page.length - 1].createdAt, page[page.length - 1].id) : null,
        filters: {
          tools: [
            ...allSales.map((k) => ({ keyId: k.id, name: k.name, prefix: k.prefix, type: 'SALES_PUSH' as const })),
            ...allData.map((k) => ({ keyId: k.id, name: k.name, prefix: k.prefix, type: 'DATA_API' as const })),
          ],
          approvers: approvers.map((u) => ({ id: u.id, name: u.fullName })),
        },
        from,
        to,
      };
    });
  }
}
