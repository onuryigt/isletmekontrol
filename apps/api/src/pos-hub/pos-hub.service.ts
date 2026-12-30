/**
 * Kasa bağlantı merkezi (34. aşama): kaynakların durumu, kasa firmasından
 * çekme bağlantıları, eşlemeler, ürün kategorileri, gün sonu (Z) raporları
 * ve tutarı hatalı fişler.
 *
 * Yetki: POS_HUB_MANAGE (hesap, işletme ya da şube kapsamı). Şubeye bağlı
 * kaynak o şubeyi kapsayan kişiye, şubesiz kaynak (işletmenin tamamı)
 * yalnızca işletmeyi kapsayan kişiye görünür. Satış ve kasa modülü de açık
 * olmalı.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PosMappingKind, Prisma, SalesSource } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { addDays, localClock, recordedDayShift, zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { moduleDisabled } from '../modules/errors';
import { normKey } from '../sales/parse';
import { categoryKeyOf, paymentKeyOf, PAYMENT_LABEL, productKeyOf, rateText, taxKeyOf } from '../sales/normalized';
import { adapterList, getAdapter } from './adapters';
import { agentStatus, sourceCounters } from './agent-status';
import { AdapterError } from './adapters/types';
import {
  CreateCategoryDto,
  CreateConnectionDto,
  DayCloseQueryDto,
  FlaggedQueryDto,
  MappingListQueryDto,
  SaveDayCloseDto,
  TestConnectionDto,
  UpdateCategoryDto,
  UpdateMappingDto,
  UpdatePosSourceDto,
} from './pos-hub.dto';
import { dayCloseStatus, ISSUE_LABEL, receiptIssues, ReceiptIssue } from './reconcile';
import { discover, lockMappings, MAPPING_KINDS, resolve } from './resolve';
import { openConnectionSecret, sealConnectionSecret } from './secret';
import { syncStateOf } from './sync-state';
import { dayReopened } from '../pos/drawer/day-parts';
import { tmsg } from '../i18n/msg';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const PERM = 'POS_HUB_MANAGE';
const LONG_MS = 120_000;
const MAX_RANGE_DAYS = 62;
const MAX_FLAGGED = 200;
const RESCAN_BATCH = 2000;
const RESCAN_MAX_ROWS = 200_000;
/** Çekme kaynağında varsayılan tazelik sınırı (dakika). */
export const DEFAULT_PULL_STALE_MINUTES = 180;

export const KIND_LABEL: Record<PosMappingKind, string> = {
  PRODUCT: 'Ürün',
  CATEGORY: 'Kategori',
  TAX: 'KDV',
  PAYMENT: 'Ödeme',
  STAFF: 'Garson / kasiyer',
};

/** Eşleme türünde kullanılmayan alan iletisi (`KIND_LABEL` + " eşlemesinde bu alan kullanılmaz."). */
const FIELD_NOT_USED: Record<PosMappingKind, string> = {
  PRODUCT: tmsg('Ürün eşlemesinde bu alan kullanılmaz.'),
  CATEGORY: tmsg('Kategori eşlemesinde bu alan kullanılmaz.'),
  TAX: tmsg('KDV eşlemesinde bu alan kullanılmaz.'),
  PAYMENT: tmsg('Ödeme eşlemesinde bu alan kullanılmaz.'),
  STAFF: tmsg('Garson / kasiyer eşlemesinde bu alan kullanılmaz.'),
};

type SourceWithNames = SalesSource & { business: { name: string; timezone: string }; branch: { name: string; timezone: string | null } | null };

export function adapterErrorToHttp(e: unknown): never {
  if (e instanceof AdapterError) throw new BadRequestException({ statusCode: 400, code: `POS_${e.code}`, message: e.message });
  if (e instanceof Error && /POS_SECRET_KEY|JWT_SECRET/.test(e.message)) {
    throw new BadRequestException('Sunucuda bağlantı bilgisini şifreleyecek anahtar tanımlı değil (POS_SECRET_KEY).');
  }
  throw e;
}

/** Kaynağın şubesi varsa şube, yoksa işletme kapsamı. */
export function coversSource(access: Access, s: { businessId: string; branchId: string | null }): boolean {
  return s.branchId ? access.coversBranch(PERM, { id: s.branchId, businessId: s.businessId }) : access.coversBusiness(PERM, s.businessId);
}

function day(value: string, invalid: string): string {
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw new BadRequestException(invalid);
  return value;
}

function range(from: string, to: string): { from: string; to: string } {
  day(from, tmsg('Başlangıç geçersiz.'));
  day(to, tmsg('Bitiş geçersiz.'));
  if (to < from) throw new BadRequestException('Bitiş başlangıçtan önce olamaz.');
  if (Date.parse(to) - Date.parse(from) > MAX_RANGE_DAYS * 86_400_000) throw new BadRequestException(tmsg('En fazla {gun} günlük aralık seçilebilir.', { gun: MAX_RANGE_DAYS }));
  return { from, to };
}

const toTl = (k: number | null | undefined) => (k === null || k === undefined ? null : Math.round(k) / 100);
const kurus = (tl: number) => Math.round(tl * 100);

/** Kasanın saati birkaç dakika ileride olabilir: gece yarısına az kala gelen rapor geri çevrilmez. */
const CLOCK_LEAD_MS = 15 * 60_000;
/** Gün sonu raporunun taşıyabileceği en ileri tarih: şubenin takvim günü. */
export const lastCloseDay = (timeZone: string, now = new Date()) => localClock(new Date(now.getTime() + CLOCK_LEAD_MS), timeZone).day;

/** Şube iş günü kayması: kesim saati, yoksa gece yarısını geçen kapanış saati (`recordedDayShift`). */
async function branchDay(tx: Tx, branchId: string) {
  const b = await tx.branch.findUnique({
    where: { id: branchId },
    select: { id: true, name: true, businessId: true, timezone: true, dayCutoffHour: true, archivedAt: true, business: { select: { timezone: true } }, salesTarget: { select: { openHour: true, closeHour: true } } },
  });
  if (!b) return null;
  return {
    ...b,
    tz: b.timezone ?? b.business.timezone,
    shift: recordedDayShift(b.dayCutoffHour, b.salesTarget),
  };
}

/**
 * Şubenin kayıtlı iş günündeki fiş toplamı (satış − iade, iptaller hariç);
 * isteğe bağlı tek kaynak. Z raporu alınan parayı gösterir: ciro dışı tutar
 * burada düşülmez.
 */
export async function netForDay(tx: Tx, branchId: string, businessDate: string, sourceId: string | null) {
  const rows = await tx.$queryRaw<{ gross: number; returns: number; receipts: number }[]>(Prisma.sql`
    SELECT
      COALESCE(SUM(total) FILTER (WHERE status = 'COMPLETED' AND type = 'SALE'), 0)::float8 AS gross,
      COALESCE(SUM(total) FILTER (WHERE status = 'COMPLETED' AND type = 'RETURN'), 0)::float8 AS returns,
      COUNT(*) FILTER (WHERE status = 'COMPLETED' AND type = 'SALE')::int AS receipts
    FROM sales
    WHERE branch_id = ${branchId}::uuid AND business_date = ${businessDate}::date
      ${sourceId ? Prisma.sql`AND source_id = ${sourceId}::uuid` : Prisma.empty}`);
  const r = rows[0] ?? { gross: 0, returns: 0, receipts: 0 };
  return { net: Math.round(Number(r.gross) - Number(r.returns)), receipts: Number(r.receipts) };
}

export interface DayCloseInput {
  accountId: string;
  businessId: string;
  branchId: string;
  sourceId: string | null;
  businessDate: string;
  zNo: string | null;
  total: number;
  receiptCount: number | null;
  cashTotal: number | null;
  cardTotal: number | null;
  origin: 'MANUAL' | 'PUSH' | 'PULL';
  note?: string | null;
  enteredById?: string | null;
  enteredByName?: string | null;
}

/**
 * Yeniden açılan günde her bölümün Z'si ötekinden düşülerek bulunur; elle değişirse sonraki gün sonu yanlış çıkar.
 * Kasa kilidi alınır: gün o sırada yeniden açılıyor olabilir.
 */
async function assertNotDayPart(tx: Tx, branchId: string, date: Date, dayCloseId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-kasa:' + branchId},0))`;
  const days = await tx.posDrawerDay.findMany({ where: { branchId, businessDate: date }, select: { dayCloseId: true, reopenedAt: true } });
  if (days.some((d) => d.dayCloseId === dayCloseId) && (days.length > 1 || days.some((d) => d.reopenedAt))) {
    throw new ConflictException({ statusCode: 409, code: 'DAY_CLOSE_PART', message: tmsg('Bu gün yeniden açıldı ve gün sonları satış ekranında bölüm bölüm alındı. Bölümlerin kaydı elle değiştirilemez.') });
  }
}

/** Aynı şube, gün, kaynak ve Z no için tek kayıt: varsa günceller. */
export async function upsertDayClose(tx: Tx, z: DayCloseInput) {
  const date = new Date(`${z.businessDate}T00:00:00.000Z`);
  const existing = await tx.posDayClose.findFirst({
    where: { branchId: z.branchId, businessDate: date, sourceId: z.sourceId, zNo: z.zNo },
  });
  const data = {
    total: z.total,
    receiptCount: z.receiptCount,
    cashTotal: z.cashTotal,
    cardTotal: z.cardTotal,
    origin: z.origin,
    note: z.note ?? null,
    enteredById: z.enteredById ?? null,
    enteredByName: z.enteredByName ?? null,
  };
  if (existing) {
    if (z.origin === 'MANUAL') await assertNotDayPart(tx, z.branchId, date, existing.id);
    // Değişen rapor yeniden kontrol edilir; aynısı tekrar geldiyse dokunulmaz.
    const same =
      existing.total === z.total && existing.receiptCount === z.receiptCount && existing.cashTotal === z.cashTotal && existing.cardTotal === z.cardTotal;
    if (same && z.origin !== 'MANUAL') return existing;
    return tx.posDayClose.update({ where: { id: existing.id }, data: { ...data, ...(same ? {} : { notifiedAt: null }) } });
  }
  return tx.posDayClose.create({
    data: { accountId: z.accountId, businessId: z.businessId, branchId: z.branchId, sourceId: z.sourceId, businessDate: date, zNo: z.zNo, ...data },
  });
}

@Injectable()
export class PosHubService {
  constructor(private readonly db: PrismaService) {}

  private requireSales(access: Access) {
    if (!access.moduleEnabled('SALES')) throw moduleDisabled('SALES');
  }

  private async loadSource(tx: Tx, access: Access, id: string): Promise<SourceWithNames> {
    const s = await tx.salesSource.findUnique({
      where: { id },
      include: { business: { select: { name: true, timezone: true } }, branch: { select: { name: true, timezone: true } } },
    });
    if (!s || s.archivedAt) throw new NotFoundException('Satış kaynağı bulunamadı.');
    if (!coversSource(access, s)) throw new ForbiddenException('Bu kaynağın kasa bağlantısını yönetemezsiniz.');
    return s;
  }

  // -------------------------------------------------------------------------
  // Kaynaklar ve durum
  // -------------------------------------------------------------------------

  overview(access: Access, now = new Date()) {
    this.requireSales(access);
    const visible = access.visibleBusinessIds(PERM);
    if (visible === null) throw new ForbiddenException('Kasa bağlantı merkezini görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const sources = (
        await tx.salesSource.findMany({
          where: { archivedAt: null, ...(visible === 'ALL' ? {} : { businessId: { in: visible } }) },
          include: { business: { select: { name: true, timezone: true } }, branch: { select: { name: true, timezone: true } }, _count: { select: { sales: true } } },
          orderBy: { createdAt: 'asc' },
        })
      ).filter((s) => coversSource(access, s));
      const ids = sources.map((s) => s.id);
      const unmappedRows = ids.length
        ? await tx.$queryRaw<{ source_id: string; kind: PosMappingKind; n: number }[]>(Prisma.sql`
            SELECT source_id, kind, count(*)::int AS n FROM pos_mappings
            WHERE source_id = ANY(${ids}::uuid[]) AND NOT ignored AND (
              (kind = 'CATEGORY' AND category_id IS NULL) OR
              (kind = 'TAX' AND tax_rate_bp IS NULL) OR
              (kind = 'PAYMENT' AND payment_method IS NULL) OR
              (kind = 'STAFF' AND membership_id IS NULL))
            GROUP BY source_id, kind`)
        : [];
      const since = new Date(now.getTime() - 30 * 86_400_000);
      const uncategorized = ids.length
        ? await tx.$queryRaw<{ source_id: string; n: number }[]>(Prisma.sql`
            SELECT s.source_id, count(*)::int AS n FROM sale_items si JOIN sales s ON s.id = si.sale_id
            WHERE s.source_id = ANY(${ids}::uuid[]) AND si.category_id IS NULL AND s.sold_at >= ${since}
              AND NOT EXISTS (SELECT 1 FROM pos_mappings m WHERE m.source_id = s.source_id AND m.kind = 'PRODUCT' AND m.external_key = si.product_key AND m.ignored)
            GROUP BY s.source_id`)
        : [];
      const unmapped = new Map<string, Partial<Record<PosMappingKind, number>>>();
      for (const r of unmappedRows) unmapped.set(r.source_id, { ...(unmapped.get(r.source_id) ?? {}), [r.kind]: r.n });
      const uncat = new Map(uncategorized.map((r) => [r.source_id, r.n]));
      // 52. aşama: son 24 saatin kabul / ret sayaçları ve yerel ajan özeti.
      const counters = await sourceCounters(tx, ids, new Date(now.getTime() - 86_400_000));
      const agentRows = ids.length
        ? await tx.posAgent.findMany({ where: { sourceId: { in: ids } }, select: { sourceId: true, lastHeartbeatAt: true, key: { select: { revokedAt: true } } } })
        : [];
      const agentSummary = new Map<string, { total: number; ok: number; late: number; down: number }>();
      for (const a of agentRows) {
        const c = agentSummary.get(a.sourceId) ?? { total: 0, ok: 0, late: 0, down: 0 };
        const st = a.key.revokedAt ? 'DOWN' : agentStatus(a.lastHeartbeatAt, now);
        c.total += 1;
        if (st === 'OK') c.ok += 1;
        else if (st === 'LATE') c.late += 1;
        else c.down += 1;
        agentSummary.set(a.sourceId, c);
      }
      return {
        adapters: adapterList(),
        sources: sources.map((s) => {
          const st = syncStateOf(s.syncState);
          const adapter = getAdapter(s.adapter);
          let config: Record<string, unknown> | null = null;
          let secretHint: string | null = null;
          if (s.kind === 'PULL' && adapter) {
            try {
              config = adapter.publicConfig(adapter.parseConfig(s.config));
            } catch {
              config = null;
            }
            try {
              secretHint = s.secretEnc ? adapter.secretHint(openConnectionSecret(s.id, s.secretEnc)) : null;
            } catch {
              secretHint = null;
            }
          }
          const staleAfter = s.staleAfterMinutes;
          const stale = staleAfter !== null && (!s.lastDataAt || now.getTime() - s.lastDataAt.getTime() > staleAfter * 60_000);
          return {
            id: s.id,
            name: s.name,
            kind: s.kind,
            adapter: s.adapter,
            adapterLabel: adapter?.label ?? null,
            businessId: s.businessId,
            businessName: s.business.name,
            branchId: s.branchId,
            branchName: s.branch?.name ?? null,
            salesCount: s._count.sales,
            lastDataAt: s.lastDataAt,
            staleAfterMinutes: staleAfter,
            stale,
            downAfterMinutes: s.downAfterMinutes,
            down: s.downAfterMinutes !== null && !s.pausedAt && (!s.lastDataAt || now.getTime() - s.lastDataAt.getTime() > s.downAfterMinutes * 60_000),
            paused: !!s.pausedAt,
            pausedAt: s.pausedAt,
            pauseReason: s.pauseReason,
            today: counters.get(s.id) ?? null,
            agents: agentSummary.get(s.id) ?? { total: 0, ok: 0, late: 0, down: 0 },
            reconcileToleranceTl: toTl(s.reconcileTolerance),
            sync:
              s.kind === 'PULL'
                ? {
                    everyMinutes: s.syncEveryMinutes,
                    paused: st.paused,
                    nextAt: s.nextSyncAt,
                    lastAt: s.lastSyncAt,
                    lastOkAt: s.lastSyncOkAt,
                    lastError: s.lastSyncError,
                    failures: s.syncFailures,
                    lastRun: st.lastRun ?? null,
                    config,
                    secretHint,
                  }
                : null,
            unmapped: { ...(unmapped.get(s.id) ?? {}) },
            uncategorizedItems30d: uncat.get(s.id) ?? 0,
          };
        }),
      };
    });
  }

  private parseConnection(adapterKey: string, config: unknown, secret: unknown, previous?: unknown) {
    const adapter = getAdapter(adapterKey);
    if (!adapter) throw new BadRequestException('Bu kasa markası için çekme bağlantısı yok.');
    try {
      return { adapter, config: adapter.parseConfig(config), secret: adapter.parseSecret(secret, previous) };
    } catch (e) {
      adapterErrorToHttp(e);
    }
  }

  /** Kaydetmeden denemek için: yetki ve şube kontrolü, ayarları çözer. */
  prepareDraftTest(access: Access, dto: TestConnectionDto) {
    this.requireSales(access);
    if (!access.coversBranch(PERM, { id: dto.branchId, businessId: dto.businessId })) throw new ForbiddenException('Bu şubeye kasa bağlantısı ekleyemezsiniz.');
    const parsed = this.parseConnection(dto.adapter, dto.config ?? {}, dto.secret);
    return this.db.run(access, async (tx) => {
      const b = await branchDay(tx, dto.branchId);
      if (!b || b.businessId !== dto.businessId) throw new BadRequestException('Şube bu işletmeye ait değil.');
      return { ...parsed, tz: b.tz, dayShift: b.shift };
    });
  }

  /** Kayıtlı kaynağın erişim kontrolü (deneme ve şimdi çek için). */
  assertPullSource(access: Access, id: string) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const s = await this.loadSource(tx, access, id);
      if (s.kind !== 'PULL') throw new BadRequestException('Bu kaynak kasadan çekme bağlantısı değil.');
      return { id: s.id, name: s.name };
    });
  }

  createConnection(access: Access, dto: CreateConnectionDto) {
    this.requireSales(access);
    if (!access.coversBranch(PERM, { id: dto.branchId, businessId: dto.businessId })) throw new ForbiddenException('Bu şubeye kasa bağlantısı ekleyemezsiniz.');
    const { adapter, config, secret } = this.parseConnection(dto.adapter, dto.config ?? {}, dto.secret);
    return this.db.run(access, async (tx) => {
      const b = await tx.branch.findUnique({ where: { id: dto.branchId }, select: { businessId: true, archivedAt: true, business: { select: { archivedAt: true } } } });
      if (!b || b.businessId !== dto.businessId || b.business.archivedAt) throw new BadRequestException('Şube bu işletmeye ait değil.');
      if (b.archivedAt) throw new BadRequestException('Arşivlenmiş şubeye kasa bağlanamaz.');
      let boundaries: { timeZone: string; dayShift: number } | undefined;
      if (adapter.key === 'GOPOS') {
        const target = await branchDay(tx, dto.branchId);
        if (!target || zonedInstant(addDays(config.endDate, 1), target.shift, target.tz) > new Date())
          throw new BadRequestException('Yalnızca kapanmış iş günlerini seçin.');
        boundaries = { timeZone: target.tz, dayShift: target.shift };
        // Fiş tekilliği kaynak bazında. Aynı şubeyi çakışan iki kaynakla saymayalım.
        const lock = access.accountId + ':gopos:' + config.storeGoId;
        await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
        const previous = await tx.salesSource.findMany({
          where: { accountId: access.accountId, adapter: 'GOPOS', config: { path: ['storeGoId'], equals: config.storeGoId } },
          select: { config: true, syncState: true },
        });
        for (const row of previous) {
          const range = row.config as Record<string, string>;
          if (range.startDate <= config.endDate && range.endDate >= config.startDate)
            throw new BadRequestException('Bu GoPOS şubesi için tarih aralığı mevcut aktarımla çakışıyor. Mevcut kaynaktan devam edin.');
          if (addDays(range.endDate, 1) === config.startDate || addDays(config.endDate, 1) === range.startDate) {
            const saved = syncStateOf(row.syncState).adapter as { timeZone?: string; dayShift?: number } | undefined;
            if ((saved?.dayShift ?? 0) !== target.shift || (saved?.timeZone ?? target.tz) !== target.tz)
              throw new BadRequestException('Bitişik GoPOS dönemlerinde aynı iş günü sınırını ve saat dilimini kullanın.');
          }
        }
      }
      const id = randomUUID();
      let secretEnc: string;
      try {
        secretEnc = sealConnectionSecret(id, secret);
      } catch (e) {
        adapterErrorToHttp(e);
      }
      const source = await tx.salesSource.create({
        data: {
          id,
          accountId: access.accountId,
          businessId: dto.businessId,
          branchId: dto.branchId,
          name: dto.name.trim(),
          kind: 'PULL',
          adapter: adapter.key,
          config: config as unknown as Prisma.InputJsonValue,
          secretEnc,
          ...(boundaries ? { syncState: { adapter: boundaries } } : {}),
          syncEveryMinutes: dto.syncEveryMinutes ?? 15,
          nextSyncAt: new Date(),
          staleAfterMinutes: adapter.key === 'GOPOS' ? null : DEFAULT_PULL_STALE_MINUTES,
        },
      });
      await audit(tx, access, { action: 'pos.connection_created', entityType: 'SALES_SOURCE', entityId: id, meta: { name: source.name, adapter: adapter.key } });
      return { id: source.id, name: source.name, kind: source.kind, adapter: source.adapter };
    });
  }

  updateSource(access: Access, id: string, dto: UpdatePosSourceDto) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const s = await this.loadSource(tx, access, id);
      const data: Prisma.SalesSourceUncheckedUpdateInput = {};
      const fields: string[] = [];
      if (dto.name !== undefined) {
        data.name = dto.name.trim();
        fields.push('name');
      }
      if (dto.staleAfterMinutes !== undefined) {
        data.staleAfterMinutes = dto.staleAfterMinutes;
        data.staleNotifiedAt = null;
        fields.push('staleAfterMinutes');
      }
      if (dto.downAfterMinutes !== undefined) {
        data.downAfterMinutes = dto.downAfterMinutes;
        data.downNotifiedAt = null;
        fields.push('downAfterMinutes');
      }
      {
        const stale = dto.staleAfterMinutes !== undefined ? dto.staleAfterMinutes : s.staleAfterMinutes;
        const down = dto.downAfterMinutes !== undefined ? dto.downAfterMinutes : s.downAfterMinutes;
        if (stale !== null && down !== null && down <= stale) {
          throw new BadRequestException('"Koptu" eşiği, "gecikti" eşiğinden uzun olmalı.');
        }
      }
      if (dto.reconcileToleranceTl !== undefined) {
        data.reconcileTolerance = kurus(dto.reconcileToleranceTl);
        fields.push('reconcileTolerance');
      }
      const pullOnly = dto.config !== undefined || dto.secret !== undefined || dto.syncEveryMinutes !== undefined || dto.paused !== undefined;
      if (pullOnly && s.kind !== 'PULL') throw new BadRequestException('Bu ayarlar yalnızca kasadan çekme bağlantısında kullanılır.');
      let secretChanged = false;
      if (dto.config !== undefined || dto.secret !== undefined) {
        const adapter = getAdapter(s.adapter);
        if (!adapter) throw new BadRequestException('Bu kaynağın kasa markası tanınmadı.');
        let previous: unknown = null;
        try {
          previous = s.secretEnc ? openConnectionSecret(s.id, s.secretEnc) : null;
        } catch {
          previous = null;
        }
        try {
          if (dto.config !== undefined && s.adapter === 'GOPOS')
            throw new BadRequestException('Aktarım başladıktan sonra GoPOS şubesi veya tarih aralığı değiştirilemez.');
          if (dto.config !== undefined) {
            const prevConfig = (s.config ?? {}) as Record<string, unknown>;
            data.config = adapter.parseConfig({ ...prevConfig, ...dto.config }) as unknown as Prisma.InputJsonValue;
            fields.push('config');
          }
          if (dto.secret !== undefined) {
            data.secretEnc = sealConnectionSecret(s.id, adapter.parseSecret(dto.secret, previous));
            secretChanged = true;
          }
        } catch (e) {
          adapterErrorToHttp(e);
        }
        // Yeni bilgiyle hemen bir kez denensin.
        data.nextSyncAt = new Date();
        data.syncFailures = 0;
        data.lastSyncError = null;
      }
      if (dto.syncEveryMinutes !== undefined) {
        data.syncEveryMinutes = dto.syncEveryMinutes;
        fields.push('syncEveryMinutes');
      }
      if (dto.paused !== undefined) {
        const st = syncStateOf(s.syncState);
        data.syncState = { ...st, paused: dto.paused } as unknown as Prisma.InputJsonValue;
        // 52. aşama: duraklatma bütün kaynaklarda tek alanda tutulur.
        data.pausedAt = dto.paused ? (s.pausedAt ?? new Date()) : null;
        if (!dto.paused) data.pauseReason = null;
        if (!dto.paused) data.nextSyncAt = new Date();
        fields.push('paused');
      }
      await tx.salesSource.update({ where: { id }, data });
      if (fields.length) await audit(tx, access, { action: 'pos.connection_updated', entityType: 'SALES_SOURCE', entityId: id, meta: { name: s.name, fields } });
      if (secretChanged) await audit(tx, access, { action: 'pos.connection_secret_changed', entityType: 'SALES_SOURCE', entityId: id, meta: { name: s.name } });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Eşlemeler
  // -------------------------------------------------------------------------

  listMappings(access: Access, sourceId: string, q: MappingListQueryDto) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const s = await this.loadSource(tx, access, sourceId);
      const where: Prisma.PosMappingWhereInput = { sourceId, ...(q.kind ? { kind: q.kind } : {}) };
      if (q.q) Object.assign(where, trContains('externalLabel', q.q));
      const rows = await tx.posMapping.findMany({
        where,
        include: { category: { select: { name: true, archivedAt: true } }, membership: { select: { status: true, user: { select: { fullName: true } } } } },
        orderBy: [{ kind: 'asc' }, { seenCount: 'desc' }, { externalLabel: 'asc' }],
        take: 2000,
      });
      // Ürünün kategorisi kendi eşlemesinden ya da kasadaki kategorisinden gelir.
      const productCategory = new Map<string, string | null>();
      if (!q.kind || q.kind === 'PRODUCT') {
        const pc = await tx.$queryRaw<{ product_key: string; category_key: string | null }[]>(Prisma.sql`
          SELECT DISTINCT ON (si.product_key) si.product_key, si.category_key
          FROM sale_items si JOIN sales s ON s.id = si.sale_id
          WHERE s.source_id = ${sourceId}::uuid AND si.product_key IS NOT NULL
          ORDER BY si.product_key, s.sold_at DESC`);
        for (const r of pc) productCategory.set(r.product_key, r.category_key);
      }
      const categoryMaps = new Map<string, { categoryId: string | null; externalLabel: string; category: { name: string } | null }>();
      if (!q.kind || q.kind === 'PRODUCT') {
        const cats = await tx.posMapping.findMany({ where: { sourceId, kind: 'CATEGORY', ignored: false }, include: { category: { select: { name: true } } } });
        for (const c of cats) categoryMaps.set(c.externalKey, c);
      }
      const categories = await tx.productCategory.findMany({ where: { businessId: s.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true } });
      const members = await this.staffCandidates(tx, s);
      const memberByKey = new Map<string, { id: string; name: string }[]>();
      for (const m of members) {
        for (const k of nameKeys(m.name)) memberByKey.set(k, [...(memberByKey.get(k) ?? []), m]);
      }

      const items = rows.map((r) => {
        let target: { id: string | null; label: string | null; via?: string } = { id: null, label: null };
        let mapped = false;
        if (r.kind === 'CATEGORY') {
          mapped = !!r.categoryId;
          target = { id: r.categoryId, label: r.category?.name ?? null };
        } else if (r.kind === 'PRODUCT') {
          if (r.categoryId) {
            mapped = true;
            target = { id: r.categoryId, label: r.category?.name ?? null };
          } else {
            const ck = productCategory.get(r.externalKey);
            const cm = ck ? categoryMaps.get(ck) : undefined;
            if (cm?.categoryId) {
              mapped = true;
              target = { id: null, label: cm.category?.name ?? null, via: cm.externalLabel };
            }
          }
        } else if (r.kind === 'TAX') {
          mapped = r.taxRateBp !== null;
          target = { id: null, label: r.taxRateBp === null ? null : rateText(r.taxRateBp) };
        } else if (r.kind === 'PAYMENT') {
          mapped = r.paymentMethod !== null;
          target = { id: r.paymentMethod, label: r.paymentMethod ? PAYMENT_LABEL[r.paymentMethod] : null };
        } else if (r.kind === 'STAFF') {
          mapped = !!r.membershipId;
          target = { id: r.membershipId, label: r.membership?.user.fullName ?? null };
        }
        let suggestion: { id: string; name: string } | null = null;
        if (r.kind === 'STAFF' && !r.membershipId) {
          const keys = nameKeys(r.externalLabel);
          const found = new Map<string, { id: string; name: string }>();
          for (const k of keys) for (const m of memberByKey.get(k) ?? []) found.set(m.id, m);
          // Tek aday varsa öneri; birden çoksa kişi seçsin.
          if (found.size === 1) suggestion = [...found.values()][0];
        }
        return {
          id: r.id,
          kind: r.kind,
          kindLabel: labelText(KIND_LABEL[r.kind]),
          externalKey: r.externalKey,
          externalLabel: r.externalLabel,
          seenCount: r.seenCount,
          lastSeenAt: r.lastSeenAt,
          ignored: r.ignored,
          auto: r.auto,
          mapped,
          categoryId: r.categoryId,
          taxRate: r.taxRateBp === null ? null : r.taxRateBp / 100,
          paymentMethod: r.paymentMethod,
          membershipId: r.membershipId,
          memberDisabled: r.membership ? r.membership.status !== 'ACTIVE' : false,
          target,
          suggestion,
        };
      });
      const filtered = q.unmapped ? items.filter((i) => !i.mapped && !i.ignored) : items;
      return {
        source: { id: s.id, name: s.name, kind: s.kind, businessId: s.businessId, branchId: s.branchId, branchName: s.branch?.name ?? null },
        categories,
        members,
        paymentMethods: (['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER'] as const).map((k) => ({ key: k, label: labelText(PAYMENT_LABEL[k]) })),
        items: filtered,
      };
    });
  }

  /** Garson eşlemesinde seçilebilecek kişiler: kaynağın şubesinde ya da işletmesinde çalışanlar. */
  private async staffCandidates(tx: Tx, s: { businessId: string; branchId: string | null }) {
    const rows = await tx.membership.findMany({
      where: {
        status: 'ACTIVE',
        units: {
          some: s.branchId
            ? { OR: [{ branchId: s.branchId }, { businessId: s.businessId, branchId: null }] }
            : { OR: [{ businessId: s.businessId }, { branch: { businessId: s.businessId } }] },
        },
      },
      select: { id: true, user: { select: { fullName: true } } },
    });
    return rows.map((r) => ({ id: r.id, name: r.user.fullName })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  updateMapping(access: Access, sourceId: string, mappingId: string, dto: UpdateMappingDto) {
    this.requireSales(access);
    return this.db.run(
      access,
      async (tx) => {
        const s = await this.loadSource(tx, access, sourceId);
        const m = await tx.posMapping.findUnique({ where: { id: mappingId } });
        if (!m || m.sourceId !== sourceId) throw new NotFoundException('Eşleme bulunamadı.');
        const data: Prisma.PosMappingUncheckedUpdateInput = { auto: false, updatedById: access.userId ?? null };
        const allowed: Record<PosMappingKind, (keyof UpdateMappingDto)[]> = {
          PRODUCT: ['categoryId'],
          CATEGORY: ['categoryId'],
          TAX: ['taxRate'],
          PAYMENT: ['paymentMethod'],
          STAFF: ['membershipId'],
        };
        for (const key of ['categoryId', 'taxRate', 'paymentMethod', 'membershipId'] as const) {
          if (dto[key] !== undefined && !allowed[m.kind].includes(key)) throw new BadRequestException(FIELD_NOT_USED[m.kind]);
        }
        let target: string | null = null;
        if (dto.categoryId !== undefined) {
          if (dto.categoryId) {
            const c = await tx.productCategory.findUnique({ where: { id: dto.categoryId }, select: { businessId: true, archivedAt: true, name: true } });
            if (!c || c.businessId !== s.businessId || c.archivedAt) throw new BadRequestException('Kategori bu işletmeye ait değil.');
            target = c.name;
          }
          data.categoryId = dto.categoryId;
        }
        if (dto.taxRate !== undefined) {
          data.taxRateBp = dto.taxRate === null ? null : Math.round(dto.taxRate * 100);
          target = data.taxRateBp === null ? null : rateText(data.taxRateBp as number);
        }
        if (dto.paymentMethod !== undefined) {
          data.paymentMethod = dto.paymentMethod;
          target = PAYMENT_LABEL[dto.paymentMethod];
        }
        if (dto.membershipId !== undefined) {
          if (dto.membershipId) {
            const member = await tx.membership.findUnique({ where: { id: dto.membershipId }, select: { status: true, user: { select: { fullName: true } } } });
            if (!member || member.status !== 'ACTIVE') throw new BadRequestException('Personel bulunamadı.');
            const ok = (await this.staffCandidates(tx, s)).some((c) => c.id === dto.membershipId);
            if (!ok) throw new BadRequestException('Bu kişi kaynağın şubesinde ya da işletmesinde çalışmıyor.');
            target = member.user.fullName;
          }
          data.membershipId = dto.membershipId;
        }
        if (dto.ignored !== undefined) data.ignored = dto.ignored;
        await lockMappings(tx, sourceId);
        await tx.posMapping.update({ where: { id: mappingId }, data });
        await resolve(tx, { accountId: access.accountId, sourceId }, [m.kind]);
        await audit(tx, access, {
          action: 'pos.mapping_changed',
          entityType: 'SALES_SOURCE',
          entityId: sourceId,
          meta: { source: s.name, kind: m.kind, value: m.externalLabel, target, ignored: dto.ignored },
        });
        return { ok: true };
      },
      { timeoutMs: LONG_MS },
    );
  }

  /**
   * Geçmiş satışları tarar: 34. aşamadan önce yazılmış satırların eşleme
   * anahtarlarını doldurur, görülen değerleri baştan sayar ve eşlemeleri
   * bütün satırlara uygular.
   */
  rescan(access: Access, sourceId: string) {
    this.requireSales(access);
    return this.db.run(
      access,
      async (tx) => {
        const s = await this.loadSource(tx, access, sourceId);
        await lockMappings(tx, sourceId);
        const filled = await fillMissingKeys(tx, sourceId);
        const added = await discover(tx, { accountId: access.accountId, sourceId }, { full: true });
        await resolve(tx, { accountId: access.accountId, sourceId }, MAPPING_KINDS);
        await audit(tx, access, { action: 'pos.rescan', entityType: 'SALES_SOURCE', entityId: sourceId, meta: { name: s.name, filled: filled.rows, added } });
        return { filledRows: filled.rows, remaining: filled.remaining, newValues: added };
      },
      { timeoutMs: LONG_MS },
    );
  }

  // -------------------------------------------------------------------------
  // Ürün kategorileri (işletme düzeyinde)
  // -------------------------------------------------------------------------

  private canSeeBusiness(access: Access, businessId: string) {
    if (access.coversBusiness(PERM, businessId)) return true;
    const v = access.visibleBusinessIds(PERM);
    return v === 'ALL' || (Array.isArray(v) && v.includes(businessId));
  }

  listCategories(access: Access, businessId: string) {
    this.requireSales(access);
    if (!this.canSeeBusiness(access, businessId)) throw new ForbiddenException('Bu işletmenin kategorilerini göremezsiniz.');
    return this.db.run(access, async (tx) => {
      if (!(await tx.business.findUnique({ where: { id: businessId }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
      const rows = await tx.productCategory.findMany({ where: { businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
      const counts = rows.length
        ? await tx.$queryRaw<{ category_id: string; n: number }[]>(Prisma.sql`
            SELECT category_id, count(*)::int AS n FROM pos_mappings WHERE category_id = ANY(${rows.map((r) => r.id)}::uuid[]) GROUP BY category_id`)
        : [];
      const n = new Map(counts.map((c) => [c.category_id, c.n]));
      return rows.map((r) => ({ id: r.id, name: r.name, sortOrder: r.sortOrder, mappingCount: n.get(r.id) ?? 0 }));
    });
  }

  createCategory(access: Access, dto: CreateCategoryDto) {
    this.requireSales(access);
    if (!access.coversBusiness(PERM, dto.businessId)) throw new ForbiddenException('Bu işletmeye kategori ekleyemezsiniz.');
    const name = dto.name.trim().replace(/\s+/g, ' ');
    if (!name) throw new BadRequestException('Kategori adı gerekli.');
    return this.db.run(
      access,
      async (tx) => {
        const business = await tx.business.findUnique({ where: { id: dto.businessId }, select: { archivedAt: true } });
        if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
        const existing = await tx.productCategory.findMany({ where: { businessId: dto.businessId, archivedAt: null }, select: { name: true } });
        if (existing.some((e) => normKey(e.name) === normKey(name))) throw new BadRequestException('Bu adla bir kategori zaten var.');
        if (existing.length >= 300) throw new BadRequestException('Bir işletmede en fazla 300 kategori olabilir.');
        const c = await tx.productCategory.create({ data: { accountId: access.accountId, businessId: dto.businessId, name, sortOrder: existing.length } });
        // Kasada aynı adla görülen, henüz eşlenmemiş kategoriler kendiliğinden bağlanır.
        const autoLinked = await linkSameNamedCategories(tx, access.accountId, dto.businessId, c.id, name);
        await audit(tx, access, { action: 'pos.category_created', entityType: 'PRODUCT_CATEGORY', entityId: c.id, meta: { name, autoLinked } });
        return { id: c.id, name: c.name, sortOrder: c.sortOrder, autoLinked };
      },
      { timeoutMs: LONG_MS },
    );
  }

  updateCategory(access: Access, id: string, dto: UpdateCategoryDto) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const c = await tx.productCategory.findUnique({ where: { id } });
      if (!c || c.archivedAt) throw new NotFoundException('Kategori bulunamadı.');
      if (!access.coversBusiness(PERM, c.businessId)) throw new ForbiddenException('Bu işletmenin kategorilerini değiştiremezsiniz.');
      const data: Prisma.ProductCategoryUpdateInput = {};
      if (dto.name !== undefined) {
        const name = dto.name.trim().replace(/\s+/g, ' ');
        const others = await tx.productCategory.findMany({ where: { businessId: c.businessId, archivedAt: null, id: { not: id } }, select: { name: true } });
        if (others.some((e) => normKey(e.name) === normKey(name))) throw new BadRequestException('Bu adla bir kategori zaten var.');
        data.name = name;
      }
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      const updated = await tx.productCategory.update({ where: { id }, data });
      await audit(tx, access, { action: 'pos.category_updated', entityType: 'PRODUCT_CATEGORY', entityId: id, meta: { from: c.name, name: updated.name } });
      return { id: updated.id, name: updated.name, sortOrder: updated.sortOrder };
    });
  }

  archiveCategory(access: Access, id: string) {
    this.requireSales(access);
    return this.db.run(
      access,
      async (tx) => {
        const c = await tx.productCategory.findUnique({ where: { id } });
        if (!c || c.archivedAt) throw new NotFoundException('Kategori bulunamadı.');
        if (!access.coversBusiness(PERM, c.businessId)) throw new ForbiddenException('Bu işletmenin kategorilerini değiştiremezsiniz.');
        await tx.productCategory.update({ where: { id }, data: { archivedAt: new Date() } });
        // Eşlemeler boşa düşer; satırlar yeniden çözülür (kategorisiz kalır).
        const affected = await tx.posMapping.findMany({ where: { categoryId: id }, select: { sourceId: true }, distinct: ['sourceId'] });
        await lockMappings(tx, ...affected.map((a) => a.sourceId));
        await tx.posMapping.updateMany({ where: { categoryId: id }, data: { categoryId: null, auto: false } });
        for (const a of affected) await resolve(tx, { accountId: access.accountId, sourceId: a.sourceId }, ['CATEGORY']);
        await audit(tx, access, { action: 'pos.category_archived', entityType: 'PRODUCT_CATEGORY', entityId: id, meta: { name: c.name } });
        return { ok: true };
      },
      { timeoutMs: LONG_MS },
    );
  }

  // -------------------------------------------------------------------------
  // Gün sonu (Z) mutabakatı
  // -------------------------------------------------------------------------

  private async branchesFor(tx: Tx, access: Access, branchId?: string) {
    if (branchId) {
      const b = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true } });
      if (!b) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch(PERM, b)) throw new ForbiddenException('Bu şubenin gün sonu raporlarını göremezsiniz.');
      return [b.id];
    }
    const where = access.branchWhere(PERM);
    if (where === null) throw new ForbiddenException('Gün sonu raporlarını görme yetkiniz yok.');
    const rows = await tx.branch.findMany({ where: { ...where }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  listDayCloses(access: Access, q: DayCloseQueryDto) {
    this.requireSales(access);
    const r = range(q.from, q.to);
    return this.db.run(access, async (tx) => {
      const branchIds = await this.branchesFor(tx, access, q.branchId);
      if (branchIds.length === 0) return { groups: [] };
      const closes = await tx.posDayClose.findMany({
        where: { branchId: { in: branchIds }, businessDate: { gte: new Date(`${r.from}T00:00:00.000Z`), lte: new Date(`${r.to}T00:00:00.000Z`) } },
        include: { branch: { select: { name: true } }, source: { select: { name: true, reconcileTolerance: true } } },
        orderBy: [{ businessDate: 'desc' }, { createdAt: 'asc' }],
      });
      const groups = new Map<string, typeof closes>();
      for (const c of closes) {
        const key = `${c.branchId}|${c.businessDate.toISOString().slice(0, 10)}|${c.sourceId ?? ''}`;
        groups.set(key, [...(groups.get(key) ?? []), c]);
      }
      const tolerance = await defaultTolerance(tx, branchIds);
      const out = [];
      for (const [key, list] of groups) {
        const [branchId, date, sourceId] = key.split('|');
        const ours = await netForDay(tx, branchId, date, sourceId || null);
        const zTotal = list.reduce((a, c) => a + c.total, 0);
        const tol = sourceId ? list[0].source?.reconcileTolerance ?? 100 : tolerance.get(branchId) ?? 100;
        const st = dayCloseStatus(zTotal, ours.net, tol);
        // Yeniden açılan günün satışı sürüyor; fark ikinci gün sonuna kadar uyuşmazlık değildir.
        const reopened = await dayReopened(tx, branchId, list[0].businessDate, list.map((c) => c.id));
        const zReceipts = list.every((c) => c.receiptCount !== null) ? list.reduce((a, c) => a + (c.receiptCount ?? 0), 0) : null;
        out.push({
          branchId,
          branchName: list[0].branch.name,
          businessDate: date,
          sourceId: sourceId || null,
          sourceName: list[0].source?.name ?? null,
          zTotal: toTl(zTotal),
          zReceipts,
          ourTotal: toTl(ours.net),
          ourReceipts: ours.receipts,
          diff: toTl(st.diff),
          status: reopened ? 'OK' : st.status,
          ...(reopened ? { reopened: true } : {}),
          toleranceTl: toTl(tol),
          closes: list.map((c) => ({
            id: c.id,
            zNo: c.zNo,
            total: toTl(c.total),
            receiptCount: c.receiptCount,
            cashTotal: toTl(c.cashTotal),
            cardTotal: toTl(c.cardTotal),
            origin: c.origin,
            note: c.note,
            enteredByName: c.enteredByName,
            createdAt: c.createdAt,
          })),
        });
      }
      out.sort((a, b) => (a.businessDate === b.businessDate ? a.branchName.localeCompare(b.branchName, 'tr') : a.businessDate < b.businessDate ? 1 : -1));
      return { groups: out };
    });
  }

  saveDayClose(access: Access, dto: SaveDayCloseDto) {
    this.requireSales(access);
    day(dto.businessDate, tmsg('Gün geçersiz.'));
    return this.db.run(access, async (tx) => {
      const b = await branchDay(tx, dto.branchId);
      if (!b) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch(PERM, { id: b.id, businessId: b.businessId })) throw new ForbiddenException('Bu şubeye gün sonu raporu giremezsiniz.');
      if (b.archivedAt) throw new BadRequestException('Arşivlenmiş şubeye gün sonu raporu girilemez.');
      if (dto.businessDate > lastCloseDay(b.tz)) throw new BadRequestException('İleri bir tarih için gün sonu raporu girilemez.');
      let tolerance = 100;
      if (dto.sourceId) {
        const src = await tx.salesSource.findUnique({ where: { id: dto.sourceId }, select: { businessId: true, branchId: true, archivedAt: true, reconcileTolerance: true } });
        if (!src || src.businessId !== b.businessId || (src.branchId && src.branchId !== b.id)) throw new BadRequestException('Kaynak bu şubeye ait değil.');
        tolerance = src.reconcileTolerance;
      } else {
        tolerance = (await defaultTolerance(tx, [b.id])).get(b.id) ?? 100;
      }
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
      const saved = await upsertDayClose(tx, {
        accountId: access.accountId,
        businessId: b.businessId,
        branchId: b.id,
        sourceId: dto.sourceId ?? null,
        businessDate: dto.businessDate,
        zNo: dto.zNo?.trim() || null,
        total: kurus(dto.total),
        receiptCount: dto.receiptCount ?? null,
        cashTotal: dto.cashTotal === undefined ? null : kurus(dto.cashTotal),
        cardTotal: dto.cardTotal === undefined ? null : kurus(dto.cardTotal),
        origin: 'MANUAL',
        note: dto.note?.trim() || null,
        enteredById: access.membershipId,
        enteredByName: me?.user.fullName ?? null,
      });
      // Kişi sonucu hemen görür; aynı günü bildirimle tekrar duymasın.
      const all = await tx.posDayClose.findMany({ where: { branchId: b.id, businessDate: saved.businessDate, sourceId: saved.sourceId } });
      const zTotal = all.reduce((a, c) => a + c.total, 0);
      const ours = await netForDay(tx, b.id, dto.businessDate, dto.sourceId ?? null);
      const st = dayCloseStatus(zTotal, ours.net, tolerance);
      await tx.posDayClose.update({ where: { id: saved.id }, data: { notifiedAt: new Date() } });
      await audit(tx, access, {
        action: 'pos.day_close_saved',
        entityType: 'BRANCH',
        entityId: b.id,
        meta: { branch: b.name, date: dto.businessDate, zNo: saved.zNo, total: dto.total, status: st.status, diff: toTl(st.diff) },
      });
      return { id: saved.id, zTotal: toTl(zTotal), ourTotal: toTl(ours.net), ourReceipts: ours.receipts, diff: toTl(st.diff), status: st.status };
    });
  }

  deleteDayClose(access: Access, id: string) {
    this.requireSales(access);
    return this.db.run(access, async (tx) => {
      const z = await tx.posDayClose.findUnique({ where: { id }, include: { branch: { select: { name: true } } } });
      if (!z) throw new NotFoundException('Gün sonu raporu bulunamadı.');
      if (!access.coversBranch(PERM, { id: z.branchId, businessId: z.businessId })) throw new ForbiddenException('Bu şubenin gün sonu raporlarını değiştiremezsiniz.');
      await assertNotDayPart(tx, z.branchId, z.businessDate, z.id);
      await tx.posDayClose.delete({ where: { id } });
      await audit(tx, access, {
        action: 'pos.day_close_deleted',
        entityType: 'BRANCH',
        entityId: z.branchId,
        meta: { branch: z.branch.name, date: z.businessDate.toISOString().slice(0, 10), zNo: z.zNo, total: toTl(z.total), origin: z.origin },
      });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Tutarı hatalı fişler
  // -------------------------------------------------------------------------

  flaggedReceipts(access: Access, q: FlaggedQueryDto) {
    this.requireSales(access);
    const r = range(q.from, q.to);
    return this.db.run(access, async (tx) => {
      const branchIds = await this.branchesFor(tx, access, q.branchId);
      if (branchIds.length === 0) return { items: [], truncated: false };
      const rows = await tx.$queryRaw<
        {
          id: string;
          receipt_no: string | null;
          external_id: string;
          sold_at: Date;
          branch_id: string;
          branch_name: string;
          source_name: string;
          total: number;
          discount_total: number;
          service_charge: number;
          paid: number;
          np: number;
          lines: number;
          ni: number;
          tol: number;
          staff_name: string | null;
        }[]
      >(Prisma.sql`
        SELECT s.id, s.receipt_no, s.external_id, s.sold_at, s.branch_id, b.name AS branch_name, src.name AS source_name,
               s.total, s.discount_total, s.service_charge, p.paid::float8 AS paid, p.np::int AS np, i.lines::float8 AS lines, i.ni::int AS ni,
               src.reconcile_tolerance AS tol, s.staff_name
        FROM sales s
        JOIN sales_sources src ON src.id = s.source_id
        JOIN branches b ON b.id = s.branch_id
        LEFT JOIN LATERAL (SELECT COALESCE(sum(amount), 0) AS paid, count(*) AS np FROM sale_payments WHERE sale_id = s.id) p ON true
        LEFT JOIN LATERAL (SELECT COALESCE(sum(total), 0) AS lines, count(*) AS ni FROM sale_items WHERE sale_id = s.id) i ON true
        WHERE s.status = 'COMPLETED' AND s.branch_id = ANY(${branchIds}::uuid[])
          AND s.business_date BETWEEN ${r.from}::date AND ${r.to}::date
          AND ((p.np > 0 AND abs(p.paid - s.total) > src.reconcile_tolerance)
            OR (i.ni > 0 AND abs(i.lines + s.service_charge - s.total) > src.reconcile_tolerance AND abs(i.lines + s.service_charge - s.discount_total - s.total) > src.reconcile_tolerance))
        ORDER BY s.sold_at DESC
        LIMIT ${MAX_FLAGGED + 1}`);
      const items = rows.slice(0, MAX_FLAGGED).map((x) => {
        const issues: ReceiptIssue[] = receiptIssues(
          {
            status: 'COMPLETED',
            total: x.total,
            discountTotal: x.discount_total,
            serviceCharge: x.service_charge,
            items: Number(x.ni) > 0 ? [{ total: Number(x.lines) }] : [],
            payments: Number(x.np) > 0 ? [{ amount: Number(x.paid) }] : [],
          },
          x.tol,
        );
        return {
          id: x.id,
          receiptNo: x.receipt_no ?? x.external_id,
          soldAt: x.sold_at,
          branchId: x.branch_id,
          branchName: x.branch_name,
          sourceName: x.source_name,
          staffName: x.staff_name,
          total: toTl(x.total),
          paid: Number(x.np) > 0 ? toTl(Number(x.paid)) : null,
          lines: Number(x.ni) > 0 ? toTl(Number(x.lines)) : null,
          discount: toTl(x.discount_total),
          issues: issues.map((i) => ({ code: i, label: labelText(ISSUE_LABEL[i]) })),
        };
      });
      return { items, truncated: rows.length > MAX_FLAGGED };
    });
  }
}

/** Şubedeki kaynakların en küçük kabul edilen farkı (kaynaksız Z için). */
async function defaultTolerance(tx: Tx, branchIds: string[]): Promise<Map<string, number>> {
  const rows = await tx.salesSource.findMany({ where: { branchId: { in: branchIds }, archivedAt: null }, select: { branchId: true, reconcileTolerance: true } });
  const out = new Map<string, number>();
  for (const r of rows) if (r.branchId) out.set(r.branchId, Math.min(out.get(r.branchId) ?? Infinity, r.reconcileTolerance));
  return out;
}

/** Adın karşılaştırma anahtarları: tam ad ve ilk ad. */
export function nameKeys(name: string): string[] {
  const k = normKey(name).replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!k) return [];
  const first = k.split(' ')[0];
  return first && first !== k ? [k, `first:${first}`] : [k, `first:${k}`];
}

/** Yeni kategoriyle aynı adlı, eşlenmemiş kasa kategorilerini bağlar; kaç tane bağlandı. */
async function linkSameNamedCategories(tx: Tx, accountId: string, businessId: string, categoryId: string, name: string): Promise<number> {
  const maps = await tx.posMapping.findMany({
    where: { kind: 'CATEGORY', categoryId: null, ignored: false, externalKey: normKey(name), source: { businessId } },
    select: { id: true, sourceId: true },
  });
  if (!maps.length) return 0;
  await lockMappings(tx, ...maps.map((m) => m.sourceId));
  await tx.posMapping.updateMany({ where: { id: { in: maps.map((m) => m.id) } }, data: { categoryId, auto: true } });
  for (const sourceId of new Set(maps.map((m) => m.sourceId))) await resolve(tx, { accountId, sourceId }, ['CATEGORY']);
  return maps.length;
}

/** 34. aşamadan önce yazılmış satırlara eşleme anahtarı yazar (JS'te: Türkçe küçük harf kuralları). */
async function fillMissingKeys(tx: Tx, sourceId: string): Promise<{ rows: number; remaining: boolean }> {
  let rows = 0;
  for (;;) {
    const items = await tx.saleItem.findMany({
      where: { productKey: null, sale: { sourceId } },
      select: { id: true, name: true, productCode: true, category: true, taxLabel: true, taxRateBp: true },
      take: RESCAN_BATCH,
    });
    if (!items.length) break;
    const values = items.map(
      (i) =>
        Prisma.sql`(${i.id}::uuid, ${productKeyOf(i.name, i.productCode)}, ${categoryKeyOf(i.category)}, ${taxKeyOf(i.taxLabel, i.taxRateBp)})`,
    );
    await tx.$executeRaw(Prisma.sql`
      UPDATE sale_items si SET product_key = v.pk, category_key = v.ck, tax_key = v.tk
      FROM (VALUES ${Prisma.join(values)}) AS v(id, pk, ck, tk) WHERE si.id = v.id`);
    rows += items.length;
    if (rows >= RESCAN_MAX_ROWS) return { rows, remaining: true };
  }
  for (;;) {
    const pays = await tx.salePayment.findMany({ where: { labelKey: null, sale: { sourceId } }, select: { id: true, label: true, method: true }, take: RESCAN_BATCH });
    if (!pays.length) break;
    const values = pays.map((p) => Prisma.sql`(${p.id}::uuid, ${paymentKeyOf(p.label, p.method)})`);
    await tx.$executeRaw(Prisma.sql`UPDATE sale_payments sp SET label_key = v.k FROM (VALUES ${Prisma.join(values)}) AS v(id, k) WHERE sp.id = v.id`);
    rows += pays.length;
    if (rows >= RESCAN_MAX_ROWS) return { rows, remaining: true };
  }
  return { rows, remaining: false };
}
