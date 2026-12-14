/**
 * POS-6: numaratör (sipariş durum panosu) sütunları (saf).
 *
 * Numara = sipariş zil numarası, yoksa adisyon numarası. Bir adisyonun
 * panodaki (izlenen istasyon ve kanallardaki) kalemlerine göre:
 *  - Sırada: hiçbir kalem başlamadı (hepsi SENT);
 *  - Hazırlanıyor: en az bir kalem PREPARING ya da kısmen hazır;
 *  - Hazır: hepsi READY/SERVED ve en az biri READY; son hazır olma anından
 *    `readyMinutes` sonra düşer. Hepsi servis edildiyse düşer.
 * Bekleyen marş (HELD) ve iptal (VOIDED) kalemler sayılmaz.
 */
export type BoardChannel = 'DINE_IN' | 'QUICK' | 'TAKEAWAY' | 'DELIVERY';

/** Sipariş türü ve masadan kanal. */
export function channelOf(orderType: string, hasTable: boolean): BoardChannel {
  if (hasTable || orderType === 'DINE_IN') return 'DINE_IN';
  if (orderType === 'DELIVERY') return 'DELIVERY';
  if (orderType === 'PICKUP') return 'TAKEAWAY';
  return 'QUICK';
}

export interface BoardOrderInput {
  ticketId: string;
  ticketNumber: number;
  callNumber: string | null;
  stationId: string | null;
  channel: BoardChannel | 'KIOSK';
  sentAt: Date;
  items: { status: string; readyAt: Date | null }[];
}

export interface BoardEntry {
  ticketId: string;
  number: string;
  since: string;
  /** Hazır sütununda: ekrandan düşeceği an. */
  expiresAt?: string;
}

export interface BoardColumns {
  queued: BoardEntry[];
  preparing: BoardEntry[];
  ready: BoardEntry[];
}

export function boardColumns(orders: BoardOrderInput[], o: { stationIds: string[]; channels: string[]; readyMinutes: number; now: Date }): BoardColumns {
  const byTicket = new Map<string, { number: string; sentAt: Date; items: BoardOrderInput['items'] }>();
  for (const ord of orders) {
    if (o.stationIds.length && (!ord.stationId || !o.stationIds.includes(ord.stationId))) continue;
    if (o.channels.length && !o.channels.includes(ord.channel)) continue;
    const t = byTicket.get(ord.ticketId) ?? { number: ord.callNumber?.trim() || String(ord.ticketNumber), sentAt: ord.sentAt, items: [] };
    if (ord.callNumber?.trim()) t.number = ord.callNumber.trim();
    if (ord.sentAt < t.sentAt) t.sentAt = ord.sentAt;
    t.items.push(...ord.items);
    byTicket.set(ord.ticketId, t);
  }
  const out: BoardColumns = { queued: [], preparing: [], ready: [] };
  for (const [ticketId, t] of byTicket) {
    const items = t.items.filter((i) => i.status !== 'HELD' && i.status !== 'VOIDED');
    if (!items.length) continue;
    const st = (s: string) => items.filter((i) => i.status === s).length;
    if (st('SENT') === items.length) {
      out.queued.push({ ticketId, number: t.number, since: t.sentAt.toISOString() });
      continue;
    }
    if (st('READY') + st('SERVED') === items.length) {
      if (!st('READY')) continue;
      const last = Math.max(...items.map((i) => i.readyAt?.getTime() ?? 0));
      const expires = last + o.readyMinutes * 60_000;
      if (expires <= o.now.getTime()) continue;
      out.ready.push({ ticketId, number: t.number, since: new Date(last).toISOString(), expiresAt: new Date(expires).toISOString() });
      continue;
    }
    out.preparing.push({ ticketId, number: t.number, since: t.sentAt.toISOString() });
  }
  const bySince = (a: BoardEntry, b: BoardEntry) => a.since.localeCompare(b.since);
  out.queued.sort(bySince);
  out.preparing.sort(bySince);
  // En son hazır olan en üstte.
  out.ready.sort((a, b) => b.since.localeCompare(a.since));
  return out;
}
