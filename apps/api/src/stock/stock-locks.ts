/**
 * Stok, satın alma ve faturada satır kilitleri. Durum ve satırlar kilitten
 * SONRA okunur; aynı belgeye gelen ikinci istek böylece güncel durumu görür.
 *
 * Kilit sırası her yerde aynıdır (ters sıra kilitlenme yaratır):
 *   1. fatura, 2. sipariş, 3. transfer / stok girişi / zayi / geri çağırma /
 *   satış fişi, 4. ürün talepleri, 5. depo (sayım), 6. belge numarası,
 *   7. ürün kartları, 8. partiler. Aynı türden birden çok satır kimlik sırasıyla kilitlenir.
 *   Bir işlem birden çok hareket yazacaksa bütün ürünlerini baştan kilitler.
 *
 * `FOR NO KEY UPDATE`: iki yazan yine birbirini bekler, ama satıra yalnızca
 * yabancı anahtarla bağlanan eklemeler beklemez (satırı ekleyip sonra ürünü
 * kilitleyen iki istek `FOR UPDATE` ile birbirini kilitlerdi).
 */
import { Prisma } from '@prisma/client';

import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';

type LockedTable = 'ledger_invoices' | 'ledger_invoice_disputes' | 'purchase_orders' | 'stock_transfers' | 'stock_entries' | 'stock_wastes' | 'sales' | 'stock_product_requests' | 'stock_recipes' | 'stock_recalls' | 'stock_lots' | 'stock_products' | 'invoice_line_matches';

/** Satırları kimlik sırasıyla işlem sonuna kadar kilitler. */
export async function lockRows(tx: Tx, table: LockedTable, ids: Iterable<string>): Promise<void> {
  const list = [...ids];
  if (!list.length) return;
  await tx.$queryRaw(Prisma.sql`SELECT t."id" FROM ${idList(list)} JOIN ${Prisma.raw(`"${table}"`)} t ON t."id" = w.id ORDER BY t."id" FOR NO KEY UPDATE OF t`);
}

/** Ürün kartlarını kilitler: aynı ürünün hareketleri sıraya girer. */
export const lockProducts = (tx: Tx, ids: Iterable<string>) => lockRows(tx, 'stock_products', ids);

/** İşletmelerin bütün kartları: hangi ürünlere yazılacağı kilitten sonra belli olan toplu işlemler. */
export async function lockBusinessProducts(tx: Tx, businessIds: readonly string[]): Promise<void> {
  if (!businessIds.length) return;
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_products" WHERE "business_id" = ANY(${businessIds}::uuid[]) ORDER BY "id" FOR NO KEY UPDATE`);
}

/** Hesabın sıradaki belge numarası bir seferde bir isteğe verilir. */
export async function lockDocumentNumbers(tx: Tx, kind: 'transfer' | 'request', accountId: string): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`stock-${kind}:${accountId}`}))`);
}
