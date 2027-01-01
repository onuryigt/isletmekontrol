/** Kasada okutulup hiçbir üründe bulunamayan barkodlar (docs/sozlesme/bulunamayan-barkod.md). */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { foldTr } from '../db/tr-search';
import { WEIGHED_BARCODE } from './kitchen/weighed-barcode';

/** Son okutması bundan eski barkod listelenmez. */
export const UNKNOWN_DAYS = 30;
const SHOWN = 50;

/**
 * Ürün barkodu mu: EAN-8, UPC-A, EAN-13 ya da GTIN-14, kontrol hanesi doğru. Yanlış okuma, kart ve telefon numarası
 * elenir; tartı etiketi her okutmada başka numara taşıdığı için yazılmaz.
 */
export function isProductBarcode(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code) || WEIGHED_BARCODE.test(code)) return false;
  // Kontrol hanesiyle birlikte sağdan bir, üç, bir, üç kat toplanınca onun katı çıkar.
  return [...code].reverse().reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) % 10 === 0 && !/^0+$/.test(code);
}

/** Okutmayı sayar; bir dakika içinde yinelenen okutma yeni sayılmaz. */
export const noteUnknownBarcode = (tx: Tx, accountId: string, branchId: string, barcode: string, now = new Date()) => tx.$executeRaw(Prisma.sql`
  INSERT INTO pos_unknown_barcodes AS b (id, account_id, branch_id, barcode, last_at) VALUES (${randomUUID()}::uuid, ${accountId}::uuid, ${branchId}::uuid, ${barcode}, ${now})
  ON CONFLICT (account_id, branch_id, barcode) DO UPDATE SET scans = b.scans + 1, last_at = excluded.last_at WHERE b.last_at < excluded.last_at - interval '1 minute'`);

export interface UnknownBarcode {
  barcode: string; scans: number; lastAt: string; branches: string[];
  /** Aynı barkodlu stok kartının adı. */
  stockName: string | null;
  /** Menüde stok kartıyla aynı adlı tek ürün. */
  item: { id: string; name: string } | null;
}

/** Verilen şubelerde son bir ayda okutulmuş, hâlâ hiçbir üründe olmayan barkodlar; çok okutulan önde. */
export async function unknownBarcodes(tx: Tx, businessId: string, branches: { id: string; name: string }[], now = new Date()): Promise<UnknownBarcode[]> {
  const rows = await tx.posUnknownBarcode.findMany({
    where: { branchId: { in: branches.map((b) => b.id) }, hidden: false, lastAt: { gte: new Date(now.getTime() - UNKNOWN_DAYS * 86_400_000) } },
    orderBy: [{ scans: 'desc' }, { lastAt: 'desc' }], take: 2_000,
  });
  if (!rows.length) return [];
  const barcode = { in: [...new Set(rows.map((r) => r.barcode))] };
  const [main, extra, portion, stock] = await Promise.all([
    tx.posMenuItem.findMany({ where: { businessId, archivedAt: null, barcode }, select: { barcode: true } }),
    tx.posMenuItemBarcode.findMany({ where: { businessId, barcode, item: { archivedAt: null } }, select: { barcode: true } }),
    tx.posOption.findMany({ where: { archivedAt: null, barcode, group: { businessId } }, select: { barcode: true } }),
    tx.stockProductBarcode.findMany({ where: { businessId, barcode, product: { archivedAt: null } }, select: { barcode: true, product: { select: { name: true } } } }),
  ]);
  const used = new Set([...main, ...extra, ...portion].map((x) => x.barcode));
  const nameOf = new Map(branches.map((b) => [b.id, b.name])), stockOf = new Map(stock.map((s) => [s.barcode, s.product.name]));
  const out = new Map<string, UnknownBarcode>();
  for (const r of rows) {
    if (used.has(r.barcode)) continue;
    const x = out.get(r.barcode) ?? { barcode: r.barcode, scans: 0, lastAt: '', branches: [], stockName: stockOf.get(r.barcode) ?? null, item: null };
    const at = r.lastAt.toISOString();
    out.set(r.barcode, { ...x, scans: x.scans + r.scans, lastAt: at > x.lastAt ? at : x.lastAt, branches: [...x.branches, nameOf.get(r.branchId)!] });
  }
  const list = [...out.values()].sort((a, b) => b.scans - a.scans || b.lastAt.localeCompare(a.lastAt)).slice(0, SHOWN);
  if (list.some((x) => x.stockName)) {
    const menu = new Map<string, { id: string; name: string } | null>();
    for (const i of await tx.posMenuItem.findMany({ where: { businessId, archivedAt: null, kind: 'ITEM' }, select: { id: true, name: true } })) {
      const key = foldTr(i.name);
      menu.set(key, menu.has(key) ? null : i);
    }
    for (const x of list) if (x.stockName) x.item = menu.get(foldTr(x.stockName)) ?? null;
  }
  return list;
}
