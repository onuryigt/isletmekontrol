import { BARCODE_ORDER } from '../db/barcodes';
import type { Tx } from '../db/prisma.service';

/**
 * Hesap verisi dışa aktarımına (gizlilik) giren stok kayıtları. Zayi
 * fotoğraflarının dosyaları değil, kayıtları (tür, boyut) yer alır.
 */
export async function stockExport(tx: Tx) {
  const entries = await tx.stockEntry.findMany({ orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }] });
  const entryLines = await tx.stockEntryLine.findMany({ orderBy: [{ entryId: 'asc' }, { sortOrder: 'asc' }] });
  const linesByEntry = new Map<string, typeof entryLines>();
  for (const l of entryLines) linesByEntry.set(l.entryId, [...(linesByEntry.get(l.entryId) ?? []), l]);
  const products = await tx.stockProduct.findMany({ orderBy: [{ businessId: 'asc' }, { createdAt: 'asc' }] });
  const barcodes = await tx.stockProductBarcode.findMany({ orderBy: BARCODE_ORDER });
  const barcodesByProduct = new Map<string, string[]>();
  for (const b of barcodes) barcodesByProduct.set(b.productId, [...(barcodesByProduct.get(b.productId) ?? []), b.barcode]);
  const wastes = await tx.stockWaste.findMany({ orderBy: [{ wasteDate: 'asc' }, { createdAt: 'asc' }] });
  return {
    units: await tx.stockUnit.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    warehouses: await tx.stockWarehouse.findMany({ orderBy: [{ branchId: 'asc' }, { createdAt: 'asc' }] }),
    categories: await tx.stockCategory.findMany({ orderBy: [{ businessId: 'asc' }, { sortOrder: 'asc' }] }),
    products: products.map((p) => ({ ...p, barcodes: barcodesByProduct.get(p.id) ?? [] })),
    productLists: await tx.stockProductList.findMany({ orderBy: [{ businessId: 'asc' }, { createdAt: 'asc' }], include: { lines: { orderBy: { sortOrder: 'asc' } } } }),
    levels: await tx.stockLevel.findMany({ orderBy: [{ warehouseId: 'asc' }, { productId: 'asc' }] }),
    movements: await tx.stockMovement.findMany({ orderBy: { createdAt: 'asc' } }),
    entries: entries.map((e) => ({ ...e, lines: linesByEntry.get(e.id) ?? [] })),
    wasteReasons: await tx.stockWasteReason.findMany({ orderBy: [{ businessId: 'asc' }, { sortOrder: 'asc' }] }),
    wastes: wastes.map(({ photoKey, ...w }) => ({ ...w, hasPhoto: !!photoKey })),
    // 50. aşama
    settings: await tx.stockSettings.findMany({ orderBy: { createdAt: 'asc' } }),
    recipes: await tx.stockRecipe.findMany({
      orderBy: [{ businessId: 'asc' }, { createdAt: 'asc' }],
      include: { groups: { orderBy: { sortOrder: 'asc' } }, options: { orderBy: { sortOrder: 'asc' } }, lines: { orderBy: { sortOrder: 'asc' } } },
    }),
    recipeCosts: await tx.stockRecipeCost.findMany({ orderBy: { createdAt: 'asc' } }),
    costRecords: await tx.stockCostRecord.findMany({ orderBy: { createdAt: 'asc' } }),
    saleDeductions: await tx.stockSaleSync.findMany({ orderBy: { syncedAt: 'asc' } }),
    counts: await tx.stockCount.findMany({ orderBy: [{ countDate: 'asc' }, { createdAt: 'asc' }], include: { lines: true } }),
    transfers: await tx.stockTransfer.findMany({ orderBy: [{ transferDate: 'asc' }, { createdAt: 'asc' }], include: { lines: { orderBy: { sortOrder: 'asc' } } } }),
    transferPriceRules: await tx.stockTransferPriceRule.findMany({ orderBy: { createdAt: 'asc' } }),
  };
}
