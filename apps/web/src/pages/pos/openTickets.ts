import type { Ticket } from '../../lib/pos';
import type { LiveHub } from './floorHooks';
import type { PosApi } from './posApi';

export const OPEN_PAGE_SIZE = 100;

/** Liste eksikse görünmeyen hesapları kapanmış saymamak için hiç kaydetme. */
export async function readOpenTickets(api: Pick<PosApi, 'listTickets'>, current: () => boolean): Promise<Ticket[] | null> {
  // Sayfalar kaydıysa bir kez baştan oku. Eski sunucu skip'i yok sayarsa döngüye girme.
  for (let attempt = 0; attempt < 2; attempt++) {
    const rows: Ticket[] = [];
    const ids = new Set<string>();
    while (current() && rows.length <= 100_000) {
      // Arada önceki bir hesap kapandıysa skip ile bir sonraki hesap atlanır.
      // Son satırı tekrar iste, iki sayfanın aynı sınırda buluştuğunu doğrula.
      const anchor = rows.at(-1);
      const page = anchor
        ? await api.listTickets('OPEN', { q: '', sort: 'NEWEST', skip: rows.length - 1 })
        : await api.listTickets('OPEN');
      if (!current()) return null;
      if (anchor && (page[0]?.id !== anchor.id || page[0].version !== anchor.version)) break;
      const next = anchor ? page.slice(1) : page;
      for (const row of next) ids.add(row.id);
      if (ids.size !== rows.length + next.length) break;
      rows.push(...next);
      if (page.length < OPEN_PAGE_SIZE) return rows;
    }
  }
  return null;
}

/** Salon ve satış ekranı aynı sıklıkta güncel kopya tutar. */
export function watchOpenTickets(live: Pick<LiveHub, 'subscribe'>, read: () => Promise<void>) {
  void read();
  const poll = setInterval(() => void read(), 30_000);
  let soon: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = live.subscribe(event => {
    if (soon || (event.type !== 'ticket' && event.type !== 'reconnected')) return;
    soon = setTimeout(() => {
      soon = undefined;
      void read();
    }, 120);
  });
  return () => {
    clearInterval(poll);
    unsubscribe();
    clearTimeout(soon);
  };
}
