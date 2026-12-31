/** Üyenin uygulamadan verdiği siparişlerin sepetleri: yeniden sepete eklenecek biçimde, aynı sepet bir kez. */
import type { Tx } from '../db/prisma.service';
import { GROUPS } from '../pos/delivery/workflow';
import type { CartLineDto } from '../pos/delivery/delivery.dto';
import { storedCart } from '../pos/qr/cart';

const LOOKBACK = 40;
const SHOWN = 6;

export interface PastBasket { at: Date; /** Aynı sepet son siparişlerde kaç kez verildi. */ times: number; /** Ürün adları: satıştan kalkan ürün menüde yoktur, ekran adını buradan yazar. */ names: Record<string, string>; lines: (Pick<CartLineDto, 'menuItemId' | 'quantity' | 'note'> & Partial<Pick<CartLineDto, 'options' | 'components'>>)[] }

/** Misafirin adı mutfak için nota yazılmıştı (`withGuestName`); yeni siparişe taşınmaz. */
function ownNote(note: string | null | undefined, guest: string | null) {
  const prefix = guest ? 'Ad: ' + guest : '';
  if (!prefix || !note?.startsWith(prefix)) return note;
  return note.slice(prefix.length).replace(/^ · /, '');
}

export async function pastBaskets(tx: Tx, memberId: string): Promise<PastBasket[]> {
  const orders = await tx.mobileOrder.findMany({ where: { memberId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: LOOKBACK, select: { createdAt: true, qrRequestId: true, deliveryId: true } });
  const ids = (key: 'qrRequestId' | 'deliveryId') => orders.flatMap((o) => o[key] ?? []);
  const requests = new Map((await tx.posQrRequest.findMany({ where: { id: { in: ids('qrRequestId') }, status: { not: 'REJECTED' } }, select: { id: true, selection: true, guestName: true } })).map((r) => [r.id, r]));
  const deliveries = new Map((await tx.posDelivery.findMany({ where: { id: { in: ids('deliveryId') } }, select: { id: true, items: true, status: true } })).map((d) => [d.id, d]));
  const found = new Map<string, PastBasket>();
  for (const o of orders) {
    const request = requests.get(o.qrRequestId ?? '');
    const delivery = deliveries.get(o.deliveryId ?? '');
    const cart = request ? storedCart(request.selection) : delivery && GROUPS[delivery.status] !== 'CANCELLED' && Array.isArray(delivery.items) ? storedCart(delivery.items) : [];
    const lines = cart.filter((l) => l?.menuItemId).map(({ menuItemId, quantity, options, components, note }) => {
      const own = ownNote(note, request?.guestName ?? null);
      return { menuItemId, quantity, ...(options?.length ? { options } : {}), ...(components?.length ? { components } : {}), ...(own ? { note: own } : {}) };
    });
    if (!lines.length) continue;
    const key = JSON.stringify(lines.map((l) => JSON.stringify(l)).sort());
    const same = found.get(key);
    if (same) same.times++;
    else found.set(key, { at: o.createdAt, times: 1, names: {}, lines });
  }
  const shown = [...found.values()].slice(0, SHOWN);
  const names = new Map((await tx.posMenuItem.findMany({ where: { id: { in: shown.flatMap((b) => b.lines.map((l) => l.menuItemId)) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  for (const b of shown) b.names = Object.fromEntries(b.lines.flatMap((l) => (names.has(l.menuItemId) ? [[l.menuItemId, names.get(l.menuItemId)!]] : [])));
  return shown;
}
