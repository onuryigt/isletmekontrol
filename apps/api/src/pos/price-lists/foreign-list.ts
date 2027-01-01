/** Dövizle yazılan fiyat listesi: satış hep işletmenin birimiyle yapılır, `price` kurdan hesaplanıp saklanır (docs/sozlesme/fiyat-listeleri.md). */
import { BadRequestException } from '@nestjs/common';

import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { MAX_LIST_PRICE } from './price-lists.dto';

/** Yuvarlama ucuz ürünü bedava yapmaz: sıfır olmayan fiyat en az bir kattır. */
const signed = (amount: number, of: (abs: number) => number) => (amount ? Math.sign(amount) * Math.max(1, of(Math.abs(amount))) : 0);

/** Döviz fiyatının işletme birimindeki karşılığı, `step` katına tek kez yuvarlanmış. Paneldeki `posPriceLists.ts` ile aynı hesap. */
export const localPrice = (foreign: number, rate: number, step: number) => signed(foreign, (a) => Math.max(1, Math.round((a * Math.round(rate * 1e6)) / (step * 1e6))) * step);
/** İşletme birimindeki fiyatın dövizdeki karşılığı (yüzde bir). */
export const foreignPrice = (local: number, rate: number) => signed(local, (a) => Math.round(a / rate));

export const lockLists = (tx: Tx, businessId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('pos-fiyat-listesi:' || ${businessId}::text, 0))`;

/** Dövizin açık kuru; yoksa `null`. */
export async function openRate(tx: Tx, businessId: string, code: string): Promise<number | null> {
  const row = await tx.posCurrencyRate.findFirst({ where: { businessId, code, active: true }, select: { rate: true } });
  return row ? Number(row.rate) : null;
}

/** Listelerin fiyatını bugünkü kurla yeniden hesaplar; değişen satır sayısını döndürür. Liste kilidi alınmış olmalı. */
export async function repriceLists(tx: Tx, businessId: string, listId?: string): Promise<number> {
  const lists = await tx.posPriceList.findMany({ where: { businessId, currency: { not: null }, ...(listId ? { id: listId } : {}) }, select: { id: true, currency: true, roundTo: true } });
  if (!lists.length) return 0;
  const rates = new Map((await tx.posCurrencyRate.findMany({ where: { businessId, active: true }, select: { code: true, rate: true } })).map((r) => [r.code, Number(r.rate)]));
  const rows = await tx.posPriceListPrice.findMany({ where: { listId: { in: lists.map((l) => l.id) }, foreignPrice: { not: null } }, select: { id: true, listId: true, price: true, foreignPrice: true } });
  const moved = lists.flatMap((l) => {
    const rate = rates.get(l.currency!);
    if (!rate) return [];
    return rows.filter((r) => r.listId === l.id).map((r) => ({ id: r.id, was: r.price, price: localPrice(r.foreignPrice!, rate, l.roundTo) })).filter((r) => r.price !== r.was);
  });
  if (moved.some((r) => Math.abs(r.price) > MAX_LIST_PRICE)) throw new BadRequestException(tmsg('Bu kurla fiyat listesindeki bazı fiyatlar sınırı aşıyor.'));
  if (moved.length) {
    await tx.$executeRaw`UPDATE pos_price_list_prices p SET price = v.price FROM jsonb_to_recordset(${JSON.stringify(moved)}::jsonb) AS v(id uuid, price int) WHERE p.id = v.id`;
  }
  return moved.length;
}
