/**
 * POS-4b: promosyonun adisyon tarafı.
 *
 * - APPLY_PROMOTION {promotionId | couponCode}: elle (MANUAL) ya da kupon
 *   koduyla (COUPON) promosyon seçilir; seçim adisyonda saklanır
 *   (`selectedPromoIds`). Koşulu tutmayan promosyon uygulanmaz ama seçili
 *   kalır ve promosyon notlarında nedeni görünür. Hatalı/bitmiş/kapalı/sınırı
 *   dolmuş kupon `400 POS_COUPON_INVALID` (`reason` ile). Otomatik promosyon
 *   gibi onay kuralına düşmez (Kardo'daki gibi): satış yetkisi yeter.
 *   Tek kullanımlık kod da buradan girilir ve adisyona ayrılır (bkz. coupon-codes.service.ts).
 * - REMOVE_PROMOTION {promotionId}: seçimi kaldırır.
 * - Kullanım hakkı: toplam ve müşteri başına sınır (bkz. promo-rights.ts).
 * - Elle kampanya listesi (terminal) ve ürün eklerken kampanya seçenekleri
 *   (Kardo "Kampanya seçiniz"): her MANUAL promosyon için adisyonda seçilse
 *   uygulanır mı, uygulanmazsa neden.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PosPromotion } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { type CardScope, findCustomer } from './delivery/customer-card';
import { FEE_KIND } from './delivery-fee';
import { lineTotal } from './money';
import { OFFLINE_CLOSE_MAX_AGE_MS } from './offline-time';
import type { StaffCtx } from './pos-auth.service';
import { type findCoupon, freeCoupon, promotionOfCode, reserveCoupon } from './coupon-codes.service';
import { appliedIds, entitledMember, lostCoupons, memberByRef, promoUsage, usageCounts } from './promo-rights';
import { applyPromotions, conditionsOf, isLimited, isPersonal, PromoLine, promoTouches, type PromoSide, type PromotionDef } from './promotions';
import type { OpsEnv } from './ticket-ops';
import { promoNoteText } from './promo-note-language';
import { prepareLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });

export type CouponReason = 'NOT_FOUND' | 'CODE_REQUIRED' | 'ARCHIVED' | 'INACTIVE' | 'EXPIRED' | 'NOT_STARTED' | 'LIMIT_REACHED' | 'WRONG_BRANCH' | 'USED' | 'RESERVED' | 'CANCELLED';
/** 400 POS_COUPON_INVALID: ayrıntılı neden (`reason`) ve Türkçe metin. */
export const couponError = (reason: CouponReason, message: string) => bad('POS_COUPON_INVALID', message, { reason });

/** Yalnız rakam: ileti çevrilince içinde Türkçe ay adı kalmaz. */
const day = (d: Date, timezone: string) => d.toLocaleString('tr-TR', { timeZone: timezone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Satırdan motor tanımı: arşivdeki promosyon "kapalı" sayılır. */
export const promoDefOf = (p: PosPromotion): PromotionDef => ({ ...p, active: p.active && !p.archivedAt });

/**
 * Adisyonun değerlendireceği promosyonlar: etkinler + seçili olanlar (kapalı/arşivde olsa da nedeni yazılsın)
 * ve sınırlı olanların kullanımı. `ticketId`: adisyonun kendi hakkı sayılmaz.
 * `customerId`: siparişi henüz yazılmamış adisyonda seçilen müşteri kartı.
 * `frozen`: müşterisi silinmiş adisyonun kampanya notları (`erasedNotes`). Kimin olduğu artık bilinmez; uygulanmış kampanyada müşteri
 * koşulu yeniden sorulmaz, yoksa silme sonradan açılan hesabın toplamını artırırdı. Yenisi kazanılmaz.
 */
export async function ticketPromotions(tx: Tx, s: CardScope, selectedIds: string[], o: { customerRef?: string | null; customerId?: string; ticketId?: string; lock?: boolean; now?: Date; frozen?: unknown[] | null; offline?: boolean } = {}) {
  const { businessId } = s;
  const rows = await tx.posPromotion.findMany({ where: { businessId, OR: [{ active: true, archivedAt: null }, ...(selectedIds.length ? [{ id: { in: selectedIds } }] : [])] } });
  // Silinmiş müşterinin numarası artık başkasında olabilir: onun türü, hakkı ve kişiye özel indirimi bu adisyona gelmez.
  const customerRef = o.frozen ? null : o.customerRef;
  const usage = await promoUsage(tx, businessId, rows, { ...o, customerRef });
  const typed = !!customerRef && rows.some((r) => r.customerTypeIds.length);
  const customerTypeId = typed ? await customerTypeOf(tx, s, customerRef, o) : null;
  const member = customerRef && rows.some((r) => r.memberIds.length) ? await memberByRef(tx, businessId, customerRef) : null;
  const kept = appliedIds(o.frozen);
  const promos = rows.map((r) => (kept.includes(r.id) ? keepForErased(promoDefOf(r), !!o.offline) : promoDefOf(r)));
  return { rows, promos, ...usage, hasCustomer: !!customerRef, customerTypeId, memberId: entitledMember(member), lostCoupons: await lostCoupons(tx, rows.filter((r) => selectedIds.includes(r.id)), o.ticketId, o.lock) };
}

/** `ticketPromotions` için: müşterisi silinmiş adisyonun kampanya notları, değilse boş. */
export const erasedNotes = (erasedAt: Date | null | undefined, notes: unknown): unknown[] | null => (erasedAt ? (Array.isArray(notes) ? notes : []) : null);

/** Çevrimdışı kasa sınırlı otomatik kampanyayı kendisi düşürür; o kural (`isLimited`) silinmiş müşteride de geçerlidir. */
const keepForErased = (p: PromotionDef, offline: boolean): PromotionDef =>
  ({ ...p, requireCustomer: false, customerTypeIds: [], memberIds: [], customerLimit: offline && p.applyMode === 'AUTO' ? p.customerLimit : null });

/** Müşterinin türü ödeme anına dek kartından okunur; kart yoksa ya da tür belirsizse boştur. */
export async function customerTypeOf(tx: Tx, s: CardScope, ref: string, o: { customerId?: string; ticketId?: string }): Promise<string | null> {
  const id = o.customerId ?? (o.ticketId ? (await tx.posDelivery.findFirst({ where: { branchId: s.branchId, ticketId: o.ticketId }, select: { customerId: true } }))?.customerId : null);
  return (await findCustomer(tx, s, ref, id))?.typeId ?? null;
}

/**
 * Bağlantı yokken kasanın aynı hesabı yapabilmesi için otomatik kampanyalar.
 * Kupon ve elle seçilenler verilmez; kupon kodu kasaya hiç gitmez. Başka
 * şubenin kampanyaları elenir, ileride başlayacaklar kalır. Biten kampanya 12
 * saat daha verilir: sunucu bu sürede kuyruktan gelen siparişe sipariş anının
 * kampanyasını uygular, kuralı erken unutan kasa ise fazla tutar gösterirdi.
 * Süresi biten kampanyayı şubenin açık adisyonundaki bir kalem taşıyorsa o
 * kapanana dek verilir; yoksa kasa, sunucunun koruduğu indirimi düşürürdü.
 *
 * Kategorisi arşivlenmiş ürün kasaya kategorisiz gider ama sunucuda kategorinin
 * kampanyasını almayı sürdürür. Kasa da aynı sonucu bulsun diye arşivli
 * kategorinin ürünleri kampanyaya tek tek eklenir (docs/pos-cevrimdisi.md §25).
 */
export async function autoPromotions(tx: Tx, businessId: string, branchId: string, now = new Date()) {
  const held = await tx.posTicketLine.findMany({
    where: { promoId: { not: null }, removedAt: null, ticket: { businessId, branchId, status: 'OPEN' } }, select: { promoId: true }, distinct: ['promoId'],
  });
  const since = new Date(now.getTime() - OFFLINE_CLOSE_MAX_AGE_MS);
  const rows = await tx.posPromotion.findMany({
    where: {
      businessId, active: true, archivedAt: null, applyMode: 'AUTO',
      AND: [{ OR: [{ endsAt: null }, { endsAt: { gte: since } }, { id: { in: held.map((l) => l.promoId!) } }] }, { OR: [{ branchIds: { isEmpty: true } }, { branchIds: { has: branchId } }] }],
    },
    orderBy: [{ priority: 'desc' }, { name: 'asc' }],
  });
  const usage = await usageCounts(tx, businessId, rows.filter((r) => r.usageLimit != null).map((r) => r.id));
  const archived = await archivedCategoryItems(tx, businessId, rows);
  const withArchived = (itemIds: string[], categoryIds: string[]) => [...new Set([...itemIds, ...categoryIds.flatMap((id) => archived.get(id) ?? [])])];
  const side = (s: PromoSide): PromoSide => ({ ...s, itemIds: withArchived(s.itemIds, s.categoryIds) });
  return {
    timezone: await branchTimezone(tx, branchId),
    /** Kasa kendi saatinin ne kadar kaydığını bununla bulur; saat dilimi tek başına doğru anı vermez. */
    serverNow: now.toISOString(),
    items: rows.map((p) => ({
      // Kişiye özel kampanyanın adı müşterinin adını taşıyabilir; kasa boş adın yerine genel bir ad yazar.
      id: p.id, name: p.memberIds.length ? '' : p.name, active: true, priority: p.priority, stackable: p.stackable,
      itemIds: withArchived(p.itemIds, p.categoryIds), categoryIds: p.categoryIds,
      triggerItemIds: withArchived(p.triggerItemIds, p.triggerCategoryIds), triggerCategoryIds: p.triggerCategoryIds, triggerQty: p.triggerQty,
      minSubtotal: p.minSubtotal, orderTypes: p.orderTypes, branchIds: p.branchIds, requireCustomer: p.requireCustomer || isPersonal(p),
      createdAt: p.createdAt, startsAt: p.startsAt, endsAt: p.endsAt, weekdays: p.weekdays, dailyStart: p.dailyStart, dailyEnd: p.dailyEnd,
      effectType: p.effectType, effectValue: p.effectValue, buyQty: p.buyQty, payQty: p.payQty, scope: p.scope,
      applyMode: 'AUTO' as const,
      // Müşteri sınırını, türünü ya da kişiye özel olduğunu bilmeyen kasa sürümü bunu toplam sınır sanıp tutarı doğrulanmamış sayar; yanlış indirim yazmaz.
      usageLimit: p.usageLimit ?? (isLimited(p) ? 1_000_000_000 : null),
      customerLimit: p.customerLimit, customerLimitDays: p.customerLimitDays,
      conditions: p.conditions && archived.size ? conditionsOf(p).map((c) => ({ ...c, primary: side(c.primary), secondary: side(c.secondary) })) : p.conditions, schedule: p.schedule,
      /** Hakkı tutan adisyon sayısı; yalnız sınırı olan kampanyada. */
      used: isLimited(p) ? (usage.get(p.id) ?? 0) : null,
    })),
  };
}

/** Kampanyalarda geçen arşivli kategoriler → satıştaki ürünleri. */
async function archivedCategoryItems(tx: Tx, businessId: string, promos: PosPromotion[]): Promise<Map<string, string[]>> {
  const ids = [...new Set(promos.flatMap((p) => [...p.categoryIds, ...p.triggerCategoryIds, ...conditionsOf(p).flatMap((c) => [...c.primary.categoryIds, ...c.secondary.categoryIds])]))];
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const items = await tx.posMenuItem.findMany({
    where: { businessId, archivedAt: null, menuCategoryId: { in: ids }, menuCategory: { archivedAt: { not: null } } },
    select: { id: true, menuCategoryId: true }, orderBy: { id: 'asc' },
  });
  for (const i of items) out.set(i.menuCategoryId!, [...(out.get(i.menuCategoryId!) ?? []), i.id]);
  return out;
}

/** Şubenin saat dilimi (yoksa işletmeninki). */
export async function branchTimezone(tx: Tx, branchId: string): Promise<string> {
  const b = await tx.branch.findUnique({ where: { id: branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
  return b?.timezone ?? b?.business.timezone ?? 'Europe/Istanbul';
}

/** Adisyonun üst kalemleri promosyon motoru biçiminde (alt ağacın brüt tutarıyla). */
export async function ticketPromoLines(tx: Tx, ticketId: string) {
  const lines = await tx.posTicketLine.findMany({ where: { ticketId, removedAt: null } });
  // Teslimat ücreti kampanya koşuluna ve indirimine girmez.
  const tops = lines.filter((l) => !l.parentLineId && l.kind !== FEE_KIND);
  const itemIds = [...new Set(tops.map((l) => l.menuItemId).filter((x): x is string => !!x))];
  const cats = itemIds.length ? await tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, menuCategoryId: true } }) : [];
  const catOf = new Map(cats.map((c) => [c.id, c.menuCategoryId]));
  const kids = new Map<string, typeof lines>();
  for (const l of lines) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  const subtreeGross = (l: (typeof lines)[number]): number => lineTotal(l.unitPrice, Number(l.quantity)) + (kids.get(l.id) ?? []).reduce((a, c) => a + subtreeGross(c), 0);
  const promoLines: PromoLine[] = tops.map((l) => {
    const gross = subtreeGross(l);
    const q = Number(l.quantity);
    return { id: l.id, menuItemId: l.menuItemId, categoryId: l.menuItemId ? (catOf.get(l.menuItemId) ?? null) : null, quantity: q, unitGross: q > 0 ? Math.round(gross / q) : gross, gross, at: l.orderedAt ?? l.createdAt, excluded: l.treat || !!l.discountType };
  });
  return { tops, promoLines, catOf };
}

// ---- Komutlar ----

/** APPLY_PROMOTION: elle ya da kupon koduyla promosyon seçer. */
export async function applyPromotion(env: OpsEnv): Promise<Record<string, unknown>> {
  const { tx, ctx, t, dto, now } = env;
  const selected = t.selectedPromoIds ?? [];
  const tz = await branchTimezone(tx, ctx.branchId);
  let p: PosPromotion | null = null;
  const viaCoupon = !!dto.couponCode;
  let single: Awaited<ReturnType<typeof findCoupon>> = null;
  if (dto.couponCode) {
    // Kodun başka kasada kullanılmadığı bağlantı olmadan bilinemez.
    if (dto.offline) throw new ConflictException({ statusCode: 409, code: 'POS_COUPON_OFFLINE', message: tmsg('Bağlantı yokken kupon kodu kabul edilmez.') });
    if (env.couponLocked) throw env.couponLocked;
    const found = await promotionOfCode(tx, ctx.businessId, dto.couponCode);
    if (!found) throw couponError('NOT_FOUND', tmsg('Kupon kodu bulunamadı.'));
    p = found.promotion;
    single = found.single;
  } else if (dto.promotionId) {
    p = await tx.posPromotion.findUnique({ where: { id: dto.promotionId, businessId: ctx.businessId } });
    if (!p || p.businessId !== ctx.businessId) throw bad('POS_PROMO_NOT_FOUND', tmsg('Promosyon bulunamadı.'));
    if (p.applyMode === 'AUTO') throw bad('POS_PROMO_NOT_MANUAL', tmsg('{name} otomatik uygulanır; seçmeye gerek yok.', { name: p.name }));
    if (p.applyMode === 'COUPON') throw couponError('CODE_REQUIRED', tmsg('{name} kupon koduyla uygulanır; kodu girin.', { name: p.name }));
  } else {
    throw bad('POS_COMMAND_INVALID', tmsg('Promosyonu seçin ya da kupon kodunu girin.'));
  }
  const { name } = p;
  const unavailable = (reason: CouponReason, coupon: string, promo: string) => (viaCoupon ? couponError(reason, coupon) : bad('POS_PROMO_UNAVAILABLE', promo, { reason }));
  if (p.archivedAt) throw unavailable('ARCHIVED', tmsg('Kupon artık geçerli değil.'), tmsg('{name} artık geçerli değil.', { name }));
  if (!p.active) throw unavailable('INACTIVE', tmsg('Kupon şu an kapalı.'), tmsg('{name} şu an kapalı.', { name }));
  if (p.endsAt && now > p.endsAt) {
    const date = day(p.endsAt, tz);
    throw unavailable('EXPIRED', tmsg('Kupon süresi {date} tarihinde bitti.', { date }), tmsg('{name} süresi {date} tarihinde bitti.', { name, date }));
  }
  if (p.startsAt && now < p.startsAt) {
    const date = day(p.startsAt, tz);
    throw unavailable('NOT_STARTED', tmsg('Kupon {date} tarihinde başlıyor.', { date }), tmsg('{name} {date} tarihinde başlıyor.', { name, date }));
  }
  if (p.branchIds.length && !p.branchIds.includes(ctx.branchId)) throw unavailable('WRONG_BRANCH', tmsg('Kupon bu şubede geçerli değil.'), tmsg('{name} bu şubede geçerli değil.', { name }));
  if (p.usageLimit != null) {
    const used = (await usageCounts(tx, ctx.businessId, [p.id], t.id)).get(p.id) ?? 0;
    const limit = p.usageLimit;
    if (used >= limit) throw unavailable('LIMIT_REACHED', tmsg('Kupon kullanım sınırı doldu ({used}/{limit}).', { used, limit }), tmsg('{name} kullanım sınırı doldu ({used}/{limit}).', { name, used, limit }));
  }
  // Kodunu yitiren adisyon aynı kampanyaya yeni kod girebilir.
  if (selected.includes(p.id) && !(single && (await lostCoupons(tx, [p], t.id)).length)) throw bad('POS_PROMO_ALREADY_SELECTED', tmsg('{name} bu adisyonda zaten seçili.', { name: p.name }));
  if (single) {
    const status = await reserveCoupon(tx, single.id, t.id, ctx.staffName, now);
    if (status === 'USED') throw couponError('USED', tmsg('Bu kupon kodu kullanılmış.'));
    if (status === 'RESERVED') throw couponError('RESERVED', tmsg('Bu kupon kodu başka bir adisyonda girili.'));
    if (status === 'CANCELLED') throw couponError('CANCELLED', tmsg('Bu kupon kodu iptal edilmiş.'));
  }
  env.ticketData.selectedPromoIds = [...new Set([...selected, p.id])];
  return { promotionId: p.id, name: p.name, applyMode: p.applyMode, ...(viaCoupon ? { couponCode: single?.code ?? p.couponCode } : {}) };
}

/** REMOVE_PROMOTION: seçimi kaldırır. */
export async function removePromotion(env: OpsEnv): Promise<Record<string, unknown>> {
  const { tx, t, dto } = env;
  const selected = t.selectedPromoIds ?? [];
  if (!dto.promotionId) throw bad('POS_COMMAND_INVALID', tmsg('Kaldırılacak promosyonu seçin.'));
  if (!selected.includes(dto.promotionId)) throw bad('POS_PROMO_NOT_SELECTED', tmsg('Bu promosyon adisyonda seçili değil.'));
  const p = await tx.posPromotion.findUnique({ where: { id: dto.promotionId, businessId: env.ctx.businessId }, select: { name: true, applyMode: true } });
  await freeCoupon(tx, t.id, dto.promotionId);
  env.ticketData.selectedPromoIds = selected.filter((id) => id !== dto.promotionId);
  return { promotionId: dto.promotionId, name: p?.name ?? null, applyMode: p?.applyMode ?? null };
}

// ---- Terminal: elle kampanya listesi ----

export interface ManualChoice {
  timezone: string;
  id: string;
  name: string;
  description: string | null;
  /** Adisyonda seçili mi. */
  selected: boolean;
  /** Adisyonda seçilse (ya da seçiliyken) uygulanır mı; adisyon yoksa null. */
  eligible: boolean | null;
  /** Uygulanırsa indirim (kuruş). */
  amount: number;
  /** Uygulanmazsa neden (Türkçe). */
  reason: string | null;
  itemIds: string[];
  categoryIds: string[];
  endsAt: Date | null;
}

/**
 * Şubede seçilebilir MANUAL promosyonlar; `ticketId` verilirse her biri için
 * adisyonda uygulanır mı ve neden. `touch` verilirse yalnız o ürünü kapsayan
 * ya da tetikleyenler (ürün eklerken kampanya seçimi), seçili olanlar hariç.
 */
export async function manualChoices(tx: Tx, ctx: StaffCtx, ticketId: string | null, touch?: { menuItemId: string } | null): Promise<ManualChoice[]> {
  const now = new Date();
  const rows = (
    await tx.posPromotion.findMany({ where: { businessId: ctx.businessId, applyMode: 'MANUAL', active: true, archivedAt: null }, orderBy: [{ priority: 'desc' }, { name: 'asc' }] })
  ).filter((p) => (!p.branchIds.length || p.branchIds.includes(ctx.branchId)) && !(p.endsAt && now > p.endsAt) && !(p.startsAt && now < p.startsAt));
  const ticket = ticketId ? await tx.posTicket.findUnique({ where: { id: ticketId, businessId: ctx.businessId, branchId: ctx.branchId }, select: { id: true, branchId: true, orderType: true, customerRef: true, selectedPromoIds: true, customerErasedAt: true, promoNotes: true } }) : null;
  if (ticketId && (!ticket || ticket.branchId !== ctx.branchId)) throw bad('POS_TICKET_NOT_FOUND', tmsg('Adisyon bulunamadı.'));
  if (!rows.length) return [];
  await prepareLanguage(tx);
  let list = rows;
  if (touch) {
    const item = await tx.posMenuItem.findUnique({ where: { id: touch.menuItemId, businessId: ctx.businessId }, select: { id: true, menuCategoryId: true } });
    if (!item) return [];
    list = rows.filter((p) => !ticket?.selectedPromoIds.includes(p.id) && promoTouches(promoDefOf(p), { menuItemId: item.id, categoryId: item.menuCategoryId }));
    if (!list.length) return [];
  }
  const timezone = await branchTimezone(tx, ctx.branchId);
  const base = (p: PosPromotion) => ({ timezone, id: p.id, name: p.name, description: p.description, itemIds: p.itemIds, categoryIds: p.categoryIds, endsAt: p.endsAt });
  if (!ticket) return list.map((p) => ({ ...base(p), selected: false, eligible: null, amount: 0, reason: null }));
  const { promos, usage, customerUsage, hasCustomer, customerTypeId, memberId, lostCoupons } = await ticketPromotions(tx, ctx, ticket.selectedPromoIds, { customerRef: ticket.customerRef, ticketId: ticket.id, frozen: erasedNotes(ticket.customerErasedAt, ticket.promoNotes) });
  const { promoLines } = await ticketPromoLines(tx, ticket.id);
  return list.map((p) => {
    const defs = promos.some((d) => d.id === p.id) ? promos : [...promos, promoDefOf(p)];
    const res = applyPromotions(defs, promoLines, { currency: ctx.currency, now, timezone, orderType: ticket.orderType, branchId: ctx.branchId, hasCustomer, customerTypeId, memberId, selectedIds: [...new Set([...ticket.selectedPromoIds, p.id])], usage, customerUsage, lostCoupons });
    const note = res.notes.find((n) => n.promotionId === p.id);
    return { ...base(p), selected: ticket.selectedPromoIds.includes(p.id), eligible: !!note?.applied, amount: note?.applied ? note.amount : 0, reason: note?.applied ? null : promoNoteText(note?.text ?? 'Koşul sağlanmadı.') };
  });
}
