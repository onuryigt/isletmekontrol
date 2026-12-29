import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { type CsvColumn, toCsv } from '../reports/csv';
import { localStamp } from '../reports/local-stamp';
import { buildXlsx, type XlsxCell } from '../timesheet/xlsx';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import type { TxSource } from '../loyalty/tx-source';
import { campaignReady } from './loyalty-control';
import type { AllocationRow } from './payment-kinds';

/** Kayıt listelerinde en uzun aralık: bir yıl (gün sınırı yuvarlamaları için bir gün pay). */
export const MAX_RANGE_DAYS = 367;

export type Range = { gte?: Date; lt?: Date };

/** `from`/`to` ISO anlarıdır; istemci işletmenin yerel gün sınırlarını gönderir. */
export function rangeOf(from?: string, to?: string): Range {
  const gte = from ? new Date(from) : undefined;
  const lt = to ? new Date(to) : undefined;
  if (gte && lt) {
    if (lt <= gte) throw new BadRequestException('Bitiş, başlangıçtan sonra olmalı.');
    if (lt.getTime() - gte.getTime() > MAX_RANGE_DAYS * 86_400_000) throw new BadRequestException('Tarih aralığı en çok bir yıl olabilir.');
  }
  return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
}

export const hasRange = (r: Range) => !!(r.gte || r.lt);

export const CARD_SORTS = ['name', 'balance', 'visits', 'createdAt', 'lastVisit'] as const;
export type CardSort = (typeof CARD_SORTS)[number];

export function cardOrder(sort: CardSort = 'name', dir: 'asc' | 'desc' = sort === 'name' ? 'asc' : 'desc'): Prisma.LoyaltyMemberOrderByWithRelationInput[] {
  const key = { name: 'name', balance: 'balance', visits: 'visitCount', createdAt: 'createdAt', lastVisit: 'lastVisitAt' }[sort];
  const first = sort === 'lastVisit' ? { lastVisitAt: { sort: dir, nulls: 'last' as const } } : { [key]: dir };
  return [first, { id: 'asc' }];
}

export interface ProductRow {
  itemId: string | null;
  name: string;
  category: string | null;
  quantity: number;
  uses: number;
  discount: number;
}

/**
 * Ürün bazında sadakat indirimi. Kaynak, kasadaki sadakat ödemelerinin kalem
 * dağıtımıdır; iade edilen kısım düşülür. Dağıtımı olmayan (adisyonun geneline
 * uygulanan yüzde indirim) ödemeler tek bir "Adisyon geneli" satırında toplanır,
 * böylece toplam hiçbir zaman ödemelerden farklı olmaz. Kısmi iadede kalan tutar
 * kalemlere birikimli yuvarlanır: satırların toplamı ödemenin kalanına kuruşu kuruşuna eşittir.
 */
export async function productTotals(tx: Tx, accountId: string, businessId: string, range: Range, categoryId?: string, branchId?: string, limit = 500) {
  const rows = await tx.$queryRaw<{ itemId: string | null; name: string; category: string | null; quantity: string | null; uses: bigint; discount: bigint }[]>(Prisma.sql`
    WITH pay AS (
      SELECT p.id, p.amount, p.amount - p.refunded_amount AS net, p.allocation
      FROM pos_ticket_payments p
      JOIN pos_tickets t ON t.account_id = p.account_id AND t.id = p.ticket_id
      WHERE p.account_id = ${accountId}::uuid AND t.business_id = ${businessId}::uuid
        AND p.kind = 'LOYALTY' AND p.status = 'SUCCESS' AND p.amount > 0
        ${branchId ? Prisma.sql`AND t.branch_id = ${branchId}::uuid` : Prisma.empty}
        ${range.gte ? Prisma.sql`AND p.created_at >= ${range.gte}` : Prisma.empty}
        ${range.lt ? Prisma.sql`AND p.created_at < ${range.lt}` : Prisma.empty}
    ), parts AS (
      SELECT pay.id, (a->>'menuItemId')::uuid AS item_id, a->>'name' AS name, a->>'categoryName' AS category_name,
             (a->>'quantity')::numeric AS quantity,
             round(sum(COALESCE((a->>'amount')::numeric, pay.amount)) OVER part * pay.net / pay.amount)
               - round((sum(COALESCE((a->>'amount')::numeric, pay.amount)) OVER part - COALESCE((a->>'amount')::numeric, pay.amount)) * pay.net / pay.amount) AS discount
      FROM pay CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(pay.allocation) = 'array' AND jsonb_array_length(pay.allocation) > 0 THEN pay.allocation ELSE '[]'::jsonb END) WITH ORDINALITY x(a, i)
      WINDOW part AS (PARTITION BY pay.id ORDER BY x.i)
      UNION ALL
      SELECT pay.id, NULL, NULL, NULL, NULL, pay.net FROM pay
      WHERE jsonb_typeof(pay.allocation) IS DISTINCT FROM 'array' OR jsonb_array_length(pay.allocation) = 0
    )
    SELECT parts.item_id AS "itemId", COALESCE(mi.name, max(parts.name), 'Adisyon geneli') AS name,
           COALESCE(c.name, max(parts.category_name)) AS category,
           sum(parts.quantity)::text AS quantity, count(DISTINCT parts.id) AS uses, sum(parts.discount)::bigint AS discount
    FROM parts
    LEFT JOIN pos_menu_items mi ON mi.id = parts.item_id AND mi.business_id = ${businessId}::uuid
    LEFT JOIN pos_menu_categories c ON c.id = mi.menu_category_id
    ${categoryId ? Prisma.sql`WHERE mi.menu_category_id = ${categoryId}::uuid` : Prisma.empty}
    GROUP BY parts.item_id, mi.name, c.name
    HAVING sum(parts.discount) <> 0
    ORDER BY sum(parts.discount) DESC, 2 ASC
    LIMIT ${limit}
  `);
  const items: ProductRow[] = rows.map((r) => ({
    itemId: r.itemId, name: r.name, category: r.category,
    quantity: r.quantity === null ? 0 : Number(r.quantity), uses: Number(r.uses), discount: Number(r.discount),
  }));
  return { items, total: items.reduce((n, r) => n + r.discount, 0) };
}

/**
 * Sadakat indiriminin ürüne verilen kısmı (`pos_ticket_payments p` üstünde, iade düşülmüş).
 * Ürüne verilen pay adedi, puanı ya da ödül işareti olan kalem dağılımıdır; tutarı adisyonun
 * bütün kalemlerine yayılan ödeme adisyon indirimidir. Adisyon indirimi kalandan bulunur:
 * ikisinin toplamı her zaman sadakat indirimidir. `discountSplit` aynı kuralı izler.
 */
export const PRODUCT_DISCOUNT = Prisma.sql`COALESCE(round((
  SELECT sum((a->>'amount')::numeric) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.allocation) = 'array' THEN p.allocation ELSE '[]'::jsonb END) a
  WHERE a->>'quantity' IS NOT NULL OR a->>'points' IS NOT NULL OR a->>'reward' = 'true'
) * (p.amount - p.refunded_amount) / NULLIF(p.amount, 0)), 0)`;

export interface DiscountPart {
  type: 'PRODUCT' | 'TICKET';
  /** Verilen indirim ve iadeden sonra kalan (kuruş). */
  amount: number;
  net: number;
  products: { name: string; quantity: number | null; amount: number }[];
}

/** Bir sadakat ödemesini ürün ve adisyon indirimine ayırır. */
export function discountSplit(p: { amount: number; refundedAmount: number; allocation: unknown }): DiscountPart[] {
  const rows = (Array.isArray(p.allocation) ? p.allocation : []) as AllocationRow[];
  const own = rows.filter((r) => (r.quantity ?? null) !== null || (r.points ?? null) !== null || r.reward === true);
  const left = p.amount - p.refundedAmount;
  const amount = own.reduce((n, r) => n + r.amount, 0);
  const net = Math.round((amount * left) / p.amount);
  let given = 0;
  const products = own.map((r) => {
    const from = amount ? Math.round((given * net) / amount) : 0;
    given += r.amount;
    return { name: r.name, quantity: r.quantity ?? null, amount: (amount ? Math.round((given * net) / amount) : 0) - from };
  });
  return [
    ...(own.length ? [{ type: 'PRODUCT' as const, amount, net, products }] : []),
    ...(p.amount !== amount ? [{ type: 'TICKET' as const, amount: p.amount - amount, net: left - net, products: [] }] : []),
  ];
}

export interface CardExportRow {
  name: string;
  phone: string | null;
  code: string;
  balance: number;
  visitCount: number;
  earnedTotal: number;
  redeemedTotal: number;
  lastVisitAt: Date | null;
  createdAt: Date;
  archivedAt: Date | null;
  frozenAt?: Date | null;
  posWallet: { email: string | null; verifiedAt: Date | null; consentAt: Date | null } | null;
}

type Format = 'csv' | 'xlsx';
const ZONE = 'Europe/Istanbul';
type Cell = string | number | boolean | null | undefined;

/** Excel hücresi: mantıksal değer Evet/Hayır. */
const xlsxCell = (v: Cell): XlsxCell => {
  if (typeof v === 'boolean') return v ? 'Evet' : 'Hayır';
  return v;
};

export function file<T>(sheet: string, columns: CsvColumn<T>[], rows: T[], format: Format, lang: Lang = 'tr'): Buffer | string {
  if (lang !== 'tr') {
    sheet = t(lang, sheet);
    columns = columns.map((c) => ({ ...c, header: t(lang, c.header) }));
  }
  if (format === 'csv') return toCsv(columns, rows);
  const table: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => xlsxCell(c.value(r))))];
  return buildXlsx([{ name: sheet, rows: table, widths: columns.map((c) => Math.max(12, c.header.length + 4)) }]);
}

const tl = (k: number | null | undefined) => (k === null || k === undefined ? null : k / 100);

/**
 * Kampanya izni olmayan üyenin e-postası dosyaya hiç yazılmaz (KVKK). İşletme
 * e-posta doğrulamasını zorunlu tuttuysa doğrulanmamış adres de yazılmaz.
 */
export function cardsFile(rows: CardExportRow[], format: Format, verifyEmail = false, lang: Lang = 'tr', timeZone = ZONE) {
  return file<CardExportRow>('Kartlar', [
    { header: 'Müşteri', value: (r) => r.name },
    { header: 'Telefon', value: (r) => r.phone },
    { header: 'Kart kodu', value: (r) => r.code },
    { header: 'Bakiye', value: (r) => r.balance },
    { header: 'Ziyaret', value: (r) => r.visitCount },
    { header: 'Toplam kazanım', value: (r) => r.earnedTotal },
    { header: 'Toplam kullanım', value: (r) => r.redeemedTotal },
    { header: 'E-posta (izinli)', value: (r) => (campaignReady(r.posWallet, verifyEmail) ? r.posWallet!.email : null) },
    { header: 'E-posta doğrulandı', value: (r) => (r.posWallet?.consentAt ? !!r.posWallet.verifiedAt : null) },
    { header: 'Kampanya izni', value: (r) => !!r.posWallet?.consentAt },
    { header: 'Son ziyaret', value: (r) => r.lastVisitAt && localStamp(r.lastVisitAt, timeZone) },
    { header: 'Kayıt', value: (r) => localStamp(r.createdAt, timeZone) },
    { header: 'Kart durumu', value: (r) => t(lang, r.archivedAt ? 'Arşivde' : r.frozenAt ? 'Dondurulmuş' : 'Etkin') },
  ], rows, format, lang);
}

/** Geriye dönük ad: kart CSV'si. */
export const cardsCsv = (rows: CardExportRow[]) => cardsFile(rows, 'csv') as string;

const KIND: Record<string, string> = { EARN: 'Kazanım', REDEEM: 'Harcama', ADJUST: 'Düzeltme', EXPIRE: 'Süre dolumu' };
const STATUS: Record<string, string> = {
  PENDING: 'Beklemede', SUCCESS: 'Tamamlandı', REJECTED: 'Reddedildi', REVERSED: 'Geri alındı (iade)',
  OPEN: 'Açık', PAID: 'Kapandı', CANCELLED: 'İptal', MERGED: 'Birleştirildi',
};
const SOURCE: Record<TxSource, string> = {
  SALE: 'Satış', MANUAL: 'Elle', GIFT: 'Hediye', GIFT_RETURN: 'Hediye iadesi', TRANSFER: 'Üyeler arası puan',
  BIRTHDAY: 'Doğum günü', REFUND: 'İade', EXPIRY: 'Süre dolumu',
};
const MODE: Record<string, string> = { POINTS: 'Para puan', PRODUCT: 'Ürün puanı', STAMP: 'Damga', DISCOUNT: 'Yüzde indirim' };

export interface HistoryExportRow { name: string; kind: string; points: number; amount: number | null; createdAt: Date; status: string; source?: TxSource; branchName?: string | null; ticketNumber?: number | null }

export function historyFile(rows: HistoryExportRow[], format: Format, lang: Lang = 'tr', timeZone = ZONE) {
  return file<HistoryExportRow>('Hareketler', [
    { header: 'Tarih', value: (r) => localStamp(r.createdAt, timeZone) },
    { header: 'Müşteri', value: (r) => r.name },
    { header: 'Tür', value: (r) => (KIND[r.kind] ? t(lang, KIND[r.kind]) : r.kind) },
    { header: 'Puan / damga', value: (r) => r.points },
    { header: 'Tutar (TL)', value: (r) => tl(r.amount) },
    { header: 'Durum', value: (r) => (STATUS[r.status] ? t(lang, STATUS[r.status]) : r.status) },
    { header: 'Kaynak', value: (r) => (r.source ? t(lang, SOURCE[r.source]) : null) },
    { header: 'Şube', value: (r) => r.branchName },
    { header: 'Adisyon no', value: (r) => r.ticketNumber },
  ], rows, format, lang);
}

export function productsFile(rows: ProductRow[], format: Format, lang: Lang = 'tr') {
  return file<ProductRow>('Ürünler', [
    { header: 'Ürün', value: (r) => (r.itemId ? r.name : t(lang, r.name)) },
    { header: 'Kategori', value: (r) => r.category },
    { header: 'Adet', value: (r) => r.quantity, digits: 3 },
    { header: 'Kullanım', value: (r) => r.uses },
    { header: 'Sadakat indirimi (TL)', value: (r) => tl(r.discount) },
  ], rows, format, lang);
}

export interface TicketExportRow { number: number; createdAt: Date; name: string; mode: string | null; total: number; refundedTotal: number; amount: number; points: number | null; status: string; productDiscount: number; ticketDiscount: number; branchName: string }

export function ticketsFile(rows: TicketExportRow[], format: Format, lang: Lang = 'tr', timeZone = ZONE) {
  return file<TicketExportRow>('Adisyonlar', [
    { header: 'Adisyon no', value: (r) => r.number },
    { header: 'Tarih', value: (r) => localStamp(r.createdAt, timeZone) },
    { header: 'Müşteri', value: (r) => r.name },
    { header: 'Mod', value: (r) => (r.mode ? (MODE[r.mode] ? t(lang, MODE[r.mode]) : r.mode) : null) },
    { header: 'Adisyon tutarı (TL)', value: (r) => tl(r.total) },
    { header: 'İade (TL)', value: (r) => tl(r.refundedTotal) },
    { header: 'Sadakat indirimi (TL)', value: (r) => tl(r.amount) },
    { header: 'Kazanılan', value: (r) => r.points },
    { header: 'Durum', value: (r) => (STATUS[r.status] ? t(lang, STATUS[r.status]) : r.status) },
    { header: 'Ürün indirimi (TL)', value: (r) => tl(r.productDiscount) },
    { header: 'Adisyon indirimi (TL)', value: (r) => tl(r.ticketDiscount) },
    { header: 'Şube', value: (r) => r.branchName },
  ], rows, format, lang);
}
