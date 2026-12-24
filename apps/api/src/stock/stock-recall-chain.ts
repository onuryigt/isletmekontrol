/**
 * Geri çağrılan partinin zinciri: transferle açılan kopyaları ve üretimde
 * girdiği partiler (ürettiği parti başka üretime girdiyse o da).
 *
 * Üretimin girdisi ve çıktısı parti izinde aynı iş emrini taşır: iş emrinden net
 * düşülen partiler girdi, net giren partiler çıktıdır. Ters kaydı işlenmiş
 * üretimin neti sıfırdır, zincire girmez.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { ZERO } from './stock';

export interface ChainLot {
  lotId: string;
  /** Geri çağrılan malzemeden üretildi (kendisi geri çağrılan ürün değil). */
  produced: boolean;
  /** Bu partiye götüren partiler. */
  viaLotIds: string[];
  /** Üretildiği iş emirleri. */
  workOrderIds: string[];
}

export interface RecallChain {
  lots: Map<string, ChainLot>;
  /** Zincirdeki partileri kullanan bütün iş emirleri (çıktısı parti takipli olmayanlar da). */
  workOrderIds: string[];
}

/**
 * Partilerden transferle doğrudan açılan ya da beslenen partiler. Hedef depoda aynı numaralı
 * parti zaten varsa mal ona karışır ve partinin `parentLotId` alanı ilk kaynağı gösterir;
 * sonraki kaynaklar transferin parti izinden bulunur. Kendiliğinden numaralanan parti, günü başka
 * olanla karışmasın diye ek sıra alabilir (`G20270301-1-2`).
 */
async function copiesOf(tx: Tx, lotIds: string[]): Promise<{ from: string; to: string }[]> {
  return tx.$queryRaw<{ from: string; to: string }[]>(Prisma.sql`
    SELECT c.parent_lot_id AS "from", c.id AS "to" FROM stock_lots c WHERE c.parent_lot_id = ANY(${lotIds}::uuid[])
    UNION
    SELECT s.id, c.id
      FROM stock_lot_allocations o
      JOIN stock_lots s ON s.id = o.lot_id
      JOIN stock_transfer_lines l ON l.transfer_id = o.source_id AND l.product_id = o.product_id
      JOIN stock_lot_allocations i ON i.source_type = 'STOCK_TRANSFER' AND i.source_id = o.source_id AND i.product_id = l.target_product_id AND i.warehouse_id <> o.warehouse_id
      JOIN stock_lots c ON c.id = i.lot_id
     WHERE o.lot_id = ANY(${lotIds}::uuid[]) AND o.source_type = 'STOCK_TRANSFER' AND o.quantity < 0
       AND (c.lot_no = s.lot_no OR (s.lot_no ~ '^G[0-9]{8}-' AND starts_with(c.lot_no, s.lot_no || '-') AND c.expiry_date = s.expiry_date))
     GROUP BY s.id, c.id
    HAVING sum(i.quantity) > 0`);
}

/** Partilerin transferle açılan bütün kopyaları (kendileriyle birlikte). */
export async function withCopies(tx: Tx, lotIds: string[]): Promise<string[]> {
  const ids = new Set(lotIds);
  let frontier = [...ids];
  while (frontier.length) {
    frontier = [...new Set((await copiesOf(tx, frontier)).map((c) => c.to))].filter((id) => !ids.has(id));
    frontier.forEach((id) => ids.add(id));
  }
  return [...ids];
}

/** `baseIds`: geri çağrılan partinin kendisi ve kopyaları. */
export async function recallChain(tx: Tx, baseIds: string[]): Promise<RecallChain> {
  const lots = new Map<string, ChainLot>(baseIds.map((lotId) => [lotId, { lotId, produced: false, viaLotIds: [], workOrderIds: [] }]));
  const orders = new Set<string>();
  const push = (list: string[], v: string) => void (list.includes(v) || list.push(v));
  let frontier = [...baseIds];
  while (frontier.length) {
    const next = new Set<string>();
    const reach = (lotId: string, via: string[], workOrderId?: string) => {
      let node = lots.get(lotId);
      if (!node) {
        node = { lotId, produced: true, viaLotIds: [], workOrderIds: [] };
        lots.set(lotId, node);
        next.add(lotId);
      }
      if (!node.produced) return;
      via.filter((v) => v !== lotId).forEach((v) => push(node.viaLotIds, v));
      if (workOrderId) push(node.workOrderIds, workOrderId);
    };
    for (const c of await copiesOf(tx, frontier)) reach(c.to, [c.from]);
    const used = (await tx.stockLotAllocation.groupBy({ by: ['lotId', 'sourceId'], where: { lotId: { in: frontier }, sourceType: 'PRODUCTION', sourceId: { not: null } }, _sum: { quantity: true } })).filter((u) => (u._sum.quantity ?? ZERO).lt(0));
    const usedBy = new Map<string, string[]>();
    for (const u of used) usedBy.set(u.sourceId!, [...(usedBy.get(u.sourceId!) ?? []), u.lotId]);
    if (usedBy.size) {
      for (const id of usedBy.keys()) orders.add(id);
      const made = await tx.stockLotAllocation.groupBy({ by: ['lotId', 'sourceId'], where: { sourceType: 'PRODUCTION', sourceId: { in: [...usedBy.keys()] } }, _sum: { quantity: true } });
      for (const m of made) if ((m._sum.quantity ?? ZERO).gt(0)) reach(m.lotId, usedBy.get(m.sourceId!)!, m.sourceId!);
    }
    frontier = [...next];
  }
  return { lots, workOrderIds: [...orders] };
}
