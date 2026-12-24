/** Barkodların okunma sırası (kasa ürünü ve stok ürünü): yazıldığı sıra; ekleme anı aynı olan eski satırlarda barkoda göre. */
export const BARCODE_ORDER: { createdAt?: 'asc'; barcode?: 'asc' }[] = [{ createdAt: 'asc' }, { barcode: 'asc' }];

/** Bir ürünün barkod satırları: birer milisaniye arayla damgalanır ki yazıldığı sıra okunurken korunsun. */
export function barcodeRows<T extends object>(row: T, codes: string[], now = Date.now()): (T & { barcode: string; createdAt: Date })[] {
  return codes.map((barcode, i) => ({ ...row, barcode, createdAt: new Date(now + i) }));
}
