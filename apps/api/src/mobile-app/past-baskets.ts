/** Üyenin uygulamadan verdiği siparişlerin sepetleri: yeniden sepete eklenecek biçimde, aynı sepet bir kez. */
import { type LoyaltyMember, Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { inTrace, memberTraces, traceList } from '../loyalty/member-traces';
import { GROUPS } from '../pos/delivery/workflow';
import type { CartLineDto } from '../pos/delivery/delivery.dto';
import { storedCart } from '../pos/qr/cart';

const LOOKBACK = 40;
const SHOWN = 6;
/** Kiosk siparişlerine bakılan süre. */
const DAYS = 180;

export interface PastBasket { at: Date; /** Aynı sepet son siparişlerde kaç kez verildi. */ times: number; /** Ürün adları: satıştan kalkan ürün menüde yoktur, ekran adını buradan yazar. */ names: Record<string, string>; lines: (Pick<CartLineDto, 'menuItemId' | 'quantity' | 'note'> & Partial<Pick<CartLineDto, 'options' | 'components'>>)[] }

/** Misafirin adı mutfak için nota yazılmıştı (`withGuestName`); yeni siparişe taşınmaz. */
function ownNote(note: string | null | undefined, guest: string | null) {
  const prefix = guest ? 'Ad: ' + guest : '';
  if (!prefix || !note?.startsWith(prefix)) return note;
  return note.slice(prefix.length).replace(/^ · /, '');
}

type Given = { at: Date; guest: string | null; cart: CartLineDto[] };

/** Uygulamadan verilenler. */
async function fromApp(tx: Tx, memberId: string): Promise<Given[]> {
  const orders = await tx.mobileOrder.findMany({ where: { memberId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: LOOKBACK, select: { createdAt: true, qrRequestId: true, deliveryId: true } });
  const ids = (key: 'qrRequestId' | 'deliveryId') => orders.flatMap((o) => o[key] ?? []);
  const requests = new Map((await tx.posQrRequest.findMany({ where: { id: { in: ids('qrRequestId') }, status: { not: 'REJECTED' } }, select: { id: true, selection: true, guestName: true } })).map((r) => [r.id, r]));
  const deliveries = new Map((await tx.posDelivery.findMany({ where: { id: { in: ids('deliveryId') } }, select: { id: true, items: true, status: true } })).map((d) => [d.id, d]));
  return orders.map((o) => {
    const request = requests.get(o.qrRequestId ?? '');
    const delivery = deliveries.get(o.deliveryId ?? '');
    return { at: o.createdAt, guest: request?.guestName ?? null, cart: request ? storedCart(request.selection) : delivery && GROUPS[delivery.status] !== 'CANCELLED' && Array.isArray(delivery.items) ? storedCart(delivery.items) : [] };
  });
}

/**
 * Bu şubenin kioskundan SMS girişiyle verilenler: adisyona telefonla (`p:`) yazılır. Kartla (`c:`) verilen başkasının
 * olabilir, girmez. Müşterisi sonradan yazılan ya da değişen adisyonu (kasa, fişten puan) bu üye vermemiştir; o da girmez.
 * Numara yalnız üyede durduğu süre için onundur (`memberTraces`).
 */
async function fromKiosk(tx: Tx, branchId: string, member: LoyaltyMember): Promise<Given[]> {
  const phones = (await memberTraces(tx, member)).filter((w) => w.ref.startsWith('p:'));
  const from = new Date(Math.max(Date.now() - DAYS * 86_400_000, +member.createdAt));
  const tickets = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT t.id FROM ${traceList(phones)} JOIN pos_tickets t ON t.customer_ref = w.ref
    WHERE t.account_id = ${member.accountId}::uuid AND t.branch_id = ${branchId}::uuid AND t.status::text <> 'CANCELLED'
      AND t.opened_at >= ${from.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      AND EXISTS (SELECT 1 FROM pos_qr_requests r WHERE r.ticket_id = t.id AND r.kiosk)
      AND NOT EXISTS (SELECT 1 FROM pos_ticket_events e WHERE e.ticket_id = t.id AND e.type IN ('SET_CUSTOMER', 'RESERVATION'))
      AND ${inTrace(Prisma.sql`t.opened_at`)}
    GROUP BY t.id ORDER BY t.opened_at DESC LIMIT ${LOOKBACK}`);
  const rows = await tx.posQrRequest.findMany({ where: { ticketId: { in: tickets.map((t) => t.id) }, kiosk: true, status: { not: 'REJECTED' } }, select: { createdAt: true, selection: true, guestName: true } });
  return rows.map((r) => ({ at: r.createdAt, guest: r.guestName, cart: storedCart(r.selection) }));
}

/** `kiosk` verilirse o şubenin kiosk siparişleri de katılır. */
export async function pastBaskets(tx: Tx, memberId: string, kiosk?: { branchId: string; member: LoyaltyMember }): Promise<PastBasket[]> {
  const orders = await fromApp(tx, memberId);
  if (kiosk) orders.push(...(await fromKiosk(tx, kiosk.branchId, kiosk.member)));
  orders.sort((a, b) => +b.at - +a.at);
  const found = new Map<string, PastBasket>();
  for (const o of orders.slice(0, LOOKBACK)) {
    const lines = o.cart.filter((l) => l?.menuItemId).map(({ menuItemId, quantity, options, components, note }) => {
      const own = ownNote(note, o.guest);
      return { menuItemId, quantity, ...(options?.length ? { options } : {}), ...(components?.length ? { components } : {}), ...(own ? { note: own } : {}) };
    });
    if (!lines.length) continue;
    const key = JSON.stringify(lines.map((l) => JSON.stringify(l)).sort());
    const same = found.get(key);
    if (same) same.times++;
    else found.set(key, { at: o.at, times: 1, names: {}, lines });
  }
  const shown = [...found.values()].slice(0, SHOWN);
  const names = new Map((await tx.posMenuItem.findMany({ where: { id: { in: shown.flatMap((b) => b.lines.map((l) => l.menuItemId)) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  for (const b of shown) b.names = Object.fromEntries(b.lines.flatMap((l) => (names.has(l.menuItemId) ? [[l.menuItemId, names.get(l.menuItemId)!]] : [])));
  return shown;
}
