/**
 * Geri çağrılan partinin zinciri: transferle açılan kopyaları ve üretimde
 * girdiği partiler (ürettiği parti başka üretime girdiyse o da).
 *
 * Üretimin girdisi ve çıktısı parti izinde aynı iş emrini taşır: iş emrinden net
 * düşülen partiler girdi, net giren partiler çıktıdır. Ters kaydı işlenmiş
 * üretimin neti sıfırdır, zincire girmez.
 */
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

/** Partilerin transferle açılan bütün kopyaları (kendileriyle birlikte). */
export async function withCopies(tx: Tx, lotIds: string[]): Promise<string[]> {
  const ids = new Set(lotIds);
  let frontier = [...ids];
  while (frontier.length) {
    const next = await tx.stockLot.findMany({ where: { parentLotId: { in: frontier } }, select: { id: true } });
    frontier = next.map((n) => n.id).filter((id) => !ids.has(id));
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
    const copies = await tx.stockLot.findMany({ where: { parentLotId: { in: frontier } }, select: { id: true, parentLotId: true } });
    for (const c of copies) reach(c.id, [c.parentLotId!]);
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
