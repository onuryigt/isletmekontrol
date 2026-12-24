/**
 * Tek kullanımlık kupon (docs/pos-4b.md "Tek kullanımlık kupon").
 *
 * Kod bir kampanyaya bağlıdır ve toplu üretilir. Kasada girilince adisyona
 * ayrılır; ödemede hakkı `claimPromoRights` kesinleştirir. Durum saklanmaz:
 * kodun adisyonundan ve süreden bulunur, bu yüzden iptal, yeniden açma ve tam
 * iade kodu kendiliğinden serbest bırakır. Süresi dolan kod, başka adisyon
 * alana ya da iptal edilene dek girildiği adisyonda geçerli kalır.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosPromotion } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { escapeLike, trMatch } from '../db/tr-search';
import { tmsg } from '../i18n/msg';
import { type Lang, t } from '../i18n/dictionary';
import { toCsv } from '../reports/csv';
import { actorName } from '../stock/stock-common';
import { buildXlsx } from '../timesheet/xlsx';
import type { CancelCouponsDto, CouponExportQueryDto, CouponListQueryDto, CouponStatus, GenerateCouponsDto } from './ops.dto';
import type { TicketCommandDto } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { applied, HOLDS } from './promo-rights';
import { localDateRange } from './promotions';

/** 0/O, 1/I/L ve U/V karışmaz: 30 harf ve rakam, 10 hane. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 10;
/** Kodun ödenmemiş adisyonda ayrılı kaldığı süre. */
const RESERVE_MS = 4 * 60 * 60_000;
const PAGE = 50;

const newCode = () => Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
/** Basılan ve ekranda görünen biçim: ABCDE-23456. */
export const couponText = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`;
/** Elle yazılan kod: büyük-küçük harf, boşluk ve tire önemsizdir. Türkçe klavyenin ı ve i harfi kodda yoktur. */
export const couponKey = (typed: string) => typed.toUpperCase().replace(/[\s-]/g, '');

// ---- Yanlış deneme sınırı ----

const MISS_LIMIT = 10;
const MISS_WINDOW_MS = 10 * 60_000;

const locked = () => new HttpException({ statusCode: 429, code: 'POS_COUPON_LOCKED', message: tmsg('Çok fazla yanlış kod girildi. 10 dakika sonra yeniden deneyin.') }, HttpStatus.TOO_MANY_REQUESTS);

/**
 * Kasada art arda 10 yanlış koddan sonra kod girişi durur: kod deneyerek bulunmasın.
 * Kod, adisyon işleminden önce ayrı bir işlemde aranır: komut reddedilip geri alınsa
 * da yanlış deneme sayılır. Sayaç veritabanındadır; bütün sunucular aynı sayacı görür.
 * Dönen hata adisyon işleminde, kodun sırası gelince fırlatılır: tekrar gelen komut
 * kayıtlı sonucunu alır, bayat ya da kilitli adisyon kendi nedenini söyler.
 */
export async function couponAttempt(db: PrismaService, ctx: StaffCtx, ticketId: string, dto: TicketCommandDto): Promise<HttpException | null> {
  const typed = dto.type === 'APPLY_PROMOTION' && !dto.offline ? dto.couponCode : undefined;
  if (!typed) return null;
  return db.run({ accountId: ctx.accountId }, async (tx) => {
    const t = await tx.posTicket.findUnique({ where: { id: ticketId }, select: { branchId: true, status: true, version: true } });
    if (!t || t.branchId !== ctx.branchId || t.status !== 'OPEN' || t.version !== dto.version) return null;
    const actorId = ctx.terminalId || ctx.membershipId;
    const since = new Date(Date.now() - MISS_WINDOW_MS);
    const row = await tx.posCouponMiss.findUnique({ where: { accountId_actorId: { accountId: ctx.accountId, actorId } } });
    if (row && row.count >= MISS_LIMIT && row.windowStartedAt > since) return locked();
    if (await promotionOfCode(tx, ctx.businessId, typed)) return null;
    // Tek cümle: aynı anda gelen yanlış kodlar birbirini ezmez, sınırı aşan da kilitli sayılır.
    const [miss] = await tx.$queryRaw<{ count: number }[]>(Prisma.sql`
      INSERT INTO pos_coupon_misses AS m (account_id, actor_id, count, window_started_at)
      VALUES (${ctx.accountId}::uuid, ${actorId}::uuid, 1, ${new Date()})
      ON CONFLICT (account_id, actor_id) DO UPDATE SET
        count = CASE WHEN m.window_started_at > ${since} THEN LEAST(m.count, ${MISS_LIMIT}) + 1 ELSE 1 END,
        window_started_at = CASE WHEN m.window_started_at > ${since} THEN m.window_started_at ELSE EXCLUDED.window_started_at END
      RETURNING count`);
    return miss.count > MISS_LIMIT ? locked() : null;
  });
}

/** Yazılan kodun kampanyası: önce ortak kod, sonra tek kullanımlık kod. */
export async function promotionOfCode(tx: Tx, businessId: string, typed: string) {
  const shared = await tx.posPromotion.findFirst({ where: { businessId, applyMode: 'COUPON', couponCode: { equals: escapeLike(typed.trim()), mode: 'insensitive' } }, orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }] });
  if (shared) return { promotion: shared, single: null };
  const single = await findCoupon(tx, businessId, typed);
  return single && { promotion: single.promotion, single };
}

// ---- Adisyon tarafı ----

export function findCoupon(tx: Tx, businessId: string, typed: string) {
  return tx.posCouponCode.findFirst({
    where: { businessId, code: couponKey(typed), promotion: { applyMode: 'COUPON', couponKind: 'SINGLE' } },
    include: { promotion: true },
  });
}

/** Kodun durumu: `c` kod, `p` kampanya, `t` adisyon. */
const status = (now: Date) => Prisma.sql`CASE
  WHEN c.cancelled_at IS NOT NULL THEN 'CANCELLED'
  WHEN ${HOLDS} AND ${applied} THEN 'USED'
  WHEN t.status = 'OPEN' AND c.reserved_until > ${now} THEN 'RESERVED'
  ELSE 'AVAILABLE' END`;
const FROM = Prisma.sql`FROM pos_coupon_codes c
  JOIN pos_promotions p ON p.account_id = c.account_id AND p.id = c.promotion_id
  LEFT JOIN pos_tickets t ON t.account_id = c.account_id AND t.id = c.ticket_id`;

/**
 * Kodu adisyona ayırır; başkasındaysa durumunu döner ve dokunmaz. Kod satırı
 * önce kilitlenir, durum sonra okunur: iki kasadan yalnız biri geçer.
 */
export async function reserveCoupon(tx: Tx, id: string, ticketId: string, staffName: string, now: Date): Promise<CouponStatus> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_coupon_codes WHERE id = ${id}::uuid FOR UPDATE`);
  const [row] = await tx.$queryRaw<{ status: CouponStatus; own: boolean }[]>(Prisma.sql`
    SELECT ${status(now)} AS status, c.ticket_id IS NOT DISTINCT FROM ${ticketId}::uuid AS own ${FROM} WHERE c.id = ${id}::uuid`);
  if (row.status !== 'AVAILABLE' && !(row.status === 'RESERVED' && row.own)) return row.status;
  await tx.posCouponCode.update({ where: { id }, data: { ticketId, reservedAt: now, reservedUntil: new Date(now.getTime() + RESERVE_MS), reservedByName: staffName } });
  return 'AVAILABLE';
}

/** Kupon adisyondan kaldırıldı. */
export async function freeCoupon(tx: Tx, ticketId: string, promotionId: string) {
  await tx.posCouponCode.updateMany({ where: { ticketId, promotionId }, data: { ticketId: null, reservedAt: null, reservedUntil: null, reservedByName: null } });
}

// ---- Panel ----

interface CouponRow { id: string; code: string; status: CouponStatus; batchId: string; at: Date; ticketNumber: number | null; cashier: string | null }

const STATUS_LABEL: Record<CouponStatus, string> = { AVAILABLE: 'Kullanılmadı', RESERVED: 'Adisyonda', USED: 'Kullanıldı', CANCELLED: 'İptal edildi' };

@Injectable()
export class PosCouponCodesService {
  constructor(private readonly db: PrismaService) {}

  private async promo(tx: Tx, access: Access, id: string): Promise<PosPromotion> {
    const p = await tx.posPromotion.findUnique({ where: { id, accountId: access.accountId } });
    if (!p) throw new NotFoundException('Promosyon bulunamadı.');
    if (!access.coversBusiness('POS_MANAGE', p.businessId)) throw new ForbiddenException('Bu işletmenin satış ekranı işlem kurallarını yönetme yetkiniz yok.');
    return p;
  }

  generate(access: Access, promotionId: string, dto: GenerateCouponsDto) {
    return this.db.run(access, async (tx) => {
      const p = await this.promo(tx, access, promotionId);
      if (p.applyMode !== 'COUPON' || p.couponKind !== 'SINGLE' || p.archivedAt) {
        throw new BadRequestException({ statusCode: 400, code: 'POS_COUPON_KIND', message: tmsg('Kod yalnız tek kullanımlık kuponlu kampanyada üretilir.') });
      }
      // Aynı istek aynı anda iki kez gelirse ikincisi ilkinin partisini bulur.
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-kupon:${access.accountId}:${dto.requestId}`}, 0))`);
      const select = { id: true, promotionId: true, count: true, createdAt: true, createdByName: true } as const;
      const existing = await tx.posCouponBatch.findUnique({ where: { accountId_requestId: { accountId: access.accountId, requestId: dto.requestId } }, select });
      if (existing && existing.promotionId !== p.id) throw new ConflictException({ statusCode: 409, code: 'POS_COUPON_REQUEST_USED', message: tmsg('Bu istek başka bir kampanyada kullanıldı. Yeniden deneyin.') });
      if (existing) return { batch: existing };
      const batch = await tx.posCouponBatch.create({
        data: { accountId: access.accountId, businessId: p.businessId, promotionId: p.id, requestId: dto.requestId, count: dto.count, createdByName: await actorName(tx, access) }, select,
      });
      // Çakışan kod atlanır, eksik kalan yeniden üretilir.
      for (let left = dto.count; left > 0; ) {
        left -= await tx.$executeRaw(Prisma.sql`
          INSERT INTO pos_coupon_codes (id, account_id, business_id, promotion_id, batch_id, code)
          SELECT x.id, ${access.accountId}::uuid, ${p.businessId}::uuid, ${p.id}::uuid, ${batch.id}::uuid, x.code
          FROM unnest(${Array.from({ length: left }, () => randomUUID())}::uuid[], ${Array.from({ length: left }, newCode)}::text[]) AS x(id, code)
          ON CONFLICT DO NOTHING`);
      }
      await audit(tx, access, { action: 'pos.coupons_generated', entityType: 'PosPromotion', entityId: p.id, meta: { name: p.name, count: dto.count, businessId: p.businessId } });
      return { batch };
    }, { timeoutMs: 30_000 });
  }

  /** Süzülmüş kodlar; `counts` durum süzgeci dışındaki süzgeçlerle. */
  private async rows(tx: Tx, p: PosPromotion, q: CouponListQueryDto, timezone: string) {
    const range = localDateRange(q.from, q.to, timezone);
    const where: Prisma.Sql[] = [];
    if (range.startsAt) where.push(Prisma.sql`at >= ${range.startsAt}`);
    if (range.endsAt) where.push(Prisma.sql`at <= ${range.endsAt}`);
    if (q.ticket) where.push(Prisma.sql`"ticketNumber" = ${q.ticket}`);
    if (q.cashier) where.push(trMatch(Prisma.sql`cashier`, q.cashier));
    if (q.q) where.push(Prisma.sql`code LIKE ${`${couponKey(q.q).replace(/[\\%_]/g, '\\$&')}%`}`);
    // Serbest kalan kodda eski adisyon ve kasiyer görünmez.
    const list = Prisma.sql`SELECT id, code, status, batch_id AS "batchId",
        CASE status WHEN 'CANCELLED' THEN cancelled_at WHEN 'AVAILABLE' THEN created_at ELSE reserved_at END AS at,
        CASE WHEN status IN ('USED', 'RESERVED') THEN number END AS "ticketNumber",
        CASE status WHEN 'CANCELLED' THEN cancelled_by_name WHEN 'AVAILABLE' THEN NULL ELSE reserved_by_name END AS cashier
      FROM (SELECT c.*, t.number, b.created_at, ${status(new Date())} AS status ${FROM}
        JOIN pos_coupon_batches b ON b.account_id = c.account_id AND b.id = c.batch_id
        WHERE c.account_id = ${p.accountId}::uuid AND c.promotion_id = ${p.id}::uuid ${q.batchId ? Prisma.sql`AND c.batch_id = ${q.batchId}::uuid` : Prisma.empty}) x`;
    const filtered = Prisma.sql`FROM (${list}) y ${where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty}`;
    const counts: Record<CouponStatus, number> = { AVAILABLE: 0, RESERVED: 0, USED: 0, CANCELLED: 0 };
    for (const r of await tx.$queryRaw<{ status: CouponStatus; n: number }[]>(Prisma.sql`SELECT status, count(*)::int AS n ${filtered} GROUP BY 1`)) counts[r.status] = r.n;
    const byStatus = q.status ? Prisma.sql`${where.length ? Prisma.sql`AND` : Prisma.sql`WHERE`} status = ${q.status}` : Prisma.empty;
    const page = (limit: Prisma.Sql) => tx.$queryRaw<CouponRow[]>(Prisma.sql`SELECT * ${filtered} ${byStatus} ORDER BY at DESC, code ${limit}`);
    return { counts, total: q.status ? counts[q.status] : Object.values(counts).reduce((a, n) => a + n, 0), page };
  }

  private async timezone(tx: Tx, businessId: string) {
    return (await tx.business.findUnique({ where: { id: businessId }, select: { timezone: true } }))!.timezone;
  }

  list(access: Access, promotionId: string, q: CouponListQueryDto) {
    return this.db.run(access, async (tx) => {
      const p = await this.promo(tx, access, promotionId);
      const { counts, total, page } = await this.rows(tx, p, q, await this.timezone(tx, p.businessId));
      const rows = await page(Prisma.sql`LIMIT ${PAGE} OFFSET ${((q.page ?? 1) - 1) * PAGE}`);
      const batches = await tx.posCouponBatch.findMany({ where: { accountId: access.accountId, promotionId: p.id }, orderBy: { createdAt: 'desc' }, select: { id: true, count: true, createdAt: true, createdByName: true } });
      return { rows: rows.map((r) => ({ ...r, code: couponText(r.code) })), counts, total, page: q.page ?? 1, pageSize: PAGE, batches };
    });
  }

  export(access: Access, promotionId: string, q: CouponExportQueryDto, lang: Lang) {
    return this.db.run(access, async (tx) => {
      const p = await this.promo(tx, access, promotionId);
      const timezone = await this.timezone(tx, p.businessId);
      const rows = await (await this.rows(tx, p, q, timezone)).page(Prisma.empty);
      const at = new Intl.DateTimeFormat('tr-TR', { timeZone: timezone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const columns: { header: string; value: (r: CouponRow) => string | number | null }[] = [
        { header: t(lang, 'Kod'), value: (r) => couponText(r.code) },
        { header: t(lang, 'Durum'), value: (r) => t(lang, STATUS_LABEL[r.status]) },
        { header: t(lang, 'Tarih'), value: (r) => at.format(r.at) },
        { header: t(lang, 'Adisyon'), value: (r) => r.ticketNumber },
        { header: t(lang, 'Kasiyer'), value: (r) => r.cashier },
      ];
      if (q.format === 'xlsx') {
        const sheet = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r)))];
        return { filename: 'kuponlar.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: buildXlsx([{ name: t(lang, 'Kuponlar'), rows: sheet, widths: [16, 16, 18, 12, 24] }]) };
      }
      return { filename: 'kuponlar.csv', mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows) };
    }, { timeoutMs: 30_000 });
  }

  /** Yalnız kullanılmamış ve adisyonda olmayan kodlar iptal edilir. */
  cancel(access: Access, promotionId: string, dto: CancelCouponsDto) {
    return this.db.run(access, async (tx) => {
      const p = await this.promo(tx, access, promotionId);
      const pick = Prisma.sql`c.account_id = ${p.accountId}::uuid AND c.promotion_id = ${p.id}::uuid AND ${dto.batchId ? Prisma.sql`c.batch_id = ${dto.batchId}::uuid` : Prisma.sql`c.id = ANY(${dto.ids ?? []}::uuid[])`}`;
      await tx.$queryRaw(Prisma.sql`SELECT count(*) FROM (SELECT id FROM pos_coupon_codes c WHERE ${pick} ORDER BY id FOR UPDATE) x`);
      const now = new Date();
      const cancelled = await tx.$executeRaw(Prisma.sql`
        UPDATE pos_coupon_codes SET cancelled_at = ${now}, cancelled_by_name = ${await actorName(tx, access)}
        WHERE id IN (SELECT c.id ${FROM} WHERE ${pick} AND ${status(now)} = 'AVAILABLE')`);
      if (cancelled) await audit(tx, access, { action: 'pos.coupons_cancelled', entityType: 'PosPromotion', entityId: p.id, meta: { name: p.name, count: cancelled, businessId: p.businessId } });
      return { cancelled };
    }, { timeoutMs: 30_000 });
  }
}
