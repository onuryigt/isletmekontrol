/**
 * Kampanya kullanım hakkı (docs/pos-4b.md "Kullanım hakkı").
 *
 * Ayrı sayaç yoktur: hak, kampanyanın uygulandığı adisyonun durumundan
 * bulunur. İptal, yeniden açma, ödeme silme ve tam iade hakkı kendiliğinden
 * geri verir; tekrar gönderilen istek yeni adisyon doğurmadığı için ikinci hak
 * yakmaz. Hakkı ödeme anında `claimPromoRights` ister: kampanya başına kilit
 * iki kasanın aynı son hakkı almasını önler.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma, type PosPromotion } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { isPersonal, type PromoNote } from './promotions';
import { livePayments } from './ticket-ops';

/** Paket ve platform siparişi: fiyat müşteriye söylendi, tahsilat teslimde. Hak sipariş anında tutulur. */
const quotedOrder = (channel: string | null) => !!channel && channel !== 'QR_ORDER';

/**
 * Adisyon kampanya hakkını tutuyor mu. Yeniden açılan adisyonun eski ödemesi
 * hak tutmaz; açıldıktan sonra alınan ödeme ya da kapanış yeniden ister.
 * `HOLDS` ile aynı kural.
 */
export function holdsPromoRight(t: { status: string; channel: string | null; reopenedAt: Date | null }, payments: { status: string; createdAt: Date }[]): boolean {
  if (t.status === 'PAID') return true;
  if (t.status !== 'OPEN') return false;
  return quotedOrder(t.channel) || livePayments({ payments }).some((p) => !t.reopenedAt || p.createdAt >= t.reopenedAt);
}

/** Tam iade edilen adisyon hakkı bırakır: iadesiz kalan tahsilatı yoktur. */
export const HOLDS = Prisma.sql`(
  (t.status = 'PAID' AND NOT (t.refunded_total > 0 AND NOT EXISTS (
    SELECT 1 FROM pos_ticket_payments y WHERE y.account_id = t.account_id AND y.ticket_id = t.id AND y.status = 'SUCCESS'
      AND y.kind NOT IN ('UNPAID', 'STAFF_POINTS') AND y.amount > y.refunded_amount)))
  OR (t.status = 'OPEN' AND ((t.channel IS NOT NULL AND t.channel <> 'QR_ORDER') OR EXISTS (
    SELECT 1 FROM pos_ticket_payments y WHERE y.account_id = t.account_id AND y.ticket_id = t.id
      AND y.status IN ('SUCCESS', 'PENDING', 'PENDING_DEVICE_VOID') AND (t.reopened_at IS NULL OR y.created_at >= t.reopened_at)))))`;

export const applied = Prisma.sql`t.promo_notes @> jsonb_build_array(jsonb_build_object('promotionId', p.id::text, 'applied', true))`;
const except = (ticketId?: string) => (ticketId ? Prisma.sql`AND t.id <> ${ticketId}::uuid` : Prisma.empty);

/** Promosyon → hakkı tutan adisyon sayısı. */
export async function usageCounts(tx: Tx, businessId: string, ids: string[], exceptTicketId?: string): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await tx.$queryRaw<{ id: string; n: number }[]>(Prisma.sql`
    SELECT p.id::text AS id,
           (SELECT count(*)::int FROM pos_tickets t
             WHERE t.business_id = ${businessId}::uuid AND ${HOLDS} AND ${applied} ${except(exceptTicketId)}) AS n
    FROM unnest(${ids}::uuid[]) AS p(id)`);
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

/** Adisyonun müşterisi olan üye (telefon özeti ya da kart kodu). */
export async function memberByRef(tx: Tx, businessId: string, ref: string) {
  const value = ref.slice(2);
  return tx.loyaltyMember.findFirst({ where: { businessId, deletedAt: null, ...(ref.startsWith('p:') ? { phoneHash: value } : { code: value }) }, select: { id: true, phoneHash: true, code: true, archivedAt: true, frozenAt: true } });
}

/** Kişiye özel indirimi alabilen üye. Arşivdeki ve dondurulmuş üye alamaz. */
export const entitledMember = (m: { id: string; archivedAt: Date | null; frozenAt: Date | null } | null) => (m && !m.archivedAt && !m.frozenAt ? m.id : null);

/** Aynı üyenin telefonu ve kart kodu tek müşteridir. */
async function customerRefs(tx: Tx, businessId: string, ref: string): Promise<string[]> {
  const m = await memberByRef(tx, businessId, ref);
  return [...new Set([ref, ...(m ? [`c:${m.code}`, ...(m.phoneHash ? [`p:${m.phoneHash}`] : [])] : [])])].sort();
}

type Limits = Pick<PosPromotion, 'id' | 'usageLimit' | 'customerLimit' | 'customerLimitDays'>;

export interface PromoUsage {
  usage: Map<string, number>;
  customerUsage: Map<string, number>;
}

/** Sınırlı kampanyaların toplam ve müşteri başına kullanımı. `lock`: sayım, hakkı alacak işlemin sonuna dek değişmez. */
export async function promoUsage(tx: Tx, businessId: string, rows: Limits[], o: { customerRef?: string | null; ticketId?: string; lock?: boolean; now?: Date } = {}): Promise<PromoUsage> {
  const total = rows.filter((r) => r.usageLimit != null);
  const personal = o.customerRef ? rows.filter((r) => r.customerLimit != null) : [];
  const refs = personal.length ? await customerRefs(tx, businessId, o.customerRef!) : [];
  if (o.lock) {
    const keys = [...total.map((r) => `pos-promo:${r.id}`), ...personal.map((r) => `pos-promo:${r.id}:${refs[0]}`)].sort();
    // Tek sorguda sıra güvence altında değildir; karşılıklı kilitlenme olmasın diye sırayla alınır.
    for (const key of keys) await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  }
  const usage = await usageCounts(tx, businessId, total.map((r) => r.id), o.ticketId);
  const now = o.now ?? new Date();
  const since = (r: Limits) => new Date(r.customerLimitDays ? now.getTime() - r.customerLimitDays * 86_400_000 : 0);
  const mine = personal.length ? await tx.$queryRaw<{ id: string; n: number }[]>(Prisma.sql`
    SELECT p.id::text AS id,
           (SELECT count(*)::int FROM pos_tickets t
             WHERE t.business_id = ${businessId}::uuid AND t.customer_ref = ANY(${refs}::text[]) AND coalesce(t.closed_at, ${now}) >= p.since
               AND ${HOLDS} AND ${applied} ${except(o.ticketId)}) AS n
    FROM unnest(${personal.map((r) => r.id)}::uuid[], ${personal.map(since)}::timestamp[]) AS p(id, since)`) : [];
  return { usage, customerUsage: new Map(mine.map((r) => [r.id, Number(r.n)])) };
}

export const appliedIds = (notes: unknown) => ((notes ?? []) as PromoNote[]).filter((n) => n.applied).map((n) => n.promotionId);

/** Adisyonda uygulanmış, hakkı ödemede denetlenen kampanyalar: sınırlı, müşteri türüne ya da üyeye bağlı ya da tek kullanımlık kodlu. */
export async function limitedApplied(tx: Tx, businessId: string, notes: unknown): Promise<PosPromotion[]> {
  const ids = Array.isArray(notes) ? appliedIds(notes) : [];
  return ids.length ? tx.posPromotion.findMany({ where: { businessId, id: { in: ids }, OR: [{ usageLimit: { not: null } }, { customerLimit: { not: null } }, { customerTypeIds: { isEmpty: false } }, { memberIds: { isEmpty: false } }, { couponKind: 'SINGLE' }] } }) : [];
}

/**
 * Seçili tek kullanımlık kuponlardan kodu artık bu adisyonda olmayanlar: süresi
 * dolan kodu başka adisyon almış ya da kod iptal edilmiştir. `lock`: kod,
 * hakkı alacak işlemin sonuna dek el değiştirmez.
 */
export async function lostCoupons(tx: Tx, rows: Pick<PosPromotion, 'id' | 'applyMode' | 'couponKind'>[], ticketId: string | undefined, lock = false): Promise<string[]> {
  const ids = rows.filter((p) => p.applyMode === 'COUPON' && p.couponKind === 'SINGLE').map((p) => p.id);
  if (!ids.length) return [];
  const held = ticketId ? await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT promotion_id::text AS id FROM pos_coupon_codes
    WHERE ticket_id = ${ticketId}::uuid AND promotion_id = ANY(${ids}::uuid[]) AND cancelled_at IS NULL
    ORDER BY id ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`) : [];
  return ids.filter((id) => !held.some((h) => h.id === id));
}

/** Hak bu arada başka adisyona gitti: ödeme geri alınır, adisyon hakkı bitenler olmadan yeniden hesaplanır. */
export class PromoRightLost extends ConflictException {
  constructor(readonly names: string[]) {
    super({ statusCode: 409, code: 'POS_PROMO_CHANGED', message: tmsg('{name}: kullanım hakkı doldu. Ödeme alınmadı.', { name: names.join(', ') }) });
  }
}

/**
 * Ödeme alan adisyon adına hakkı ister. Müşterisi silinmiş adisyonda kişi başı sınır sorulmaz:
 * hak uygulanırken değil burada alınır, ama kimin olduğu artık bilinmez. Üyenin birden çok açık adisyonu varsa hepsi indirimi korur
 * (docs/sozlesme/rezervasyon.md "Silmeden sonra adisyon"). Kampanyalar sabit sırayla kilitlenir ve başka adisyonların hakkı yeniden sayılır.
 */
export async function claimPromoRights(tx: Tx, t: { id: string; businessId: string; promoNotes: unknown; customerRef: string | null; customerErasedAt: Date | null }): Promise<void> {
  const rows = await limitedApplied(tx, t.businessId, t.promoNotes);
  if (!rows.length) return;
  const { usage, customerUsage } = await promoUsage(tx, t.businessId, rows, { customerRef: t.customerRef, ticketId: t.id, lock: true });
  const gone = await lostCoupons(tx, rows, t.id, true);
  const lost = rows.filter((p) => gone.includes(p.id) || (p.usageLimit != null && (usage.get(p.id) ?? 0) >= p.usageLimit)
    || (p.customerLimit != null && !t.customerErasedAt && (!t.customerRef || (customerUsage.get(p.id) ?? 0) >= p.customerLimit)));
  if (lost.length) throw new PromoRightLost(lost.map((p) => p.name));
}

/** Ödeme alındıktan sonra müşteri değişirse hak başkasına geçerdi. */
export async function assertPromoCustomerFree(tx: Tx, t: { businessId: string; promoNotes: unknown }) {
  if ((await limitedApplied(tx, t.businessId, t.promoNotes)).some((p) => p.customerLimit != null || isPersonal(p))) {
    throw new ConflictException({ statusCode: 409, code: 'POS_PROMO_CUSTOMER_FIXED', message: tmsg('Müşteriye özel kampanyayla ödeme alındı. Müşteriyi değiştirmek için önce ödemeyi silin.') });
  }
}

export interface CustomerRight {
  id: string;
  name: string;
  /** Yalnız seçilen üyelere tanımlı. */
  personal: boolean;
  applyMode: string;
  endsAt: Date | null;
  /** Müşteri başına sınır; yoksa null. Gün boşsa tek seferliktir, doluysa son N gün sayılır. */
  limit: number | null;
  limitDays: number | null;
  /** Bu müşterinin kullandığı hak; sınır yoksa null. */
  used: number | null;
  /** Kalan hak (müşterinin ve kampanyanın kalanından azı); sınırsızsa null. */
  left: number | null;
}

/** Müşterinin kişiye özel ve müşteri başına sınırlı kampanyaları, kalan hakkıyla. `ticketId`: hakkı henüz almamış adisyon; sayıma katılmaz. */
export async function customerRights(tx: Tx, businessId: string, o: { ref: string; memberId: string | null; customerTypeId?: string | null; branchId?: string; ticketId?: string; now?: Date }): Promise<CustomerRight[]> {
  const now = o.now ?? new Date();
  const rows = (await tx.posPromotion.findMany({
    where: { businessId, active: true, archivedAt: null, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }, { OR: [{ customerLimit: { not: null } }, { memberIds: { isEmpty: false } }] }] },
    orderBy: [{ priority: 'desc' }, { name: 'asc' }],
  })).filter((p) => (!p.memberIds.length || p.memberIds.includes(o.memberId ?? '')) && (!p.customerTypeIds.length || p.customerTypeIds.includes(o.customerTypeId ?? '')) && (!o.branchId || !p.branchIds.length || p.branchIds.includes(o.branchId)));
  const { usage, customerUsage } = await promoUsage(tx, businessId, rows, { customerRef: o.ref, ticketId: o.ticketId, now });
  return rows.map((p) => {
    const used = p.customerLimit === null ? null : (customerUsage.get(p.id) ?? 0);
    const lefts = [...(p.customerLimit === null ? [] : [p.customerLimit - used!]), ...(p.usageLimit === null ? [] : [p.usageLimit - (usage.get(p.id) ?? 0)])];
    return { id: p.id, name: p.name, personal: !!p.memberIds.length, applyMode: p.applyMode, endsAt: p.endsAt, limit: p.customerLimit, limitDays: p.customerLimitDays, used, left: lefts.length ? Math.max(0, Math.min(...lefts)) : null };
  });
}
