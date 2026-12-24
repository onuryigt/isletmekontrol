/**
 * Kişinin canlı akışı (SSE). Olaylar yalnız "neyin değiştiğini" söyler; başlık,
 * tutar ya da kayıt kimliği taşımaz.
 *
 *  - `hello`: bağlandı; ekran elindekini tazeler.
 *  - `notification`: zile yeni bildirim düştü.
 *  - `changed` `{ topics }`: bu konulardaki kayıtlar değişti (bildirim kategorileri).
 *  - `resync`: sunucular arası bağlantı koptu, arada olay kaçmış olabilir; her şey tazelenir.
 *
 * Toplu işte (ör. bütün haftanın vardiyası) aynı kişiye art arda gelen olaylar
 * birleşir; bağlantıya saniyede en çok bir kez yazılır.
 */
import type { Response } from 'express';

import type { PosEvent } from '../pos/events.service';

const GATHER_MS = 100;
const THROTTLE_MS = 1000;
const PING_MS = 15_000;
/** Yetki ve oturum her yeni bağlantıda yeniden denetlenir. */
const MAX_OPEN_MS = 300_000;

export function openPersonStream(res: Response, subscribe: (fn: (e: PosEvent) => void) => () => void) {
  const topics = new Set<string>();
  let inbox = false;
  let resync = false;
  let last = 0;
  let pending: NodeJS.Timeout | null = null;
  const write = (event: string, data: unknown = {}) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const flush = () => {
    pending = null;
    last = Date.now();
    if (resync) write('resync');
    if (inbox) write('notification');
    if (topics.size) write('changed', { topics: [...topics].sort() });
    resync = inbox = false;
    topics.clear();
  };
  // Önce dinlenir, sonra `hello` yazılır: ekran tazelerken gelen olay kaçmaz.
  const off = subscribe((e) => {
    // Köprü yeniden bağlanınca bütün dinleyicilere şube olayları verilir.
    if (e.type !== 'person') resync = true;
    else {
      if (e.topic) topics.add(e.topic);
      if (e.inbox) inbox = true;
    }
    pending ??= setTimeout(flush, Math.max(GATHER_MS, last + THROTTLE_MS - Date.now()));
  });
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  write('hello');
  const ping = setInterval(() => res.write(': canlı\n\n'), PING_MS);
  const stop = () => {
    off();
    clearInterval(ping);
    clearTimeout(end);
    if (pending) clearTimeout(pending);
  };
  // Bitişte hemen durulur: `close` yavaş bağlantıda gecikir, biten yanıta yazmak sunucuyu düşürür.
  const end = setTimeout(() => {
    stop();
    res.end();
  }, MAX_OPEN_MS);
  res.once('close', stop);
}
