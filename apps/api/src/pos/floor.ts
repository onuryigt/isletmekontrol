/**
 * POS-3: masa durumu ve renk zamanlayıcısı (saf mantık; web'de aynısı
 * `lib/posFloor.ts`).
 *
 * Altı durum:
 *  - EMPTY      boş
 *  - DIRTY      adisyon kapandı, masa temizlenecek
 *  - WAITING    adisyon açıldı, henüz kalem yok (sipariş bekliyor)
 *  - OPEN       açık, kalemli
 *  - BILL       hesap istendi
 *  - PAYING     ödeme alınıyor
 * Masada birden çok adisyon varsa en ileri durum gösterilir.
 */
import type { ColorRule } from './settings';

export const TABLE_STATES = ['EMPTY', 'DIRTY', 'WAITING', 'OPEN', 'BILL', 'PAYING'] as const;
export type TableState = (typeof TABLE_STATES)[number];

export interface FloorTicketLike {
  openedAt: Date | string;
  itemCount: number;
  billRequestedAt: Date | string | null;
  payingAt: Date | string | null;
}

const RANK: Record<TableState, number> = { EMPTY: 0, DIRTY: 1, WAITING: 2, OPEN: 3, BILL: 4, PAYING: 5 };

export function ticketState(t: FloorTicketLike): TableState {
  if (t.payingAt) return 'PAYING';
  if (t.billRequestedAt) return 'BILL';
  return t.itemCount > 0 ? 'OPEN' : 'WAITING';
}

export function tableState(tickets: FloorTicketLike[], dirtyAt: Date | string | null): TableState {
  if (!tickets.length) return dirtyAt ? 'DIRTY' : 'EMPTY';
  return tickets.map(ticketState).reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'WAITING' as TableState);
}

/** Açık kalma süresine göre renk: eşiği geçilen son kural (yoksa null). Kurallar artan sıralı olmayabilir. */
export function colorFor(minutesOpen: number, rules: readonly ColorRule[]): string | null {
  let hit: ColorRule | null = null;
  for (const r of rules) if (minutesOpen >= r.minutes && (!hit || r.minutes >= hit.minutes)) hit = r;
  return hit?.color ?? null;
}

/** Masanın en eski açık adisyonundan bu yana geçen tam dakika. */
export function minutesOpen(tickets: { openedAt: Date | string }[], now: number): number | null {
  if (!tickets.length) return null;
  const first = Math.min(...tickets.map((t) => new Date(t.openedAt).getTime()));
  return Math.max(0, Math.floor((now - first) / 60_000));
}

/** Terminalde görünen bölümler. Seçilenlerin hepsi kaldırıldıysa salon boş kalmasın diye tümü görünür. */
export function visibleAreas<T extends { id: string }>(areas: T[], ids: readonly string[]): T[] {
  const chosen = ids.length ? areas.filter((a) => ids.includes(a.id)) : areas;
  return chosen.length ? chosen : areas;
}
