/**
 * Satış kaynakları, kasa bağlantı anahtarları ve dosya içe aktarma.
 * Yetki: SALES_MANAGE (hesap ya da işletme kapsamında). Kaynak bir işletmeye
 * aittir; kişi yalnızca kapsadığı işletmelerin kaynaklarını görür.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { sourceCounters } from '../pos-hub/agent-status';
import { CreateKeyDto, CreateSourceDto, FileRowsDto, UpdateSourceDto } from './dto';
import { mappingProblems, mapRows, MapResult, parseMapping, SalesMapping, tableProblem } from './mapping';
import type { Cell } from './parse';
import { lockMappings } from '../pos-hub/resolve';
import { insertNew, existingIds } from './sales-writer';
import { hasSalesHooks, runSalesBeforeDelete } from './sales-hooks';

const PERM = 'SALES_MANAGE';
const PREVIEW_SALES = 20;
const IMPORT_TIMEOUT_MS = 120_000;

export const API_KEY_PREFIX = 'ikp_';

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function newApiKey(): string {
  return API_KEY_PREFIX + randomBytes(32).toString('base64url');
}

@Injectable()
export class SalesSourcesService {
  constructor(private readonly db: PrismaService) {}

  private actor(access: Access) {
    return { accountId: access.accountId, userId: access.userId };
  }

  private async loadSource(tx: Tx, access: Access, id: string) {
    const source = await tx.salesSource.findUnique({
      where: { id },
      include: { business: { select: { id: true, name: true, timezone: true, currency: true } } },
    });
    if (!source) throw new NotFoundException('Satış kaynağı bulunamadı.');
    if (!access.coversBusiness(PERM, source.businessId)) throw new ForbiddenException('Bu işletmenin satış kaynaklarını yönetemezsiniz.');
    return source;
  }

  private async assertBranch(tx: Tx, businessId: string, branchId: string) {
    const b = await tx.branch.findUnique({ where: { id: branchId }, select: { businessId: true, archivedAt: true } });
    if (!b || b.businessId !== businessId) throw new BadRequestException('Şube bu işletmeye ait değil.');
    if (b.archivedAt) throw new BadRequestException('Arşivlenmiş şubeye satış bağlanamaz.');
  }

  list(access: Access) {
    const visible = access.visibleBusinessIds(PERM);
    if (visible === null) throw new ForbiddenException('Satış kaynaklarını yönetme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const sources = await tx.salesSource.findMany({
        where: { archivedAt: null, ...(visible === 'ALL' ? {} : { businessId: { in: visible } }) },
        include: {
          business: { select: { name: true } },
          branch: { select: { name: true } },
          apiKeys: {
            where: { revokedAt: null },
            select: { id: true, name: true, prefix: true, branchId: true, lastUsedAt: true, createdAt: true, branch: { select: { name: true } } },
            orderBy: { createdAt: 'asc' },
          },
          imports: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, createdCount: true, fileName: true } },
          _count: { select: { sales: true } },
        },
        orderBy: { createdAt: 'asc' },
      });
      // 52. aşama: son 24 saatte kabul edilen / reddedilen gönderim sayıları.
      const counters = await sourceCounters(tx, sources.map((s) => s.id), new Date(Date.now() - 86_400_000));
      return sources.map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.kind,
        businessId: s.businessId,
        businessName: s.business.name,
        branchId: s.branchId,
        branchName: s.branch?.name ?? null,
        mapping: s.mapping,
        salesCount: s._count.sales,
        lastImport: s.imports[0] ?? null,
        apiKeys: s.apiKeys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, branchId: k.branchId, branchName: k.branch.name, lastUsedAt: k.lastUsedAt, createdAt: k.createdAt })),
        createdAt: s.createdAt,
        paused: !!s.pausedAt,
        pauseReason: s.pauseReason,
        today: counters.get(s.id) ?? null,
      }));
    });
  }

  create(access: Access, dto: CreateSourceDto) {
    if (!access.coversBusiness(PERM, dto.businessId)) throw new ForbiddenException('Bu işletmeye satış kaynağı ekleyemezsiniz.');
    if (dto.kind === 'API' && dto.branchId) throw new BadRequestException('Kasa bağlantısında şube, anahtar oluşturulurken seçilir.');
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: dto.businessId }, select: { archivedAt: true } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      if (dto.branchId) await this.assertBranch(tx, dto.businessId, dto.branchId);
      const source = await tx.salesSource.create({
        data: { accountId: access.accountId, businessId: dto.businessId, branchId: dto.branchId ?? null, name: dto.name.trim(), kind: dto.kind },
      });
      await audit(tx, this.actor(access), { action: 'sales.source_created', entityType: 'SALES_SOURCE', entityId: source.id, meta: { name: source.name, kind: source.kind } });
      return source;
    });
  }

  update(access: Access, id: string, dto: UpdateSourceDto) {
    return this.db.run(access, async (tx) => {
      const source = await this.loadSource(tx, access, id);
      if (source.archivedAt) throw new BadRequestException('Kapatılmış kaynak değiştirilemez.');
      const data: Prisma.SalesSourceUncheckedUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name.trim();
      if (dto.branchId !== undefined) {
        if (source.kind === 'API' && dto.branchId) throw new BadRequestException('Kasa bağlantısında şube, anahtar oluşturulurken seçilir.');
        if (dto.branchId) await this.assertBranch(tx, source.businessId, dto.branchId);
        data.branchId = dto.branchId;
      }
      if (dto.mapping !== undefined) {
        if (source.kind !== 'FILE') throw new BadRequestException('Sütun eşlemesi yalnızca dosya kaynağında kullanılır.');
        const mapping = parseMapping(dto.mapping);
        if (!mapping) throw new BadRequestException('Sütun eşlemesi geçersiz.');
        data.mapping = mapping as unknown as Prisma.InputJsonValue;
      }
      const updated = await tx.salesSource.update({ where: { id }, data });
      await audit(tx, this.actor(access), { action: 'sales.source_updated', entityType: 'SALES_SOURCE', entityId: id, meta: { fields: Object.keys(data) } });
      return updated;
    });
  }

  /** Kaynağı kapatır: anahtarları iptal edilir, gelmiş satışlar raporlarda kalır. */
  archive(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const source = await this.loadSource(tx, access, id);
      if (source.archivedAt) return { ok: true };
      const now = new Date();
      await tx.salesApiKey.updateMany({ where: { sourceId: id, revokedAt: null }, data: { revokedAt: now } });
      await tx.salesSource.update({ where: { id }, data: { archivedAt: now } });
      await audit(tx, this.actor(access), { action: 'sales.source_archived', entityType: 'SALES_SOURCE', entityId: id, meta: { name: source.name } });
      return { ok: true };
    });
  }

  /** Şube için kasa anahtarı üretir. Anahtarın kendisi yalnızca bu yanıtta görünür. */
  createKey(access: Access, sourceId: string, dto: CreateKeyDto) {
    return this.db.run(access, async (tx) => {
      const source = await this.loadSource(tx, access, sourceId);
      if (source.archivedAt) throw new BadRequestException('Kapatılmış kaynağa anahtar eklenemez.');
      if (source.kind !== 'API') throw new BadRequestException('Anahtar yalnızca kasa bağlantısı kaynağında oluşturulur.');
      await this.assertBranch(tx, source.businessId, dto.branchId);
      const key = newApiKey();
      const row = await tx.salesApiKey.create({
        data: {
          accountId: access.accountId,
          sourceId,
          branchId: dto.branchId,
          name: dto.name.trim(),
          prefix: key.slice(0, API_KEY_PREFIX.length + 6),
          keyHash: hashApiKey(key),
          createdById: access.userId,
        },
      });
      await audit(tx, this.actor(access), { action: 'sales.api_key_created', entityType: 'SALES_API_KEY', entityId: row.id, meta: { sourceId, branchId: dto.branchId, prefix: row.prefix } });
      return { id: row.id, name: row.name, prefix: row.prefix, branchId: row.branchId, createdAt: row.createdAt, key };
    });
  }

  revokeKey(access: Access, sourceId: string, keyId: string) {
    return this.db.run(access, async (tx) => {
      await this.loadSource(tx, access, sourceId);
      const key = await tx.salesApiKey.findUnique({ where: { id: keyId } });
      if (!key || key.sourceId !== sourceId) throw new NotFoundException('Anahtar bulunamadı.');
      if (!key.revokedAt) {
        await tx.salesApiKey.update({ where: { id: keyId }, data: { revokedAt: new Date() } });
        await audit(tx, this.actor(access), { action: 'sales.api_key_revoked', entityType: 'SALES_API_KEY', entityId: keyId, meta: { prefix: key.prefix } });
      }
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------------------
  // Dosya içe aktarma
  // ---------------------------------------------------------------------------

  /** Dosyayı eşlemeyle okur; veritabanına yazmaz. */
  private async readFile(tx: Tx, source: Awaited<ReturnType<SalesSourcesService['loadSource']>>, dto: FileRowsDto): Promise<{ mapping: SalesMapping; result: MapResult }> {
    if (source.archivedAt) throw new BadRequestException('Kapatılmış kaynağa satış aktarılamaz.');
    if (source.kind !== 'FILE') throw new BadRequestException('Dosya yalnızca dosya kaynağına aktarılır.');
    const problem = tableProblem(dto.rows);
    if (problem) throw new BadRequestException(problem);
    const mapping = parseMapping(dto.mapping ?? source.mapping);
    if (!mapping) throw new BadRequestException(dto.mapping ? 'Sütun eşlemesi geçersiz.' : 'Bu kaynak için önce sütun eşlemesi yapılmalı.');
    const rows = dto.rows as Cell[][];
    const headers = (rows[0] ?? []).map((h) => (h === null || h === undefined ? '' : String(h)));
    const problems = mappingProblems(mapping, headers, !!source.branchId);
    if (problems.length) throw new BadRequestException({ statusCode: 400, code: 'MAPPING_INVALID', message: problems[0], problems });
    const branches = await tx.branch.findMany({
      where: { businessId: source.businessId },
      select: { id: true, name: true, timezone: true, archivedAt: true },
    });
    const result = mapRows(rows, mapping, {
      fixedBranchId: source.branchId,
      branches: branches.map((b) => ({ id: b.id, name: b.name, timezone: b.timezone ?? source.business.timezone })),
    });
    return { mapping, result };
  }

  private summarize(result: MapResult, duplicateIds: Set<string>) {
    const fresh = result.sales.filter((s) => !duplicateIds.has(s.externalId));
    const times = fresh.map((s) => s.soldAt.getTime());
    const net = fresh.filter((s) => s.status === 'COMPLETED').reduce((sum, s) => sum + (s.type === 'RETURN' ? -s.total : s.total), 0);
    return {
      rowCount: result.rowCount,
      receiptCount: result.sales.length,
      newCount: fresh.length,
      duplicateCount: result.sales.length - fresh.length,
      errorCount: result.errors.length,
      errors: result.errors,
      firstSoldAt: times.length ? new Date(Math.min(...times)) : null,
      lastSoldAt: times.length ? new Date(Math.max(...times)) : null,
      netTotal: net,
      cancelledCount: fresh.filter((s) => s.status === 'CANCELLED').length,
      returnCount: fresh.filter((s) => s.type === 'RETURN').length,
    };
  }

  preview(access: Access, sourceId: string, dto: FileRowsDto) {
    return this.db.run(access, async (tx) => {
      const source = await this.loadSource(tx, access, sourceId);
      const { mapping, result } = await this.readFile(tx, source, dto);
      const existing = await existingIds(tx, sourceId, result.sales.map((s) => s.externalId));
      const branchNames = new Map((await tx.branch.findMany({ where: { businessId: source.businessId }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      return {
        mapping,
        ...this.summarize(result, new Set(existing.keys())),
        sample: result.sales.slice(0, PREVIEW_SALES).map((s) => ({
          row: s.row,
          externalId: s.externalId,
          branchName: branchNames.get(s.branchId) ?? '',
          soldAt: s.soldAt,
          type: s.type,
          status: s.status,
          total: s.total,
          itemCount: s.items.length,
          payment: s.payments[0]?.label ?? null,
          paymentMethod: s.payments[0]?.method ?? null,
          duplicate: existing.has(s.externalId),
        })),
      };
    });
  }

  /** İçe aktarır; verilen eşleme kaynağa kaydedilir. Aynı fiş no atlanır. */
  import(access: Access, sourceId: string, dto: FileRowsDto) {
    return this.db.run(
      access,
      async (tx) => {
        const source = await this.loadSource(tx, access, sourceId);
        const { mapping, result } = await this.readFile(tx, source, dto);
        // Fiş yazan işlem de kaynağın satırını eşleme kilidinden sonra günceller; aynı sıra.
        await lockMappings(tx, sourceId);
        if (dto.mapping) await tx.salesSource.update({ where: { id: sourceId }, data: { mapping: mapping as unknown as Prisma.InputJsonValue } });
        const imp = await tx.salesImport.create({
          data: { accountId: access.accountId, sourceId, fileName: dto.fileName.slice(0, 200), rowCount: result.rowCount, createdCount: 0, duplicateCount: 0, errorCount: result.errors.length, errors: result.errors as unknown as Prisma.InputJsonValue, createdById: access.userId },
        });
        const written = await insertNew(
          tx,
          { accountId: access.accountId, businessId: source.businessId, sourceId, importId: imp.id, currency: source.business.currency },
          result.sales,
        );
        const summary = this.summarize(result, new Set(written.duplicates.map((d) => d.externalId)));
        await tx.salesImport.update({ where: { id: imp.id }, data: { createdCount: written.created, duplicateCount: written.duplicates.length } });
        await audit(tx, this.actor(access), {
          action: 'sales.imported',
          entityType: 'SALES_IMPORT',
          entityId: imp.id,
          meta: { sourceId, fileName: imp.fileName, created: written.created, duplicates: written.duplicates.length, errors: result.errors.length },
        });
        return { importId: imp.id, ...summary, createdCount: written.created };
      },
      { timeoutMs: IMPORT_TIMEOUT_MS },
    );
  }

  imports(access: Access, sourceId: string) {
    return this.db.run(access, async (tx) => {
      await this.loadSource(tx, access, sourceId);
      return tx.salesImport.findMany({
        where: { sourceId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { id: true, fileName: true, rowCount: true, createdCount: true, duplicateCount: true, errorCount: true, errors: true, undoneAt: true, createdAt: true },
      });
    });
  }

  /** İçe aktarımı geri alır: o dosyayla gelen satışlar silinir. */
  undoImport(access: Access, importId: string) {
    return this.db.run(
      access,
      async (tx) => {
        const imp = await tx.salesImport.findUnique({ where: { id: importId } });
        if (!imp) throw new NotFoundException('İçe aktarma bulunamadı.');
        await this.loadSource(tx, access, imp.sourceId);
        if (imp.undoneAt) return { removed: 0 };
        if (hasSalesHooks()) {
          const doomed = await tx.sale.findMany({ where: { importId }, select: { id: true } });
          await runSalesBeforeDelete(tx, access.accountId, doomed.map((d) => d.id));
        }
        const removed = await tx.sale.deleteMany({ where: { importId } });
        await tx.salesImport.update({ where: { id: importId }, data: { undoneAt: new Date() } });
        await audit(tx, this.actor(access), { action: 'sales.import_undone', entityType: 'SALES_IMPORT', entityId: importId, meta: { fileName: imp.fileName, removed: removed.count } });
        return { removed: removed.count };
      },
      { timeoutMs: IMPORT_TIMEOUT_MS },
    );
  }
}
