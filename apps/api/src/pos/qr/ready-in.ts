/** Misafire söylenen "yaklaşık kaç dakikaya hazır" süresi (docs/sozlesme/siparis-hazir-suresi.md). */
import type { PosDelivery } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { deliveryTimeSource } from '../delivery/workflow';

export type ReadyIn = { readyIn?: number };
type Item = { status: string; sentAt: Date | null; menuItemId: string | null };
const DONE = ['VOIDED', 'READY', 'SERVED'];

/** Süre geçtiyse söz verilmez, alan gelmez. */
const left = (at: number, now: number): ReadyIn => (at > now ? { readyIn: Math.ceil((at - now) / 60_000) } : {});

/** En geç hazır olacak kalemin süresi; `extra`: kalem mutfağa gittiği andaki yoğunluk payı. Bir kalemin süresi bilinmiyorsa ya da kalem bekletiliyorsa süre verilmez. */
export function itemsReady(items: Item[], prep: ReadonlyMap<string, number>, extra: (sentAt: Date) => number, now = Date.now()): ReadyIn {
  const live = items.filter((i) => !DONE.includes(i.status));
  let at = 0;
  for (const i of live) {
    const minutes = i.menuItemId ? prep.get(i.menuItemId) : undefined;
    if (!minutes || !i.sentAt || i.status === 'HELD') return {};
    at = Math.max(at, +i.sentAt + (minutes + extra(i.sentAt)) * 60_000);
  }
  return left(at, now);
}

/** `own`: misafir menüsünde ürüne ayrıca yazılmış süre; menüde görünen süreyle aynı olsun diye önce o okunur. */
export async function kitchenReady(tx: Tx, items: Item[], own: { itemId: string; prepMinutes?: number | null }[], extra: (sentAt: Date) => number): Promise<ReadyIn> {
  const ids = [...new Set(items.flatMap((i) => (i.menuItemId && !DONE.includes(i.status) ? i.menuItemId : [])))];
  if (!ids.length) return {};
  const rows = await tx.posMenuItem.findMany({ where: { id: { in: ids }, prepMinutes: { not: null } }, select: { id: true, prepMinutes: true } });
  const prep = new Map(rows.map((r) => [r.id, r.prepMinutes!]));
  for (const p of own) if (p.prepMinutes) prep.set(p.itemId, p.prepMinutes);
  return itemsReady(items, prep, extra);
}

/** Paket siparişte şubenin onayda verdiği süre. İleri saate istenen siparişin saatini misafir kendi seçmiştir. */
export function deliveryReady(d: Pick<PosDelivery, 'status' | 'promisedAt' | 'acceptedAt' | 'timeline'>, now = Date.now()): ReadyIn {
  return d.status === 'ACCEPTED' && d.promisedAt && deliveryTimeSource(d) === 'ESTIMATED' ? left(+d.promisedAt, now) : {};
}
