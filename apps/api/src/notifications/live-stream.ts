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

import { openLiveResponse } from '../common/live-response';
import type { PosEvent } from '../pos/events.service';

const GATHER_MS = 100;
const THROTTLE_MS = 1000;

export function openPersonStream(res: Response, subscribe: (fn: (e: PosEvent) => void) => () => void, follow: (end: () => void) => () => void = () => () => undefined) {
  const topics = new Set<string>();
  let inbox = false;
  let resync = false;
  let last = 0;
  let pending: NodeJS.Timeout | null = null;
  openLiveResponse(res, (send, end) => {
    const flush = () => {
      pending = null;
      last = Date.now();
      if (resync) send('resync');
      if (inbox) send('notification');
      if (topics.size) send('changed', { topics: [...topics].sort() });
      resync = inbox = false;
      topics.clear();
    };
    const unfollow = follow(end);
    const off = subscribe((e) => {
      // Oturum olayı içerik değildir; bağlantıyı `follow` kapatır.
      if (e.type === 'session') return;
      // Köprü yeniden bağlanınca bütün dinleyicilere şube olayları verilir.
      if (e.type !== 'person') resync = true;
      else {
        if (e.topic) topics.add(e.topic);
        if (e.inbox) inbox = true;
      }
      pending ??= setTimeout(flush, Math.max(GATHER_MS, last + THROTTLE_MS - Date.now()));
    });
    return () => {
      off();
      unfollow();
      if (pending) clearTimeout(pending);
    };
  });
}
