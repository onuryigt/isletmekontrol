/**
 * POS-4b: promosyonun panel tarafı — tanım doğrulama (elle/kupon, kullanım
 * sınırı, kampanya koşulları, haftalık program, aynı gün aralığı), liste
 * satırı (durum, başlamasına kalan süre, tek biçimleyiciyle tarih/saat,
 * kullanım sayacı ve ciro etkisi, bitiş özeti), aç/kapa ve arşiv, öncelik
 * sırası, günlere göre özet ve örnek sepet simülatörü (yazmaz).
 *
 * Kullanım ve ciro, ödenmiş (iptal/birleştirme değil) POS adisyonlarının
 * promosyon notlarından okunur: not, adisyon ödenmeden önceki son
 * değerlendirmedir (ödeme anında donar). Kullanım hakkı: promo-rights.ts.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosPromotion } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { PosEventsService } from './events.service';
import { lineTotal } from './money';
import { HHMM, PatchPromotionDto, PromotionDto, PromotionOrderDto, SimulatePromotionDto } from './ops.dto';
import { lockTypes } from './delivery/customer-types';
import type { StaffCtx } from './pos-auth.service';
import { assertTicketsVisible } from './ticket-visibility';
import { priceTicket } from './pricing';
import { CouponReason, customerTypeOf, manualChoices, promoDefOf } from './promo-ops';
import { customerRights, entitledMember, holdsPromoRight, memberByRef, usageCounts } from './promo-rights';
import { applyPromotions, formatPromoWindow, localDateRange, PROMO_STATUS_LABEL, promoStatus, type PromoLine, type PromotionDef } from './promotions';
import { memberEffect } from './promo-members';
import { promoNotesView, promoNoteText } from './promo-note-language';
import { prepareLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { imageAddress, lockMobileContent } from '../mobile-app/mobile-files';
import { escapeLike } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const invalid = (message: string) => bad('POS_PROMO_INVALID', message);
const COUPON = /^[A-Za-z0-9_-]{3,32}$/;

/**
 * Promosyon tanımını doğrular ve kayda hazırlar (oluştur, güncelle, simülatör
 * taslağı). Tarih yalnız gün olarak gelirse şubenin/işletmenin saat diliminde
 * günün başı ve sonu sayılır: aynı gün başlayıp biten aralık geçerlidir.
 */
export function promoData(dto: PromotionDto, timezone: string) {
  if (dto.dailyStart && !HHMM.test(dto.dailyStart)) throw invalid(tmsg('Başlangıç saati SS:DD olmalı.'));
  if (dto.dailyEnd && !HHMM.test(dto.dailyEnd)) throw invalid(tmsg('Bitiş saati SS:DD olmalı.'));
  if (!!dto.dailyStart !== !!dto.dailyEnd) throw invalid(tmsg('Günlük saat aralığının iki ucunu da girin (ya da ikisini de boş bırakın).'));
  if (dto.dailyStart && dto.dailyStart === dto.dailyEnd) throw invalid(tmsg('Günlük saat aralığının başı ve sonu aynı olamaz.'));
  const range = localDateRange(dto.startsAt, dto.endsAt, timezone);
  if (range.startsAt && range.endsAt && range.startsAt >= range.endsAt) throw invalid(tmsg('Bitiş tarihi başlangıçtan sonra olmalı.'));
  const value = dto.effectValue ?? 0;
  if (dto.effectType === 'PERCENT' && (value < 1 || value > 10_000)) throw invalid(tmsg('Yüzde 0 ile 100 arasında olmalı.'));
  if ((dto.effectType === 'AMOUNT' || dto.effectType === 'FIXED_PRICE') && value < (dto.effectType === 'AMOUNT' ? 1 : 0)) throw invalid(tmsg('Tutarı girin.'));
  if (dto.effectType === 'BUY_X_PAY_Y' && (!dto.buyQty || !dto.payQty || dto.payQty >= dto.buyQty)) throw invalid(tmsg('"X al Y öde"de Y, X\'ten küçük olmalı.'));
  if (dto.effectType !== 'PERCENT' && dto.effectType !== 'AMOUNT' && dto.scope === 'TICKET') throw invalid(tmsg('Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.'));
  // ---- POS-4b ----
  const applyMode = dto.applyMode ?? 'AUTO';
  const code = dto.couponCode?.trim() || null;
  const couponKind = applyMode === 'COUPON' ? (dto.couponKind ?? 'SHARED') : 'SHARED';
  if (couponKind === 'SINGLE' && code) throw invalid(tmsg('Tek kullanımlık kuponda ortak kod girilmez; kodlar kaydettikten sonra üretilir.'));
  if (applyMode === 'COUPON' && couponKind === 'SHARED' && !code) throw invalid(tmsg('Kupon kodunu girin.'));
  if (applyMode !== 'COUPON' && code) throw invalid(tmsg('Kupon kodu yalnız kuponlu promosyonda girilir.'));
  if (code && !COUPON.test(code)) throw invalid(tmsg('Kupon kodu 3–32 karakter olmalı (harf, rakam, - ve _).'));
  if (dto.effectType === 'FREE_ITEM' && applyMode !== 'COUPON') throw invalid(tmsg('Ücretsiz ürün yalnız kupon koduyla verilir.'));
  if (dto.effectType === 'FREE_ITEM' && !dto.itemIds?.length && !dto.categoryIds?.length) throw invalid(tmsg('Ücretsiz verilecek ürünü seçin.'));
  if (dto.customerLimitDays ? !dto.customerLimit : (dto.customerLimit ?? 1) > 1) throw invalid(tmsg('Müşteri başına sınır için kaç günde kaç kez kullanılacağını girin.'));
  const conditions = dto.conditions ?? [];
  if (dto.effectType === 'CONDITIONS' && !conditions.length) throw invalid(tmsg('Kampanyaya en az bir koşul ekleyin.'));
  if (dto.effectType !== 'CONDITIONS' && conditions.length) throw invalid(tmsg('Koşullar yalnız "kampanya koşulları" etkisinde girilir.'));
  for (const c of conditions) {
    for (const [side, label] of [[c.primary, 'Birincil'], [c.secondary, 'İkincil']] as const) {
      if (!(side?.itemIds?.length || side?.categoryIds?.length)) throw invalid(tmsg('"{title}": {label} ürün için en az bir ürün ya da kategori seçin.', { title: c.title, label }));
    }
    if (c.effectType === 'PERCENT' && (c.effectValue < 1 || c.effectValue > 10_000)) throw invalid(tmsg('"{title}": yüzde 0 ile 100 arasında olmalı.', { title: c.title }));
    if (c.effectType === 'AMOUNT' && c.effectValue < 1) throw invalid(tmsg('"{title}": indirim tutarını girin (0 olamaz).', { title: c.title }));
  }
  const schedule = dto.schedule ?? [];
  return {
    kind: dto.kind,
    name: dto.name,
    description: dto.description ?? null,
    active: dto.active ?? true,
    priority: dto.priority ?? 0,
    stackable: dto.stackable ?? false,
    itemIds: dto.itemIds ?? [],
    categoryIds: dto.categoryIds ?? [],
    triggerItemIds: dto.triggerItemIds ?? [],
    triggerCategoryIds: dto.triggerCategoryIds ?? [],
    triggerQty: dto.triggerQty ?? 1,
    minSubtotal: dto.minSubtotal ?? null,
    orderTypes: dto.orderTypes ?? [],
    branchIds: dto.branchIds ?? [],
    requireCustomer: dto.requireCustomer ?? false,
    customerTypeIds: [...new Set(dto.customerTypeIds ?? [])],
    memberIds: [...new Set(dto.memberIds ?? [])],
    startsAt: range.startsAt,
    endsAt: range.endsAt,
    // Haftalık program doluysa gün ve günlük saat yerine geçer (boşaltılır).
    weekdays: schedule.length ? [] : [...new Set(dto.weekdays ?? [])].sort(),
    dailyStart: schedule.length ? null : (dto.dailyStart ?? null),
    dailyEnd: schedule.length ? null : (dto.dailyEnd ?? null),
    effectType: dto.effectType,
    effectValue: dto.effectType === 'BUY_X_PAY_Y' || dto.effectType === 'CONDITIONS' || dto.effectType === 'FREE_ITEM' ? 0 : value,
    buyQty: dto.effectType === 'BUY_X_PAY_Y' ? dto.buyQty! : null,
    payQty: dto.effectType === 'BUY_X_PAY_Y' ? dto.payQty! : null,
    scope: dto.scope ?? 'LINE',
    applyMode,
    couponCode: applyMode === 'COUPON' ? code?.toUpperCase() ?? null : null,
    couponKind,
    usageLimit: dto.usageLimit ?? null,
    customerLimit: dto.customerLimit ?? null,
    customerLimitDays: dto.customerLimitDays ?? null,
    conditions: conditions.length
      ? (conditions.map((c) => ({
          title: c.title,
          primary: { qty: c.primary.qty, itemIds: c.primary.itemIds ?? [], categoryIds: c.primary.categoryIds ?? [] },
          secondary: { qty: c.secondary.qty, itemIds: c.secondary.itemIds ?? [], categoryIds: c.secondary.categoryIds ?? [] },
          effectType: c.effectType,
          effectValue: c.effectValue,
        })) as Prisma.InputJsonValue)
      : Prisma.DbNull,
    schedule: schedule.length ? (schedule.map((s) => ({ weekday: s.weekday, start: s.start, end: s.end })) as Prisma.InputJsonValue) : Prisma.DbNull,
  };
}

/** Uygulamadaki görünüm; bu alanı bilmeyen eski ekran göndermez, kayıtlı değer kalır. */
export async function promoApp(tx: Tx, s: { accountId: string; businessId: string }, { app }: PromotionDto) {
  if (!app) return {};
  if (app.imageUrl) await lockMobileContent(tx, s.businessId);
  return { appHidden: app.hidden ?? false, appFeatured: app.featured ?? false, appPin: app.pin ?? null, appText: app.text || null, appImageUrl: await imageAddress(tx, s, app.imageUrl) };
}

/** Kimlik dizilerinin yabancı anahtarı yok. Koşulun iki yanı da aynı işletmeye ait olmalı. */
export async function checkPromoScope(tx: Tx, businessId: string, dto: PromotionDto) {
  const sides = (dto.conditions ?? []).flatMap((c) => [c.primary, c.secondary]);
  const items = [...new Set([...(dto.itemIds ?? []), ...(dto.triggerItemIds ?? []), ...sides.flatMap((side) => side.itemIds ?? [])])];
  const categories = [...new Set([...(dto.categoryIds ?? []), ...(dto.triggerCategoryIds ?? []), ...sides.flatMap((side) => side.categoryIds ?? [])])];
  const branches = [...new Set(dto.branchIds ?? [])];
  const types = [...new Set(dto.customerTypeIds ?? [])];
  if (types.length) await lockTypes(tx, businessId);
  if (types.length && await tx.posCustomerType.count({ where: { businessId, archivedAt: null, id: { in: types } } }) !== types.length) throw invalid(tmsg('Kampanyadaki müşteri türü bu işletmede bulunamadı.'));
  // Silinen üye sayılır: kampanyası başkasına açılmaz, düzenlemesi de kilitlenmez.
  const members = [...new Set(dto.memberIds ?? [])];
  if (members.length && await tx.loyaltyMember.count({ where: { businessId, id: { in: members } } }) !== members.length) throw invalid(tmsg('Kampanyadaki üye bu işletmede bulunamadı.'));
  if (items.length && await tx.posMenuItem.count({ where: { businessId, id: { in: items } } }) !== items.length) throw invalid(tmsg('Kampanyadaki ürün bu işletmede bulunamadı.'));
  if (categories.length && await tx.posMenuCategory.count({ where: { businessId, id: { in: categories } } }) !== categories.length) throw invalid(tmsg('Kampanyadaki kategori bu işletmede bulunamadı.'));
  if (branches.length && await tx.branch.count({ where: { businessId, id: { in: branches } } }) !== branches.length) throw invalid(tmsg('Kampanyadaki şube bu işletmede bulunamadı.'));
}

/** Kupon kodu işletmede (arşivde olmayanlar arasında) büyük/küçük harf duyarsız tekil. */
export async function assertCouponFree(tx: Tx, businessId: string, code: string | null, exceptId: string | null) {
  if (!code) return;
  const clash = await tx.posPromotion.findFirst({ where: { businessId, archivedAt: null, couponCode: { equals: escapeLike(code), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
  if (clash) throw bad('POS_COUPON_TAKEN', tmsg('Bu kupon kodu "{name}" promosyonunda kullanılıyor.', { name: clash.name }));
}

/** Eşzamanlı kayıtta tekil indeks çakışması. */
export function couponClash(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw bad('POS_COUPON_TAKEN', tmsg('Bu kupon kodu başka bir promosyonda kullanılıyor.'));
  throw e;
}

export interface UsageStats {
  /** Promosyonun uygulandığı ödenmiş adisyon sayısı. */
  tickets: number;
  /** İndirim alan kalem adedi. */
  items: number;
  /** Verilen toplam indirim (kuruş). */
  discount: number;
  /** Bu adisyonların cirosu (net toplam, kuruş). */
  revenue: number;
  /** Bu adisyonların ortalama tutarı. */
  avgTicket: number | null;
  /** Promosyonsuz ödenmiş adisyonların ortalamasına göre ortalama sepet farkı (kuruş). */
  avgBasketDiff: number | null;
}
const EMPTY: UsageStats = { tickets: 0, items: 0, discount: 0, revenue: 0, avgTicket: null, avgBasketDiff: null };

/** İşletmedeki her promosyonun son 30 gün ve tüm zamanlar kullanımı. */
async function usageStats(tx: Tx, businessId: string, now: Date) {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const rows = await tx.$queryRaw<{ id: string; t: number; i: number; d: bigint; r: bigint; t30: number; i30: number; d30: bigint; r30: bigint }[]>(Prisma.sql`
    SELECT n->>'promotionId' AS id,
           count(*)::int AS t, coalesce(sum((n->>'quantity')::numeric), 0)::float AS i,
           coalesce(sum((n->>'amount')::int), 0)::bigint AS d, coalesce(sum(t.total), 0)::bigint AS r,
           count(*) FILTER (WHERE t.closed_at >= ${since})::int AS t30,
           coalesce(sum((n->>'quantity')::numeric) FILTER (WHERE t.closed_at >= ${since}), 0)::float AS i30,
           coalesce(sum((n->>'amount')::int) FILTER (WHERE t.closed_at >= ${since}), 0)::bigint AS d30,
           coalesce(sum(t.total) FILTER (WHERE t.closed_at >= ${since}), 0)::bigint AS r30
    FROM pos_tickets t CROSS JOIN LATERAL jsonb_array_elements(t.promo_notes) n
    WHERE t.business_id = ${businessId}::uuid AND t.status = 'PAID' AND jsonb_typeof(t.promo_notes) = 'array' AND n->>'applied' = 'true'
    GROUP BY 1`);
  const [base] = await tx.$queryRaw<{ all: number | null; d30: number | null }[]>(Prisma.sql`
    SELECT avg(total)::float AS all, (avg(total) FILTER (WHERE closed_at >= ${since}))::float AS d30
    FROM pos_tickets
    WHERE business_id = ${businessId}::uuid AND status = 'PAID' AND NOT coalesce(promo_notes @> '[{"applied": true}]'::jsonb, false)`);
  const build = (tickets: number, items: number, discount: number, revenue: number, baseline: number | null): UsageStats => {
    if (!tickets) return { ...EMPTY };
    const avgTicket = Math.round(revenue / tickets);
    return { tickets, items: Math.round(items * 1000) / 1000, discount, revenue, avgTicket, avgBasketDiff: baseline === null ? null : avgTicket - Math.round(baseline) };
  };
  return new Map(rows.map((r) => [r.id, { last30: build(r.t30, r.i30, Number(r.d30), Number(r.r30), base?.d30 ?? null), allTime: build(r.t, r.i, Number(r.d), Number(r.r), base?.all ?? null) }]));
}

// Eski tanımlarda şablon adı saklanmadı. Ad ve fiyatlama kurallarını değiştirmeden gruplandır.
export function promotionKind(p: Pick<PosPromotion, 'kind' | 'effectType' | 'applyMode' | 'triggerItemIds' | 'triggerCategoryIds' | 'schedule' | 'dailyStart' | 'weekdays' | 'startsAt' | 'endsAt'>) {
  if (p.kind) return p.kind;
  if (p.applyMode !== 'AUTO' || p.effectType === 'CONDITIONS' || p.effectType === 'BUY_X_PAY_Y' || p.triggerItemIds.length || p.triggerCategoryIds.length) return 'CAMPAIGN';
  if (p.dailyStart || p.weekdays.length || (Array.isArray(p.schedule) && p.schedule.length)) return 'HAPPY_HOUR';
  return p.startsAt || p.endsAt ? 'TIMED' : 'CAMPAIGN';
}

/** Liste/detay satırı: durum, biçimli dönem, kullanım ve ciro etkisi, bitiş özeti. */
export async function promotionRows(tx: Tx, businessId: string, timezone: string, opts: { includeArchived?: boolean; ids?: string[] } = {}) {
  const rows = await tx.posPromotion.findMany({
    where: { businessId, ...(opts.includeArchived || opts.ids ? {} : { archivedAt: null }), ...(opts.ids ? { id: { in: opts.ids } } : {}) },
    orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { priority: 'desc' }, { name: 'asc' }],
  });
  const now = new Date();
  const stats = await usageStats(tx, businessId, now);
  const held = await usageCounts(tx, businessId, rows.map((r) => r.id));
  const memberIds = [...new Set(rows.flatMap((r) => r.memberIds))];
  const members = new Map((memberIds.length ? await tx.loyaltyMember.findMany({ where: { businessId, id: { in: memberIds } }, select: { id: true, name: true } }) : []).map((m) => [m.id, m]));
  return rows.map(({ accountId: _a, businessId: _b, appHidden, appFeatured, appPin, appText, appImageUrl, ...p }) => {
    const st = promoStatus(p, now, timezone);
    const s = stats.get(p.id) ?? { last30: { ...EMPTY }, allTime: { ...EMPTY } };
    const { archivedAt, ...rest } = p;
    const used = held.get(p.id) ?? 0;
    return {
      ...rest,
      kind: promotionKind(p),
      app: { hidden: appHidden, featured: appFeatured, pin: appPin, text: appText, imageUrl: appImageUrl },
      /** Kişiye özel kampanyanın üyeleri. */
      members: p.memberIds.flatMap((id) => members.get(id) ?? []),
      archived: !!archivedAt,
      archivedAt,
      activeNow: st.status === 'ACTIVE',
      status: st.status,
      statusLabel: labelText(PROMO_STATUS_LABEL[st.status]),
      startsInMinutes: st.startsInMinutes,
      display: formatPromoWindow(p, timezone),
      stats: s,
      /** Kullanılan ve kalan hak, kasanın denetlediği sayımdan. */
      usage: { used, limit: p.usageLimit, left: p.usageLimit === null ? null : Math.max(0, p.usageLimit - used) },
      endSummary: st.status === 'ENDED' ? { tickets: s.allTime.tickets, items: s.allTime.items, discount: s.allTime.discount, revenue: s.allTime.revenue } : null,
    };
  });
}

@Injectable()
export class PosPromoService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış ekranı işlem kurallarını yönetme yetkiniz yok.');
  }

  private async business(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, timezone: true, currency: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  private async promo(tx: Tx, access: Access, id: string): Promise<PosPromotion> {
    const p = await tx.posPromotion.findUnique({ where: { id, accountId: access.accountId } });
    if (!p) throw new NotFoundException('Promosyon bulunamadı.');
    this.assert(access, p.businessId);
    return p;
  }

  /** Kurallar değişti: işletmenin terminalleri işlem verisini yeniden okur. */
  private async notify(tx: Tx, businessId: string) {
    const ids = (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
    if (ids.length) this.events.publish(ids, { type: 'settings' });
  }

  /** Detay (liste satırıyla aynı biçim). */
  detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const p = await this.promo(tx, access, id);
      const b = await this.business(tx, p.businessId);
      const [row] = await promotionRows(tx, b.id, b.timezone, { ids: [id] });
      return { business: { id: b.id, name: b.name, timezone: b.timezone }, promotion: row };
    });
  }

  /** Günlere göre kullanım (son `days` gün; iş günü). */
  summary(access: Access, id: string, days = 30) {
    return this.db.run(access, async (tx) => {
      const p = await this.promo(tx, access, id);
      const b = await this.business(tx, p.businessId);
      const [row] = await promotionRows(tx, b.id, b.timezone, { ids: [id] });
      const since = new Date(Date.now() - days * 86_400_000);
      const rows = await tx.$queryRaw<{ date: string; tickets: number; items: number; discount: bigint; revenue: bigint }[]>(Prisma.sql`
        SELECT coalesce(t.business_date, ((t.closed_at AT TIME ZONE 'UTC') AT TIME ZONE ${b.timezone})::date)::text AS date,
               count(*)::int AS tickets, coalesce(sum((n->>'quantity')::numeric), 0)::float AS items,
               coalesce(sum((n->>'amount')::int), 0)::bigint AS discount, coalesce(sum(t.total), 0)::bigint AS revenue
        FROM pos_tickets t CROSS JOIN LATERAL jsonb_array_elements(t.promo_notes) n
        WHERE t.business_id = ${b.id}::uuid AND t.status = 'PAID' AND jsonb_typeof(t.promo_notes) = 'array'
          AND n->>'applied' = 'true' AND n->>'promotionId' = ${id} AND t.closed_at >= ${since}
        GROUP BY 1 ORDER BY 1`);
      return { business: { id: b.id, name: b.name, timezone: b.timezone }, promotion: row, windowDays: days, days: rows.map((d) => ({ ...d, discount: Number(d.discount), revenue: Number(d.revenue) })),
        memberEffect: await memberEffect(tx, { accountId: access.accountId, businessId: b.id, timezone: b.timezone, now: new Date() }, p) };
    }, { timeoutMs: 20_000 });
  }

  /** Geçmişteki ad, kimlik ve tutarlar adisyon üzerinde saklanır. */
  remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const p = await this.promo(tx, access, id);
      const scope = { accountId: access.accountId, businessId: p.businessId };
      const open = await tx.posTicket.findFirst({
        where: { ...scope, status: 'OPEN', OR: [
          { selectedPromoIds: { has: p.id } },
          { promoNotes: { array_contains: [{ promotionId: p.id, applied: true }] } },
        ] },
        select: { id: true },
      });
      if (open) throw new ConflictException('Promosyon açık adisyonda kullanılıyor. Adisyonu kapattıktan sonra silin.');
      const result = await tx.posPromotion.deleteMany({ where: { ...scope, id: p.id } });
      if (!result.count) throw new NotFoundException('Promosyon bulunamadı.');
      await audit(tx, access, { action: 'pos.promotion_deleted', entityType: 'PosPromotion', entityId: p.id, meta: { name: p.name, kind: promotionKind(p), businessId: p.businessId } });
      await this.notify(tx, p.businessId);
      return { ok: true };
    });
  }

  /** Tek dokunuşla aç/kapa; arşive al ya da arşivden çıkar. */
  patch(access: Access, id: string, dto: PatchPromotionDto) {
    return this.db.run(access, async (tx) => {
      const p = await this.promo(tx, access, id);
      if (dto.active === undefined && dto.archived === undefined) throw invalid(tmsg('Değiştirilecek alanı gönderin (active ya da archived).'));
      if (dto.archived === false && p.archivedAt) await assertCouponFree(tx, p.businessId, p.couponCode, p.id);
      const data: Prisma.PosPromotionUpdateInput = { updatedByName: await actorName(tx, access) };
      if (dto.active !== undefined) data.active = dto.active;
      if (dto.archived !== undefined) data.archivedAt = dto.archived ? (p.archivedAt ?? new Date()) : null;
      await tx.posPromotion.update({ where: { id }, data }).catch(couponClash);
      if (dto.active !== undefined && dto.active !== p.active) await audit(tx, access, { action: 'pos.promotion_toggled', entityType: 'PosPromotion', entityId: id, meta: { name: p.name, active: dto.active, ...changed({ active: p.active }, { active: dto.active }) } });
      if (dto.archived !== undefined && dto.archived !== !!p.archivedAt) {
        await audit(tx, access, { action: dto.archived ? 'pos.promotion_archived' : 'pos.promotion_restored', entityType: 'PosPromotion', entityId: id, meta: { name: p.name } });
      }
      await this.notify(tx, p.businessId);
      return { ok: true };
    });
  }

  /** Öncelik sırası: listedeki sıra (ilk = en yüksek); arşivde olmayan bütün promosyonlar tam bir kez. */
  order(access: Access, dto: PromotionOrderDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      const rows = await tx.posPromotion.findMany({ where: { businessId: dto.businessId, archivedAt: null }, select: { id: true } });
      const known = new Set(rows.map((r) => r.id));
      const given = new Set(dto.ids);
      if (given.size !== dto.ids.length) throw bad('POS_PROMO_ORDER_INVALID', tmsg('Sırada aynı promosyon iki kez var.'));
      const foreign = dto.ids.filter((id) => !known.has(id));
      const missing = [...known].filter((id) => !given.has(id));
      if (foreign.length || missing.length) throw bad('POS_PROMO_ORDER_INVALID', tmsg('Sıra, arşivde olmayan bütün promosyonları tam bir kez içermeli.'), { missing, foreign });
      const name = await actorName(tx, access);
      const n = dto.ids.length;
      for (const [i, id] of dto.ids.entries()) await tx.posPromotion.update({ where: { id }, data: { priority: n - i, updatedByName: name } });
      await audit(tx, access, { action: 'pos.promotion_order_updated', entityType: 'Business', entityId: dto.businessId, meta: { ids: dto.ids } });
      await this.notify(tx, dto.businessId);
      return { ok: true, priorities: dto.ids.map((id, i) => ({ id, priority: n - i })) };
    });
  }

  /**
   * Örnek sepet simülatörü: gerçek fiyatlama ve promosyon motoruyla kalem
   * kalem indirim, toplamlar ve her promosyon için "neden uygulandı /
   * uygulanmadı". Veritabanına yazmaz.
   */
  simulate(access: Access, dto: SimulatePromotionDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      const b = await this.business(tx, dto.businessId);
      let timezone = b.timezone;
      if (dto.branchId) {
        const br = await tx.branch.findUnique({ where: { id: dto.branchId }, select: { businessId: true, timezone: true } });
        if (!br || br.businessId !== b.id) throw bad('POS_SIMULATE_INVALID', tmsg('Şube bu işletmede değil.'));
        timezone = br.timezone ?? timezone;
      }
      const at = dto.at ? new Date(dto.at) : new Date();
      const ids = [...new Set(dto.lines.map((l) => l.itemId))];
      const items = await tx.posMenuItem.findMany({
        where: { businessId: b.id, id: { in: ids } },
        select: { id: true, name: true, price: true, taxRateBp: true, menuCategoryId: true, prices: dto.branchId ? { where: { branchId: dto.branchId }, select: { price: true } } : false },
      });
      const byId = new Map(items.map((i) => [i.id, i]));
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length) throw bad('POS_SIMULATE_INVALID', tmsg('Sepetteki ürün bu işletmede bulunamadı.'), { missing });
      const categories = [...new Set(dto.lines.flatMap((l) => l.categoryId ? [l.categoryId] : []))];
      if (categories.length && await tx.posMenuCategory.count({ where: { businessId: b.id, id: { in: categories } } }) !== categories.length) {
        throw bad('POS_SIMULATE_INVALID', tmsg('Sepetteki kategori bu işletmede bulunamadı.'));
      }
      const lines = dto.lines.map((l, i) => {
        const item = byId.get(l.itemId)!;
        const override = (item as { prices?: { price: number | null }[] }).prices?.[0]?.price;
        const unitPrice = l.unitPrice ?? override ?? item.price;
        const gross = lineTotal(unitPrice, l.quantity);
        return { key: `L${i}`, item, unitPrice, quantity: l.quantity, gross, excluded: !!l.excluded, categoryId: l.categoryId ?? item.menuCategoryId, at: l.at ? new Date(l.at) : at };
      });
      // Kayıtlı tanım, kodu girilse bile taslağın yanına ikinci kez eklenmez.
      const excluded = dto.excludePromotionIds ?? [];
      const existing = dto.includeExisting === false ? [] : await tx.posPromotion.findMany({
        where: { businessId: b.id, archivedAt: null, id: { notIn: excluded } },
      });
      const defs: PromotionDef[] = existing.map(promoDefOf);
      const selected = new Set(existing.filter((p) => p.applyMode === 'MANUAL' && dto.selectedPromotionIds?.includes(p.id)).map((p) => p.id));
      const byCode = new Map(existing.filter((p) => p.applyMode === 'COUPON' && p.couponCode).map((p) => [p.couponCode!, p]));
      const limited = existing.filter((p) => p.usageLimit != null).map((p) => p.id);
      const editedId = dto.promotion && excluded.length === 1 ? excluded[0] : null;
      const draft = dto.promotion ? promoData(dto.promotion, timezone) : null;
      if (dto.promotion && draft) {
        await checkPromoScope(tx, b.id, dto.promotion);
        defs.push({ ...draft, id: 'draft', conditions: draft.conditions === Prisma.DbNull ? null : draft.conditions, schedule: draft.schedule === Prisma.DbNull ? null : draft.schedule });
        if (draft.applyMode !== 'AUTO') selected.add('draft');
        if (editedId && draft.usageLimit != null) limited.push(editedId);
      }
      await prepareLanguage(tx);
      const usage = await usageCounts(tx, b.id, limited);
      if (editedId) usage.set('draft', usage.get(editedId) ?? 0);
      const coupons: ({ code: string; valid: true; promotionId: string; name: string } | { code: string; valid: false; reason: CouponReason; message: string })[] = [];
      for (const code of new Set(dto.couponCodes ?? [])) {
        const key = code.trim().toUpperCase();
        const p = draft?.couponCode === key ? { ...draft, id: 'draft' } : byCode.get(key);
        const fail = (reason: CouponReason, message: string) => coupons.push({ code, valid: false, reason, message: promoNoteText(message) });
        if (!p) fail('NOT_FOUND', 'Kupon kodu bulunamadı.');
        else if (!p.active) fail('INACTIVE', 'Kupon şu an kapalı.');
        else if (p.endsAt && at > p.endsAt) fail('EXPIRED', 'Kuponun süresi bitti.');
        else if (p.startsAt && at < p.startsAt) fail('NOT_STARTED', 'Kupon henüz başlamadı.');
        else if (dto.branchId && p.branchIds.length && !p.branchIds.includes(dto.branchId)) fail('WRONG_BRANCH', 'Kupon bu şubede geçerli değil.');
        else if (p.usageLimit != null && (usage.get(p.id) ?? 0) >= p.usageLimit) fail('LIMIT_REACHED', `Kupon kullanım sınırı doldu (${usage.get(p.id) ?? 0}/${p.usageLimit}).`);
        else {
          coupons.push({ code, valid: true, promotionId: p.id, name: p.name });
          selected.add(p.id);
        }
      }
      // Şube verilmezse şube kısıtı denetlenmez. Deneme geçmiş bir saatle de yapılır; kampanyanın açıldığı ana bakılmaz.
      const branchId = dto.branchId ?? '';
      const evalDefs = defs.map((d) => ({ ...d, createdAt: null, ...(!dto.branchId && { branchIds: [] }) }));
      const promoLines: PromoLine[] = lines.map((l) => ({ id: l.key, menuItemId: l.item.id, categoryId: l.categoryId, quantity: l.quantity, unitGross: l.unitPrice, gross: l.gross, at: l.at, excluded: l.excluded }));
      const res = applyPromotions(evalDefs, promoLines, { currency: b.currency, now: at, timezone, orderType: dto.orderType ?? 'DINE_IN', branchId, hasCustomer: !!dto.hasCustomer || !!dto.customerTypeId || !!dto.memberId, customerTypeId: dto.customerTypeId, memberId: dto.memberId, selectedIds: [...selected], usage, explainAll: true });
      const pricing = priceTicket(
        lines.map((l) => ({ id: l.key, parentLineId: null, unitPrice: l.unitPrice, quantity: l.quantity, taxRateBp: l.item.taxRateBp, promoAmount: res.lines.get(l.key)?.amount ?? 0 })),
        { promoAmount: res.ticket.amount },
      );
      return {
        at,
        timezone,
        orderType: dto.orderType ?? 'DINE_IN',
        lines: lines.map((l, index) => {
          const p = pricing.tops.get(l.key)!;
          return { index, itemId: l.item.id, name: l.item.name, quantity: l.quantity, unitPrice: l.unitPrice, gross: p.gross, promo: p.promo, net: p.net, promotionName: res.lines.get(l.key)?.name ?? null, excluded: l.excluded };
        }),
        totals: { subtotal: pricing.subtotal, promoTotal: pricing.promoTotal, ticketPromo: pricing.ticketPromo, total: pricing.total, taxTotal: pricing.taxTotal },
        promotions: promoNotesView(res.notes).map((n) => (n.promotionId === 'draft' ? { ...n, promotionId: null, draft: true } : { ...n, draft: false })),
        coupons,
      };
    });
  }

  /** Terminal: elle seçilebilir kampanyalar (adisyona göre uygun mu, değilse neden). */
  terminalPromotions(ctx: StaffCtx, ticketId: string | undefined) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await assertTicketsVisible(tx, ctx, [ticketId]);
      const promotions = await manualChoices(tx, ctx, ticketId ?? null);
      const t = ticketId ? await tx.posTicket.findUnique({ where: { id: ticketId }, select: { customerRef: true, customerErasedAt: true, status: true, channel: true, reopenedAt: true, payments: { select: { status: true, createdAt: true } } } }) : null;
      if (!t?.customerRef || t.customerErasedAt) return { promotions, customerRights: [] };
      const member = await memberByRef(tx, ctx.businessId, t.customerRef);
      const customerTypeId = await customerTypeOf(tx, ctx, t.customerRef, { ticketId });
      return { promotions, customerRights: await customerRights(tx, ctx.businessId, { ref: t.customerRef, memberId: entitledMember(member), customerTypeId, branchId: ctx.branchId, ticketId: holdsPromoRight(t, t.payments) ? undefined : ticketId }) };
    });
  }

  /** Panel: üyenin kişiye özel ve müşteri başına sınırlı kampanyaları, kalan hakkıyla. */
  memberRights(access: Access, memberId: string) {
    return this.db.run(access, async (tx) => {
      const m = await tx.loyaltyMember.findFirst({ where: { id: memberId, accountId: access.accountId, deletedAt: null }, select: { id: true, name: true, code: true, businessId: true, archivedAt: true, frozenAt: true } });
      if (!m || !access.coversBusiness(PERM, m.businessId)) throw new NotFoundException('Üye bulunamadı.');
      return { member: { id: m.id, name: m.name }, promotions: m.archivedAt ? [] : await customerRights(tx, m.businessId, { ref: `c:${m.code}`, memberId: entitledMember(m) }) };
    });
  }
}
