/** Seçeneğin fiş tercihi (docs/sozlesme/secenek-fis-tercihi.md). */
import type { Tx } from '../db/prisma.service';

/** Hesap ve mutfak fişine yazılmayacak seçenekler. Arşivlenen seçenek de sayılır: açık adisyonda durabilir. */
export async function hiddenOptions(tx: Tx, businessId: string): Promise<{ bill: string[]; kitchen: string[] }> {
  const rows = await tx.posOption.findMany({
    where: { group: { businessId, kind: 'OPTION' }, OR: [{ printBill: false }, { printKitchen: false }] },
    select: { id: true, printBill: true, printKitchen: true },
  });
  return { bill: rows.filter((o) => !o.printBill).map((o) => o.id), kitchen: rows.filter((o) => !o.printKitchen).map((o) => o.id) };
}

/** Müşteriden alınan para fişte açıkça görünür: ücretli seçenek gizlenmez. */
export const isHiddenOnBill = (l: { optionId: string | null; priceDelta: number; unitPrice: number }, hidden: ReadonlySet<string>) =>
  !!l.optionId && hidden.has(l.optionId) && !l.priceDelta && !l.unitPrice;
