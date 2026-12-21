/**
 * Yerel kasa ajanı ve bağlantı olay günlüğü (52. aşama).
 *
 * - Olay günlüğü: kaynağa gelen her gönderim, çekme ve ajan kalp atışı;
 *   süzgeçli liste, ret nedenleri, arıza kılavuzu.
 * - Kaynak duraklatma: duraklatılmış kaynağa gelen gönderim 423 ile
 *   reddedilir (ajan veriyi kuyrukta bekletir), çekme yapılmaz.
 * - Yerel ajan: kurulum (kaynak + şube anahtarı + yapılandırma dosyası),
 *   indirme paketi, çalışan ajanların durumu.
 *
 * Yetki: POS_HUB_MANAGE (kaynağın şubesi ya da işletmesi kapsamında),
 * Satış ve kasa modülü açık olmalı.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve as resolvePath, sep } from 'node:path';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { apiPublicUrl } from '../billing/billing.service';
import { PrismaService, Tx } from '../db/prisma.service';
import { moduleDisabled } from '../modules/errors';
import { parseMapping } from '../sales/mapping';
import { API_KEY_PREFIX, hashApiKey, newApiKey } from '../sales/sources.service';
import { AgentSetupDto, SourceEventsQueryDto } from './agent.dto';
import { AgentStatus, agentStatus } from './agent-status';
import { closeAgentFaults, FAULT_CLOSE_LABEL, FaultCloseReason, faultMinutes, summarizeFaults } from './agent-faults';
import { errorGuide, guideFor } from './error-guide';
import { coversSource } from './pos-hub.service';
import { syncStateOf } from './sync-state';
import { buildZip, ZipEntry } from './zip';
import { tmsg } from '../i18n/msg';

const PERM = 'POS_HUB_MANAGE';
/** Ajanla kurulan kaynakta varsayılan eşikler (dakika). */
const AGENT_STALE_DEFAULT = 60;
const AGENT_DOWN_DEFAULT = 240;
const AGENT_SOURCE_NAME = 'Yerel kasa ajanı';
const MAX_RANGE_DAYS = 92;

/** Ajan programının dosyaları (paket): `KASA_AJANI_DIR` ya da depo içindeki apps/kasa-ajani. */
export function agentDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.KASA_AJANI_DIR ? resolvePath(env.KASA_AJANI_DIR) : resolvePath(process.cwd(), '..', 'kasa-ajani');
}

const SKIP = new Set(['node_modules', 'test', '.git', 'veri', 'durum']);

export function agentFiles(dir = agentDir()): ZipEntry[] {
  if (!existsSync(dir)) return [];
  const out: ZipEntry[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      if (SKIP.has(name) || name.startsWith('.')) continue;
      const full = join(d, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.size < 1_000_000) out.push({ name: `kasa-ajani/${relative(dir, full).split(sep).join('/')}`, data: readFileSync(full) });
    }
  };
  walk(dir);
  return out;
}

function decodeCursor(c?: string): { at: Date; id: string } | null {
  if (!c) return null;
  const [at, id] = Buffer.from(c, 'base64url').toString('utf8').split('|');
  const d = new Date(at);
  if (!id || Number.isNaN(d.getTime())) throw new BadRequestException('Geçersiz sayfa imleci.');
  return { at: d, id };
}

const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`, 'utf8').toString('base64url');

@Injectable()
export class PosAgentsService {
  constructor(private readonly db: PrismaService) {}

  private requireSales(access: Access) {
    if (!access.moduleEnabled('SALES')) throw moduleDisabled('SALES');
  }

  private async visibleSources(tx: Tx, access: Access, includeArchived = false) {
    const visible = access.visibleBusinessIds(PERM);
    if (visible === null) throw new ForbiddenException('Kasa bağlantı merkezini görme yetkiniz yok.');
    const rows = await tx.salesSource.findMany({
      where: { ...(includeArchived ? {} : { archivedAt: null }), ...(visible === 'ALL' ? {} : { businessId: { in: visible } }) },
      select: { id: true, name: true, kind: true, businessId: true, branchId: true, archivedAt: true, branch: { select: { name: true } } },
    });
    return rows.filter((s) => coversSource(access, s));
  }

  private async loadSource(tx: Tx, access: Access, id: string) {
    const s = await tx.salesSource.findUnique({ where: { id }, include: { branch: { select: { name: true } } } });
    if (!s || s.archivedAt) throw new NotFoundException('Satış kaynağı bulunamadı.');
    if (!coversSource(access, s)) throw new ForbiddenException('Bu kaynağın kasa bağlantısını yönetemezsiniz.');
    return s;
  }

  guide() {
    return errorGuide();
  }

  // -------------------------------------------------------------------------
  // Olay günlüğü
  // -------------------------------------------------------------------------

  events(access: Access, q: SourceEventsQueryDto) {
    this.requireSales(access);
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 7 * 86_400_000);
    if (from > to) throw new BadRequestException('Başlangıç, bitişten sonra olamaz.');
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000) {
      throw new BadRequestException(tmsg('Olay günlüğünde en çok {gun} günlük aralık seçilebilir; kayıtlar 90 gün tutulur.', { gun: MAX_RANGE_DAYS }));
    }
    const limit = q.limit ?? 100;
    const cursor = decodeCursor(q.cursor);
    return this.db.run(access, async (tx) => {
      const sources = await this.visibleSources(tx, access, true);
      let ids = sources.map((s) => s.id);
      if (q.sourceId) ids = ids.filter((id) => id === q.sourceId);
      const names = new Map(sources.map((s) => [s.id, s]));
      const empty = { items: [], nextCursor: null, totals: { accepted: 0, rejected: 0, dryRun: 0, heartbeat: 0 }, reasons: [], from, to };
      if (!ids.length) return empty;
      const base: Prisma.SalesSourceEventWhereInput = {
        sourceId: { in: ids },
        createdAt: { gte: from, lte: to },
        ...(q.branchId ? { branchId: q.branchId } : {}),
        ...(q.kind ? { kind: q.kind as Prisma.EnumSalesSourceEventKindFilter['equals'] } : {}),
        ...(q.errorCode ? { errorCode: q.errorCode } : {}),
      };
      const where: Prisma.SalesSourceEventWhereInput = {
        ...base,
        ...(q.outcome ? { outcome: q.outcome as Prisma.EnumSalesSourceEventOutcomeFilter['equals'] } : {}),
        ...(cursor ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {}),
      };
      const rows = await tx.salesSourceEvent.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1 });
      const more = rows.length > limit;
      const page = more ? rows.slice(0, limit) : rows;
      const grouped = await tx.salesSourceEvent.groupBy({ by: ['outcome', 'kind'], where: base, _count: { _all: true } });
      const totals = { accepted: 0, rejected: 0, dryRun: 0, heartbeat: 0 };
      for (const g of grouped) {
        if (g.kind === 'HEARTBEAT') totals.heartbeat += g._count._all;
        else if (g.outcome === 'ACCEPTED') totals.accepted += g._count._all;
        else if (g.outcome === 'REJECTED') totals.rejected += g._count._all;
        else totals.dryRun += g._count._all;
      }
      const reasonRows = await tx.salesSourceEvent.groupBy({
        by: ['errorCode'],
        where: { ...base, outcome: 'REJECTED' },
        _count: { _all: true },
        _max: { createdAt: true },
      });
      const branchIds = [...new Set(page.map((r) => r.branchId).filter((b): b is string => !!b))];
      const branches = new Map((await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      const agentIds = [...new Set(page.map((r) => r.agentId).filter((a): a is string => !!a))];
      const agents = new Map((await tx.posAgent.findMany({ where: { id: { in: agentIds } }, select: { id: true, name: true } })).map((a) => [a.id, a.name]));
      return {
        items: page.map((r) => ({
          id: r.id,
          at: r.createdAt,
          sourceId: r.sourceId,
          sourceName: names.get(r.sourceId)?.name ?? '',
          sourceKind: names.get(r.sourceId)?.kind ?? null,
          branchId: r.branchId,
          branchName: r.branchId ? (branches.get(r.branchId) ?? null) : null,
          kind: r.kind,
          outcome: r.outcome,
          rowCount: r.rowCount,
          createdCount: r.createdCount,
          updatedCount: r.updatedCount,
          errorCode: r.errorCode,
          message: r.message,
          httpStatus: r.httpStatus,
          durationMs: r.durationMs,
          keyPrefix: r.keyPrefix,
          agentId: r.agentId,
          agentName: r.agentId ? (agents.get(r.agentId) ?? null) : null,
          guideTitle: guideFor(r.errorCode)?.title ?? null,
        })),
        nextCursor: more ? encodeCursor(page[page.length - 1].createdAt, page[page.length - 1].id) : null,
        totals,
        reasons: reasonRows
          .map((r) => ({ code: r.errorCode ?? 'SERVER_ERROR', count: r._count._all, lastAt: r._max.createdAt, title: guideFor(r.errorCode)?.title ?? r.errorCode ?? '' }))
          .sort((a, b) => b.count - a.count),
        from,
        to,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Duraklatma
  // -------------------------------------------------------------------------

  pause(access: Access, id: string, reason?: string) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const s = await this.loadSource(tx, access, id);
      if (s.kind === 'FILE') throw new BadRequestException('Dosya kaynağı duraklatılmaz; dosya yüklemeyi bırakmanız yeter.');
      if (s.pausedAt) return { ok: true, pausedAt: s.pausedAt };
      const now = new Date();
      const st = syncStateOf(s.syncState);
      await tx.salesSource.update({
        where: { id },
        data: {
          pausedAt: now,
          pauseReason: reason?.trim() || null,
          ...(s.kind === 'PULL' ? { syncState: { ...st, paused: true } as unknown as Prisma.InputJsonValue } : {}),
        },
      });
      await audit(tx, access, { action: 'pos.source_paused', entityType: 'SALES_SOURCE', entityId: id, meta: { name: s.name, reason: reason?.trim() || null } });
      return { ok: true, pausedAt: now };
    });
  }

  resume(access: Access, id: string) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const s = await this.loadSource(tx, access, id);
      if (!s.pausedAt) return { ok: true };
      const st = syncStateOf(s.syncState);
      await tx.salesSource.update({
        where: { id },
        data: {
          pausedAt: null,
          pauseReason: null,
          // Duraklatma süresinde gelmeyen veri "gecikti" sayılmasın diye eşik sayacı baştan başlar.
          staleNotifiedAt: null,
          downNotifiedAt: null,
          ...(s.kind === 'PULL' ? { syncState: { ...st, paused: false } as unknown as Prisma.InputJsonValue, nextSyncAt: new Date() } : {}),
        },
      });
      await audit(tx, access, { action: 'pos.source_resumed', entityType: 'SALES_SOURCE', entityId: id, meta: { name: s.name, pausedMinutes: Math.round((Date.now() - s.pausedAt.getTime()) / 60_000) } });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Yerel ajan
  // -------------------------------------------------------------------------

  agents(access: Access, sourceId?: string, now = new Date()) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const sources = await this.visibleSources(tx, access);
      const ids = sources.filter((s) => !sourceId || s.id === sourceId).map((s) => s.id);
      const byId = new Map(sources.map((s) => [s.id, s]));
      const rows = ids.length
        ? await tx.posAgent.findMany({
            where: { sourceId: { in: ids } },
            include: { key: { select: { name: true, prefix: true, revokedAt: true, branch: { select: { name: true } } } } },
            orderBy: [{ lastHeartbeatAt: 'desc' }, { createdAt: 'desc' }],
          })
        : [];
      const paused = new Set((await tx.salesSource.findMany({ where: { id: { in: ids }, pausedAt: { not: null } }, select: { id: true } })).map((s) => s.id));
      return rows.map((a) => ({
        id: a.id,
        name: a.name,
        sourceId: a.sourceId,
        sourceName: byId.get(a.sourceId)?.name ?? '',
        sourcePaused: paused.has(a.sourceId),
        branchId: a.branchId,
        branchName: a.key.branch.name,
        keyName: a.key.name,
        keyPrefix: a.key.prefix,
        keyRevoked: !!a.key.revokedAt,
        version: a.version,
        hostname: a.hostname,
        platform: a.platform,
        adapter: a.adapter,
        lastHeartbeatAt: a.lastHeartbeatAt,
        lastReadAt: a.lastReadAt,
        lastSentAt: a.lastSentAt,
        queueLength: a.queueLength,
        lastError: a.lastError,
        details: a.details,
        status: a.key.revokedAt ? ('DOWN' as AgentStatus) : agentStatus(a.lastHeartbeatAt, now),
        createdAt: a.createdAt,
      }));
    });
  }

  /**
   * u-merkez F12: ajan arıza kayıtları ve şube bazında özet. Varsayılan son 90 gün.
   */
  faults(access: Access, q: { from?: string; to?: string; branchId?: string }, now = new Date()) {
    this.requireSales(access);
    const to = q.to ? new Date(q.to) : now;
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 90 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new BadRequestException('Tarih geçersiz.');
    if (from > to) throw new BadRequestException('Başlangıç, bitişten sonra olamaz.');
    if (to.getTime() - from.getTime() > 366 * 86_400_000) throw new BadRequestException('Arıza özetinde en çok bir yıllık aralık seçilebilir.');
    return this.db.run(access, async (tx) => {
      const sources = await this.visibleSources(tx, access, true);
      const ids = sources.map((s) => s.id);
      const rows = ids.length
        ? await tx.posAgentFault.findMany({
            where: {
              sourceId: { in: ids },
              ...(q.branchId ? { branchId: q.branchId } : {}),
              // Aralıkla kesişen arızalar: aralık bitmeden başlamış, aralık başlamadan kapanmamış.
              downSince: { lte: to },
              OR: [{ closedAt: null }, { closedAt: { gte: from } }],
            },
            orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }],
            take: 500,
          })
        : [];
      const branchIds = [...new Set(rows.map((r) => r.branchId))];
      const names = new Map((await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      const sourceNames = new Map(sources.map((s) => [s.id, s.name]));
      return {
        from,
        to,
        items: rows.map((r) => ({
          id: r.id,
          branchId: r.branchId,
          branchName: names.get(r.branchId) ?? '',
          sourceId: r.sourceId,
          sourceName: sourceNames.get(r.sourceId) ?? '',
          agentId: r.agentId,
          agentName: r.agentName,
          hostname: r.hostname,
          downSince: r.downSince,
          detectedAt: r.detectedAt,
          closedAt: r.closedAt,
          closeReason: r.closeReason,
          closeLabel: r.closeReason ? FAULT_CLOSE_LABEL[r.closeReason as FaultCloseReason] ?? r.closeReason : null,
          minutes: faultMinutes(r, now),
          lastError: r.lastError,
        })),
        branches: summarizeFaults(rows, now).map((b) => ({ ...b, branchName: names.get(b.branchId) ?? '' })),
      };
    });
  }

  removeAgent(access: Access, id: string) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const a = await tx.posAgent.findUnique({ where: { id } });
      if (!a) throw new NotFoundException('Ajan bulunamadı.');
      await this.loadSource(tx, access, a.sourceId);
      await closeAgentFaults(tx, id, new Date(), 'REMOVED');
      await tx.posAgent.delete({ where: { id } });
      await audit(tx, access, { action: 'pos.agent_removed', entityType: 'POS_AGENT', entityId: id, meta: { name: a.name, hostname: a.hostname } });
      return { ok: true };
    });
  }

  /**
   * Ajan kurulumu: kasa bağlantısı (API) kaynağını bulur ya da açar, şube
   * için yeni bir kasa anahtarı üretir ve ajanın yapılandırma dosyasını
   * döner. Anahtar yalnızca bu yanıtta görünür.
   */
  setup(access: Access, dto: AgentSetupDto) {
    this.requireSales(access);
    if (!access.coversBranch(PERM, { id: dto.branchId, businessId: dto.businessId })) throw new ForbiddenException('Bu şubeye yerel ajan kuramazsınız.');
    if (dto.adapter === 'klasor' && !dto.folder?.trim()) throw new BadRequestException('Klasör adaptöründe kasanın dışa verdiği klasörün yolu gerekli.');
    const format = dto.format ?? 'json';
    return this.db.run(access, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: dto.branchId }, select: { id: true, name: true, businessId: true, archivedAt: true, business: { select: { name: true, archivedAt: true } } } });
      if (!branch || branch.businessId !== dto.businessId) throw new BadRequestException('Şube bu işletmeye ait değil.');
      if (branch.archivedAt || branch.business.archivedAt) throw new BadRequestException('Arşivlenmiş şubeye ajan kurulamaz.');

      let mapping: Prisma.InputJsonValue | undefined;
      if (dto.adapter === 'klasor' && format === 'csv') {
        if (!dto.mappingFromSourceId) throw new BadRequestException('CSV dosyaları için sütun eşlemesini alacağınız dosya kaynağını seçin.');
        const from = await tx.salesSource.findUnique({ where: { id: dto.mappingFromSourceId }, select: { businessId: true, kind: true, mapping: true, archivedAt: true } });
        if (!from || from.businessId !== dto.businessId || from.kind !== 'FILE') throw new BadRequestException('Eşleme yalnızca aynı işletmenin dosya kaynağından alınabilir.');
        const parsed = parseMapping(from.mapping);
        if (!parsed) throw new BadRequestException('Seçilen dosya kaynağında kayıtlı sütun eşlemesi yok. Önce bir dosya yükleyip eşlemeyi kaydedin.');
        mapping = parsed as unknown as Prisma.InputJsonValue;
      }

      let source = dto.sourceId
        ? await tx.salesSource.findUnique({ where: { id: dto.sourceId } })
        : await tx.salesSource.findFirst({ where: { businessId: dto.businessId, kind: 'API', name: AGENT_SOURCE_NAME, archivedAt: null }, orderBy: { createdAt: 'asc' } });
      if (dto.sourceId) {
        if (!source || source.archivedAt || source.businessId !== dto.businessId) throw new NotFoundException('Satış kaynağı bulunamadı.');
        if (source.kind !== 'API') throw new BadRequestException('Yerel ajan yalnızca kasa bağlantısı (gönderme) kaynağına bağlanır.');
      }
      let created = false;
      if (!source) {
        source = await tx.salesSource.create({
          data: {
            accountId: access.accountId,
            businessId: dto.businessId,
            name: AGENT_SOURCE_NAME,
            kind: 'API',
            staleAfterMinutes: AGENT_STALE_DEFAULT,
            downAfterMinutes: AGENT_DOWN_DEFAULT,
            ...(mapping ? { mapping } : {}),
          },
        });
        created = true;
        await audit(tx, access, { action: 'sales.source_created', entityType: 'SALES_SOURCE', entityId: source.id, meta: { name: source.name, kind: 'API', via: 'agent_setup' } });
      } else {
        const data: Prisma.SalesSourceUncheckedUpdateInput = {};
        if (mapping) data.mapping = mapping;
        if (source.staleAfterMinutes === null) data.staleAfterMinutes = AGENT_STALE_DEFAULT;
        if (source.downAfterMinutes === null) data.downAfterMinutes = AGENT_DOWN_DEFAULT;
        if (Object.keys(data).length) source = await tx.salesSource.update({ where: { id: source.id }, data });
      }

      const key = newApiKey();
      const keyName = (dto.name?.trim() || `Yerel ajan: ${branch.name}`).slice(0, 80);
      const row = await tx.salesApiKey.create({
        data: {
          accountId: access.accountId,
          sourceId: source.id,
          branchId: branch.id,
          name: keyName,
          prefix: key.slice(0, API_KEY_PREFIX.length + 6),
          keyHash: hashApiKey(key),
          createdById: access.userId,
        },
      });
      await audit(tx, access, { action: 'sales.api_key_created', entityType: 'SALES_API_KEY', entityId: row.id, meta: { sourceId: source.id, branchId: branch.id, prefix: row.prefix, via: 'agent_setup' } });
      await audit(tx, access, { action: 'pos.agent_setup', entityType: 'SALES_SOURCE', entityId: source.id, meta: { branchId: branch.id, adapter: dto.adapter, format, keyPrefix: row.prefix } });

      const config = {
        surum: 1,
        sunucu: apiPublicUrl(),
        anahtar: key,
        isletme: branch.business.name,
        sube: { id: branch.id, ad: branch.name },
        kaynak: { id: source.id, ad: source.name },
        ad: keyName,
        adaptor: dto.adapter,
        ...(dto.adapter === 'klasor'
          ? {
              klasor: {
                yol: dto.folder!.trim(),
                bicim: format,
                desen: format === 'csv' ? '*.csv' : '*.json',
                islenenler: 'tasi',
              },
            }
          : { ornek: { fisPerTur: 3 } }),
        zamanlama: { okumaSaniye: 60, kalpAtisiSaniye: 60 },
        kuyruk: { enFazlaDosya: 5000 },
      };
      return {
        sourceId: source.id,
        sourceName: source.name,
        sourceCreated: created,
        keyId: row.id,
        keyPrefix: row.prefix,
        fileName: 'kasa-ajani.json',
        config,
      };
    });
  }

  /** Ajan programının indirme paketi (yapılandırma ve anahtar içermez). */
  package(access: Access) {
    this.requireSales(access);
    if (!access.has(PERM)) throw new ForbiddenException('Kasa bağlantı merkezini görme yetkiniz yok.');
    const files = agentFiles();
    if (!files.length) throw new NotFoundException('Ajan paketi bu sunucuda bulunamadı (KASA_AJANI_DIR).');
    return buildZip(files);
  }
}
