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
  /** Masalı siparişte masa adı (ör. "Bahçe 5"). */
  tableName?: string | null;
}

export interface BoardEntry {
  ticketId: string;
  number: string;
  since: string;
  /** Sipariş türü rozeti için kanal. */
  channel: BoardChannel | 'KIOSK';
  /** `showTables` açıkken masalı siparişte masa adı. */
  table?: string;
  /** Hazır sütununda: ekrandan düşeceği an. */
  expiresAt?: string;
}

export interface BoardColumns {
  queued: BoardEntry[];
  preparing: BoardEntry[];
  ready: BoardEntry[];
  /** `deliveryMode: STRIP`: hazır paket siparişleri ayrı şeritte (kurye teslimi). */
  delivery?: BoardEntry[];
}

/**
 * Paket siparişlerin panoda gösterimi:
 *  - INLINE: diğer siparişlerle aynı sütunlarda;
 *  - STRIP: sütunlarda görünmez, hazır olanlar "Hazır"ın altındaki ayrı şeritte;
 *  - HIDDEN: hiç görünmez.
 */
export const BOARD_DELIVERY_MODES = ['INLINE', 'STRIP', 'HIDDEN'] as const;
export type BoardDeliveryMode = (typeof BOARD_DELIVERY_MODES)[number];

export interface BoardColumnOptions {
  stationIds: string[];
  channels: string[];
  readyMinutes: number;
  now: Date;
  showTables?: boolean;
  deliveryMode?: BoardDeliveryMode;
}

export function boardColumns(orders: BoardOrderInput[], o: BoardColumnOptions): BoardColumns {
  const mode = o.deliveryMode ?? 'INLINE';
  const byTicket = new Map<string, { number: string; sentAt: Date; channel: BoardEntry['channel']; table?: string; items: BoardOrderInput['items'] }>();
  for (const ord of orders) {
    if (o.stationIds.length && (!ord.stationId || !o.stationIds.includes(ord.stationId))) continue;
    if (o.channels.length && !o.channels.includes(ord.channel)) continue;
    if (mode === 'HIDDEN' && ord.channel === 'DELIVERY') continue;
    const t = byTicket.get(ord.ticketId) ?? { number: ord.callNumber?.trim() || String(ord.ticketNumber), sentAt: ord.sentAt, channel: ord.channel, items: [] };
    if (ord.callNumber?.trim()) t.number = ord.callNumber.trim();
    if (ord.sentAt < t.sentAt) t.sentAt = ord.sentAt;
    if (o.showTables && ord.channel === 'DINE_IN' && ord.tableName?.trim()) t.table = ord.tableName.trim();
    t.items.push(...ord.items);
    byTicket.set(ord.ticketId, t);
  }
  const out: BoardColumns = { queued: [], preparing: [], ready: [] };
  if (mode === 'STRIP') out.delivery = [];
  for (const [ticketId, t] of byTicket) {
    const items = t.items.filter((i) => i.status !== 'HELD' && i.status !== 'VOIDED');
    if (!items.length) continue;
    const strip = mode === 'STRIP' && t.channel === 'DELIVERY';
    const base = { ticketId, number: t.number, channel: t.channel, ...(t.table ? { table: t.table } : {}) };
    const st = (s: string) => items.filter((i) => i.status === s).length;
    if (st('SENT') === items.length) {
      if (!strip) out.queued.push({ ...base, since: t.sentAt.toISOString() });
      continue;
    }
    if (st('READY') + st('SERVED') === items.length) {
      if (!st('READY')) continue;
      const last = Math.max(...items.map((i) => i.readyAt?.getTime() ?? 0));
      const expires = last + o.readyMinutes * 60_000;
      if (expires <= o.now.getTime()) continue;
      (strip ? out.delivery! : out.ready).push({ ...base, since: new Date(last).toISOString(), expiresAt: new Date(expires).toISOString() });
      continue;
    }
    if (!strip) out.preparing.push({ ...base, since: t.sentAt.toISOString() });
  }
  const bySince = (a: BoardEntry, b: BoardEntry) => a.since.localeCompare(b.since);
  out.queued.sort(bySince);
  out.preparing.sort(bySince);
  // En son hazır olan en üstte.
  const newest = (a: BoardEntry, b: BoardEntry) => b.since.localeCompare(a.since);
  out.ready.sort(newest);
  out.delivery?.sort(newest);
  return out;
}
