/**
 * Bütün şubelerin yemek platformları tek listede; toplu açma, kapama ve
 * hazırlama süresi (docs/sozlesme/merkez-platformlar.md).
 * Şube başına kural `settings.ts`tedir; burada yalnız dolaşılır.
 */
import { BadRequestException, HttpException, Logger } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import type { Access } from '../../access/access';
import { recordedClock, recordedDayShift, zonedInstant } from '../../common/clock';
import type { PrismaService, Tx } from '../../db/prisma.service';
import { translateText } from '../../i18n/dictionary';
import { requestLanguage } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { PLATFORMS, PREP_MINUTES } from './delivery.dto';
import type { DeliveryDrivers } from './drivers';
import { connectionState } from './reports';
import { adminScope, settings, setPrepTime, switchChannel, type Settings } from './settings';

/** Açarken her satır platforma sorulur (en çok 4 sn); istek bu sınırla dakikalarca sürmez. */
const MAX_ROWS = 100;
const PARALLEL = 4;
const logger = new Logger('PlatformToplu');

/** Günlüğe yazılacak hata türü: ad ve kod. Hatanın metni bağlantı bilgisi taşıyabilir, yazılmaz. */
function errorKind(e: unknown): string {
  const { name, code } = (e ?? {}) as { name?: unknown; code?: unknown };
  const safe = (v: unknown) => (typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{1,60}$/.test(v) ? v : null);
  return [safe(name), safe(code)].filter(Boolean).join(' ') || 'bilinmiyor';
}

export class PlatformBulkDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_ROWS) @ArrayUnique() @IsUUID(undefined, { each: true }) branchIds!: string[];
  @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsIn(PLATFORMS, { each: true }) platforms!: string[];
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsIn(PREP_MINUTES) minutes?: number;
}

type Row = { branchId: string; platform: string; status: 'CHANGED' | 'UNCHANGED' | 'SKIPPED' | 'FAILED' | 'UNKNOWN'; code?: string; message?: string };
type Today = { branch_id: string; channel: string; orders: number; total: number; cancelled: number; waiting: number };
const NONE = { orders: 0, total: 0, cancelled: 0, waiting: 0 };

export async function platformsOverview(tx: Tx, access: Access, now = new Date()) {
  const branches = (await tx.branch.findMany({
    where: { archivedAt: null, business: { archivedAt: null } },
    select: { id: true, name: true, businessId: true, timezone: true, dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } }, business: { select: { name: true, timezone: true, currency: true } } },
    orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
  })).filter(b => access.coversBranch('POS_MANAGE', b)).map(b => {
    const timezone = b.timezone ?? b.business.timezone ?? 'Europe/Istanbul';
    const shift = recordedDayShift(b.dayCutoffHour, b.salesTarget);
    const today = recordedClock(now, timezone, shift).day;
    return { ...b, today, start: zonedInstant(today, shift, timezone) };
  });
  const ids = branches.map(b => b.id);
  // Yalnız bağlantılar okunur; aynı satırdaki QR menü ayarı büyük olabilir.
  const saved = new Map((ids.length ? await tx.$queryRaw<{ branch_id: string; platforms: Settings['platforms'] | null }[]>`
    SELECT branch_id, settings->'platforms' AS platforms FROM pos_delivery_settings
    WHERE account_id = ${access.accountId}::uuid AND branch_id = ANY(${ids}::uuid[])` : []).map(r => [r.branch_id, r.platforms]));
  // Bekleyen sipariş gün dönse de bekler; tutar ve sayı şubenin kendi iş günüdür.
  const rows = ids.length ? await tx.$queryRaw<Today[]>`
    SELECT d.branch_id, d.channel,
      (count(*) FILTER (WHERE d.created_at >= b.start AND d.status NOT IN ('FAILED','REJECTED','CANCELLED')))::int AS orders,
      coalesce(sum(t.total) FILTER (WHERE d.created_at >= b.start AND d.status NOT IN ('FAILED','REJECTED','CANCELLED')), 0)::float8 AS total,
      (count(*) FILTER (WHERE d.created_at >= b.start AND d.status IN ('FAILED','REJECTED','CANCELLED')))::int AS cancelled,
      (count(*) FILTER (WHERE d.status = 'PENDING'))::int AS waiting
    FROM (SELECT x.id, x.at::timestamptz AT TIME ZONE 'UTC' AS start
      FROM unnest(${ids}::uuid[], ${branches.map(b => b.start.toISOString())}::text[]) AS x(id, at)) b
    JOIN pos_deliveries d ON d.branch_id = b.id AND (d.created_at >= b.start OR d.status = 'PENDING')
    JOIN pos_tickets t ON t.id = d.ticket_id
    WHERE d.account_id = ${access.accountId}::uuid AND d.channel = ANY(${PLATFORMS}::text[])
    GROUP BY d.branch_id, d.channel` : [];
  const counts = new Map(rows.map(({ branch_id, channel, ...r }) => [branch_id + channel, r]));
  return {
    prepMinutes: PREP_MINUTES,
    maxRows: MAX_ROWS,
    requestLog: true,
    branches: branches.map(b => ({
      branchId: b.id, branchName: b.name, businessId: b.businessId, businessName: b.business.name, currency: b.business.currency, today: b.today,
      platforms: PLATFORMS.map(platform => {
        const c = saved.get(b.id)?.[platform];
        const state = connectionState(c);
        return { platform, state, minutes: state === 'NONE' ? null : c!.minutes, ...(counts.get(b.id + platform) ?? NONE) };
      }),
    })),
  };
}

/**
 * Her satır kendi işleminde: birinin hatası ötekini geri almaz ve yanıtı kesmez. İş bitmeden çıkan
 * hatada işlem kesin geri alınmıştır (`FAILED`). İş bitip kayıt yanıtı gelmezse yazılıp yazılmadığı
 * bilinmez (`UNKNOWN`); yinelenmez, kişi listeyi yeniden okur.
 */
export async function platformsBulk(db: PrismaService, access: Access, dto: PlatformBulkDto, drivers: DeliveryDrivers) {
  const { enabled, minutes } = dto;
  if (enabled == null && minutes == null) throw new BadRequestException(tmsg('Açık/kapalı durumunu ya da hazırlama süresini seçin.'));
  if (dto.branchIds.length * dto.platforms.length > MAX_ROWS) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_PLATFORM_ROWS_LIMIT', message: tmsg('Tek seferde en çok {n} şube ve platform eşleşmesi değişir.', { n: MAX_ROWS }) });
  }
  const apply = async (branchId: string, platform: string): Promise<Row> => {
    const row = { branchId, platform };
    let finished = false;
    try {
      return await db.run(access, async (tx): Promise<Row> => {
        const s = await adminScope(tx, access, branchId);
        const c = (await settings(tx, s, true)).platforms[platform];
        if (connectionState(c) === 'NONE') return { ...row, status: 'SKIPPED', code: 'NOT_CONNECTED', message: tmsg('Bu şubede platform bağlı değil.') };
        let changed = false;
        if (minutes != null) changed = await setPrepTime(tx, s, access, platform, minutes) || changed;
        if (enabled != null) changed = await switchChannel(tx, s, access, platform, enabled, drivers) || changed;
        finished = true;
        return { ...row, status: changed ? 'CHANGED' : 'UNCHANGED' };
      }, { timeoutMs: 30000 });
    } catch (e) {
      if (finished || !(e instanceof HttpException)) {
        const code = finished ? 'RESULT_UNKNOWN' : 'NOT_APPLIED';
        logger.error(`Toplu platform değişikliği: ${code} (şube ${branchId}, ${platform}, hata ${errorKind(e)})`);
        return finished
          ? { ...row, status: 'UNKNOWN', code: 'RESULT_UNKNOWN', message: tmsg('Sonuç doğrulanamadı. Listeyi yenileyip bu satıra yeniden bakın.') }
          : { ...row, status: 'FAILED', code: 'NOT_APPLIED', message: tmsg('Değişiklik yapılamadı. Bu satırda hiçbir şey değişmedi.') };
      }
      const body = e.getResponse();
      const { code, message } = (typeof body === 'string' ? { message: body } : body) as { code?: string; message?: string };
      return { ...row, status: 'FAILED', ...(code ? { code } : {}), message: message ?? e.message };
    }
  };
  // Aynı şubenin satırları aynı ayar kilidini bekler; şubeler koşut, şubenin satırları sırayla gider.
  const results: Row[][] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, dto.branchIds.length) }, async () => {
    while (next < dto.branchIds.length) {
      const i = next++;
      results[i] = [];
      for (const platform of dto.platforms) results[i].push(await apply(dto.branchIds[i], platform));
    }
  }));
  // Dil katmanı yalnız hata yanıtını çevirir; buradaki nedenler başarılı yanıtın içindedir.
  const lang = await requestLanguage();
  const all = results.flat().map(r => r.message ? { ...r, message: translateText(lang, r.message) } : r);
  const n = (status: Row['status']) => all.filter(r => r.status === status).length;
  return { changed: n('CHANGED'), unchanged: n('UNCHANGED'), skipped: n('SKIPPED'), failed: n('FAILED'), unknown: n('UNKNOWN'), results: all };
}
