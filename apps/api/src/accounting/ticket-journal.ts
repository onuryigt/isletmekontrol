/**
 * Adisyon düzeyinde satış yevmiyesi (u-muhasebe B2).
 *
 * Yevmiye varsayılan olarak satış faturalarını yazar; kasadaki adisyonlar
 * (fişler) gün sonu özetiyle muhasebeciye gider. Bu seçenekte her kapanmış
 * adisyon ayrı fiş olur: tahsil yöntemine göre borç, KDV oranına göre satış
 * geliri ve hesaplanan KDV alacak. İade adisyonu ters kayıttır. SAP dahil
 * bütün aktarım düzenleri aynı fişleri kullanır.
 */
import { Prisma } from '@prisma/client';

import { Tx } from '../db/prisma.service';
import { AccountRef, balanceEntry, JournalEntry, JournalLine, MapLookup, mapKey, PAYMENT_METHOD_SYSTEM, systemAccount } from './accounting';

/** Bir dökümde en çok bu kadar adisyon (aralığı daraltma uyarısı verilir). */
export const TICKET_JOURNAL_LIMIT = 20_000;

/** Ciroya girmeyen ödeme türleri: fişe yazılmaz. */
const NON_REVENUE_METHODS = new Set(['UNPAID', 'STAFF_POINTS', 'LOYALTY']);

export interface TicketSale {
  id: string;
  receiptNo: string | null;
  externalId: string;
  day: string;
  type: 'SALE' | 'RETURN';
  branchName: string;
  tableName: string | null;
  items: { total: number; taxRateBp: number | null; treat: boolean; nonRevenue: boolean }[];
  payments: { method: string; amount: number }[];
}

/** Ödeme yönteminin hesabı: eşleme (PAYMENT_METHOD:<yöntem>) yoksa yönteme göre sistem hesabı. */
export function saleMethodAccount(maps: MapLookup, method: string): AccountRef {
  const m = maps.get(mapKey('PAYMENT_METHOD', method));
  if (m) return { code: m.code, name: m.name ?? method };
  if (method === 'ACCOUNT') return systemAccount(maps, 'RECEIVABLE');
  if (method === 'CASH') return systemAccount(maps, 'CASH');
  return systemAccount(maps, PAYMENT_METHOD_SYSTEM[method] ?? 'CARD_RECEIVABLE');
}

const METHOD_TEXT: Record<string, string> = { CASH: 'Nakit', CARD: 'Kart', MEAL_CARD: 'Yemek kartı', ONLINE: 'Çevrim içi', MOBILE: 'Mobil ödeme', ACCOUNT: 'Cari', OTHER: 'Diğer' };

/**
 * Tek adisyonun fişi. Tahsil edilen toplam KDV oranlarına kalemlerin
 * KDV dahil tutarıyla orantılı dağıtılır; kuruş farkı en büyük orana yazılır.
 */
export function ticketEntry(s: TicketSale, maps: MapLookup, vatAccount: (rate: number) => AccountRef): Omit<JournalEntry, 'no'> | null {
  const payments = s.payments.filter((p) => !NON_REVENUE_METHODS.has(p.method) && p.amount !== 0);
  const paid = payments.reduce((a, p) => a + p.amount, 0);
  if (!paid) return null;
  const byRate = new Map<number, number>();
  for (const it of s.items) {
    if (it.treat || it.nonRevenue || it.total <= 0) continue;
    const bp = it.taxRateBp ?? 0;
    byRate.set(bp, (byRate.get(bp) ?? 0) + it.total);
  }
  // Yalnız ciro dışı kalemin iadesi kendi KDV oranıyla ters kaydedilir.
  if (!byRate.size && s.type === 'RETURN') for (const it of s.items) if (!it.treat && it.total > 0) byRate.set(it.taxRateBp ?? 0, (byRate.get(it.taxRateBp ?? 0) ?? 0) + it.total);
  if (!byRate.size) byRate.set(0, paid);
  const itemsTotal = [...byRate.values()].reduce((a, b) => a + b, 0);
  const rates = [...byRate.entries()].sort((a, b) => b[1] - a[1]);
  let left = paid;
  const shares = rates.map(([bp, gross], i) => {
    const share = i === rates.length - 1 ? left : Math.round((paid * gross) / itemsTotal);
    left -= share;
    return { bp, gross: share };
  });
  const lines: JournalLine[] = [];
  const doc = s.receiptNo || s.externalId;
  const byMethod = new Map<string, number>();
  for (const p of payments) byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + p.amount);
  for (const [method, amount] of byMethod) lines.push({ account: saleMethodAccount(maps, method), debit: amount, credit: 0, text: METHOD_TEXT[method] ?? method });
  const revenue = systemAccount(maps, 'SALES_REVENUE');
  for (const { bp, gross } of shares) {
    const net = Math.round((gross * 10_000) / (10_000 + bp));
    const vat = gross - net;
    const rate = bp / 100;
    lines.push({ account: revenue, debit: 0, credit: net, text: `Satış %${rate}` });
    if (vat) lines.push({ account: vatAccount(rate), debit: 0, credit: vat, text: `KDV %${rate}` });
  }
  const signed = s.type === 'RETURN' ? lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) : lines;
  return {
    date: s.day,
    source: 'TICKET',
    documentNo: doc.slice(0, 40),
    description: `${s.type === 'RETURN' ? 'İade adisyon' : 'Adisyon'} ${doc}${s.tableName ? ` · ${s.tableName}` : ''}`,
    branchName: s.branchName,
    partyName: null,
    partyTaxId: null,
    lines: balanceEntry(signed, systemAccount(maps, 'ROUNDING')),
  };
}

/** Aralıktaki kapanmış adisyonların fişleri (iptaller hariç). */
export async function ticketJournal(tx: Tx, businessId: string, from: string, to: string, maps: MapLookup, vatAccount: (rate: number) => AccountRef) {
  const range = { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) };
  const where: Prisma.SaleWhereInput = { businessId, status: 'COMPLETED', businessDate: range };
  const sales = await tx.sale.findMany({
    where,
    select: {
      id: true,
      receiptNo: true,
      externalId: true,
      businessDate: true,
      type: true,
      tableName: true,
      branch: { select: { name: true } },
      items: { select: { total: true, taxRateBp: true, treat: true, nonRevenue: true } },
      payments: { select: { method: true, amount: true } },
    },
    orderBy: [{ businessDate: 'asc' }, { soldAt: 'asc' }],
    take: TICKET_JOURNAL_LIMIT + 1,
  });
  const truncated = sales.length > TICKET_JOURNAL_LIMIT;
  const entries: Omit<JournalEntry, 'no'>[] = [];
  for (const s of sales.slice(0, TICKET_JOURNAL_LIMIT)) {
    const e = ticketEntry(
      {
        id: s.id,
        receiptNo: s.receiptNo,
        externalId: s.externalId,
        day: (s.businessDate as Date).toISOString().slice(0, 10),
        type: s.type as 'SALE' | 'RETURN',
        branchName: s.branch.name,
        tableName: s.tableName,
        items: s.items,
        payments: s.payments,
      },
      maps,
      vatAccount,
    );
    if (e) entries.push(e);
  }
  return { entries, truncated };
}
