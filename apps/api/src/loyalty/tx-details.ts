import type { Tx } from '../db/prisma.service';
import { giftName, refundedPayment, sourceOf, SourceRow, TxSource } from './tx-source';

const CHUNK = 5_000;

export interface TxItem {
  name: string;
  quantity: number;
  /** Kuruş; hediyede 0. */
  total: number;
}

export interface TxDetail {
  source: TxSource;
  ticketId: string | null;
  ticketNumber: number | null;
  items: TxItem[];
}

async function chunks<T>(ids: string[], read: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await read(ids.slice(i, i + CHUNK))));
  return out;
}

/**
 * Hareketlerin kaynağı, bağlı olduğu adisyon ve ürünleri. Kazanım satışına,
 * kullanım ödemesine, iade düzeltmesi iade fişine ya da ödemesine bakılarak
 * bulunur. `items: false` dosya içindir (ürünler okunmaz).
 */
export async function txDetails(tx: Tx, rows: (SourceRow & { id: string })[], opts: { items: boolean }): Promise<Map<string, TxDetail>> {
  const distinct = (ids: (string | null)[]) => [...new Set(ids.filter((i): i is string => !!i))];
  const sales = await chunks(distinct(rows.map((r) => r.saleId)), (ids) => tx.sale.findMany({ where: { id: { in: ids } }, select: { id: true, externalId: true, source: { select: { kind: true } } } }));
  const used = await chunks(rows.filter((r) => r.kind === 'REDEEM').map((r) => r.id), (ids) => tx.posTicketPayment.findMany({ where: { loyaltyTxId: { in: ids } }, select: { loyaltyTxId: true, ticketId: true } }));
  const back = await chunks(distinct(rows.map((r) => (r.kind === 'ADJUST' && !r.saleId ? refundedPayment(r.note) : null))), (ids) => tx.posTicketPayment.findMany({ where: { id: { in: ids } }, select: { id: true, ticketId: true } }));
  const saleTicket = new Map(sales.flatMap((s) => (s.source.kind === 'POS' ? [[s.id, s.externalId.split(':')[0]] as const] : [])));
  const usedTicket = new Map(used.map((p) => [p.loyaltyTxId!, p.ticketId]));
  const backTicket = new Map(back.map((p) => [p.id, p.ticketId]));
  const ticketOf = (r: SourceRow & { id: string }) => (r.saleId ? saleTicket.get(r.saleId) : (usedTicket.get(r.id) ?? backTicket.get(refundedPayment(r.note) ?? ''))) ?? null;
  const tickets = new Map((await chunks(distinct(rows.map(ticketOf)), (ids) => tx.posTicket.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, saleId: true } }))).map((x) => [x.id, x]));
  const saleOf = (r: SourceRow & { id: string }) => r.saleId ?? tickets.get(ticketOf(r) ?? '')?.saleId ?? null;

  const bySale = new Map<string, TxItem[]>();
  const byTicket = new Map<string, TxItem[]>();
  const push = (map: Map<string, TxItem[]>, key: string, item: TxItem) => void map.set(key, [...(map.get(key) ?? []), item]);
  if (opts.items) {
    for (const i of await tx.saleItem.findMany({ where: { saleId: { in: distinct(rows.map(saleOf)) } }, select: { saleId: true, name: true, quantity: true, total: true }, orderBy: [{ lineNo: 'asc' }, { id: 'asc' }] })) {
      push(bySale, i.saleId, { name: i.name, quantity: Number(i.quantity), total: i.total });
    }
    // Kapanmamış adisyonun satış kaydı daha yoktur; ürünleri kendi kalemlerindendir.
    const open = distinct(rows.filter((r) => !saleOf(r) || !bySale.has(saleOf(r)!)).map(ticketOf));
    for (const l of open.length ? await tx.posTicketLine.findMany({ where: { ticketId: { in: open }, removedAt: null, parentLineId: null }, select: { ticketId: true, name: true, quantity: true, total: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : []) {
      push(byTicket, l.ticketId, { name: l.name, quantity: Number(l.quantity), total: l.total });
    }
  }
  return new Map(rows.map((r) => {
    const source = sourceOf(r);
    const ticketId = ticketOf(r);
    const gift = opts.items && source === 'GIFT' ? giftName(r.note) : null;
    return [r.id, {
      source, ticketId, ticketNumber: tickets.get(ticketId ?? '')?.number ?? null,
      items: gift ? [{ name: gift, quantity: 1, total: 0 }] : (bySale.get(saleOf(r) ?? '') ?? byTicket.get(ticketId ?? '') ?? []),
    }];
  }));
}
