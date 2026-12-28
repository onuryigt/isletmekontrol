/**
 * Yemek platformuna giden isteklerin kaydı ve listesi (docs/sozlesme/platform-istek-kaydi.md).
 *
 * İstek çoğu zaman bir işlemin içindedir ve o işlem geri alınabilir; kayıt bu yüzden ayrı işlemde,
 * yanıtı bekletmeden yazılır. Yazılamazsa satış etkilenmez.
 */
import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import type { Access } from '../../access/access';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { requestMetaStorage } from '../../db/request-context';
import { translateText } from '../../i18n/dictionary';
import { requestLanguage } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { reportPeriod } from '../../reports/period';
import { type ChannelResult, REQUEST_KINDS, type RequestKind } from './channel-trace';
import { PROVIDERS } from './delivery.dto';
import { DeliveryDrivers, type Scope } from './drivers';

export const CHANNEL_REQUEST_RETENTION_DAYS = 30;
/** Veritabanı yanıt vermezken birikecek en çok kayıt; fazlası düşer. */
const MAX_WAITING = 500;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME_ZONE = 'Europe/Istanbul';

const KIND_LABEL: Record<RequestKind, string> = {
  TEST: 'Bağlantı sınaması', ORDERS: 'Siparişleri alma', CANCELLATIONS: 'İptalleri alma', ACCEPT: 'Sipariş onayı', REJECT: 'Sipariş reddi',
  STATUS: 'Sipariş durumu', HISTORY: 'Geçmiş sorgusu', REFUNDS: 'İade sorgusu', COURIER: 'Kurye çağrısı',
};

/** Kısa neden; ayrıntı yalnız kendi kuralımızdan gelen metindir. */
function reasonOf(code: string | null, message: string | null): string | null {
  if (!code) return null;
  if (message) return message;
  const http = /^HTTP_(\d{3})$/.exec(code)?.[1];
  if (http === '401' || http === '403') return 'Platform bağlantı anahtarını kabul etmedi.';
  if (http) return tmsg('Platform isteği {n} koduyla geri çevirdi.', { n: http });
  return ({
    TIMEOUT: 'Platform zamanında yanıt vermedi.', UNREACHABLE: 'Platforma ulaşılamadı.', INVALID_REPLY: 'Platformun yanıtı okunamadı.',
    TEST_FAILED: 'Bağlantı sınaması başarısız.', NOT_SAVED: 'Gelen sipariş kaydedilemedi.',
  } as Record<string, string>)[code] ?? 'İstek tamamlanamadı.';
}

export class ChannelRequestQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(PROVIDERS) platform?: string;
  @IsOptional() @IsIn(REQUEST_KINDS) kind?: RequestKind;
  @IsOptional() @IsIn(['ok', 'error']) result?: 'ok' | 'error';
  /** Platformdaki sipariş numarası, tam. */
  @IsOptional() @IsString() @MaxLength(100) @Matches(/^[^\p{Cc}\p{Cs}]+$/u) order?: string;
  /** İstanbul günü, iki uç dahil; boşsa son 30 gün. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

type Row = { id: string; branch_id: string; platform: string; kind: RequestKind; ok: boolean; code: string | null; message: string | null; order_refs: string[]; duration_ms: number; repeats: number; created_at: Date; last_at: Date };

export async function listChannelRequests(tx: Tx, access: Access, q: ChannelRequestQueryDto, now = new Date()) {
  const period = reportPeriod(q.from, q.to, TIME_ZONE, now);
  const branches = new Map((await tx.branch.findMany({ where: { archivedAt: null, ...(q.branchId ? { id: q.branchId } : {}) }, select: { id: true, name: true, businessId: true } }))
    .filter(b => access.coversBranch('POS_MANAGE', b)).map(b => [b.id, b.name]));
  if (q.branchId && !branches.size) throw new NotFoundException('Şube bulunamadı.');
  const page = q.page ?? 1, pageSize = q.pageSize ?? 50;
  // Tekrarlanan satır ilk ve son görüldüğü günlerin hepsinde çıkar.
  const where = Prisma.sql`account_id = ${access.accountId}::uuid AND branch_id = ANY(${[...branches.keys()]}::uuid[])
    AND last_at >= ${period.start.toISOString()}::timestamp AND created_at < ${period.end.toISOString()}::timestamp
    ${q.platform ? Prisma.sql`AND platform = ${q.platform}` : Prisma.empty}
    ${q.kind ? Prisma.sql`AND kind = ${q.kind}` : Prisma.empty}
    ${q.result ? Prisma.sql`AND ok = ${q.result === 'ok'}` : Prisma.empty}
    ${q.order ? Prisma.sql`AND ${q.order} = ANY(order_refs)` : Prisma.empty}`;
  const [counts] = await tx.$queryRaw<{ total: number; errors: number }[]>`SELECT count(*)::int AS total, (count(*) FILTER (WHERE NOT ok))::int AS errors FROM pos_channel_requests WHERE ${where}`;
  const rows = await tx.$queryRaw<Row[]>`
    SELECT id, branch_id, platform, kind, ok, code, message, order_refs, duration_ms, repeats, created_at, last_at
    FROM pos_channel_requests WHERE ${where} ORDER BY last_at DESC, id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  // Dil katmanı yalnız hata yanıtını çevirir; buradaki nedenler başarılı yanıtın içindedir.
  const lang = await requestLanguage();
  const text = (s: string | null) => s && translateText(lang, s);
  return {
    from: period.fromDay, to: period.toDay, page, pageSize, ...counts,
    retentionDays: CHANNEL_REQUEST_RETENTION_DAYS,
    kinds: REQUEST_KINDS.map(kind => ({ kind, label: text(KIND_LABEL[kind]) })),
    items: rows.map(r => ({
      id: r.id, branchId: r.branch_id, branchName: branches.get(r.branch_id), platform: r.platform, kind: r.kind, kindLabel: text(KIND_LABEL[r.kind]),
      ok: r.ok, code: r.code, reason: text(reasonOf(r.code, r.message)), orders: r.order_refs,
      durationMs: r.duration_ms, repeats: r.repeats, firstAt: r.created_at, lastAt: r.last_at,
    })),
  };
}

@Injectable()
export class ChannelRequestLog implements OnModuleInit {
  private readonly logger = new Logger('PlatformIstekleri');
  /** Sırayla yazılır: tekrar sayımı bir önceki satıra bakar. */
  private tail: Promise<void> = Promise.resolve();
  private waiting = 0;
  private lastAt = 0;
  constructor(private readonly db: PrismaService, private readonly drivers: DeliveryDrivers) {}

  onModuleInit() {
    this.drivers.record = (s, platform, r) => this.push(s, platform, r);
  }

  private push(s: Scope, platform: string, r: ChannelResult) {
    if (this.db.closing || this.waiting >= MAX_WAITING) return;
    // Aynı milisaniyedeki iki kaydın sırası belli kalsın: hangisinin son olduğu tekrar sayımını belirler.
    const at = new Date((this.lastAt = Math.max(Date.now(), this.lastAt + 1)));
    this.waiting++;
    const work = this.tail.then(() => requestMetaStorage.exit(() => this.write(s, platform, r, at)))
      .catch((e: Error) => this.logger.warn(`Platform isteği kaydedilemedi: ${e.message}`))
      .finally(() => { this.waiting--; });
    this.tail = work;
    void this.db.trackBackground(work);
  }

  /**
   * Aynı sonuç yinelenirse yeni satır açılmaz, sayılır (en çok bir gün). Sipariş getirmeyen
   * başarılı sorgu yazılmaz; yalnız hatadan sonraki ilk düzelme yazılır.
   */
  private write({ accountId, branchId }: Scope, platform: string, r: ChannelResult, at: Date) {
    const quiet = r.kind === 'ORDERS' && r.ok && !r.orders.length;
    const when = at.toISOString();
    return this.db.run({ accountId }, async tx => { await tx.$executeRaw`
      WITH last AS (
        SELECT id, ok, code, message, order_refs, created_at FROM pos_channel_requests
        WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid AND platform = ${platform} AND kind = ${r.kind}
        ORDER BY last_at DESC, created_at DESC LIMIT 1),
      bump AS (
        UPDATE pos_channel_requests p SET repeats = p.repeats + 1, last_at = ${when}::timestamp, duration_ms = ${r.durationMs}
        FROM last WHERE p.id = last.id AND NOT ${quiet} AND last.ok = ${r.ok} AND last.code IS NOT DISTINCT FROM ${r.code}
          AND last.message IS NOT DISTINCT FROM ${r.message} AND last.order_refs = ${r.orders}::text[]
          AND last.created_at > ${when}::timestamp - interval '1 day'
        RETURNING 1)
      INSERT INTO pos_channel_requests (account_id, branch_id, platform, kind, ok, code, message, order_refs, duration_ms, created_at, last_at)
      SELECT ${accountId}::uuid, ${branchId}::uuid, ${platform}, ${r.kind}, ${r.ok}, ${r.code}, ${r.message}, ${r.orders}::text[], ${r.durationMs}, ${when}::timestamp, ${when}::timestamp
      WHERE NOT EXISTS (SELECT 1 FROM bump) AND (NOT ${quiet} OR EXISTS (SELECT 1 FROM last WHERE NOT ok))`; });
  }
}
